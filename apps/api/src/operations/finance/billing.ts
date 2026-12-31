import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { YARD_TZ, yardYmd } from '../../common/utils/yard-time.util';
import { actorName } from '../../hr/payroll-review/cycle-checks';
import { filedForms } from '../common/filed-forms';
import { opsPayCycle } from '../common/cycle-work-orders';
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

/** Billing reconciliation and the NetSuite handoff queue (GET/PATCH /operations/billing, /operations/netsuite). */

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

export type BillingListParams = {
  q?: string;
  status?: string;
  sort?: string;
  direction?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
  cycleId?: string;
};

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

/** Where a record sits in its list (0 = not in it) and the ones before and after it. */
export function neighborsIn(rows: { id: string }[], id: string) {
  const at = rows.findIndex((r) => r.id === id);
  return {
    position: at + 1,
    total: rows.length,
    previousId: rows[at - 1]?.id ?? null,
    nextId: rows[at + 1]?.id ?? null,
  };
}

/** The tickets of one pay cycle (job date; `cycleId=all` for every ticket), and those the filters list, in list order. */
async function billingRows(prisma: PrismaService, params: BillingListParams) {
  const allTime = params.cycleId === 'all';
  const pay = allTime
    ? null
    : await opsPayCycle(prisma, new Date(), params.cycleId || undefined);
  const range = pay ? { from: yardYmd(pay.start), to: yardYmd(pay.end) } : null;
  const q = params.q?.trim();
  const where: Prisma.SalesTicketWhereInput = {
    archivedAt: null,
    AND: [
      ...(range
        ? [
            {
              OR: [
                { jobDateLabel: { gte: range.from, lte: range.to } },
                {
                  jobDateLabel: null,
                  workOrder: {
                    serviceDate: {
                      gte: new Date(`${range.from}T00:00:00.000Z`),
                      lte: new Date(`${range.to}T00:00:00.000Z`),
                    },
                  },
                },
              ],
            },
          ]
        : []),
      ...(q ? [ticketSearch(q)] : []),
    ],
  };
  const [tickets, totals, linked, window] = await Promise.all([
    findAllTickets(prisma, { where, select: LIST_SELECT }),
    ticketTotals(prisma),
    linkedTicketHours(prisma),
    timeDataWindow(prisma),
  ]);

  const rows = tickets.map((t) => {
    const { worked, billed, delta, recon } = ticketHours(t, linked, window);
    const amount = money(totals.get(t.id) ?? ticketValue(t));
    // No ticket rate = the dollar value of an hours gap is unknown.
    const rate = money(t.submittedRate);
    const issueValue =
      delta != null && rate ? money(Math.abs(delta) * rate) : null;
    const tech = techLabel(t.employee);
    const ns = netsuiteState(t, recon);
    return {
      id: t.id,
      code: t.code,
      stNumbers: t.submissionNumber,
      workOrderId: t.workOrderId,
      workOrderCode: t.workOrder?.code ?? null,
      workOrderYear: t.workOrder?.serviceDate
        ? String(t.workOrder.serviceDate.getUTCFullYear())
        : null,
      customerName: t.customer.name,
      locationLabel: t.locationLabel ?? t.workOrder?.location?.name ?? null,
      // The technician who filed the ticket; the customer is a separate column.
      submittedBy: tech,
      employsName: tech,
      employsCompany: t.customer.name.toUpperCase(),
      reconciliation: recon,
      reconciliationLabel: recon.replace(/_/g, ' '),
      workedHours: worked,
      billedHours: billed,
      deltaHours: delta,
      workedLabel: hoursLabel(worked),
      billedLabel: hoursLabel(billed),
      differenceLabel: signed(delta),
      netsuiteStatus: ns.label,
      ready: ns.ready,
      amount,
      amountLabel: moneyLabel(amount),
      issueValue,
      issueLabel:
        t.issueLabel ?? (issueValue != null ? moneyLabel(issueValue) : '—'),
      approvalStatus: t.approvalStatus,
      jobDateLabel: dayOf(t),
    };
  });

  const status = (params.status ?? '').toUpperCase();
  const listed = rows.filter((r) =>
    status === 'ALL'
      ? true
      : status
        ? r.reconciliation === status
        : // Looked up by number or name, a ticket is found whatever its state.
          params.q?.trim() || EXCEPTION_STATUSES.includes(r.reconciliation),
  );
  const keys: Record<
    string,
    (r: (typeof rows)[number]) => string | number | null
  > = {
    customer: (r) => r.customerName.toUpperCase(),
    difference: (r) => (r.deltaHours == null ? null : Math.abs(r.deltaHours)),
    amount: (r) => r.amount,
  };
  sortRows(
    listed,
    keys[params.sort ?? ''] ?? ((r) => r.jobDateLabel),
    params.direction === 'asc' ? 'asc' : 'desc',
  );
  return { pay, range, rows, listed, linked, window };
}

