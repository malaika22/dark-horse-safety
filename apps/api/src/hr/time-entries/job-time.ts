import type { Prisma } from '@prisma/client';
import { APP_ENTRY } from './client-rows';

type Db = Pick<Prisma.TransactionClient, 'salesTicket' | 'timeEntry'>;

/** The ticket a job's time belongs to: the job's only ticket. With none or several there is nothing to choose from. */
export const onlyTicket = (ticketIds: string[]) =>
  ticketIds.length === 1 ? ticketIds[0] : null;

/**
 * Ties the app-made time on a job (TimeEntry.workOrderId) to the job's ticket. Called when a ticket is made and when
 * a technician clocks in on the job.
 *  - one ticket (not archived, not cancelled): the job's entries without a ticket get it;
 *  - several: no entry of the job keeps a ticket, because nothing says which technician's time is on which ticket;
 *  - the client's rows are never written: their ticket is the client's own value.
 * Returns how many entries changed.
 */
export async function tieJobTime(db: Db, workOrderId: string) {
  const tickets = await db.salesTicket.findMany({
    where: { workOrderId, archivedAt: null, status: { not: 'CANCELLED' } },
    select: { id: true },
    take: 2,
  });
  if (!tickets.length) return 0;
  const ticket = onlyTicket(tickets.map((row) => row.id));
  const { count } = await db.timeEntry.updateMany({
    where: {
      workOrderId,
      ...APP_ENTRY,
      salesTicketId: ticket ? null : { not: null },
    },
    data: { salesTicketId: ticket },
  });
  return count;
}
