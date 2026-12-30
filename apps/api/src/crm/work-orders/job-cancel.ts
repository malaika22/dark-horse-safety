import { BadRequestException, ConflictException } from '@nestjs/common';
import { CrmRecordStatus, Prisma, SalesTicketStatus } from '@prisma/client';
import { isLocked, paidDates } from '../../hr/pay-cycle/cycle-calendar';
import { APP_ENTRY } from '../../hr/time-entries/client-rows';
import { appPos } from '../../operations/finance/purchase-orders';

type Tx = Prisma.TransactionClient;

/** A ticket in one of these states stops the cancel: the office has it in hand. */
export const BLOCKING_TICKETS: SalesTicketStatus[] = ['SUBMITTED', 'UNDER_REVIEW', 'ADJUSTED', 'APPROVED'];

/** Asked again under the job's lock: a ticket may have come in since the dialog was opened. */
export async function refuseTicket(tx: Tx, job: { id: string; code: string }) {
  const ticket = await tx.salesTicket.findFirst({ where: { workOrderId: job.id, archivedAt: null, status: { in: BLOCKING_TICKETS } }, select: { code: true } });
  if (ticket) throw new ConflictException({ code: 'TICKET_IN_HAND', message: `Sales ticket ${ticket.code} came in for ${job.code}, so it can't be cancelled.` });
}

/**
 * The time of a job the office may still mark: made in the app, not approved, not locked, and not in a pay cycle that is
 * locked or paid. Time clocked as non-billable (shop, travel, leave) was never the customer's, so it is not in it either.
 */
export async function openTime(db: Tx, code: string) {
  const rows = await db.timeEntry.findMany({
    where: { workOrderCode: code, archivedAt: null, duplicateOfId: null, ...APP_ENTRY, locked: false, status: { notIn: ['APPROVED', 'LOCKED'] }, category: { not: 'NON_BILLABLE' } },
    select: { id: true, status: true, workDate: true, hours: true, billable: true, clockOut: true, editHistory: true },
  });
  if (!rows.length) return [];
  const cycles = await db.payCycle.findMany({ where: { OR: rows.map(({ workDate }) => ({ startDate: { lte: workDate }, endDate: { gte: workDate } })) } });
  const paid = await paidDates(db);
  const closed = cycles.filter((cycle) => isLocked(cycle) || paid.has(cycle.code));
  return rows.filter(({ workDate }) => !closed.some((cycle) => workDate >= cycle.startDate && workDate <= cycle.endDate));
}

/** Marks that time as billable or not. Nothing is deleted, and an entry that already says so stays as it is. Gives back the hours. */
export async function markTime(tx: Tx, code: string, billable: boolean, actor: string) {
  const rows = await openTime(tx, code);
  let hours = 0;
  for (const row of rows) {
    const worked = Number(row.hours);
    const history = Array.isArray(row.editHistory) ? row.editHistory : [];
    const { count } =
      row.billable === billable
        ? { count: 1 }
        : await tx.timeEntry.updateMany({
            // Approved or locked in this very moment: then it is left alone as well.
            where: { id: row.id, status: row.status, locked: false },
            data: {
              billable,
              nonBillableReason: billable ? null : 'Job cancelled',
              // Somebody still clocked in gets the hours at the clock-out, by the same mark.
              ...(row.clockOut ? { billableHours: billable ? worked : 0, nonBillableHours: billable ? null : worked } : {}),
              editHistory: [{ id: `h-${Date.now()}`, at: new Date().toISOString(), label: `Marked ${billable ? 'billable' : 'not billable'}: ${code} was cancelled`, actor }, ...history] as Prisma.InputJsonValue,
            },
          });
    if (count) hours += worked;
  }
  return Math.round(hours * 100) / 100;
}

/** The POs made in the app for this job. They are kept on its sales tickets. */
export async function appPosOf(db: Tx, workOrderId: string) {
  const tickets = await db.salesTicket.findMany({ where: { workOrderId, archivedAt: null }, orderBy: { code: 'asc' }, select: { id: true, detailPacket: true } });
  return tickets.flatMap((ticket) => appPos(ticket.detailPacket).map((po) => ({ ...po, ticketId: ticket.id })));
}

/** Cancels the chosen POs. A client's PO, or one that is not on this job, is refused. */
export async function cancelPos(tx: Tx, workOrderId: string, codes: string[]) {
  if (!codes.length) return;
  await tx.$queryRaw`SELECT id FROM "SalesTicket" WHERE "workOrderId" = ${workOrderId} ORDER BY id FOR UPDATE`;
  const pos = await appPosOf(tx, workOrderId);
  const other = codes.find((code) => !pos.some((po) => po.code === code));
  if (other) throw new BadRequestException({ code: 'PO_NOT_ON_JOB', message: `PO ${other} was not made in the app for this job, so it can't be cancelled here.` });
  for (const id of new Set(pos.filter((po) => codes.includes(po.code)).map((po) => po.ticketId))) {
    const { detailPacket } = await tx.salesTicket.findUniqueOrThrow({ where: { id }, select: { detailPacket: true } });
    const packet = detailPacket as { vendorPos: object };
    const items = appPos(packet).map((po) => (codes.includes(po.code) ? { ...po, status: 'CANCELLED' } : po));
    await tx.salesTicket.update({ where: { id }, data: { detailPacket: { ...packet, vendorPos: { ...packet.vendorPos, items } } } });
  }
}

/**
 * The quote of a job that is cancelled or taken off it can become a job again: back to the status it had. Null when there
 * is nothing to open, or another live job was made from it. A job linked by hand never changed the quote's status.
 */
export async function reopenQuote(tx: Tx, job: { id: string; quoteId: string | null; quoteLinkSource: string | null }) {
  if (!job.quoteId || job.quoteLinkSource) return null;
  await tx.$queryRaw`SELECT id FROM "Quote" WHERE id = ${job.quoteId} FOR UPDATE`;
  const quote = await tx.quote.findUniqueOrThrow({ where: { id: job.quoteId }, select: { quoteNumber: true, status: true, convertedAt: true, sentAt: true, customerId: true } });
  if (quote.status !== CrmRecordStatus.CONVERTED && !quote.convertedAt) return null;
  if (await tx.workOrder.count({ where: { quoteId: job.quoteId, id: { not: job.id }, archivedAt: null, quoteLinkSource: null } })) return null;
  // The quote's own line knows it also when this was its second job; a job made before that has it on its own.
  const newest = { orderBy: { createdAt: 'desc' }, select: { old: true } } as const;
  const made =
    (await tx.recordEvent.findFirst({ where: { recordType: 'QUOTE', recordId: job.quoteId, action: 'BECAME_JOB', old: { not: Prisma.DbNull } }, ...newest })) ??
    (await tx.recordEvent.findFirst({ where: { recordType: 'WORK_ORDER', recordId: job.id, action: 'MADE_FROM_QUOTE' }, ...newest }));
  const before = (made?.old as { quoteStatus?: string } | null)?.quoteStatus;
  // A job made before the status was kept: a quote that went out was sent, any other is open.
  const status = before && before in CrmRecordStatus && before !== 'CONVERTED' ? (before as CrmRecordStatus) : quote.sentAt ? CrmRecordStatus.SENT : CrmRecordStatus.OPEN;
  await tx.quote.update({ where: { id: job.quoteId }, data: { status, convertedAt: null, convertedById: null, conversionOverrideReason: null } });
  await tx.customer.updateMany({ where: { id: quote.customerId, openJobs: { gt: 0 } }, data: { openJobs: { decrement: 1 } } });
  return quote.quoteNumber;
}
