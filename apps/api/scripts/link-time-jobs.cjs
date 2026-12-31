/**
 * Data step "time-jobs" (P6-S8): each time entry gets a link to its job, beside the code that was typed.
 *
 *  - TimeEntry.workOrderId is filled only where workOrderCode is exactly one job's code (WorkOrder.code is unique, so
 *    a code never names two jobs). No trimming, no other spelling, never by customer or date: a code that names no
 *    job, and an entry without a code, stay empty and are counted.
 *  - Only empty links are filled, 500 entries at a time, so a second run changes nothing. The row's other columns,
 *    updatedAt included, are not touched; workOrderCode stays what the client or the phone wrote.
 *  - App-made entries without a ticket get the one their technician filed for the job, else the job's only one
 *    (the rule of src/hr/time-entries/job-time.ts).
 *    The client's rows keep the ticket the client gave them, or none.
 * `run(prisma)` returns counts.
 *
 *   node scripts/link-time-jobs.cjs
 */
const { runStep, BATCH } = require('./data-step.cjs');

async function run(prisma) {
  const counts = { entries: 0, linked: 0, linkedNow: 0, codeNamesNoJob: 0, noCode: 0, ticketsTiedNow: 0 };
  for (let after = ''; ; ) {
    const rows = await prisma.$queryRawUnsafe(
      `SELECT t.id, t."workOrderId" IS NOT NULL AS linked, COALESCE(t."workOrderCode", '') <> '' AS coded, w.id IS NOT NULL AS found
       FROM "TimeEntry" t LEFT JOIN "WorkOrder" w ON w.code = t."workOrderCode"
       WHERE t.id > $1 ORDER BY t.id LIMIT ${BATCH}`,
      after,
    );
    if (!rows.length) break;
    after = rows[rows.length - 1].id;
    counts.entries += rows.length;
    const todo = [];
    for (const row of rows) {
      if (row.linked) counts.linked += 1;
      else if (row.found) todo.push(row.id);
      else if (row.coded) counts.codeNamesNoJob += 1;
      else counts.noCode += 1;
    }
    if (todo.length) {
      // The match is made again in the write, so an entry or job changed since the read is not linked wrongly.
      const written = await prisma.$executeRawUnsafe(
        `UPDATE "TimeEntry" t SET "workOrderId" = w.id FROM "WorkOrder" w
         WHERE t.id = ANY($1::text[]) AND t."workOrderId" IS NULL AND w.code = t."workOrderCode"`,
        todo,
      );
      counts.linkedNow += written;
      counts.linked += written;
    }
  }
  // shortcut: one statement, not batched: only app-made entries (a few, never the client's 3,013); batch it when the app holds thousands.
  counts.ticketsTiedNow = await prisma.$executeRawUnsafe(
    `UPDATE "TimeEntry" t SET "salesTicketId" = s.id
     FROM (SELECT e.id AS entry,
             CASE WHEN count(*) FILTER (WHERE k."employeeId" = e."employeeId") = 1 THEN min(k.id) FILTER (WHERE k."employeeId" = e."employeeId")
               WHEN count(*) = 1 THEN min(k.id) END AS id
           FROM "TimeEntry" e JOIN "SalesTicket" k ON k."workOrderId" = e."workOrderId"
           WHERE k."archivedAt" IS NULL AND k.status <> 'CANCELLED'
             AND e."salesTicketId" IS NULL AND e."importKey" IS NULL AND e.source <> 'IMPORTED'
           GROUP BY e.id) s
     WHERE t.id = s.entry AND s.id IS NOT NULL AND t."salesTicketId" IS NULL`,
  );
  return counts;
}

if (require.main === module) runStep('time-jobs', run);

module.exports = { run };
