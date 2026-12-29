import { Injectable } from '@nestjs/common';
import {
  AdditionalFormStatus,
  CrmRecordStatus,
  DispatchAssignmentStatus,
  EmployeeStatus,
  FormCorrectionStatus,
  HrGpsFlagDecision,
  Prisma,
  SalesTicketStatus,
  TimeEditRequestStatus,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { openWorkOrderWhere } from '../../crm/common/open-jobs.util';
import { cycleWorkOrderGaps, opsPayCycle } from '../common/cycle-work-orders';
import { inTimeWindow, linkedTicketHours, reconcileTicket, timeDataWindow, workedHoursOf } from '../common/ticket-hours';
import { NOT_STAFF } from '../../hr/employees/staff';
import { workOrdersWithFiledForms } from '../common/filed-forms';
import {
  cycleStatus,
  cycleStatusLabel,
  dashboardCycle,
  paidDates,
} from '../../hr/pay-cycle/cycle-calendar';
import { yardTodayYmd } from '../../common/utils/yard-time.util';

const num = (v: unknown) => (v == null ? 0 : Number(v));
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);
const DAY = 86_400_000;

/** How many cycles end in the cycle's year, by rule R1 (14-day cycles numbered from 01 by the year of their end date). */
export function cyclesInYear(cycleNumber: number, endDate: Date) {
  return (
    cycleNumber +
    Math.floor(
      (Date.UTC(endDate.getUTCFullYear(), 11, 31) - endDate.getTime()) /
        (14 * DAY),
    )
  );
}

/** "Locks in" for an open cycle: the time left to its lock, "Not set" when the cycle has no lock time. */
export function lockLabel(lockAt: Date | null, now: Date) {
  if (!lockAt) return 'Not set';
  const ms = lockAt.getTime() - now.getTime();
  if (ms <= 0) return 'LOCKED';
  const hours = Math.floor(ms / 3_600_000);
  const days = Math.floor(hours / 24);
  return days > 0 ? `${days} DAY ${hours % 24}H` : `${hours}H`;
}

/** Operations dashboard "cockpit" sections (Figma: Operations · Dashboard). */
@Injectable()
export class OpsCockpitService {
  constructor(private readonly prisma: PrismaService) {}

  /** Every pay cycle, newest first, for the cycle picker; status worked out from today (yard day). */
  async cycles() {
    const rows = await this.prisma.payCycle.findMany({
      orderBy: { startDate: 'desc' },
      select: {
        id: true,
        code: true,
        startDate: true,
        endDate: true,
        status: true,
        closedAt: true,
      },
    });
    const today = yardTodayYmd();
    const paid = await paidDates(this.prisma);
    return {
      data: rows.map((c) => ({
        id: c.id,
        code: c.code,
        startDate: c.startDate.toISOString(),
        endDate: c.endDate.toISOString(),
        status: cycleStatusLabel(
          cycleStatus(c, today, paid.get(c.code)),
          paid.get(c.code),
        ),
      })),
    };
  }

  /** Work orders whose forms are done: marked complete, or with a filed form (the WO Forms tab rule). */
  private async formsDone<
    T extends { id: string; code: string; formsCompletedAt: Date | null },
  >(rows: T[]) {
    const filed = await workOrdersWithFiledForms(
      this.prisma,
      rows.filter((r) => !r.formsCompletedAt),
    );
    return rows.filter((r) => r.formsCompletedAt || filed.has(r.id));
  }

