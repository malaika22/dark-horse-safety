/**
 * The data steps the server runs before it starts (main.ts): the client's handoff loads and what later slices add.
 *
 * One read of the HandoffLoad markers decides everything. A child process (256 MB) is started only for a step that
 * is not marked done, in the order below. A step that fails is logged and not marked, so the next start tries it
 * again; the steps that need it wait; the server starts either way. If the markers cannot be read, nothing runs:
 * an unreadable table never counts as a new database.
 *
 * When is a step done?
 *  - handoff, supplement and v8 keep the markers their own scripts have always written, with the same values those
 *    scripts check before they do nothing. A database loaded before this runner existed needs no change.
 *  - every other step is done when the row "step:<id>" exists. The runner writes it after the script exits with 0.
 *
 * To add a step: a script that exits with a non-zero code when it fails and may be run twice, and one line at the
 * end of STEPS. Only that step runs on the next start. To run a step again, add it under a new id.
 *
 *   node scripts/run-data-steps.cjs
 */
const path = require('path');
const { spawn } = require('child_process');
const handoff = require('./load-handoff.cjs');
const supplement = require('./load-supplement.cjs');
const v8 = require('./load-handoff-v8.cjs');

const STEPS = [
  // Photo ties for records other than work orders. It had no marker and ran on every start.
  { id: 'media-ties', script: 'load-handoff-media-ties.cjs' },
  { id: 'handoff', script: 'load-handoff.cjs', markers: { handoff: handoff.VERSION, 'handoff-restored': handoff.RESTORED_MARKER } },
  // Fills the tables the base load leaves unlinked. It had no marker and ran on every start.
  { id: 'links', script: 'load-handoff-links.cjs', needs: ['handoff'] },
  { id: 'supplement', script: 'load-supplement.cjs', needs: ['handoff'], markers: { supplement: supplement.VERSION, 'supplement-links': supplement.LINK_STEPS } },
  { id: 'v8', script: 'load-handoff-v8.cjs', needs: ['links', 'supplement'], markers: { 'handoff-v8': v8.STEPS } },
  // v8 merges customers; the links loader then ties their contacts to the customer kept. Until now that happened at
  // the second start, because the links loader ran every time. `repeats`: where v8 was done before, the one run of
  // links above is already this run, and both are marked.
  { id: 'links-after-v8', script: 'load-handoff-links.cjs', needs: ['v8'], repeats: 'links' },
  // No pay amount stays plain: sealed, read back, compared, then stripped. Without the key it fails and is tried
  // again at the next start; the screens read the plain copy until then.
  { id: 'pay-sealed', script: 'seal-pay.cjs', needs: ['v8'] },
  // The contact named on each client work order, as a link beside the client's row (P4-S3). After the contacts are
  // tied to the customers v8 kept.
  { id: 'job-contacts', script: 'link-job-contacts.cjs', needs: ['links-after-v8'] },
  // PO required and PO number of each client work order, from the client's own work order form (P4-S4).
  { id: 'job-po', script: 'fill-job-po.cjs', needs: ['v8'] },
  // Five safety forms made from the client's own questions, as drafts: an admin publishes them.
  { id: 'ready-forms', script: 'add-ready-forms.cjs' },
  // The job of each time entry, as a link beside the typed code (P6-S8). After the loaders that rewrite the codes.
  { id: 'time-jobs', script: 'link-time-jobs.cjs', needs: ['links-after-v8'] },
  // The employee named on each company card expense, as a link beside the client's row (P6-S11).
  { id: 'expense-people', script: 'link-expense-people.cjs', needs: ['v8'] },
  // The other forms of the technician app's design, as drafts too.
  { id: 'field-forms', script: 'add-field-forms.cjs' },
];

const LAST_RUN = 'data-steps';
const markerId = (step) => `step:${step.id}`;

/** markers: Map of HandoffLoad id → version. */
function isDone(step, markers) {
  if (!step.markers) return markers.has(markerId(step));
  return Object.entries(step.markers).every(([id, version]) => markers.get(id) === version);
}

// A new client for each use, closed before a child starts: the server has 512 MB and the child may take 256.
async function withDb(work) {
  const { PrismaClient } = require('@prisma/client');
  const prisma = new PrismaClient();
  try {
    return await work(prisma);
  } finally {
    await prisma.$disconnect();
  }
}

