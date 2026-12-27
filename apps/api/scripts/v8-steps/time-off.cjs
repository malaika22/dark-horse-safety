/**
 * Time off requests as the client's forms say (seeds/dhs_timeoff_seed.json), for rows the loaders made:
 *  - status: "NO_APPROVAL_FIELD" and "NOT_SIGNED" are not approvals (the old check matched "APPROV" inside
 *    "NO_APPROVAL_FIELD"), so those forms are PENDING; a status decided in the app (decidedAt set) is left alone;
 *  - end date: forms with only a return date end the day before it, or on it when the form's day count needs that
 *    day (never before the start);
 *  - FUNERAL is bereavement;
 *  - the form's part-day text, return date, submission no., type and approval text, qa flags and comments are kept
 *    (comments only: the type text no longer stands in for a reason);
 *  - requestedAt is the form's request date, so "Requested Date" sorts by it.
 * Main rows (adminNote 'HANDOFF') pair with seed rows by employee, start and request date; name-gap rows
 * (adminNote 'HANDOFF-GAP|name|start|id') by name and start. Updates only differing values, so a second run changes 0.
 * Deletes nothing. `formFields(row)` is also what the loaders write. `run(prisma)` returns counts.
 */
const fs = require('fs');
const path = require('path');

const SEEDS = [process.env.DHS_HANDOFF_DIR, path.join(__dirname, '..', '..', 'data', 'handoff')]
  .filter(Boolean)
  .map((dir) => path.join(dir, 'seeds'))
  .find((dir) => fs.existsSync(path.join(dir, 'dhs_timeoff_seed.json')));

function day(value) {
  const ymd = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || ''));
  return ymd ? new Date(Date.UTC(+ymd[1], +ymd[2] - 1, +ymd[3])) : null;
}

const iso = (d) => d.toISOString().slice(0, 10);

function offType(value) {
  const text = String(value || '').toUpperCase();
  if (text.includes('SICK')) return 'SICK';
  if (text.includes('BEREAV') || text.includes('FUNERAL')) return 'BEREAVEMENT';
  if (text.includes('HOLIDAY')) return 'HOLIDAY';
  if (text.includes('UNPAID')) return 'UNPAID';
  return 'PTO';
}

function offStatus(value) {
  const text = String(value || '').toUpperCase();
  // "NO_APPROVAL_FIELD" contains "APPROV"; "NOT_SIGNED" has no approval either.
  if (text.includes('NO_APPROVAL') || text.includes('NOT_SIGNED')) return 'PENDING';
  if (text.includes('APPROV')) return 'APPROVED';
  if (text.includes('DENY') || text.includes('REJECT')) return 'DENIED';
  return 'PENDING';
}

/** What the old loaders wrote, to tell an untouched import from an app decision. */
function oldOffStatus(value) {
  const text = String(value || '').toUpperCase();
  if (text.includes('APPROV')) return 'APPROVED';
  if (text.includes('DENY') || text.includes('REJECT')) return 'DENIED';
  return 'PENDING';
}

/** The TimeOffRequest fields a client form gives (besides employee, start, day count and the import marker). */
function formFields(row) {
  const start = day(row.start_date);
  const back = day(row.return_date);
  let endDate = day(row.end_date) || start;
  if (!row.end_date && back && start) {
    // The day before the return date; the return day itself when the form counts it (e.g. return = start + 1, 2 days).
    const DAY = 86400000;
    const byDays = Math.min(start.getTime() + (Math.max(1, Number(row.days) || 1) - 1) * DAY, back.getTime());
    endDate = new Date(Math.max(start.getTime(), back.getTime() - DAY, byDays));
  }
  const flags = [...(Array.isArray(row.qa_flags) ? row.qa_flags : []), ...(row.review_required ? ['review_required'] : [])];
  return {
    type: offType(row.time_off_type),
    status: offStatus(row.status),
    endDate,
    endLabel: row.end_date ? String(row.end_date) : endDate ? iso(endDate) : '',
    returnDate: back,
    durationMode: row.all_day === false ? 'PARTIAL' : 'ALL_DAY',
    partDayDetail: row.part_day_detail ? String(row.part_day_detail) : null,
    submissionNumber: row.submission_number != null && row.submission_number !== '' ? String(row.submission_number) : null,
    formType: row.time_off_type ? String(row.time_off_type) : null,
    formStatus: row.status ? String(row.status) : null,
    formFlags: flags.length ? flags : null,
    reason: row.comments ? String(row.comments) : null,
    requestedAt: day(row.request_date) || start,
  };
}

