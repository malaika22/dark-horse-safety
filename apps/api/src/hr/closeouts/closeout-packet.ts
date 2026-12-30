import type { Prisma, SalesTicketOfficeLine } from '@prisma/client';
import { isClientRecord } from '../../common/client-record';
import { linkedWorkOrderPhotosMap, notSignature, type LinkedPhoto } from '../../common/r2-media';
import { requiredFormsOf } from '../../forms/required-forms';
import { PO_APPROVAL_THRESHOLD, poLineAmounts } from '../../operations/common/po-total';
import { OFFICE_LINES, officeLinesOf, packetOf, ticketLines, ticketValue } from '../../operations/common/ticket-packet';
import type { PrismaService } from '../../prisma/prisma.service';

export type FlagItem = { code: string; message: string };
export type TimeRow = {
  technician: string;
  clocked: number;
  billable: number | null;
  nonBillable: number | null;
};
export type FormItem = { name: string; status: 'SUBMITTED' | 'MISSING' };
/** `locked`: a signature. Everything else is a picture of the job. */
export type PhotoItem = { label: string; locked?: boolean; url?: string };
export type SalesLine = { item: string; hours: number | null; total: number };
export type PoItem = {
  code: string;
  label: string;
  amount: number;
  overThreshold: boolean;
};

type Ticket = {
  id: string;
  submittedHours: Prisma.Decimal;
  submittedValue: Prisma.Decimal;
  serviceItem: string;
  adjustedValue: Prisma.Decimal | null;
  officeLines: SalesTicketOfficeLine[];
  detailPacket: Prisma.JsonValue | null;
};

export function money(n: Prisma.Decimal | number | null | undefined) {
  const v = n == null ? 0 : Number(n);
  return Number.isFinite(v) ? Math.round(v * 100) / 100 : 0;
}

export function shortName(first?: string | null, last?: string | null) {
  const f = (first ?? '').trim();
  const l = (last ?? '').trim();
  if (f && l) return `${f[0]!.toUpperCase()}. ${l.toUpperCase()}`;
  return (l || f || '—').toUpperCase();
}

/**
 * An open closeout of a job made in the app shows the job's records as they are now. An accepted one shows what the
 * office saw when it accepted it, and one of the client's jobs what was stored with it.
 */
export const isLive = (closeout: { status: string; workOrder: { recordKind: string | null } }) =>
  closeout.status !== 'ACCEPTED' && !isClientRecord('JOB', closeout.workOrder);

/**
 * Flags and packet sections from this work order's own records only: its time entries, its sales tickets, its
 * purchase orders and its required forms. A section with no records stays empty; nothing is filled in.
 */