const database = {
  // Not `counts`: one row holds the whole customer merge log.
  readMarkers: () => withDb(async (prisma) => new Map((await prisma.handoffLoad.findMany({ select: { id: true, version: true } })).map((row) => [row.id, row.version]))),
  mark: (step) => withDb((prisma) => prisma.handoffLoad.upsert({
    where: { id: markerId(step) },
    update: { version: '1', loadedAt: new Date() },
    create: { id: markerId(step), version: '1', counts: { script: step.script } },
  })),
  record: (result) => withDb((prisma) => prisma.handoffLoad.upsert({
    where: { id: LAST_RUN },
    update: { version: result.failed.length ? 'failed' : 'ok', loadedAt: new Date(), counts: result },
    create: { id: LAST_RUN, version: result.failed.length ? 'failed' : 'ok', counts: result },
  })),
};

/** Resolves with the exit code; null when the child was killed or could not start. */
function runScript(step) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--max-old-space-size=256', path.join(__dirname, step.script)], {
      cwd: path.join(__dirname, '..'),
      stdio: 'inherit',
      env: process.env,
    });
    child.on('exit', (code) => resolve(code));
    child.on('error', () => resolve(null));
  });
}

/**
 * Runs what is not done and returns { done, ran, failed, waiting } (step ids), or { unreadable: true }.
 * The arguments are replaced in tests.
 */
async function runDataSteps({ steps = STEPS, readMarkers = database.readMarkers, mark = database.mark, record = database.record, run = runScript, log = console.log } = {}) {
  // Error names only: a database error can carry the address.
  const why = (error) => (error && (error.code || error.name)) || 'error';
  let markers;
  try {
    markers = await readMarkers();
  } catch (error) {
    log(`Data steps: the step markers could not be read (${why(error)}), so nothing was run`);
    return { unreadable: true };
  }
  const todo = steps.filter((step) => !isDone(step, markers));
  const result = { done: steps.filter((step) => isDone(step, markers)).map((step) => step.id), ran: [], failed: [], waiting: [] };
  if (!todo.length) {
    log(`Data steps: nothing to do, all ${steps.length} steps are done`);
    return result;
  }
  log(`Data steps: ${todo.length} to run (${todo.map((step) => step.id).join(', ')}), ${result.done.length} already done`);
  const unmet = (step) => (step.needs || []).filter((id) => !isDone(steps.find((other) => other.id === id), markers));
  for (const step of todo) {
    if (isDone(step, markers)) {
      result.done.push(step.id);
      log(`Data step ${step.id}: done by ${step.repeats}`);
      continue;
    }
    const missing = unmet(step);
    if (missing.length) {
      result.waiting.push(step.id);
      log(`Data step ${step.id}: not run, it needs ${missing.join(', ')}`);
      continue;
    }
    log(`Data step ${step.id}: started`);
    const started = Date.now();
    const code = await run(step);
    // Steps that repeat this one and were only waiting for it: this run was theirs too.
    const same = code === 0 ? steps.filter((other) => other.repeats === step.id && !isDone(other, markers) && !unmet(other).length) : [];
    try {
      if (code === 0 && !step.markers) await mark(step);
      for (const other of same) await mark(other);
      markers = await readMarkers();
    } catch (error) {
      result.failed.push(step.id);
      log(`Data step ${step.id}: its marker could not be written or read (${why(error)}); the remaining steps are left for the next start`);
      break;
    }
    if (code === 0 && isDone(step, markers)) {
      result.ran.push(step.id);
      log(`Data step ${step.id}: done in ${Math.round((Date.now() - started) / 1000)}s`);
    } else {
      result.failed.push(step.id);
      log(`Data step ${step.id}: FAILED (${code === 0 ? 'it ended without its marker' : `exit ${code}`}). Not marked; the next start tries again`);
    }
  }
  log(`Data steps: ${result.ran.length} ran, ${result.failed.length} failed, ${result.waiting.length} waiting`);
  // What admins read at GET /settings/data-steps. Only written when something was to run.
  await record(result).catch((error) => log(`Data steps: the result could not be saved (${why(error)})`));
  return result;
}

if (require.main === module) runDataSteps();

module.exports = { STEPS, LAST_RUN, isDone, runDataSteps };
