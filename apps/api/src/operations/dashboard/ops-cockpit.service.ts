import { Injectable } from '@nestjs/common';
import {
  AdditionalFormStatus,
  CrmRecordStatus,
  DispatchAssignmentStatus,
  EmployeeStatus,
  FormCorrectionStatus,
  HrGpsFlagDecision,
  PayCycleStatus,
  Prisma,
  SalesTicketStatus,
  TimeEditRequestStatus,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { openWorkOrderWhere } from '../../crm/common/open-jobs.util';
import { workOrdersWithFiledForms } from '../common/filed-forms';

const num = (v: unknown) => (v == null ? 0 : Number(v));
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);

function lockLabel(lockAt: Date | null, now: Date) {
  if (!lockAt) return '—';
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

  async cockpit() {
    const now = new Date();
    const cycle =
      (await this.prisma.payCycle.findFirst({
        where: { status: PayCycleStatus.OPEN },
        orderBy: { startDate: 'desc' },
      })) ??
      (await this.prisma.payCycle.findFirst({ orderBy: { startDate: 'desc' } }));

    const start = cycle?.startDate ?? new Date(now.getFullYear(), now.getMonth(), 1);
    const end = cycle?.endDate ?? now;
    const endExclusive = new Date(end.getTime() + 86_400_000);
    const inCycle = { archivedAt: null as null, serviceDate: { gte: start, lt: endExclusive } };
    const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const tomorrow = new Date(today.getTime() + 86_400_000);

    const billedStatuses: SalesTicketStatus[] = [SalesTicketStatus.APPROVED, SalesTicketStatus.ADJUSTED];

    const [
      cycleTotal,
      cycleApproved,
      cycleNoTicket,
      cycleDocsMissing,
      cycleCount,
      workedAgg,
      billedTickets,
      returnedTickets,
      underTickets,
      overTickets,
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
      this.prisma.workOrder.count({
        where: { ...inCycle, formsCompletedAt: { not: null }, salesTickets: { some: { status: { in: billedStatuses } } } },
      }),
      this.prisma.workOrder.count({ where: { ...inCycle, salesTickets: { none: {} } } }),
      this.prisma.workOrder.findMany({ where: { ...inCycle, formsCompletedAt: null }, select: { id: true, code: true } }),
      this.prisma.payCycle.count(),
      this.prisma.timeEntry.aggregate({
        _sum: { hours: true },
        where: { workDate: { gte: start, lt: endExclusive }, billable: true },
      }),
      this.prisma.salesTicket.findMany({
        where: { status: { in: billedStatuses }, workOrder: { serviceDate: { gte: start, lt: endExclusive } } },
        select: { submittedHours: true, submittedValue: true, adjustedValue: true },
      }),
      this.prisma.salesTicket.count({ where: { status: SalesTicketStatus.RETURNED } }),
      this.prisma.salesTicket.count({
        where: { status: SalesTicketStatus.UNDER_REVIEW, workOrder: { serviceDate: { gte: start, lt: endExclusive } } },
      }),
      this.prisma.salesTicket.count({
        where: { status: SalesTicketStatus.ADJUSTED, workOrder: { serviceDate: { gte: start, lt: endExclusive } } },
      }),
      this.prisma.salesTicket.findMany({
        where: { workOrder: { serviceDate: { gte: start, lt: endExclusive } } },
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
        where: { status: { not: EmployeeStatus.OFFLINE }, NOT: { code: { startsWith: 'EXT-' } } },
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
        distinct: ['employeeId'],
        select: { employee: { select: { firstName: true, lastName: true } } },
      }),
      this.prisma.salesTicket.aggregate({
        _sum: { submittedHours: true, submittedValue: true },
        where: { status: { in: billedStatuses } },
      }),
    ]);

    // ---- missing docs: same rule as the work-order Forms tab (no filed form on the WO)
    const filed = await workOrdersWithFiledForms(this.prisma, cycleDocsMissing);
    const docsMissing = cycleDocsMissing.filter((w) => !filed.has(w.id)).length;

    // ---- pay cycle lock bar
    const cycleBlocked = cycleNoTicket;
    const cycleNotReady = Math.max(0, cycleTotal - cycleApproved - cycleBlocked);
    const totalDays = Math.max(1, Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1);
    const day = Math.min(totalDays, Math.max(1, Math.floor((now.getTime() - start.getTime()) / 86_400_000) + 1));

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

    // ---- ticket match
    const matched = cycleTotal - cycleNoTicket;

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

    const initials = (n: string) => {
      const p = n.trim().split(/\s+/);
      return p.length > 1 ? `${p[0]![0]}. ${p.slice(1).join(' ')}`.toUpperCase() : n.toUpperCase();
    };
    const blockedNames = blockedAssignments
      .map((a) => (a.employee ? `${a.employee.firstName[0]}. ${a.employee.lastName}`.toUpperCase() : ''))
      .filter(Boolean);

    return {
      data: {
        cycle: {
          label: cycle?.label ?? '—',
          cycleNumber: cycle?.cycleNumber ?? 0,
          cycleCount,
          startDate: start.toISOString(),
          endDate: end.toISOString(),
          lockAt: cycle?.lockAt?.toISOString() ?? null,
          lockIn: lockLabel(cycle?.lockAt ?? null, now),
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
          unsynced: unsyncedDevices.length,
          standby: Math.max(0, activeEmployees - clockedIn - onCallToday),
          blockedNames,
          unsyncedNames: unsyncedDevices.map((d) => initials(d.technician)),
        },
        techRequests: { additionalForms: addlForms, formCorrections: corrections, gpsFlags },
        ticketMatch: {
          matchedPct: pct(matched, cycleTotal),
          matched,
          total: cycleTotal,
          under: underTickets,
          over: overTickets,
          missing: cycleNoTicket,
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
          attention: unsyncedDevices.slice(0, 2).map((d) => ({
            who: `${initials(d.technician)} • ${d.truck}`.toUpperCase(),
            detail: (d.sessionLabel ?? d.statusLabel ?? d.lastSyncLabel).toUpperCase(),
          })),
        },
      },
    };
  }
}
