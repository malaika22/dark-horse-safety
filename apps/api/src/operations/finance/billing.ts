import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { YARD_TZ, yardYmd } from '../../common/utils/yard-time.util';
import { actorName } from '../../hr/payroll-review/cycle-checks';
import { assertNotClientRecord } from '../../common/client-record';
import { opsPayCycle } from '../common/cycle-work-orders';
import { filedForms } from '../common/filed-forms';
import { billingWords, hoursWords, invoiceRefusal, ticketBilling } from '../common/ticket-billing';
import { billingNeighbors, type BillingListParams } from './billing-list';
import {
  EXCEPTION_STATUSES,
  findAllTickets,
  inTimeWindow,
  jobSpan,
  linkedTicketHours,
  reconcileTicket,
  ticketDelta,
  ticketPoNumber,
  timeDataWindow,
  workedHoursOf,
} from '../common/ticket-hours';
import { ticketTotals } from '../../crm/common/job-billing';
import { ticketLines, ticketValue } from '../common/ticket-packet';

/**
 * Billing of one ticket (GET/PATCH /operations/billing/:id; the list is in billing-list) and the NetSuite queue, which no
 * page shows: NetSuite is not connected.
 */

export const NETSUITE_NOT_CONNECTED =
  "NetSuite isn't connected yet: nothing was sent and no ticket was changed.";
const NO_RECORDED_FAILURE =
  'No NetSuite send failure is recorded for this ticket.';