const same = (a, b) => {
  if (a instanceof Date || b instanceof Date) return (a ? a.getTime() : null) === (b ? b.getTime() : null);
  if (Array.isArray(a) || Array.isArray(b)) return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  return (a ?? null) === (b ?? null);
};

async function run(prisma) {
  if (!SEEDS) return { skipped: 'no dhs_timeoff_seed.json' };
  const seed = JSON.parse(fs.readFileSync(path.join(SEEDS, 'dhs_timeoff_seed.json'), 'utf8'));
  const names = JSON.parse(fs.readFileSync(path.join(SEEDS, 'dhs_person_name_map.json'), 'utf8'));
  const [enc] = await prisma.$queryRaw`SHOW server_encoding`;
  const latin1 = !/UTF8/i.test(String(enc.server_encoding));
  const storable = (v) => (typeof v === 'string' && latin1 ? v.replace(/[^\u0000-\u00FF]/g, '') : v);

  // Same employee resolution as load-handoff.cjs.
  const nameMap = new Map();
  for (const row of names.names || []) {
    if (row.raw_name && row.employee_key) nameMap.set(String(row.raw_name).toLowerCase(), row.employee_key);
  }
  const employeeIds = new Map();
  for (const e of await prisma.employee.findMany({ where: { code: { startsWith: 'PAY-' } }, select: { id: true, displayName: true } })) {
    if (e.displayName) employeeIds.set(e.displayName, e.id);
  }

  const mainSeed = new Map();
  const gapSeed = new Map();
  for (const row of seed) {
    const raw = String(row.employee_name || '');
    const employeeId = employeeIds.get(nameMap.get(raw.toLowerCase()) || raw);
    if (employeeId) {
      const key = `${employeeId}|${row.start_date || ''}|${row.request_date || row.start_date || ''}`;
      if (!mainSeed.has(key)) mainSeed.set(key, []);
      mainSeed.get(key).push(row);
    }
    // load-handoff-links.cjs resolves names its own way, so any row may be a gap row.
    gapSeed.set(`HANDOFF-GAP|${row.submission_number || raw.trim()}|${row.start_date}|`, row);
  }
  for (const list of mainSeed.values()) list.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

  const rows = await prisma.timeOffRequest.findMany({
    where: { OR: [{ adminNote: 'HANDOFF' }, { adminNote: { startsWith: 'HANDOFF-GAP|' } }] },
    orderBy: { id: 'asc' },
  });
  const counts = { rows: rows.length, unmatched: 0, updated: 0, statusToPending: 0, endFromReturn: 0, bereavement: 0, partDay: 0 };
  const taken = new Map();
  for (const r of rows) {
    let form;
    if (r.adminNote === 'HANDOFF') {
      const key = `${r.employeeId}|${r.startLabel}|${r.requestedLabel}`;
      const i = taken.get(key) ?? 0;
      taken.set(key, i + 1);
      form = mainSeed.get(key)?.[i];
    } else {
      form = gapSeed.get(r.adminNote.slice(0, r.adminNote.lastIndexOf('|') + 1));
    }
    if (!form) {
      counts.unmatched += 1;
      continue;
    }
    const want = formFields(form);
    // A decision made in the app wins; otherwise replace what the old status mapping wrote.
    if (r.decidedAt || ![oldOffStatus(form.status), want.status].includes(r.status)) want.status = r.status;
    const data = {};
    for (const [k, v] of Object.entries(want)) if (!same(r[k], storable(v))) data[k] = storable(v);
    if (!Object.keys(data).length) continue;
    if (data.status === 'PENDING') counts.statusToPending += 1;
    if (data.endDate && !form.end_date) counts.endFromReturn += 1;
    if (data.type === 'BEREAVEMENT') counts.bereavement += 1;
    if (data.durationMode === 'PARTIAL') counts.partDay += 1;
    await prisma.timeOffRequest.update({ where: { id: r.id }, data });
    counts.updated += 1;
  }
  return counts;
}

module.exports = { run, formFields, offType, offStatus };
