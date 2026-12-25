import type { PrismaService } from '../../prisma/prisma.service';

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
