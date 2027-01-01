import { Prisma } from '@prisma/client';
import { YARD_TZ } from '../../common/utils/yard-time.util';

type Db = {
  $queryRaw<T>(query: Prisma.Sql): Promise<T>;
};

/** The yard day of a stored time, "YYYY-MM-DD": the SQL form of yardYmd (date-only values keep their UTC day). */
export const yardDaySql = (at: Prisma.Sql) =>
  Prisma.sql`(CASE WHEN ${at}::time = '00:00' THEN ${at} ELSE ${at} AT TIME ZONE 'UTC' AT TIME ZONE ${YARD_TZ} END)::date::text`;

/**
 * What each sales ticket row came to, the same figures as jobCharges on the work order page (work-order-detail.ts):
 * the client's invoiced total plus the job's other documents (cash sale, field ticket, PO request), or an app ticket's
 * value with the office's own lines once approved. `total` is what the row comes to whatever its status.
 * Test jobs are left out unless `tests`; ticket-only rows stay, that money is real.
 */
export const ticketAmounts = (where: Prisma.Sql, tests = false) => Prisma.sql`
  SELECT t.id, t."workOrderId", t."customerId", COALESCE(w."serviceDate", t."createdAt") AS at,
    extract(year FROM COALESCE(w."serviceDate", t."createdAt"))::int AS year,
    CASE WHEN client THEN COALESCE(t."invoicedTotal", t.amount - other)
         WHEN t.status IN ('APPROVED', 'ADJUSTED') THEN COALESCE(t."adjustedValue", t."submittedValue") END AS invoiced,
    CASE WHEN client THEN other ELSE 0 END AS other,
    CASE WHEN NOT client AND t.status NOT IN ('APPROVED', 'ADJUSTED', 'CANCELLED')
         THEN COALESCE(t."adjustedValue", t."submittedValue") END AS waiting,
    CASE WHEN client THEN COALESCE(t."invoicedTotal", t.amount - other, t."submittedValue" - other) + other
         ELSE COALESCE(t."adjustedValue", t."submittedValue") END AS total
  FROM "SalesTicket" t
  LEFT JOIN "WorkOrder" w ON w.id = t."workOrderId"
  LEFT JOIN "HandoffRecord" h ON t."formName" IS DISTINCT FROM 'SALES TICKET'
    AND h.dataset = 'work_order' AND h."recordKey" = w."submissionNumber"
  CROSS JOIN LATERAL (SELECT t."submissionNumber" IS NOT NULL AND w."submissionNumber" IS NOT NULL AS client,
    COALESCE((h.payload->>'other_revenue_amount')::numeric, 0) AS other) x
  WHERE t."archivedAt" IS NULL AND ${tests ? Prisma.sql`true` : Prisma.sql`COALESCE(w."isTest", false) = false`} AND ${where}`;

/**
 * What each sales ticket comes to, by its id: the one figure for every list, export and page that shows a ticket's amount.
 * Office lines count, whatever the ticket's status. No `ids`: every ticket.
 */
export async function ticketTotals(db: Db, ids?: string[]) {
  if (ids && !ids.length) return new Map<string, number>();
  const rows = await db.$queryRaw<Array<{ id: string; total: number }>>(Prisma.sql`
    SELECT id, total::float8 AS total FROM (${ticketAmounts(ids ? Prisma.sql`t.id = ANY(${ids})` : Prisma.sql`true`, true)}) a`);
  return new Map(rows.map((row) => [row.id, row.total]));
}

export type BilledYear = {
  year: number;
  jobs: number;
  /** On sales tickets. */
  invoiced: number;
  /** On cash sales, field tickets and PO requests. */
  other: number;
  billed: number;
  /** On app tickets the office has not approved yet. */
  waiting: number;
};

/** A customer's billed totals by job year, newest first. */
export async function billedByYear(
  db: Db,
  customerId: string,
): Promise<BilledYear[]> {
  return db.$queryRaw<BilledYear[]>(Prisma.sql`
    SELECT year, count(DISTINCT COALESCE("workOrderId", id))::int AS jobs,
      COALESCE(sum(invoiced), 0)::float8 AS invoiced, COALESCE(sum(other), 0)::float8 AS other,
      (COALESCE(sum(invoiced), 0) + COALESCE(sum(other), 0))::float8 AS billed, COALESCE(sum(waiting), 0)::float8 AS waiting
    FROM (${ticketAmounts(Prisma.sql`t."customerId" = ${customerId}`)}) a
    GROUP BY year ORDER BY year DESC`);
}

