import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';

type TicketPageArgs = Omit<Prisma.SalesTicketFindManyArgs, 'take' | 'skip' | 'cursor' | 'orderBy'>;

/**
 * Every matching sales ticket, read 1,000 at a time. One query for all ~7.6k tickets made Prisma's engine hold
 * ~300 MB at once, which crashed the 512 MB Render instance; pages keep it near 40 MB. Order is by id: sort after.
 * `args` must return `id` (an `include`, or a `select` with id: true).
 */
export async function findAllTickets<A extends TicketPageArgs>(
  prisma: PrismaService,
  args: A,
  pageSize = 1000,
): Promise<Prisma.SalesTicketGetPayload<A>[]> {
  const out: Prisma.SalesTicketGetPayload<A>[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = (await prisma.salesTicket.findMany({
      ...(args as Prisma.SalesTicketFindManyArgs),
      orderBy: { id: 'asc' },
      take: pageSize,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
    })) as unknown as Prisma.SalesTicketGetPayload<A>[];
    out.push(...page);
    if (page.length < pageSize) return out;
    cursor = (page[page.length - 1] as unknown as { id: string }).id;
  }
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Worked hours per sales ticket: the sum of its linked time entries (TimeEntry.salesTicketId). Tickets with none are absent. */
export async function linkedTicketHours(
  prisma: PrismaService,
  ticketIds?: string[],
): Promise<Map<string, number>> {
  const rows = await prisma.timeEntry.groupBy({
    by: ['salesTicketId'],
    where: {
      archivedAt: null,
      // a client row that repeats another entry is kept but counted once
      duplicateOfId: null,
      salesTicketId: ticketIds ? { in: ticketIds } : { not: null },
    },
    _sum: { hours: true },
  });
  const out = new Map<string, number>();
  for (const r of rows) {
    if (r.salesTicketId) out.set(r.salesTicketId, round1(Number(r._sum.hours ?? 0)));
  }
  return out;
}

export const EXCEPTION_STATUSES = ['UNDER_BILLED', 'OVER_BILLED', 'MISSING_TIME', 'NOT_BILL'];

/** A stored reconciliation wins; otherwise worked vs billed when both are known, else NOT_RECONCILED. */
export function reconcileTicket(
  stored: string | null | undefined,
  worked: number | null,
  billed: number | null,
): string {
  if (stored?.trim()) return stored.trim().toUpperCase();
  if (worked == null || billed == null) return 'NOT_RECONCILED';
  const delta = round1(billed - worked);
  return delta === 0 ? 'MATCHED' : delta > 0 ? 'OVER_BILLED' : 'UNDER_BILLED';
}

/** Billed minus worked, or null when either side is unknown. */
export function ticketDelta(
  storedDelta: number | null,
  worked: number | null,
  billed: number | null,
): number | null {
  if (storedDelta != null) return round1(storedDelta);
  return worked == null || billed == null ? null : round1(billed - worked);
}

/** The PO answer on a ticket's sales ticket forms: the first real PO, "NOT REQUIRED" when every form said no, else null. */
export function pickTicketPo(rows: Array<{ po: string | null; required: string | null }>): string | null {
  // Techs type "." or "N/A" to get past a required field.
  const po = rows.map((r) => (r.po ?? '').trim()).find((v) => v && !/^(\.+|-+|n\/?a|none)$/i.test(v));
  if (po) return po;
  return rows.length && rows.every((r) => (r.required ?? '').trim().toUpperCase() === 'NO') ? 'NOT REQUIRED' : null;
}

/** PO number from the client's sales ticket forms (supp_sales_ticket_extras), matched by the ticket's form numbers. */
export async function ticketPoNumber(prisma: PrismaService, submissionNumber: string | null | undefined) {
  const numbers = (submissionNumber ?? '').split(/,\s*/).filter(Boolean);
  if (!numbers.length) return null;
  const rows = await prisma.$queryRaw<Array<{ po: string | null; required: string | null }>>`
    SELECT payload->'fields'->>'PURCHASE ORDER (IF APPLICABLE)' po, payload->'fields'->>'IS THERE A PO, AFE OR COST CODE?' required
    FROM "HandoffRecord"
    WHERE dataset = 'supp_sales_ticket_extras' AND substring(payload->>'submission_number' from '([0-9]+)-ST$') = ANY(${numbers})`;
  return pickTicketPo(rows);
}

/** First clock-in and last clock-out of a ticket's linked time ("YYYY-MM-DD HH:MM"), or null when none. */
export function jobSpan(entries: Array<{ workDate: Date; clockIn: string | null; clockOut: string | null }>) {
  const stamp = (e: { workDate: Date }, t: string | null) => (t ? `${e.workDate.toISOString().slice(0, 10)} ${t}` : null);
  // "YYYY-MM-DD HH:MM" sorts as text.
  const starts = entries.map((e) => stamp(e, e.clockIn)).filter((s): s is string => !!s).sort();
  const ends = entries.map((e) => stamp(e, e.clockOut)).filter((s): s is string => !!s).sort();
  return { start: starts[0] ?? null, end: ends[ends.length - 1] ?? null };
}
