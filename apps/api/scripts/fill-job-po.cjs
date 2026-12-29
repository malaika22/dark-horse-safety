/**
 * Data step "job-po" (P4-S4): the customer PO of each client work order, from the client's own work order form
 * (HandoffRecord supp_work_order_extras): "IS THERE A PO, AFE OR COST CODE REQUIRED?" and "PO / AFE / COST CODE".
 *
 *  - WorkOrder.poRequired: true for YES, false for NO, left empty when the form has no answer.
 *  - WorkOrder.poNumber: what the client typed. A "." or "N/A" typed to get past the question is not a number and
 *    is left out (counted); the client's raw answer stays in HandoffRecord.
 * Both columns were empty on every client row; nothing the client gave is changed, and only empty values are
 * filled, 500 jobs at a time, so a second run changes nothing. updatedAt is not touched.
 * A job that says YES with no number stays like that: the screens show it as information, never as work to do.
 * `run(prisma)` returns counts.
 *
 *   node scripts/fill-job-po.cjs
 */
const { runStep, BATCH } = require('./data-step.cjs');

/** The same test as pickTicketPo (src/operations/common/ticket-hours.ts). */
const PLACEHOLDER = /^(\.+|-+|n\/?a|none)$/i;

/** The form rows of one job ([{ po, required }], in record key order) -> { required, number, placeholder }. */
function poFacts(rows) {
  const answers = rows.map((row) => String(row.required ?? '').trim().toUpperCase());
  const typed = rows.map((row) => String(row.po ?? '').replace(/\s*\r?\n\s*/g, ' · ').trim()).filter(Boolean);
  const number = typed.find((value) => !PLACEHOLDER.test(value)) ?? null;
  return {
    required: answers.includes('YES') ? true : answers.includes('NO') ? false : null,
    number,
    placeholder: !number && typed.length > 0,
  };
}

async function run(prisma) {
  const counts = {
    clientJobs: 0, withForm: 0, poRequired: 0, poNotRequired: 0, noAnswer: 0, numbers: 0, requiredWithoutNumber: 0,
    placeholdersLeftOut: 0, filledNow: 0,
  };
  for (let after = ''; ; ) {
    const jobs = await prisma.$queryRawUnsafe(
      `SELECT id, "submissionNumber" AS sn FROM "WorkOrder"
       WHERE "recordKind" IS NOT NULL AND "submissionNumber" IS NOT NULL AND id > $1 ORDER BY id LIMIT ${BATCH}`,
      after,
    );
    if (!jobs.length) break;
    after = jobs[jobs.length - 1].id;
    counts.clientJobs += jobs.length;
    const rows = await prisma.$queryRawUnsafe(
      `SELECT payload->>'submission_number' AS sn, payload->'fields'->>'PO / AFE / COST CODE' AS po,
              payload->'fields'->>'IS THERE A PO, AFE OR COST CODE REQUIRED?' AS required
       FROM "HandoffRecord"
       WHERE dataset = 'supp_work_order_extras' AND payload->>'submission_number' = ANY($1::text[])
       ORDER BY "recordKey"`,
      jobs.map((job) => job.sn),
    );
    const bySn = new Map();
    for (const row of rows) bySn.set(row.sn, [...(bySn.get(row.sn) ?? []), row]);
    const facts = [];
    for (const job of jobs) {
      const form = bySn.get(job.sn);
      if (!form) continue;
      counts.withForm += 1;
      const { required, number, placeholder } = poFacts(form);
      if (required === true) counts.poRequired += 1;
      else if (required === false) counts.poNotRequired += 1;
      else counts.noAnswer += 1;
      if (number) counts.numbers += 1;
      if (required === true && !number) counts.requiredWithoutNumber += 1;
      if (placeholder) counts.placeholdersLeftOut += 1;
      if (required !== null || number) facts.push({ id: job.id, required, number });
    }
    if (facts.length) {
      counts.filledNow += await prisma.$executeRawUnsafe(
        `UPDATE "WorkOrder" w
         SET "poRequired" = COALESCE(w."poRequired", v.required), "poNumber" = COALESCE(w."poNumber", v.number)
         FROM jsonb_to_recordset($1::jsonb) AS v(id text, required boolean, number text)
         WHERE w.id = v.id AND w."recordKind" IS NOT NULL
           AND ((w."poRequired" IS NULL AND v.required IS NOT NULL) OR (w."poNumber" IS NULL AND v.number IS NOT NULL))`,
        JSON.stringify(facts),
      );
    }
  }
  // Jobs made in the app whose PO request was kept as "[PO_...]" tags in Notes: their number is in poNumber already;
  // "requested" and "received" are not carried over.
  const [{ n }] = await prisma.$queryRawUnsafe(`SELECT count(*)::int AS n FROM "WorkOrder" WHERE "recordKind" IS NULL AND notes LIKE '%[PO_STATUS]%'`);
  counts.appJobsWithOldPoTags = n;
  return counts;
}

if (require.main === module) runStep('job-po', run);

module.exports = { run, poFacts };
