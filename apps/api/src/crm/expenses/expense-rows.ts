import { Prisma } from '@prisma/client';
import type { ExpenseListQueryDto } from './dto/expense.dto';

/** ?person= for an expense that names nobody. */
const NO_PERSON = 'none';

/**
 * Every expense that is not archived, with what the list shows, filters and sorts by:
 *  - the person is the employee on it, else the employee of the login it belongs to, else the name on it;
 *  - a client row (EXP-H-…) has its category in `notes`: the client's form has one picklist, "reason for expense";
 *  - its receipt pictures are only on the card statement form it came from.
 */
const ROWS = Prisma.sql`
  SELECT e.id, e.code, e.amount, e.notes, e."customerId", e."workOrderId",
    to_char(e."expenseDate", 'YYYY-MM-DD') AS day,
    NULLIF(trim(e.merchant), '') AS vendor,
    -- A card's last 4 digits are for admins: not searchable.
    regexp_replace(COALESCE(e."paymentMethod", ''), '[^[:alnum:]]*[0-9]{4}$', '') AS paid,
    COALESCE(p.id, NULLIF(upper(trim(e."repName")), ''), e."repId", ${NO_PERSON}) AS person,
    COALESCE(NULLIF(trim(p."displayName"), ''), NULLIF(trim(concat_ws(' ', p."firstName", p."lastName")), ''),
      NULLIF(trim(e."repName"), ''), NULLIF(trim(concat_ws(' ', u."firstName", u."lastName")), ''), 'No name') AS "personName",
    NULLIF(trim(CASE WHEN e.code LIKE 'EXP-H-%' THEN COALESCE(NULLIF(trim(e.category), ''), e.notes) ELSE e.category END), '') AS category,
    CASE WHEN e.code LIKE 'EXP-H-%' THEN 'client' WHEN e.status = 'DRAFT' THEN 'draft' WHEN e.status = 'NEEDS_REVIEW' THEN 'returned'
      WHEN e.status = 'APPROVED' THEN 'approved' ELSE 'waiting' END AS state,
    CASE WHEN trim(COALESCE(e."receiptUrl", '')) <> '' THEN 'yes' WHEN e.code LIKE 'EXP-H-%' THEN 'statement' ELSE 'no' END AS receipt,
    c.name AS "customerName", w.code AS "jobCode", l.name AS "siteName"
  FROM "Expense" e
  LEFT JOIN "Employee" p ON p.id = COALESCE(e."employeeId", (SELECT x.id FROM "Employee" x WHERE x."userId" = e."repId"))
  LEFT JOIN "User" u ON u.id = e."repId"
  LEFT JOIN "Customer" c ON c.id = e."customerId"
  LEFT JOIN "WorkOrder" w ON w.id = e."workOrderId"
  LEFT JOIN "Location" l ON l.id = e."locationId"
  WHERE e."archivedAt" IS NULL`;

export type ExpenseFacet = 'person' | 'category' | 'state' | 'receipt';
type Days = { from: string; to: string } | null;

/** The rows a request asks for. `skip`: leave out that one filter, to count its choices. */
export function filteredRows(query: ExpenseListQueryDto, days: Days, skip?: ExpenseFacet) {
  const and: Prisma.Sql[] = [Prisma.sql`true`];
  if (days) and.push(Prisma.sql`day BETWEEN ${days.from} AND ${days.to}`);
  if (query.person && skip !== 'person') and.push(Prisma.sql`person = ${query.person}`);
  if (query.category && skip !== 'category') and.push(Prisma.sql`lower(category) = lower(${query.category})`);
  if (query.status && skip !== 'state')
    and.push(query.status === 'open' ? Prisma.sql`state IN ('waiting', 'returned', 'draft')` : Prisma.sql`state = ${query.status}`);
  if (query.receipt && skip !== 'receipt') and.push(Prisma.sql`receipt = ${query.receipt}`);
  if (query.customer) and.push(Prisma.sql`"customerId" = ${query.customer}`);
  if (query.job) and.push(Prisma.sql`"workOrderId" = ${query.job}`);
  const q = query.q?.trim();
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
    const fields = ['code', 'vendor', 'category', 'notes', 'paid', '"personName"', '"customerName"', '"jobCode"', '"siteName"'];
    and.push(Prisma.sql`(${Prisma.join(fields.map((field) => Prisma.sql`${Prisma.raw(field)} ILIKE ${like}`), ' OR ')})`);
  }
  return Prisma.sql`(SELECT * FROM (${ROWS}) r WHERE ${Prisma.join(and, ' AND ')})`;
}

const SORT: Record<string, string> = { date: 'day', vendor: 'lower(vendor)', person: 'lower("personName")', category: 'lower(category)', amount: 'amount' };

/** Blank values last; then the newest day; then the id, so pages never repeat or skip a row. */
export function sortedBy(sort?: string, direction?: 'asc' | 'desc') {
  const by = SORT[sort ?? 'date'] ?? SORT.date;
  return Prisma.raw(`${by} ${direction === 'asc' ? 'ASC' : 'DESC'} NULLS LAST, day DESC, id`);
}

/** Days with expenses, and the last day of one made in the app. */
export const DAY_COUNTS = Prisma.sql`
  SELECT day, count(*)::int AS n, bool_or(state <> 'client') AS app FROM (${ROWS}) r GROUP BY day`;