export function buildPacket(input: {
  /** Newest first; not the cancelled ones. */
  tickets: Ticket[];
  timeEntries: Array<{
    hours: Prisma.Decimal;
    billableHours: Prisma.Decimal | null;
    nonBillableHours: Prisma.Decimal | null;
    employee: { firstName: string; lastName: string };
    clockInDistanceMi: number | null;
  }>;
  purchaseOrders: Array<{
    code: string;
    poNumber: string | null;
    vendorName: string | null;
    itemDescription: string | null;
    lineTotal: Prisma.Decimal | null;
    quantity?: Prisma.Decimal | null;
    unitPrice?: Prisma.Decimal | null;
  }>;
  requiredForms: string[];
  missingForms: string[];
}) {
  const flags: FlagItem[] = [];
  const workedHours = input.timeEntries.reduce((s, e) => s + money(e.hours), 0);
  if (input.tickets.length && input.timeEntries.length) {
    // Every technician on the job sends a ticket of their own: all of them against all the time.
    const ticketHours = input.tickets.reduce((s, t) => s + money(t.submittedHours), 0);
    if (Math.abs(workedHours - ticketHours) >= 0.5) {
      const delta = Math.round((ticketHours - workedHours) * 10) / 10;
      flags.push({
        code: 'HOURS_VARIANCE',
        message: `Hours variance: ${workedHours.toFixed(1)} H worked vs ${ticketHours.toFixed(1)} H on ticket (${delta >= 0 ? '+' : ''}${delta.toFixed(1)} H)`,
      });
    }
  }

  // Same threshold as the PO list and form. shortcut: not a client setting yet (client question); move it to Settings when it is.
  const poThreshold = PO_APPROVAL_THRESHOLD;
  // Old client forms repeat the whole PO total on every item row: each row's own money, per PO.
  const byPo = new Map<string, typeof input.purchaseOrders>();
  for (const po of input.purchaseOrders) byPo.set(po.poNumber || po.code, [...(byPo.get(po.poNumber || po.code) ?? []), po]);
  const lineAmount = new Map<(typeof input.purchaseOrders)[number], number>();
  for (const rows of byPo.values()) poLineAmounts(rows).forEach((v, i) => lineAmount.set(rows[i], Math.round(v * 100) / 100));
  const purchaseOrders: PoItem[] = input.purchaseOrders.map((po) => {
    const amount = lineAmount.get(po) ?? money(po.lineTotal);
    const over = amount > poThreshold;
    return {
      code: po.poNumber || po.code,
      label: `${po.vendorName || po.itemDescription || '—'}${over ? ' (Over Threshold)' : ''}`.toUpperCase(),
      amount,
      overThreshold: over,
    };
  });
  for (const po of purchaseOrders) {
    if (po.overThreshold) {
      flags.push({
        code: 'PO_OVER_THRESHOLD',
        message: `PO over threshold: ${po.code} $${po.amount.toLocaleString('en-US')} exceeds the $${poThreshold.toLocaleString('en-US')} limit`,
      });
    }
  }
  for (const name of input.missingForms) {
    flags.push({ code: 'FORM_MISSING', message: `${name} not submitted` });
  }

  const timeRows: TimeRow[] = input.timeEntries.map((e) => ({
    technician: shortName(e.employee.firstName, e.employee.lastName),
    clocked: money(e.hours),
    billable: e.billableHours != null ? money(e.billableHours) : null,
    nonBillable: e.nonBillableHours != null ? money(e.nonBillableHours) : null,
  }));

  const distances = input.timeEntries
    .map((e) => e.clockInDistanceMi)
    .filter((d): d is number => d != null && Number.isFinite(d));
  const avgDistanceMi = distances.length
    ? Math.round((distances.reduce((a, b) => a + b, 0) / distances.length) * 10) / 10
    : null;

  const forms: FormItem[] = input.requiredForms.map((name) => ({
    name,
    status: input.missingForms.includes(name) ? 'MISSING' : 'SUBMITTED',
  }));

  // The ticket's own lines, as its page and the job's Billing tab read them; an older ticket is one service line.
  const salesLines: SalesLine[] = input.tickets.flatMap((ticket) => {
    const lines = ticketLines(packetOf(ticket));
    return [
      ...(lines?.length
        ? lines.map((line) => ({ item: line.item, hours: line.qty == null ? null : money(line.qty), total: money(line.amount) }))
        : [{ item: ticket.serviceItem, hours: money(ticket.submittedHours), total: money(ticket.submittedValue) }]),
      ...officeLinesOf(ticket).map((line) => ({ item: `${line.label} by the office: ${line.reason}`, hours: null, total: line.amount })),
    ];
  });

  return {
    flags,
    flagCount: flags.length,
    avgDistanceMi,
    timeRows,
    forms,
    salesLines,
    salesTotal: input.tickets.length ? money(input.tickets.reduce((s, t) => s + ticketValue(t), 0)) : null,
    purchaseOrders,
    salesTicketId: input.tickets.length ? input.tickets[0].id : null,
  };
}

