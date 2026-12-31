import { Prisma } from '@prisma/client';
import { ticketAmounts } from '../../crm/common/job-billing';
import { PO_JOB, poState } from '../../crm/work-orders/job-po';
import { appDocument, CHARGED_TICKET } from '../../crm/work-orders/work-order-detail';
import { ticketBilling } from '../common/ticket-billing';
import { officeLinesOf, packetOf, ticketLines, ticketValue } from '../common/ticket-packet';

/** App tickets as a customer reads them on an invoice, oldest work first; also what is typed into NetSuite. */
export async function invoiceTickets(db: Prisma.TransactionClient, ids: string[]) {
  const [tickets, facts] = await Promise.all([
    db.salesTicket.findMany({
      where: { id: { in: ids }, archivedAt: null },
      select: {
        ...CHARGED_TICKET,
        netsuiteStatus: true,
        locationLabel: true,
        customer: { select: { id: true, name: true, netsuiteId: true } },
        workOrder: { select: { id: true, code: true, location: { select: { name: true } }, ...PO_JOB } },
      },
    }),
    ticketBilling(db, ids),
  ]);
  return tickets
    .map((ticket) => {
      const { workOrder: job } = ticket;
      const fact = facts.get(ticket.id)!;
      const po = job && poState(job);
      const doc = appDocument({ ...ticket, date: ticket.createdAt }, ticketLines(packetOf(ticket)) ?? [], officeLinesOf(ticket), ticketValue(ticket));
      return {
        id: ticket.id,
        code: ticket.code,
        netsuiteStatus: ticket.netsuiteStatus,
        fact,
        day: fact.day,
        customer: ticket.customer,
        job: job && { id: job.id, code: job.code },
        site: ticket.locationLabel ?? job?.location?.name ?? null,
        poNumber: po?.number ?? null,
        total: fact.total,
        // The reason of an office line is for the office: it never goes to the customer.
        lines: doc.lines.map(({ office: _office, ...line }) => line),
        linesDiffer: doc.linesDiffer,
      };
    })
    .sort((a, b) => a.day.localeCompare(b.day) || a.code.localeCompare(b.code));
}
export type InvoiceTicketRow = Awaited<ReturnType<typeof invoiceTickets>>[number];

/** What a screen gets of them. */
export const ticketView = ({ netsuiteStatus: _status, fact: _fact, ...ticket }: InvoiceTicketRow) => ticket;

/** What these tickets come to together, to the cent: added up by the database from the figure every page shows. */
export async function ticketsTotal(db: Prisma.TransactionClient, ids: string[]) {
  const [{ total }] = await db.$queryRaw<Array<{ total: Prisma.Decimal | null }>>(Prisma.sql`
    SELECT round(sum(total), 2) AS total FROM (${ticketAmounts(Prisma.sql`t.id = ANY(${ids})`, true)}) a`);
  return total ?? new Prisma.Decimal(0);
}
