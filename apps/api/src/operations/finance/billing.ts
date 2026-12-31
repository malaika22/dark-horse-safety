import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { YARD_TZ, yardYmd } from '../../common/utils/yard-time.util';
import { actorName } from '../../hr/payroll-review/cycle-checks';
import { assertNotClientRecord } from '../../common/client-record';
import { filedForms } from '../common/filed-forms';
import { billingWords, hoursWords, standing, ticketBilling } from '../common/ticket-billing';
import { billingNeighbors, type BillingListParams } from './billing-list';
import { jobSpan } from '../common/ticket-hours';

/** Billing of one ticket (GET/PATCH /operations/billing/:id). The list is in billing-list, invoices are in operations/invoices. */

const round = (
  n: Prisma.Decimal | number | null | undefined,
  places: number,
) => {
  const v = n == null ? 0 : Number(n);
  return Number.isFinite(v) ? Math.round(v * 10 ** places) / 10 ** places : 0;
};
const hours = (n: Prisma.Decimal | number | null | undefined) => round(n, 1);
const asciiSafe = (s: string) =>
  s
    .replace(/\uFFFD/g, '')
    .replace(/[·•]/g, ' - ')
    .replace(/[—–−]/g, '-')
    .replace(/[^\x09\x0A\x0D\x20-\x7E]/g, '');

const packetOf = (row: { detailPacket: Prisma.JsonValue | null }) =>
  (row.detailPacket &&
  typeof row.detailPacket === 'object' &&
  !Array.isArray(row.detailPacket)
    ? { ...(row.detailPacket as Record<string, unknown>) }
    : {}) as Record<string, any>;

/** "2026-12-28 4:05 PM CT": a yard (Texas) time stamp for notes and audit rows. */
const yardStamp = (at: Date) =>
  `${yardYmd(at)} ${at.toLocaleTimeString('en-US', { timeZone: YARD_TZ, hour: 'numeric', minute: '2-digit' })} CT`;

/** Worked-hours basis of the client's R3 (e.g. "time entries carrying this ticket number"), or null. */
async function workedBasis(
  prisma: PrismaService,
  submissionNumber: string | null,
) {
  const numbers = (submissionNumber ?? '').split(/,\s*/).filter(Boolean);
  if (!numbers.length) return null;
  const rows = await prisma.$queryRaw<Array<{ basis: string | null }>>`
    SELECT DISTINCT payload->>'worked_hours_basis' AS basis FROM "HandoffRecord"
    WHERE dataset = 'supp_sales_ticket_derived' AND payload->>'sales_ticket' = ANY(${numbers})`;
  const found = rows.map((r) => r.basis).filter((b): b is string => !!b);
  return found.length ? found.join(' / ') : null;
}

/**
 * Billing of one ticket: where it stands, its hours and the forms of its job. `list`: the filters of the Billing page the
 * ticket was opened from, for Previous and Next.
 */
export async function billingDetail(
  prisma: PrismaService,
  idOrCode: string,
  list: BillingListParams = {},
) {
  const t = await prisma.salesTicket.findFirst({
    where: {
      archivedAt: null,
      OR: [
        { id: idOrCode },
        { code: idOrCode },
        { workOrderId: idOrCode },
        { workOrder: { code: idOrCode } },
      ],
    },
    select: {
      id: true,
      code: true,
      submissionNumber: true,
      workOrder: { select: { id: true, code: true, scheduledStart: true, scheduledEnd: true, quote: { select: { quoteNumber: true, amount: true } } } },
      customer: { select: { paymentTerms: true } },
    },
  });
  if (!t) throw new NotFoundException('Sales ticket not found');

  const [facts, entries, { view, hours: only, ...neighbors }, basis, forms] = await Promise.all([
    ticketBilling(prisma, [t.id]),
    prisma.timeEntry.findMany({
      // a client row that repeats another entry (duplicateOfId) is not listed twice
      where: { salesTicketId: t.id, archivedAt: null, duplicateOfId: null },
      select: { workDate: true, clockIn: true, clockOut: true, hours: true, category: true, billable: true },
    }),
    billingNeighbors(prisma, t.id, { ...list, cycleId: list.cycleId || 'all' }),
    workedBasis(prisma, t.submissionNumber),
    t.workOrder ? filedForms(prisma, t.workOrder.id, t.workOrder.code) : [],
  ]);
  const fact = facts.get(t.id)!;
  // Non-billable and training time is listed but is not job time.
  const listed = hours(
    entries
      .filter((e) => e.billable && (e.category === 'REGULAR' || e.category === 'OVERTIME'))
      .reduce((sum, e) => sum + Number(e.hours), 0),
  );
  const span = jobSpan(entries);
  const quote = t.workOrder?.quote;
  const quoted = round(quote?.amount, 2);

  return {
    data: {
      id: t.id,
      code: t.code,
      neighbors,
      /** What the list it was opened from shows. */
      list: { view, hours: only },
      billing: billingWords(fact),
      terms: t.customer.paymentTerms,
      /** The job's quote against this ticket. */
      quote: quote && quoted ? { number: quote.quoteNumber, quoted, total: fact.total, difference: round(fact.total - quoted, 2), percent: Math.round(((fact.total - quoted) / quoted) * 100) } : null,
      hours: {
        result: fact.hours,
        words: hoursWords(fact),
        worked: fact.worked,
        billed: fact.billed,
        difference: fact.difference,
        /** How the client counted the worked hours; app time is counted from the time entries. */
        basis,
        // The list is all time linked to the ticket; the client's figure counts only entries that carry the ticket number.
        note:
          fact.worked != null && entries.length && listed !== fact.worked
            ? `The worked hours are the client's own total. The time entries on this ticket come to ${listed.toFixed(1)} h.`
            : null,
        // Imported jobs have no schedule: the linked time's first clock-in and last clock-out.
        jobStart: t.workOrder?.scheduledStart ?? span.start,
        jobEnd: t.workOrder?.scheduledEnd ?? span.end,
      },
      forms,
    },
  };
}