/** What the closeout keeps itself (the signatures drawn when it was sent), then the pictures on the job. */
function allPhotos(own: unknown, job: LinkedPhoto[]): PhotoItem[] {
  const kept = Array.isArray(own) ? (own as PhotoItem[]) : [];
  const urls = new Set(kept.map((photo) => photo.url).filter(Boolean));
  const words = (photo: LinkedPhoto) => [photo.formName, photo.columnName].flatMap((text) => text?.replace(/_/g, ' ').trim() || []).join(' · ');
  return [
    ...kept,
    ...job
      .filter((photo) => !urls.has(photo.url))
      .map((photo) => (notSignature(photo) ? { label: words(photo) || 'Photo', url: photo.url } : { label: ['Signature', words(photo)].filter(Boolean).join(' · '), url: photo.url, locked: true })),
  ];
}

type Closeout = { id: string; workOrderId: string; salesTicketId: string | null; photos: unknown; workOrder: { code: string } };
export type LivePacket = ReturnType<typeof buildPacket> & { photos: PhotoItem[] };

/** The packet of each of these closeouts from the job's records as they are now, by closeout id. One read per kind of record, not per closeout. A list needs no photos. */
export async function livePackets(tx: Prisma.TransactionClient | PrismaService, closeouts: Closeout[], withPhotos = true): Promise<Map<string, LivePacket>> {
  if (!closeouts.length) return new Map();
  // The shared readers below only read; they are typed for the service.
  const db = tx as PrismaService;
  const ids = closeouts.map((row) => row.workOrderId);
  const codes = closeouts.map((row) => row.workOrder.code);
  const [timeEntries, tickets, purchaseOrders, forms, photos] = await Promise.all([
    // Only this job's time, never the technician's other jobs.
    db.timeEntry.findMany({
      where: { archivedAt: null, duplicateOfId: null, workOrderCode: { in: codes } },
      orderBy: [{ workDate: 'asc' }, { id: 'asc' }],
      select: { workOrderCode: true, hours: true, billableHours: true, nonBillableHours: true, clockInDistanceMi: true, employee: { select: { firstName: true, lastName: true } } },
    }),
    db.salesTicket.findMany({
      where: { workOrderId: { in: ids }, archivedAt: null, status: { not: 'CANCELLED' } },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      select: { id: true, workOrderId: true, submittedHours: true, submittedValue: true, adjustedValue: true, serviceItem: true, detailPacket: true, officeLines: OFFICE_LINES },
    }),
    db.purchaseOrder.findMany({
      where: { workOrderId: { in: ids } },
      orderBy: [{ poDate: 'asc' }, { code: 'asc' }],
      select: { workOrderId: true, code: true, poNumber: true, vendorName: true, itemDescription: true, lineTotal: true, quantity: true, unitPrice: true },
    }),
    requiredFormsOf(db, ids),
    withPhotos ? linkedWorkOrderPhotosMap(db, codes) : new Map<string, LinkedPhoto[]>(),
  ]);
  return new Map(
    closeouts.map((row) => {
      const mine = tickets.filter((ticket) => ticket.workOrderId === row.workOrderId);
      const needed = forms.get(row.workOrderId) ?? [];
      const packet = buildPacket({
        tickets: mine,
        timeEntries: timeEntries.filter((entry) => entry.workOrderCode === row.workOrder.code),
        purchaseOrders: purchaseOrders.filter((po) => po.workOrderId === row.workOrderId),
        requiredForms: needed.map((form) => form.name),
        missingForms: needed.filter((form) => !form.filed).map((form) => form.name),
      });
      return [
        row.id,
        {
          ...packet,
          // The ticket the closeout was sent with, while it still counts.
          salesTicketId: mine.some((ticket) => ticket.id === row.salesTicketId) ? row.salesTicketId : packet.salesTicketId,
          photos: allPhotos(row.photos, photos.get(row.workOrder.code) ?? []),
        },
      ];
    }),
  );
}