/** Billing reconciliation list, paged, with its figures. */
export async function billingOverview(
  prisma: PrismaService,
  params: BillingListParams = {},
) {
  const { pay, range, rows, listed } = await billingRows(prisma, params);

  const of = (...s: string[]) =>
    rows.filter((r) => s.includes(r.reconciliation));
  const under = of('UNDER_BILLED');
  const over = of('OVER_BILLED');
  const missing = of('MISSING_TIME', 'NOT_BILL');
  const matched = of('MATCHED', 'BILLED');
  // Matched share of the tickets that can be reconciled (worked and billed hours both known).
  const reconcilable = rows.filter(
    (r) => r.workedHours != null && r.billedHours != null,
  ).length;
  const exceptions = rows.filter((r) =>
    EXCEPTION_STATUSES.includes(r.reconciliation),
  ).length;
  const underValue = money(under.reduce((s, r) => s + (r.issueValue ?? 0), 0));
  const underNoRate = under.filter((r) => r.issueValue == null).length;
  const underHours = under.reduce((s, r) => s + Math.abs(r.deltaHours ?? 0), 0);
  const ready = rows.filter((r) => r.ready);
  const readyValue = money(ready.reduce((s, r) => s + r.amount, 0));
  const cycleLabel = !range
    ? 'ALL TIME'
    : `${pay?.cycle?.code ? `${pay.cycle.code} · ` : ''}${range.from} – ${range.to}`;

  return {
    data: {
      kpis: {
        ticketsThisCycle: rows.length,
        cycleLabel,
        matched: matched.length,
        matchedPct: reconcilable
          ? Math.round((matched.length / reconcilable) * 100)
          : 0,
        reconcilable,
        needsCorrection: exceptions,
        needsCorrectionMeta: `${under.length} UNDER · ${over.length} OVER · ${missing.length} MISSING DATA`,
        unbilledValue: underValue,
        unbilledValueLabel: moneyLabel(underValue),
        unbilledMeta: `${underHours.toFixed(1)} H UNDERBILLED${underNoRate ? ` · ${underNoRate} NO RATE` : ''}`,
        readyForNetsuite: ready.length,
        readyForNetsuiteValueLabel: moneyLabel(readyValue),
        // legacy aliases
        variances: exceptions,
        underbilled: under.length,
        overbilled: over.length,
        missing: missing.length,
        underValue,
        underValueLabel: moneyLabel(underValue),
        periodLabel: cycleLabel,
      },
      ...pageOf(listed, params.page, params.pageSize),
      statusCounts: countBy(rows, (r) => r.reconciliation),
      cycle: range
        ? {
            id: pay?.cycle?.id ?? null,
            code: pay?.cycle?.code ?? null,
            ...range,
          }
        : null,
    },
  };
}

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