  async cockpit(cycleId?: string) {
    const now = new Date();
    const shown = await dashboardCycle(this.prisma, now, cycleId);
    const { cycle, start, end, endExclusive, inCycle } = await opsPayCycle(
      this.prisma,
      now,
      shown.cycle?.id,
    );
    const todayYmd = yardTodayYmd(now);
    // Work dates, on-call days and dispatch dates are date-only (UTC midnight of the yard day).
    const today = new Date(`${todayYmd}T00:00:00.000Z`);
    const tomorrow = new Date(today.getTime() + DAY);

    const billedStatuses: SalesTicketStatus[] = [SalesTicketStatus.APPROVED, SalesTicketStatus.ADJUSTED];

    const [
      cycleTotal,
      cycleBilledWos,
      { noTicket: cycleNoTicket, docsMissing },
      workedAgg,
      billedTickets,
      returnedTickets,
      cycleRecon,
      allTicketsInCycle,
      timeEdits,
      pendingCloseoutsNoPo,
      clockedIn,
      activeEmployees,
      onCallToday,
      devices,
      addlForms,
      corrections,
      gpsFlags,
      dRows,
      blockedAssignments,
      historicRate,
    ] = await Promise.all([
      this.prisma.workOrder.count({ where: inCycle }),
      // Approved = forms done and an approved ticket; the forms part is checked below.
      this.prisma.workOrder.findMany({
        where: {
          ...inCycle,
          salesTickets: {
            some: { status: { in: billedStatuses }, archivedAt: null },
          },
        },
        select: { id: true, code: true, formsCompletedAt: true },
      }),
      cycleWorkOrderGaps(this.prisma, inCycle),
      this.prisma.timeEntry.aggregate({
        _sum: { hours: true },
        where: {
          workDate: { gte: start, lt: endExclusive },
          billable: true,
          duplicateOfId: null,
          archivedAt: null,
        },
      }),
      this.prisma.salesTicket.findMany({
        where: {
          status: { in: billedStatuses },
          archivedAt: null,
          workOrder: { serviceDate: { gte: start, lt: endExclusive } },
        },
        select: { submittedHours: true, submittedValue: true, adjustedValue: true },
      }),
      this.prisma.salesTicket.count({ where: { status: SalesTicketStatus.RETURNED } }),
      // Under / over billed the billing screen's way: billed hours vs the ticket's linked worked hours.
      this.prisma.salesTicket.findMany({
        where: { archivedAt: null, workOrder: { serviceDate: { gte: start, lt: endExclusive } } },
        select: { id: true, workedHours: true, billedHours: true, reconciliation: true, workOrder: { select: { serviceDate: true } } },
      }).then(async (tickets) => {
        const [linked, window] = await Promise.all([
          linkedTicketHours(this.prisma, tickets.map((t) => t.id)),
          timeDataWindow(this.prisma),
        ]);
        return tickets.map((t) =>
          reconcileTicket(
            t.reconciliation,
            workedHoursOf(t.workedHours != null ? num(t.workedHours) : null, linked.get(t.id)),
            t.billedHours != null ? num(t.billedHours) : null,
            inTimeWindow(window, t.workOrder?.serviceDate?.toISOString().slice(0, 10)),
          ),
        );
      }),
      this.prisma.salesTicket.findMany({
        where: {
          archivedAt: null,
          workOrder: { serviceDate: { gte: start, lt: endExclusive } },
        },
        select: { status: true, submittedValue: true, adjustedValue: true },
      }),
      this.prisma.timeEditRequest.count({
        where: { status: { in: [TimeEditRequestStatus.PENDING, TimeEditRequestStatus.NEEDS_CLARIFICATION] } },
      }),
      this.prisma.workOrder.count({
        where: { ...inCycle, closeoutReviews: { some: { purchaseOrders: { equals: Prisma.DbNull } } } },
      }),
      this.prisma.timeEntry.count({ where: { workDate: today, clockIn: { not: null }, clockOut: null } }),
      // Same crew definition as the HR dashboard: imported EXT- contact records are not crew.
      this.prisma.employee.count({
        where: { status: { not: EmployeeStatus.OFFLINE }, NOT: NOT_STAFF },
      }),
      this.prisma.onCallAssignment.count({ where: { date: today, employeeId: { not: null } } }),
      this.prisma.fieldDevice.findMany({
        select: { technician: true, truck: true, status: true, failed: true, queued: true, attention: true, lastSyncLabel: true, statusLabel: true, platform: true, connectivity: true, sessionLabel: true },
      }),
      this.prisma.additionalFormRequest.count({ where: { status: AdditionalFormStatus.PENDING } }),
      this.prisma.formCorrectionRequest.count({
        where: { status: { in: [FormCorrectionStatus.OPEN, FormCorrectionStatus.RESUBMITTED, FormCorrectionStatus.NEEDS_INFO] } },
      }),
      this.prisma.hrGpsFlag.count({
        where: { decision: { in: [HrGpsFlagDecision.PENDING, HrGpsFlagDecision.MORE_INFO] } },
      }),
      this.prisma.dispatchAssignment.groupBy({
        by: ['status'],
        _count: { _all: true },
        where: { scheduledDate: { gte: today }, status: { not: DispatchAssignmentStatus.CANCELLED } },
      }),
      this.prisma.dispatchAssignment.findMany({
        where: {
          scheduledDate: { gte: today, lt: tomorrow },
          workOrder: { status: CrmRecordStatus.IN_PROGRESS, archivedAt: null, formsCompletedAt: null },
          employeeId: { not: null },
        },
        select: {
          employeeId: true,
          employee: { select: { firstName: true, lastName: true } },
          workOrder: {
            select: { id: true, code: true, formsCompletedAt: true },
          },
        },
      }),
      this.prisma.salesTicket.aggregate({
        _sum: { submittedHours: true, submittedValue: true },
        where: { status: { in: billedStatuses } },
      }),
    ]);


    // ---- pay cycle lock bar
    const cycleApproved = (await this.formsDone(cycleBilledWos)).length;
    const cycleBlocked = cycleNoTicket;
    const cycleNotReady = Math.max(0, cycleTotal - cycleApproved - cycleBlocked);
    const totalDays = Math.max(
      1,
      Math.round((end.getTime() - start.getTime()) / DAY) + 1,
    );
    const day = Math.min(
      totalDays,
      Math.max(1, Math.round((today.getTime() - start.getTime()) / DAY) + 1),
    );
    const state = cycle ? cycleStatus(cycle, todayYmd, shown.paidOn) : 'OPEN';

    // ---- unbilled
    const workedHours = num(workedAgg._sum.hours);
    const billedHours = billedTickets.reduce((a, t) => a + num(t.submittedHours), 0);
    const billedValue = billedTickets.reduce((a, t) => a + num(t.adjustedValue ?? t.submittedValue), 0);
    // $/hour from this cycle's billed tickets; early in a cycle nothing is billed yet,
    // so fall back to the all-time billed rate instead of valuing the hours at $0.
    const historicHours = num(historicRate._sum.submittedHours);
    const rate =
      billedHours > 0
        ? billedValue / billedHours
        : historicHours > 0
          ? num(historicRate._sum.submittedValue) / historicHours
          : 0;
    const unbilledHours = Math.max(0, workedHours - billedHours);
    const workedValue = workedHours * rate;

    // ---- ticket match: one measure, so matched + under + over + missing = total
    const matched = cycleRecon.filter((r) => r === 'MATCHED').length;
    const under = cycleRecon.filter((r) => r === 'UNDER_BILLED').length;
    const over = cycleRecon.filter((r) => r === 'OVER_BILLED').length;
    const matchTotal = cycleRecon.length + cycleNoTicket;

    // ---- dispatch
    const dispatchBy = Object.fromEntries(dRows.map((r) => [r.status, r._count._all]));

    // ---- netsuite
    const nsValue = allTicketsInCycle
      .filter((t) => billedStatuses.includes(t.status))
      .reduce((a, t) => a + num(t.adjustedValue ?? t.submittedValue), 0);
    const nsBy = (s: SalesTicketStatus[]) => allTicketsInCycle.filter((t) => s.includes(t.status)).length;

    // ---- mobile sync
    const synced = devices.filter((d) => !d.attention && d.failed === 0 && d.queued === 0).length;
    const failed = devices.filter((d) => d.failed > 0).length;
    const queued = devices.filter((d) => d.queued > 0 && d.failed === 0).length;
    const offline = devices.filter((d) => (d.connectivity ?? '').toLowerCase().includes('offline')).length;
    const unsyncedDevices = devices.filter((d) => d.attention);
    // One person can have several devices: crew counts people.
    const unsyncedPeople = [
      ...new Set(unsyncedDevices.map((d) => d.technician.trim())),
    ];

    const initials = (n: string) => {
      const p = n.trim().split(/\s+/);
      return p.length > 1 ? `${p[0]![0]}. ${p.slice(1).join(' ')}`.toUpperCase() : n.toUpperCase();
    };
    const formsDoneWos = new Set(
      (await this.formsDone(blockedAssignments.map((a) => a.workOrder))).map(
        (w) => w.id,
      ),
    );
    // One name per person, even when they hold several blocked jobs today.
    const blockedNames = [
      ...new Map(
        blockedAssignments
          .filter((a) => a.employee && !formsDoneWos.has(a.workOrder.id))
          .map((a) => [
            a.employeeId,
            `${a.employee!.firstName[0]}. ${a.employee!.lastName}`.toUpperCase(),
          ]),
      ).values(),
    ];

    return {
      data: {
        period: shown.period,
        cycle: {
          label: cycle?.label ?? '—',
          cycleNumber: cycle?.cycleNumber ?? 0,
          cycleCount: cycle
            ? cyclesInYear(cycle.cycleNumber, cycle.endDate)
            : 0,
          startDate: start.toISOString(),
          endDate: end.toISOString(),
          lockAt: cycle?.lockAt?.toISOString() ?? null,
          status: cycleStatusLabel(state, shown.paidOn),
          lockIn:
            state === 'OPEN'
              ? lockLabel(cycle?.lockAt ?? null, now)
              : cycleStatusLabel(state, shown.paidOn),
          day,
          totalDays,
          approved: cycleApproved,
          notReady: cycleNotReady,
          blocked: cycleBlocked,
          total: cycleTotal,
          lockDay: end.toISOString(),
        },
        unbilled: {
          value: Math.max(0, workedValue - billedValue),
          valueIsEstimate: true,
          unbilledHours,
          ticketsNeedCorrection: returnedTickets,
          workedHours,
          workedValue,
          billedHours,
          billedValue,
          billedPct: pct(billedHours, workedHours),
          unbilledPct: workedHours > 0 ? 100 - pct(billedHours, workedHours) : 0,
        },
        blockers: {
          missingSalesTicket: { count: cycleNoTicket, workOrders: cycleNoTicket },
          missingRequiredDocs: { count: docsMissing },
          poMissing: { count: pendingCloseoutsNoPo },
          timeEditsPending: { count: timeEdits },
        },
        liveCrew: {
          total: activeEmployees,
          clockedIn,
          onCall: onCallToday,
          blocked: blockedNames.length,
          unsynced: unsyncedPeople.length,
          standby: Math.max(0, activeEmployees - clockedIn - onCallToday),
          blockedNames,
          unsyncedNames: unsyncedPeople.map(initials),
        },
        techRequests: { additionalForms: addlForms, formCorrections: corrections, gpsFlags },
        ticketMatch: {
          matchedPct: pct(matched, matchTotal),
          matched,
          total: matchTotal,
          under,
          over,
          // Work orders with no ticket, and tickets whose worked or billed hours are unknown.
          missing: matchTotal - matched - under - over,
        },
        dispatch: {
          toDispatch: dispatchBy[DispatchAssignmentStatus.TO_DISPATCH] ?? 0,
          posted: dispatchBy[DispatchAssignmentStatus.POSTED] ?? 0,
          declined: dispatchBy[DispatchAssignmentStatus.DECLINED] ?? 0,
          readyToStart: dispatchBy[DispatchAssignmentStatus.ACCEPTED] ?? 0,
        },
        netsuite: {
          value: nsValue,
          tickets: allTicketsInCycle.length,
          approved: nsBy(billedStatuses),
          pending: nsBy([SalesTicketStatus.SUBMITTED, SalesTicketStatus.UNDER_REVIEW]),
          returned: nsBy([SalesTicketStatus.RETURNED]),
          heldUntilCorrections: returnedTickets,
        },
        mobileSync: {
          upToDate: synced,
          failed,
          queued,
          offline,
          attentionMore: Math.max(0, unsyncedDevices.length - 2),
          attention: unsyncedDevices.slice(0, 2).map((d) => ({
            who: `${initials(d.technician)} • ${d.truck}`.toUpperCase(),
            detail: (d.sessionLabel ?? d.statusLabel ?? d.lastSyncLabel).toUpperCase(),
          })),
        },
      },
    };
  }
}