const round = (
  n: Prisma.Decimal | number | null | undefined,
  places: number,
) => {
  const v = n == null ? 0 : Number(n);
  return Number.isFinite(v) ? Math.round(v * 10 ** places) / 10 ** places : 0;
};
const money = (n: Prisma.Decimal | number | null | undefined) => round(n, 2);
const hours = (n: Prisma.Decimal | number | null | undefined) => round(n, 1);
const moneyLabel = (n: number) =>
  `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const hoursLabel = (n: number | null, unit = 'H') =>
  n == null ? '—' : `${n.toFixed(1)}${unit}`;
const signed = (n: number | null, unit = 'H') =>
  n == null ? '—' : `${n >= 0 ? '+' : ''}${n.toFixed(1)}${unit}`;
const asciiSafe = (s: string) =>
  s
    .replace(/\uFFFD/g, '')
    .replace(/[·•]/g, ' - ')
    .replace(/[—–−]/g, '-')
    .replace(/[^\x09\x0A\x0D\x20-\x7E]/g, '');

function techLabel(
  e: { firstName: string | null; lastName: string | null } | null,
) {
  if (!e) return '—';
  const first = e.firstName?.trim();
  const last = (e.lastName ?? '').trim().toUpperCase();
  return [first ? `${first[0]}.` : '', last].filter(Boolean).join(' ') || '—';
}

const packetOf = (row: { detailPacket: Prisma.JsonValue | null }) =>
  (row.detailPacket &&
  typeof row.detailPacket === 'object' &&
  !Array.isArray(row.detailPacket)
    ? { ...(row.detailPacket as Record<string, unknown>) }
    : {}) as Record<string, any>;

/** "2026-12-28 4:05 PM CT": a yard (Texas) time stamp for notes and audit rows. */
const yardStamp = (at: Date) =>
  `${yardYmd(at)} ${at.toLocaleTimeString('en-US', { timeZone: YARD_TZ, hour: 'numeric', minute: '2-digit' })} CT`;

/** The columns both lists read (no detail packet: the queue holds every ticket). */
const LIST_SELECT = {
  id: true,
  code: true,
  status: true,
  workOrderId: true,
  submissionNumber: true,
  locationLabel: true,
  jobDateLabel: true,
  workedHours: true,
  billedHours: true,
  deltaHours: true,
  reconciliation: true,
  submittedRate: true,
  submittedValue: true,
  adjustedValue: true,
  issueLabel: true,
  approvalStatus: true,
  netsuiteStatus: true,
  workflowStep: true,
  customer: { select: { name: true } },
  workOrder: {
    select: {
      code: true,
      serviceDate: true,
      location: { select: { name: true } },
    },
  },
  employee: { select: { firstName: true, lastName: true } },
} satisfies Prisma.SalesTicketSelect;

type Window = Awaited<ReturnType<typeof timeDataWindow>>;

/** The job day: the client's job date, else the WO's service date (date-only, its UTC day). */
const dayOf = (t: {
  jobDateLabel: string | null;
  workOrder: { serviceDate: Date | null } | null;
}) =>
  t.jobDateLabel ??
  (t.workOrder?.serviceDate ? yardYmd(t.workOrder.serviceDate) : null);

/** Worked (client R3 + app time), billed, delta and status of a ticket, the same on every billing screen. */
export function ticketHours(
  t: {
    id: string;
    workedHours: Prisma.Decimal | null;
    billedHours: Prisma.Decimal | null;
    deltaHours: Prisma.Decimal | null;
    reconciliation: string | null;
    jobDateLabel: string | null;
    workOrder: { serviceDate: Date | null } | null;
  },
  linked: Map<string, number>,
  window: Window,
) {
  const app = linked.get(t.id);
  const worked = workedHoursOf(
    t.workedHours != null ? hours(t.workedHours) : null,
    app,
  );
  const billed = t.billedHours != null ? hours(t.billedHours) : null;
  return {
    worked,
    billed,
    // R4 is billed minus the client's R3 only: app time on top makes it stale.
    delta: ticketDelta(
      app == null && t.deltaHours != null ? hours(t.deltaHours) : null,
      worked,
      billed,
    ),
    recon: reconcileTicket(
      t.reconciliation,
      worked,
      billed,
      inTimeWindow(window, dayOf(t)),
    ),
  };
}

/** Export status, readiness and the label of a ticket's NetSuite state (PRE_PLATFORM = invoiced before the platform, R8). */
export function netsuiteState(
  t: {
    netsuiteStatus: string | null;
    status: string;
    approvalStatus: string | null;
  },
  recon: string,
) {
  const ns = (t.netsuiteStatus ?? 'NOT_SENT').toUpperCase();
  const prePlatform = ns === 'PRE_PLATFORM';
  // "NOT_SENT" contains "SENT": only SENT_* statuses mean the ticket was exported.
  const sent = ns.startsWith('SENT');
  const failed = ns.includes('FAIL');
  const exportStatus =
    recon === 'MATCHED' || recon === 'BILLED'
      ? 'BILLED'
      : recon.replace(/_/g, ' ');
  const needsReview =
    failed ||
    ['OVER BILLED', 'NOT BILL', 'MISSING TIME'].includes(exportStatus);
  const approved = t.status === 'APPROVED' || t.approvalStatus === 'APPROVED';
  const notReady = prePlatform
    ? "Pre-platform ticket: from the client's records, not sent from here."
    : sent
      ? 'Already sent to NetSuite.'
      : needsReview
        ? `Needs review first (${exportStatus.toLowerCase()}).`
        : exportStatus !== 'BILLED'
          ? `Not reconciled: billed hours must match worked hours first (${exportStatus.toLowerCase()}).`
          : ns !== 'READY_TO_SEND' && !(ns === 'NOT_SENT' && approved)
            ? 'The ticket is not approved yet.'
            : null;
  return {
    ns,
    prePlatform,
    sent,
    failed,
    needsReview,
    exportStatus,
    ready: notReady == null,
    notReady,
    label: prePlatform
      ? 'PRE-PLATFORM'
      : ns.replace(/_/g, ' ').replace('SENT INVOICE', 'SENT - INVOICE'),
    action: prePlatform
      ? 'PRE-PLATFORM'
      : sent
        ? 'SENT'
        : notReady == null
          ? 'READY'
          : ns.includes('CORRECT')
            ? 'CORRECT'
            : 'PENDING',
  };
}

function ticketSearch(q: string): Prisma.SalesTicketWhereInput {
  const c = { contains: q, mode: 'insensitive' as const };
  return {
    OR: [
      { code: c },
      // the client's sales ticket number(s)
      { submissionNumber: c },
      { locationLabel: c },
      { customer: { name: c } },
      { workOrder: { code: c } },
      { workOrder: { location: { name: c } } },
    ],
  };
}

/** Sorts in place by `key` (unknown values last), then id, so pages never repeat or skip rows. */
export function sortRows<T extends { id: string }>(
  rows: T[],
  key: (r: T) => string | number | null,
  direction: 'asc' | 'desc',
) {
  const dir = direction === 'asc' ? 1 : -1;
  return rows.sort((a, b) => {
    const x = key(a);
    const y = key(b);
    if (x == null || y == null)
      return x == null && y == null
        ? a.id.localeCompare(b.id)
        : x == null
          ? 1
          : -1;
    const c =
      typeof x === 'number' && typeof y === 'number'
        ? x - y
        : String(x).localeCompare(String(y));
    return c * dir || a.id.localeCompare(b.id);
  });
}

function pageOf<T>(rows: T[], page = 1, pageSize = 25) {
  const last = Math.max(1, Math.ceil(rows.length / pageSize));
  const p = Math.min(Math.max(1, page), last);
  return {
    items: rows.slice((p - 1) * pageSize, p * pageSize),
    total: rows.length,
    page: p,
    pageSize,
  };
}

const countBy = <T>(rows: T[], key: (r: T) => string) =>
  rows.reduce<Record<string, number>>(
    (acc, r) => ((acc[key(r)] = (acc[key(r)] ?? 0) + 1), acc),
    {},
  );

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
      workOrder: { select: { id: true, code: true, scheduledStart: true, scheduledEnd: true } },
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

  return {
    data: {
      id: t.id,
      code: t.code,
      neighbors,
      /** What the list it was opened from shows. */
      list: { view, hours: only },
      billing: billingWords(fact),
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
    const refusal = invoiceRefusal((await ticketBilling(prisma, [t.id])).get(t.id)!);
    if (refusal) throw new ConflictException(refusal);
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
      detailPacket: packet as Prisma.InputJsonValue,
      ...(updated
        ? {
            netsuiteStatus: 'CORRECTED_NETSUITE',
            workflowStep: 'CORRECTION_NEEDED',
          }
        : {}),
    },
  });
  return billingDetail(prisma, t.id);
}

export type NetsuiteListParams = Omit<BillingListParams, 'view' | 'hours'>;

/** NetSuite handoff queue: every ticket with its export status, paged, searched and sorted on the server. */
export async function netsuiteOverview(
  prisma: PrismaService,
  params: NetsuiteListParams = {},
) {
  const q = params.q?.trim();
  const [tickets, totals, linked, window, pay] = await Promise.all([
    findAllTickets(prisma, {
      where: { archivedAt: null, ...(q ? { AND: [ticketSearch(q)] } : {}) },
      select: LIST_SELECT,
    }),
    ticketTotals(prisma),
    linkedTicketHours(prisma),
    timeDataWindow(prisma),
    opsPayCycle(prisma),
  ]);
  const cycle = { from: yardYmd(pay.start), to: yardYmd(pay.end) };

  const rows = tickets.map((t) => {
    const s = netsuiteState(t, ticketHours(t, linked, window).recon);
    const amount = money(totals.get(t.id) ?? ticketValue(t));
    const day = dayOf(t);
    return {
      id: t.id,
      code: t.code,
      // the client's sales ticket number(s), "n1, n2"
      stNumbers: t.submissionNumber,
      workOrderId: t.workOrderId,
      workOrderCode: t.workOrder?.code ?? null,
      workOrderYear: t.workOrder?.serviceDate
        ? String(t.workOrder.serviceDate.getUTCFullYear())
        : null,
      customerName: t.customer.name,
      // as the client wrote it (well names hold "-" and "/")
      location: t.locationLabel ?? t.workOrder?.location?.name ?? null,
      serviceDate: day ?? '—',
      amount,
      amountLabel: moneyLabel(amount),
      // No NetSuite transaction id is stored for tickets (nothing was exported).
      netsuiteIdLabel: null,
      approvalStatus: t.approvalStatus,
      netsuiteStatus: s.ns,
      netsuiteLabel: s.label,
      exportStatus: s.exportStatus,
      actionStatus: s.action,
      workflowStep: t.workflowStep,
      ready: s.ready,
      notReady: s.notReady,
      sent: s.sent,
      failed: s.failed,
      needsReview: s.needsReview,
      prePlatform: s.prePlatform,
      day,
    };
  });

  const status = (params.status ?? '').toUpperCase();
  const listed = status
    ? rows.filter((r) => r.exportStatus === status)
    : [...rows];
  const keys: Record<
    string,
    (r: (typeof rows)[number]) => string | number | null
  > = {
    customer: (r) => r.customerName.toUpperCase(),
    amount: (r) => r.amount,
    export: (r) => r.exportStatus,
  };
  sortRows(
    listed,
    keys[params.sort ?? ''] ?? ((r) => r.day),
    params.direction === 'asc' ? 'asc' : 'desc',
  );

  const ready = rows.filter((r) => r.ready);
  // Sent tickets of the current pay cycle (by job date: no send time is stored).
  const sent = rows.filter(
    (r) => r.sent && r.day != null && r.day >= cycle.from && r.day <= cycle.to,
  );
  const corrected = rows.filter((r) => r.netsuiteStatus.includes('CORRECTED'));
  const review = rows.filter((r) => r.needsReview);
  const prePlatform = rows.filter((r) => r.prePlatform).length;
  const sum = (list: typeof rows) =>
    money(list.reduce((s, r) => s + r.amount, 0));
  const { items, total, page, pageSize } = pageOf(
    listed,
    params.page,
    params.pageSize,
  );

  return {
    data: {
      kpis: {
        ready: ready.length,
        readyValue: sum(ready),
        readyValueLabel: moneyLabel(sum(ready)),
        readyMeta: prePlatform
          ? `${prePlatform} PRE-PLATFORM, NOT SENT FROM HERE`
          : moneyLabel(sum(ready)),
        sent: sent.length,
        sentValueLabel: moneyLabel(sum(sent)),
        sentMeta: `${pay.cycle?.code ?? `${cycle.from} – ${cycle.to}`} · ${moneyLabel(sum(sent))}`,
        corrected: corrected.length,
        correctedMeta: 'MARKED UPDATED IN NETSUITE',
        failed: review.length,
        failedMeta: review.length
          ? 'OVER BILLED, NOT BILL, MISSING TIME OR FAILED'
          : 'NONE',
      },
      items,
      total,
      page,
      pageSize,
      statusCounts: countBy(rows, (r) => r.exportStatus),
      connected: false,
      notConnected: NETSUITE_NOT_CONNECTED,
    },
  };
}

async function listTicket(prisma: PrismaService, id: string) {
  const t = await prisma.salesTicket.findFirst({
    where: { OR: [{ id }, { code: id }], archivedAt: null },
    select: { ...LIST_SELECT, detailPacket: true },
  });
  if (!t) throw new NotFoundException('Sales ticket not found');
  return t;
}

/** One ticket to NetSuite: the API checks it is ready, then refuses: there is no NetSuite connection. */
export async function sendToNetsuite(
  prisma: PrismaService,
  id: string,
): Promise<never> {
  const t = await listTicket(prisma, id);
  const [linked, window] = await Promise.all([
    linkedTicketHours(prisma, [t.id]),
    timeDataWindow(prisma),
  ]);
  const s = netsuiteState(t, ticketHours(t, linked, window).recon);
  throw new ConflictException(s.notReady ?? NETSUITE_NOT_CONNECTED);
}

/** Export every ready ticket: refused, nothing is connected. */
export function exportReadyToNetsuite(): never {
  throw new ConflictException(NETSUITE_NOT_CONNECTED);
}

/** What is recorded about a ticket's NetSuite sends; nothing is filled in. */
export async function netsuiteError(prisma: PrismaService, id: string) {
  const row = await prisma.salesTicket.findFirst({
    where: { OR: [{ id }, { code: id }], archivedAt: null },
    include: {
      customer: { select: { id: true, name: true } },
      workOrder: { select: { id: true, code: true, submissionNumber: true } },
    },
  });
  if (!row) throw new NotFoundException('Sales ticket not found');
  const packet = packetOf(row);
  const recorded = packet.netsuiteError ?? null;
  const attempts =
    typeof recorded?.attempts === 'number' ? recorded.attempts : 0;
  // The client's line items on the work order (sales and other revenue), as the sales ticket screen lists them.
  const [client] = row.workOrder
    ? await prisma.$queryRaw<Array<{ n: number }>>`
        SELECT (CASE WHEN jsonb_typeof(payload->'sales_line_items') = 'array' THEN jsonb_array_length(payload->'sales_line_items') ELSE 0 END
          + CASE WHEN jsonb_typeof(payload->'other_revenue_line_items') = 'array' THEN jsonb_array_length(payload->'other_revenue_line_items') ELSE 0 END)::int AS n
        FROM "HandoffRecord"
        WHERE dataset = 'work_order' AND ("recordKey" = ${row.workOrder.submissionNumber ?? ''} OR payload->>'wo_number' = ${row.workOrder.code})
        LIMIT 1`
    : [];
  const amount = money((await ticketTotals(prisma, [row.id])).get(row.id) ?? ticketValue(row));
  const ns = (row.netsuiteStatus ?? 'NOT_SENT').toUpperCase();

  return {
    data: {
      id: row.id,
      code: row.code,
      title: `${recorded ? 'NETSUITE ERROR' : 'NETSUITE SEND'} · ${row.code}`,
      status: recorded ? 'FAILED' : 'NO ERROR',
      hasError: !!recorded,
      occurredLabel: attempts
        ? `${attempts} ATTEMPT${attempts === 1 ? '' : 'S'}`
        : '—',
      salesTicket: row.code,
      stNumbers: row.submissionNumber,
      workOrder: row.workOrder?.code ?? '—',
      workOrderId: row.workOrderId,
      customer: row.customer.name.toUpperCase(),
      customerId: row.customer.id,
      errorCode: recorded?.code ?? '—',
      message:
        recorded?.message ??
        'NO NETSUITE SEND FAILURE IS RECORDED FOR THIS TICKET',
      syncLog: Array.isArray(recorded?.syncLog) ? recorded.syncLog : [],
      affected: {
        invoice: recorded?.invoice ?? '—',
        amountLabel: moneyLabel(amount),
        lineItems: ticketLines(packet)?.length ?? client?.n ?? 0,
        netsuiteResult:
          recorded?.result ??
          (ns === 'PRE_PLATFORM' ? 'PRE-PLATFORM' : ns.replace(/_/g, ' ')),
      },
      resolution: Array.isArray(recorded?.resolution)
        ? recorded.resolution
        : [],
      followUp: recorded?.followUp === true,
      attempts,
      connected: false,
      notConnected: NETSUITE_NOT_CONNECTED,
    },
  };
}

export async function markNetsuiteFollowUp(
  prisma: PrismaService,
  id: string,
  user: AuthUser,
) {
  const row = await listTicket(prisma, id);
  const packet = packetOf(row);
  if (!packet.netsuiteError) throw new ConflictException(NO_RECORDED_FAILURE);
  packet.netsuiteError = {
    ...packet.netsuiteError,
    followUp: true,
    followUpBy: asciiSafe(await actorName(prisma, user)),
    followUpWhen: yardStamp(new Date()),
  };
  await prisma.salesTicket.update({
    where: { id: row.id },
    data: { detailPacket: packet as Prisma.InputJsonValue },
  });
  return netsuiteError(prisma, row.id);
}

/** Retry a failed send: refused, nothing is connected (no attempt is logged, nothing changes). */
export async function retryNetsuiteSend(
  prisma: PrismaService,
  id: string,
): Promise<never> {
  const row = await listTicket(prisma, id);
  throw new ConflictException(
    packetOf(row).netsuiteError ? NETSUITE_NOT_CONNECTED : NO_RECORDED_FAILURE,
  );
}