/** `list`: the filters of the list the ticket was opened from, for Previous / Next; without a cycle, every exception. */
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
    include: {
      customer: { select: { id: true, name: true } },
      workOrder: {
        select: {
          id: true,
          code: true,
          scheduledStart: true,
          scheduledEnd: true,
          serviceDate: true,
          location: { select: { name: true, county: true, city: true } },
        },
      },
      employee: { select: { firstName: true, lastName: true } },
    },
  });
  if (!t) throw new NotFoundException('Billing reconciliation not found');

  const packet = packetOf(t);
  const [linkedEntries, { listed, linked, window }, formPo, basis] =
    await Promise.all([
      prisma.timeEntry.findMany({
        // a client row that repeats another entry (duplicateOfId) is not listed twice
        where: { salesTicketId: t.id, archivedAt: null, duplicateOfId: null },
        orderBy: [{ workDate: 'asc' }, { clockIn: 'asc' }],
        select: {
          employeeId: true,
          workDate: true,
          clockIn: true,
          clockOut: true,
          hours: true,
          category: true,
          billable: true,
          status: true,
          employee: { select: { firstName: true, lastName: true } },
        },
      }),
      billingRows(prisma, {
        ...list,
        cycleId: list.cycleId === 'current' ? undefined : list.cycleId || 'all',
      }),
      packet.locationCard?.poNumber
        ? null
        : ticketPoNumber(prisma, t.submissionNumber),
      workedBasis(prisma, t.submissionNumber),
    ]);
  const {
    worked,
    billed: billedKnown,
    delta: knownDelta,
    recon,
  } = ticketHours(t, linked, window);
  const billed = billedKnown ?? 0;
  const delta = knownDelta ?? 0;
  const rate = money(t.submittedRate);
  const unbilled = money(Math.abs(delta) * rate);
  // Over billed = billed more than worked; otherwise the gap is worked time not billed.
  const varianceWord = delta > 0 ? 'OVER BILLED' : 'UNBILLED';
  const span = jobSpan(linkedEntries);
  const ns = netsuiteState(t, recon);
  // No sample fallbacks: an imported ticket shows its own values or a dash.
  const tech = techLabel(t.employee);
  const jobDate = dayOf(t) ?? '—';
  const location =
    t.locationLabel ??
    t.workOrder?.location?.name ??
    packet.summary?.location ??
    '—';

  // Non-billable and training time is listed but is not job time.
  const counts = (e: (typeof linkedEntries)[number]) =>
    e.billable && (e.category === 'REGULAR' || e.category === 'OVERTIME');
  const techTime = linkedEntries.length
    ? linkedEntries.map((e) => ({
        name: techLabel(e.employee),
        employeeId: e.employeeId,
        date: e.workDate.toISOString().slice(0, 10),
        clockIn: e.clockIn ?? '—',
        clockOut: e.clockOut ?? '—',
        hours: hours(e.hours),
        billable: counts(e) ? `${hours(e.hours)}H` : 'NOT BILLABLE',
        category: e.category.replace(/_/g, ' '),
        status: e.status,
      }))
    : Array.isArray(packet.techTime)
      ? packet.techTime
      : [];
  const techs = [
    ...new Map(
      linkedEntries.map((e) => [
        e.employeeId,
        { name: techLabel(e.employee), id: e.employeeId },
      ]),
    ).values(),
  ].filter((e) => e.name !== '—');
  const listedHours = hours(
    linkedEntries.filter(counts).reduce((s, e) => s + Number(e.hours), 0),
  );

  // Imported tickets carry no packet docs: use the forms filed on the work order (as the WO page lists them).
  const compliance =
    Array.isArray(packet.complianceDocs) && packet.complianceDocs.length
      ? packet.complianceDocs
      : t.workOrder
        ? await filedForms(prisma, t.workOrder.id, t.workOrder.code)
        : [];
  const submittedCount = compliance.filter(
    (d: any) => String(d.status).toUpperCase() === 'SUBMITTED',
  ).length;

  const unknown =
    worked == null && billedKnown == null
      ? 'NO WORKED OR BILLED HOURS ON RECORD'
      : worked == null
        ? 'NO WORKED HOURS ON RECORD'
        : 'NO HOURLY BILLING ON THE TICKET';
  const noWorked = inTimeWindow(window, dayOf(t))
    ? 'NO TIME ENTRY CARRIES THIS TICKET NUMBER'
    : 'NO TIMESHEETS IN THE CLIENT DATA FOR THIS DATE';

  return {
    data: {
      id: t.id,
      code: t.code,
      stNumbers: t.submissionNumber,
      billingFlag: recon.replace(/_/g, ''),
      reconciliation: recon,
      statusLabel: recon.replace(/_/g, ' '),
      headerBreadcrumb: `Billing Reconciliation / ${t.workOrder?.code ?? t.code}`,
      title: 'BILLING RECONCILIATION DETAIL',
      subtitle: `${t.customer.name.toUpperCase()} · ${String(location).toUpperCase()} · ${jobDate}`,
      neighbors: neighborsIn(listed, t.id),
      workOrder: {
        id: t.workOrderId,
        code: t.workOrder?.code ?? '—',
        location: [
          location,
          t.workOrder?.location?.county,
          t.workOrder?.location?.city,
        ]
          .filter(Boolean)
          .join(' · ')
          .toUpperCase(),
        serviceDate: jobDate,
        customer: t.customer.name.toUpperCase(),
        customerId: t.customer.id,
        // The technicians on the ticket's time, else the one who filed it.
        assigned: techs.length
          ? techs
          : tech !== '—'
            ? [{ name: tech, id: t.employeeId }]
            : [],
        // Imported jobs have no schedule: the linked time's first clock-in and last clock-out.
        jobStart: t.workOrder?.scheduledStart ?? span.start ?? '—',
        jobEnd: t.workOrder?.scheduledEnd ?? span.end ?? '—',
      },
      salesTicket: {
        id: t.id,
        code: t.code,
        linkedLabel: `${t.code} LINKED`,
        hoursLabel:
          billedKnown == null
            ? 'NO HOURLY LINE BILLED'
            : `${billed.toFixed(1)} SITE SAFETY HOURS BILLED`,
        source: 'SALES TICKET',
        poNumber: packet.locationCard?.poNumber ?? formPo ?? '—',
        status: recon.replace(/_/g, ' '),
      },
      netsuiteCorrection: {
        status: packet.netsuiteCorrection?.status ?? ns.label,
        type: knownDelta == null ? '—' : `${Math.abs(delta).toFixed(1)} H`,
        action:
          knownDelta == null
            ? `UNKNOWN · ${unknown}`
            : delta === 0
              ? 'NONE · BILLED HOURS MATCH WORKED HOURS'
              : rate
                ? `REVIEW ${Math.abs(delta).toFixed(1)} H ${varianceWord} · ${moneyLabel(unbilled)} AT $${rate}/H`
                : `REVIEW ${Math.abs(delta).toFixed(1)} H ${varianceWord} · NO RATE ON TICKET`,
        reason:
          packet.netsuiteCorrection?.reason ??
          (worked == null
            ? `${t.code} HAS NO WORKED HOURS TO COMPARE AGAINST (${noWorked}).`
            : billedKnown == null
              ? `${t.code} HAS NO BILLED HOURS; ${worked.toFixed(1)} H WORKED.`
              : `${t.code} BILLED ${billed.toFixed(1)} H AGAINST ${worked.toFixed(1)} H WORKED.${
                  delta
                    ? ` REVIEW THE ${Math.abs(delta).toFixed(1)} H${rate ? ` / ${moneyLabel(unbilled)}` : ''} VARIANCE.`
                    : ''
                }`),
        reference: packet.netsuiteCorrection?.reference ?? '',
      },
      comparison: {
        deltaLabel: knownDelta == null ? 'Δ —' : `Δ ${signed(delta, ' H')}`,
        workedHours: worked,
        workedLabel: hoursLabel(worked, ' H'),
        workedMeta:
          worked == null
            ? noWorked
            : basis
              ? `CLIENT'S RECORD: ${basis.toUpperCase()}`
              : techs.length
                ? `${techs.length} TECH${techs.length > 1 ? 'S' : ''} · ${jobDate}`
                : 'APP-LOGGED TIME',
        billedHours: billedKnown,
        billedLabel: hoursLabel(billedKnown, ' H'),
        billedMeta: `FROM ${t.code}`,
        varianceHours: knownDelta,
        varianceLabel: signed(knownDelta, ' H'),
        varianceMeta:
          knownDelta == null
            ? '—'
            : delta === 0
              ? 'MATCHED'
              : rate
                ? `${moneyLabel(unbilled)} ${varianceWord}`
                : varianceWord,
      },
      techTime,
      // The list is all time linked to the ticket; the client's R3 counts only entries that carry the ticket number.
      techTimeNote:
        worked != null && linkedEntries.length && listedHours !== worked
          ? `WORKED HOURS ARE THE CLIENT'S TOTAL (${hoursLabel(worked, ' H')}); THE ${listedHours.toFixed(1)} H OF BILLABLE TIME LISTED IS EVERY ENTRY LINKED TO THE TICKET.`
          : null,
      compliance: {
        submittedLabel: `${submittedCount} OF ${compliance.length} SUBMITTED`,
        items: compliance,
      },
      adminNotes: Array.isArray(packet.adminNotes) ? packet.adminNotes : [],
      auditHistory: Array.isArray(packet.auditNotes)
        ? packet.auditNotes.map((n: any) => ({
            when: n.when ?? '—',
            title: n.title ?? '—',
            detail: n.detail ?? '',
          }))
        : [],
      reviewed: !!packet.billingReviewedAt,
      reviewedLabel: packet.billingReviewedAt
        ? `REVIEWED ${packet.billingReviewedWhen ?? yardYmd(new Date(packet.billingReviewedAt))}${packet.billingReviewedBy ? ` BY ${packet.billingReviewedBy}` : ''}`
        : null,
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
  // A pre-platform ticket keeps the client's NetSuite status (R8); the correction is recorded on the ticket.
  const flip = updated && t.netsuiteStatus !== 'PRE_PLATFORM';
  await prisma.salesTicket.update({
    where: { id: t.id },
    data: {
      detailPacket: packet as Prisma.InputJsonValue,
      ...(flip
        ? {
            netsuiteStatus: 'CORRECTED_NETSUITE',
            workflowStep: 'CORRECTION_NEEDED',
          }
        : {}),
    },
  });
  return billingDetail(prisma, t.id);
}

/** NetSuite handoff queue: every ticket with its export status, paged, searched and sorted on the server. */
export async function netsuiteOverview(
  prisma: PrismaService,
  params: BillingListParams = {},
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
