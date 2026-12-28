/**
 * Work order dates from the client's files.
 *  - serviceDate: the day written in the client's job_date (else wo_date). A load on a machine east of UTC stored
 *    some of them a day early (day() read "2024-09-25T08:00:00" in the machine's zone); live, loaded in UTC, is right.
 *  - the loaders' dispatch rows (acceptedAt = scheduledDate, as load-handoff*.cjs write them) on those jobs: same day.
 *  - serviceEndDate: the client's ESTIMATED END DATE (supp_work_order_extras, M/D/YYYY or M/D/YY) when it is after
 *    the job day, so multi-day jobs show their range. An end before the job day is left out (counted).
 * Matched by the work order's GoCanvas submission number. Only values that differ are written, so a second run
 * changes 0. Nothing is deleted or set to null. `run(prisma)` returns counts.
 */
const CLIENT_DAY = `
  SELECT payload->>'submission_number' AS sn,
         substring(COALESCE(NULLIF(payload->>'job_date', ''), payload->>'wo_date') FROM '^\\d{4}-\\d{2}-\\d{2}')::date AS day
  FROM "HandoffRecord" WHERE dataset = 'work_order'`;

/** "02/03/2023", "1/8/25" -> "2023-02-03" / "2025-01-08"; null when it is not a real date. */
function endYmd(raw) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(String(raw ?? '').trim());
  if (!m) return null;
  const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  const d = new Date(Date.UTC(y, Number(m[1]) - 1, Number(m[2])));
  return d.getUTCMonth() === Number(m[1]) - 1 && d.getUTCDate() === Number(m[2]) ? d.toISOString().slice(0, 10) : null;
}

async function run(prisma) {
  const counts = {};
  counts.serviceDatesFixed = await prisma.$executeRawUnsafe(`
    UPDATE "WorkOrder" w SET "serviceDate" = h.day::timestamp, "updatedAt" = now()
    FROM (${CLIENT_DAY}) h
    WHERE h.sn = w."submissionNumber" AND h.day IS NOT NULL AND w."serviceDate" IS DISTINCT FROM h.day::timestamp`);
  counts.dispatchDatesFixed = await prisma.$executeRawUnsafe(`
    UPDATE "DispatchAssignment" d SET "scheduledDate" = w."serviceDate"::date, "acceptedAt" = w."serviceDate", "updatedAt" = now()
    FROM "WorkOrder" w
    WHERE w.id = d."workOrderId" AND w."submissionNumber" IS NOT NULL AND w."serviceDate" IS NOT NULL
      AND d."acceptedAt" = d."scheduledDate"::timestamp AND d."scheduledDate" <> w."serviceDate"::date`);

  const rows = await prisma.$queryRawUnsafe(`
    SELECT w.id, h.day::text AS start, x.payload->'fields'->>'ESTIMATED END DATE' AS raw,
           to_char(w."serviceEndDate", 'YYYY-MM-DD') AS stored
    FROM "HandoffRecord" x
    JOIN "WorkOrder" w ON w."submissionNumber" = x.payload->>'submission_number'
    JOIN (${CLIENT_DAY}) h ON h.sn = w."submissionNumber"
    WHERE x.dataset = 'supp_work_order_extras' AND COALESCE(x.payload->'fields'->>'ESTIMATED END DATE', '') <> ''`);
  const updates = [];
  Object.assign(counts, { endDatesInClient: rows.length, endDatesUnreadable: 0, endBeforeOrOnJobDay: 0, multiDayJobs: 0 });
  for (const row of rows) {
    const end = endYmd(row.raw);
    if (!end) counts.endDatesUnreadable += 1;
    else if (!row.start || end <= row.start) counts.endBeforeOrOnJobDay += 1;
    else {
      counts.multiDayJobs += 1;
      if (row.stored !== end) updates.push({ id: row.id, end });
    }
  }
  counts.serviceEndDatesSet = 0;
  for (let i = 0; i < updates.length; i += 500) {
    const chunk = updates.slice(i, i + 500);
    counts.serviceEndDatesSet += await prisma.$executeRawUnsafe(
      `UPDATE "WorkOrder" w SET "serviceEndDate" = v.d::timestamp, "updatedAt" = now()
       FROM unnest($1::text[], $2::text[]) AS v(id, d) WHERE w.id = v.id`,
      chunk.map((r) => r.id),
      chunk.map((r) => r.end),
    );
  }
  return counts;
}

module.exports = { run, endYmd };