/** Billed total per work order id; a job that was not billed is not in the map. */
export async function billedByJob(db: Db, workOrderIds: string[]) {
  if (!workOrderIds.length) return new Map<string, number>();
  const rows = await db.$queryRaw<
    Array<{ id: string; billed: number | null }>
  >(Prisma.sql`
    SELECT "workOrderId" AS id, sum(COALESCE(invoiced, 0) + other)::float8 AS billed
    FROM (${ticketAmounts(Prisma.sql`t."workOrderId" = ANY(${workOrderIds})`)}) a
    WHERE invoiced IS NOT NULL OR other <> 0 GROUP BY 1`);
  return new Map(
    rows.flatMap((r) => (r.billed == null ? [] : [[r.id, r.billed] as const])),
  );
}

export type BilledDay = { customerId: string; day: string; billed: number };

/** Every customer's billed total per day of work, in `days` only when given. A day whose jobs were not billed is not in the list. */
export function billedByDay(db: Db, days?: { from: string; to: string }) {
  return db.$queryRaw<BilledDay[]>(Prisma.sql`
    SELECT "customerId", ${yardDaySql(Prisma.sql`at`)} AS day, sum(COALESCE(invoiced, 0) + other)::float8 AS billed
    FROM (${ticketAmounts(Prisma.sql`true`)}) a
    WHERE (invoiced IS NOT NULL OR other <> 0) AND ${days ? onDays(days) : Prisma.sql`true`} GROUP BY 1, 2`);
}

/** A sales ticket row can carry a sales ticket, another document (cash sale, field ticket, PO request), or both. */
export type BilledKind = 'ticket' | 'other';
const isKind = {
  ticket: Prisma.sql`COALESCE(invoiced, 0) <> 0`,
  other: Prisma.sql`other <> 0`,
};
const onDays = ({ from, to }: { from: string; to: string }) =>
  Prisma.sql`${yardDaySql(Prisma.sql`at`)} BETWEEN ${from} AND ${to}`;

export type BilledSplit = Record<BilledKind, { amount: number; rows: number }>;

/** The billed total of these days of work (billedByDay) by kind of document, with how many rows make it up. */
export async function billedByKind(db: Db, days: { from: string; to: string }): Promise<BilledSplit> {
  const [row] = await db.$queryRaw<Array<{ ticket: number; tickets: number; other: number; others: number }>>(Prisma.sql`
    SELECT COALESCE(sum(invoiced), 0)::float8 AS ticket, count(*) FILTER (WHERE ${isKind.ticket})::int AS tickets,
      COALESCE(sum(other), 0)::float8 AS other, count(*) FILTER (WHERE ${isKind.other})::int AS others
    FROM (${ticketAmounts(Prisma.sql`true`)}) a WHERE ${onDays(days)}`);
  return {
    ticket: { amount: row?.ticket ?? 0, rows: row?.tickets ?? 0 },
    other: { amount: row?.other ?? 0, rows: row?.others ?? 0 },
  };
}

/** The sales ticket rows behind a figure of billedByKind; `any`: behind both together. */
export async function billedRowIds(db: Db, days: { from: string; to: string }, kind: BilledKind | 'any') {
  const rows = await db.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT id FROM (${ticketAmounts(Prisma.sql`true`)}) a WHERE ${onDays(days)} AND ${kind === 'any' ? Prisma.sql`(${isKind.ticket} OR ${isKind.other})` : isKind[kind]}`);
  return rows.map((row) => row.id);
}

/** The client's own invoiced total per sales ticket number (supplement R3). */
export async function invoicedTotals(db: Db, ticketNumbers: string[]) {
  if (!ticketNumbers.length) return new Map<string, number>();
  const rows = await db.$queryRaw<
    Array<{ ticket: string; total: number | null }>
  >(Prisma.sql`
    SELECT payload->>'sales_ticket' AS ticket, (payload->>'invoiced_total_derived')::float8 AS total FROM "HandoffRecord"
    WHERE dataset = 'supp_sales_ticket_derived' AND payload->>'sales_ticket' = ANY(${ticketNumbers})`);
  return new Map(
    rows.flatMap((r) =>
      r.total == null ? [] : [[r.ticket, r.total] as const],
    ),
  );
}