/** Mark Reviewed / Mark Updated In NetSuite: who and when come from the signed-in user. */
export async function markBillingReviewed(
  prisma: PrismaService,
  id: string,
  dto: { note?: string; netsuiteRef?: string; markNetsuiteUpdated?: boolean },
  user: AuthUser,
) {
  const t = await prisma.salesTicket.findFirst({
    where: { OR: [{ id }, { code: id }], archivedAt: null },
  });
  if (!t) throw new NotFoundException('Ticket not found');
  assertNotClientRecord('TICKET', t);
  if (dto.markNetsuiteUpdated) {
    const fact = (await ticketBilling(prisma, [t.id])).get(t.id)!;
    if (!['ready', 'prepared', 'sent'].includes(fact.state)) throw new ConflictException(standing(fact).next);
  }
  const by = asciiSafe(await actorName(prisma, user));
  const now = new Date();
  const when = yardStamp(now);
  const packet = packetOf(t);
  const note = dto.note?.trim()
    ? asciiSafe(dto.note.trim().toUpperCase())
    : null;
  const rawRef = dto.netsuiteRef?.trim();
  const ref =
    rawRef && rawRef !== '—' && rawRef !== '-'
      ? asciiSafe(rawRef.toUpperCase())
      : null;
  const updated = dto.markNetsuiteUpdated === true;

  packet.billingReviewedAt = now.toISOString();
  packet.billingReviewedWhen = when;
  packet.billingReviewedBy = by;
  if (note)
    packet.adminNotes = [
      { when: `${yardYmd(now)} · ${by}`, text: note },
      ...(Array.isArray(packet.adminNotes) ? packet.adminNotes : []),
    ];
  if (ref || updated) {
    packet.netsuiteCorrection = {
      ...(packet.netsuiteCorrection ?? {}),
      ...(ref ? { reference: ref } : {}),
      ...(updated
        ? { status: 'UPDATED', updatedBy: by, updatedAt: now.toISOString() }
        : {}),
    };
  }
  packet.auditNotes = [
    {
      when,
      title: updated ? 'MARKED UPDATED IN NETSUITE' : 'MARKED REVIEWED',
      detail: [`BY ${by}`, ref && `REF ${ref}`, note && 'NOTE ADDED']
        .filter(Boolean)
        .join(' · '),
    },
    ...(Array.isArray(packet.auditNotes) ? packet.auditNotes : []),
  ];
  await prisma.salesTicket.update({
    where: { id: t.id },
    data: {
      // Only a note: a ticket is invoiced by its invoice, not by a correction made in NetSuite.
      detailPacket: packet as Prisma.InputJsonValue,
    },
  });
  return billingDetail(prisma, t.id);
}

/** The office's own notes about invoicing this ticket, and its number in NetSuite. */
export async function saveInvoiceNotes(prisma: PrismaService, id: string, dto: { invoiceNotes?: string; netsuiteRef?: string }) {
  const t = await prisma.salesTicket.findFirst({ where: { id, archivedAt: null } });
  if (!t) throw new NotFoundException('Ticket not found');
  assertNotClientRecord('TICKET', t);
  const packet = packetOf(t);
  if (dto.invoiceNotes != null) packet.invoiceNotes = dto.invoiceNotes;
  if (dto.netsuiteRef != null) packet.netsuiteRef = dto.netsuiteRef;
  await prisma.salesTicket.update({ where: { id }, data: { detailPacket: packet as Prisma.InputJsonValue } });
  return billingDetail(prisma, id);
}
