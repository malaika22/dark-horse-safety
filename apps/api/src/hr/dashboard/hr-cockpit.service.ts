import { Injectable } from '@nestjs/common';
import {
  EmployeeStatus,
  HrGpsFlagDecision,
  PayCycleStatus,
  TimeEditRequestStatus,
  TimeEntryCategory,
  TimeEntryStatus,
  TimeOffStatus,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

const num = (v: unknown) => (v == null ? 0 : Number(v));
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);
const DAY = 86_400_000;

function lockLabel(lockAt: Date | null, now: Date) {
  if (!lockAt) return '—';
  const ms = lockAt.getTime() - now.getTime();
  if (ms <= 0) return 'LOCKED';
  const h = Math.floor(ms / 3_600_000);
  const d = Math.floor(h / 24);
  return d > 0 ? `${d}D ${h % 24}H` : `${h}H`;
}

const short = (f?: string | null, l?: string | null) =>
  `${(f ?? '').trim()[0] ?? ''}. ${(l ?? '').trim()}`.toUpperCase().trim();

/** Employees & HR dashboard sections (Figma: Employees & HR · Dashboard). */
@Injectable()
export class HrCockpitService {
  constructor(private readonly prisma: PrismaService) {}

  async cockpit() {
    const now = new Date();
    const cycle =
      (await this.prisma.payCycle.findFirst({ where: { status: PayCycleStatus.OPEN }, orderBy: { startDate: 'desc' } })) ??
      (await this.prisma.payCycle.findFirst({ orderBy: { startDate: 'desc' } }));
    const start = cycle?.startDate ?? new Date(now.getFullYear(), now.getMonth(), 1);
    const end = cycle?.endDate ?? now;
    const endEx = new Date(end.getTime() + DAY);
    const cycleCount = await this.prisma.payCycle.count();
    const totalDays = Math.max(1, Math.round((end.getTime() - start.getTime()) / DAY) + 1);
    const day = Math.min(totalDays, Math.max(1, Math.floor((now.getTime() - start.getTime()) / DAY) + 1));
    const inCycle = { workDate: { gte: start, lt: endEx } };
    const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const in60 = new Date(today.getTime() + 60 * DAY);
    const monthAgo = new Date(today.getTime() - 30 * DAY);
    const qStart = new Date(Date.UTC(now.getUTCFullYear(), Math.floor(now.getUTCMonth() / 3) * 3, 1));
    const quarter = Math.floor(now.getUTCMonth() / 3) + 1;

    const [
      technicians, needReview, leaving,
      entries, pendingEdits, editsClarify, timeOffPending, timeOffCoverage, gpsPending, gpsExplained, onboarding,
      ptoApproved, certs, assignmentsDue, sseOpen, deductions, ticketAgg,
      employees, oncall,
    ] = await Promise.all([
      this.prisma.employee.count({ where: { status: { not: EmployeeStatus.OFFLINE } } }),
      this.prisma.employee.count({ where: { status: EmployeeStatus.NEED_REVIEW } }),
      this.prisma.employee.count({ where: { terminatedAt: { gte: today } } }),
      this.prisma.timeEntry.findMany({
        where: inCycle,
        select: {
          employeeId: true, hours: true, category: true, status: true, gpsFlagged: true,
          docsSubmitted: true, docsRequired: true, billable: true,
          employee: { select: { payRate: true } },
        },
      }),
      this.prisma.timeEditRequest.count({ where: { status: { in: [TimeEditRequestStatus.PENDING, TimeEditRequestStatus.NEEDS_CLARIFICATION] } } }),
      this.prisma.timeEditRequest.count({ where: { status: TimeEditRequestStatus.NEEDS_CLARIFICATION } }),
      this.prisma.timeOffRequest.count({ where: { status: TimeOffStatus.PENDING } }),
      this.prisma.timeOffRequest.count({ where: { status: TimeOffStatus.PENDING, NOT: { coverage: 'COVERED' } } }),
      this.prisma.hrGpsFlag.count({ where: { decision: { in: [HrGpsFlagDecision.PENDING, HrGpsFlagDecision.MORE_INFO] } } }),
      this.prisma.hrGpsFlag.count({ where: { explanation: { not: null }, decision: HrGpsFlagDecision.PENDING } }),
      this.prisma.employee.count({ where: { hireDate: { gte: monthAgo } } }),
      this.prisma.timeOffRequest.findMany({
        where: { status: TimeOffStatus.APPROVED, startDate: { lt: endEx }, endDate: { gte: start } },
        select: { hoursRequested: true, employee: { select: { payRate: true } } },
      }),
      this.prisma.trainingCertificate.findMany({
        where: { expiryAt: { gte: today, lte: in60 } },
        orderBy: { expiryAt: 'asc' },
        take: 2,
        select: { label: true, expiryAt: true, employee: { select: { firstName: true, lastName: true } } },
      }),
      this.prisma.trainingAssignment.count({ where: { status: { not: 'COMPLETE' }, dueDate: { not: null } } }),
      this.prisma.ssePairing.count({ where: { evalStatus: 'DUE' } }),
      this.prisma.bonusDeduction.findMany({ where: { createdAt: { gte: qStart } }, select: { amount: true, reason: true } }),
      this.prisma.salesTicket.aggregate({
        _sum: { submittedHours: true },
        where: { status: { in: ['APPROVED', 'ADJUSTED'] }, workOrder: { serviceDate: { gte: start, lt: endEx } } },
      }),
      this.prisma.employee.findMany({
        where: { status: { not: EmployeeStatus.OFFLINE } },
        select: { id: true, firstName: true, lastName: true },
        take: 200,
      }),
      this.prisma.onCallAssignment.findMany({
        where: { date: { gte: today } },
        orderBy: { date: 'asc' },
        take: 40,
        select: { date: true, employee: { select: { firstName: true, lastName: true } } },
      }),
    ]);

    // ---- gross payroll
    let regH = 0, otH = 0, regV = 0, otV = 0;
    for (const e of entries) {
      const h = num(e.hours);
      const rate = num(e.employee.payRate);
      if (e.category === TimeEntryCategory.OVERTIME) { otH += h; otV += h * rate * 1.5; }
      else { regH += h; regV += h * rate; }
    }
    const ptoH = ptoApproved.reduce((a, r) => a + num(r.hoursRequested), 0);
    const ptoV = ptoApproved.reduce((a, r) => a + num(r.hoursRequested) * num(r.employee.payRate), 0);
    const techIds = new Set(entries.map((e) => e.employeeId));

    // ---- time entry approval
    const total = entries.length;
    const approved = entries.filter((e) => e.status === TimeEntryStatus.APPROVED || e.status === TimeEntryStatus.LOCKED).length;
    const pending = entries.filter((e) => e.status === TimeEntryStatus.PENDING).length;
    const gps = entries.filter((e) => e.gpsFlagged).length;
    const blocked = entries.filter((e) => e.status === TimeEntryStatus.MISSING_CO || e.status === TimeEntryStatus.REJECTED).length;

    // ---- docs
    const docsSub = entries.reduce((a, e) => a + e.docsSubmitted, 0);
    const docsReq = entries.reduce((a, e) => a + e.docsRequired, 0);
    const workedH = entries.filter((e) => e.billable).reduce((a, e) => a + num(e.hours), 0);
    const billedH = num(ticketAgg._sum.submittedHours);

    // ---- crew compliance (top by hours)
    const byEmp = new Map<string, { h: number; sub: number; req: number }>();
    for (const e of entries) {
      const x = byEmp.get(e.employeeId) ?? { h: 0, sub: 0, req: 0 };
      x.h += num(e.hours); x.sub += e.docsSubmitted; x.req += e.docsRequired;
      byEmp.set(e.employeeId, x);
    }
    const nameOf = new Map(employees.map((e) => [e.id, short(e.firstName, e.lastName)]));
    const expiring = await this.prisma.trainingCertificate.findMany({
      where: { expiryAt: { lte: in60 } },
      select: { employeeId: true },
    });
    const certRisk = new Set(expiring.map((c) => c.employeeId));
    const crew = [...byEmp.entries()]
      .sort((a, b) => b[1].h - a[1].h)
      .slice(0, 6)
      .map(([id, v]) => {
        const docsOk = v.req === 0 || v.sub >= v.req;
        const status = docsOk && !certRisk.has(id) ? 'ON TRACK' : v.req > 0 && v.sub / v.req < 0.5 ? 'AT RISK' : 'PARTIAL';
        return {
          name: nameOf.get(id) ?? '—',
          hours: v.h,
          docs: `${v.sub} OF ${v.req}`,
          docsOk,
          certs: certRisk.has(id) ? 'EXPIRING' : 'ALL CURRENT',
          bonus: status,
        };
      });

    // ---- on-call weekends
    const weekends = oncall
      .filter((a) => [0, 6].includes(a.date.getUTCDay()))
      .slice(0, 6)
      .map((a) => ({
        date: a.date.toISOString(),
        label: a.date.toLocaleDateString('en-US', { weekday: 'short', day: 'numeric', timeZone: 'UTC' }).toUpperCase(),
        person: a.employee ? short(a.employee.firstName, a.employee.lastName) : null,
      }));
    const unassigned = weekends.filter((w) => !w.person);
    const yearEnd = new Date(Date.UTC(now.getUTCFullYear(), 11, 31));
    let weekendsLeft = 0;
    for (let d = new Date(today); d <= yearEnd; d = new Date(d.getTime() + DAY)) if (d.getUTCDay() === 6) weekendsLeft += 1;

    const decisions = pendingEdits + timeOffPending + gpsPending + onboarding;
    const queues = [pendingEdits, timeOffPending, gpsPending, onboarding].filter((n) => n > 0).length;

    return {
      data: {
        syncedAt: now.toISOString(),
        cycle: { number: cycle?.cycleNumber ?? 0, count: cycleCount, day, totalDays, lockIn: lockLabel(cycle?.lockAt ?? null, now) },
        kpis: {
          technicians, blockedAtGate: needReview, leaving,
          docsPct: pct(docsSub, docsReq), docsSubmitted: docsSub, docsRequired: docsReq,
          decisions, queues, blocking: pending + blocked,
        },
        gross: {
          total: regV + otV + ptoV, hours: regH + otH, techs: techIds.size,
          regular: { hours: regH, value: regV }, overtime: { hours: otH, value: otV }, pto: { hours: ptoH, value: ptoV },
        },
        timeEntry: { pct: pct(approved, total), approved, total, pending, gps, blocked },
        decisionsDetail: {
          timeEdits: { count: pendingEdits, clarify: editsClarify },
          timeOff: { count: timeOffPending, needsCoverage: timeOffCoverage },
          gpsFlags: { count: gpsPending, explained: gpsExplained, awaiting: Math.max(0, gpsPending - gpsExplained) },
          onboarding: { count: onboarding },
        },
        bonus: {
          quarter, billingPct: pct(billedH, workedH), docPct: pct(docsSub, docsReq),
          deductionCount: deductions.length, deductionTotal: deductions.reduce((a, d) => a + num(d.amount), 0),
        },
        certs: {
          expiring: certs.map((c) => ({
            label: c.label.toUpperCase(),
            who: short(c.employee.firstName, c.employee.lastName),
            days: Math.max(0, Math.ceil((c.expiryAt!.getTime() - today.getTime()) / DAY)),
          })),
          assignmentsDue,
          sseOpen,
        },
        crew,
        onCall: { weekends, unassigned: unassigned.map((u) => u.label), weekendsLeft },
      },
    };
  }
}
