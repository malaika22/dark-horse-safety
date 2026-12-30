import type { Prisma } from '@prisma/client';
import { APP_ENTRY } from './client-rows';

type Db = Pick<Prisma.TransactionClient, 'salesTicket' | 'timeEntry'>;
type Ticket = { id: string; employeeId: string | null };

/** The ticket a technician's time on a job belongs to: the one they filed for it, else the job's only one, else none. */
export function ticketOfTime(tickets: Ticket[], employeeId: string) {
  const own = tickets.filter((ticket) => ticket.employeeId === employeeId);
  if (own.length === 1) return own[0].id;
  return tickets.length === 1 ? tickets[0].id : null;
}

/**
 * Ties the app-made time on a job (TimeEntry.workOrderId) to the job's tickets (not archived, not cancelled) by the
 * rule above. Called when a ticket is made and when a technician clocks in on the job. The client's rows are never
 * written: their ticket is the client's own value. Returns how many entries changed.
 */
export async function tieJobTime(db: Db, workOrderId: string) {
  const tickets = await db.salesTicket.findMany({
    where: { workOrderId, archivedAt: null, status: { not: 'CANCELLED' } },
    select: { id: true, employeeId: true },
  });
  if (!tickets.length) return 0;
  const entries = await db.timeEntry.findMany({
    where: { workOrderId, ...APP_ENTRY },
    select: { id: true, employeeId: true, salesTicketId: true },
  });
  let changed = 0;
  for (const entry of entries) {
    const salesTicketId = ticketOfTime(tickets, entry.employeeId);
    if (entry.salesTicketId === salesTicketId) continue;
    await db.timeEntry.update({
      where: { id: entry.id },
      data: { salesTicketId },
    });
    changed += 1;
  }
  return changed;
}
