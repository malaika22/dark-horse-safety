import { Injectable } from '@nestjs/common';
import {
  EmployeeStatus,
  HrGpsFlagDecision,
  TimeEditRequestStatus,
  TimeEntryCategory,
  TimeEntryStatus,
  TimeOffStatus,
} from '@prisma/client';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { PrismaService } from '../../prisma/prisma.service';
import { cycleChecks } from '../payroll-review/cycle-checks';
import { inPayBasis } from '../payroll-review/payroll-hours';
import { workOrdersMissingForms } from '../../operations/common/cycle-work-orders';
import { NOT_ON_JOB } from '../employees/employee-record.service';
import { NOT_STAFF, currentStaffWhere } from '../employees/staff';
import { WAITING_FOR_DECISION, coverNeededWhere } from '../time-off/time-off-status';
import { certState, crewDocs, docsTrack } from './crew-compliance';
import { isAdmin } from '../../auth/guards/admin.guard';
import { payRates } from '../employees/restricted.service';
import { cycleStatus, cycleStatusLabel, dashboardCycle } from '../pay-cycle/cycle-calendar';
import { yardTodayYmd } from '../../common/utils/yard-time.util';

const shortDay = (date: Date) =>
  date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).toUpperCase();

const num = (v: unknown) => (v == null ? 0 : Number(v));
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);
const DAY = 86_400_000;

function lockLabel(lockAt: Date | null, now: Date) {
  if (!lockAt) return 'NOT SET';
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

  /** Company gross payroll and the bonus deduction total are pay data: admins always get them, everyone else gets null. */
  async cockpit(user: AuthUser, cycleId?: string) {
    const admin = await isAdmin(this.prisma, user.id);
    const now = new Date();
    // Today, the quarter and the cycle day in yard (Texas) time, as @db.Date values (UTC midnight).
    const today = new Date(`${yardTodayYmd(now)}T00:00:00.000Z`);
    // Same rule as the main and Operations dashboards.
    const { cycle, period, paidOn } = await dashboardCycle(this.prisma, now, cycleId);
    const state = cycle ? cycleStatus(cycle, yardTodayYmd(now), paidOn) : 'OPEN';
    const start = cycle?.startDate ?? new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
    const end = cycle?.endDate ?? today;
    const endEx = new Date(end.getTime() + DAY);
    const totalDays = Math.max(1, Math.round((end.getTime() - start.getTime()) / DAY) + 1);
    const day = Math.min(totalDays, Math.max(1, Math.floor((today.getTime() - start.getTime()) / DAY) + 1));
    const inCycle = { workDate: { gte: start, lt: endEx }, duplicateOfId: null, archivedAt: null };
    const cycleJobs = { archivedAt: null, serviceDate: { gte: start, lt: endEx } };
    const in60 = new Date(today.getTime() + 60 * DAY);
    const monthAgo = new Date(today.getTime() - 30 * DAY);
    const qStart = new Date(Date.UTC(today.getUTCFullYear(), Math.floor(today.getUTCMonth() / 3) * 3, 1));
    const quarter = Math.floor(today.getUTCMonth() / 3) + 1;

    const [
      staff, needReview, leaving,
      entries, pendingEdits, editsClarify, timeOffPending, timeOffCoverage, gpsPending, gpsExplained, newHires,
      ptoApproved, certs, certsWithExpiry, assignmentsDue, sseOpen, sseForms, deductions, ticketAgg,
      jobs, missingForms, crewJobs, oncall,
    ] = await Promise.all([
      // Current staff, as the Employees page's Active tile counts them.
      currentStaffWhere(this.prisma).then((where) => this.prisma.employee.count({ where })),
      this.prisma.employee.count({ where: { status: EmployeeStatus.NEED_REVIEW, NOT: NOT_STAFF } }),
      this.prisma.employee.count({ where: { terminatedAt: { gte: today }, NOT: NOT_STAFF } }),
      this.prisma.timeEntry.groupBy({
        by: ['employeeId', 'category', 'status', 'gpsFlagged', 'billable'],
        where: inCycle,
        _sum: { hours: true },
        _count: { _all: true },
      }),
      this.prisma.timeEditRequest.count({ where: { status: { in: [TimeEditRequestStatus.PENDING, TimeEditRequestStatus.NEEDS_CLARIFICATION] } } }),
      this.prisma.timeEditRequest.count({ where: { status: TimeEditRequestStatus.NEEDS_CLARIFICATION } }),
      this.prisma.timeOffRequest.count({ where: WAITING_FOR_DECISION }),
      this.prisma.timeOffRequest.count({ where: { archivedAt: null, ...coverNeededWhere(today) } }),
      this.prisma.hrGpsFlag.count({ where: { decision: { in: [HrGpsFlagDecision.PENDING, HrGpsFlagDecision.MORE_INFO] } } }),
      this.prisma.hrGpsFlag.count({ where: { explanation: { not: null }, decision: HrGpsFlagDecision.PENDING } }),
      this.prisma.employee.count({ where: { hireDate: { gte: monthAgo }, NOT: NOT_STAFF } }),
      this.prisma.timeOffRequest.findMany({
        where: { status: TimeOffStatus.APPROVED, startDate: { lt: endEx }, endDate: { gte: start } },
        select: { hoursRequested: true, employee: { select: { code: true, payRate: true } } },
      }),
      this.prisma.trainingCertificate.findMany({
        where: { expiryAt: { gte: today, lte: in60 } },
        orderBy: { expiryAt: 'asc' },
        take: 2,
        select: { label: true, expiryAt: true, employee: { select: { firstName: true, lastName: true } } },
      }),
      this.prisma.trainingCertificate.count({ where: { expiryAt: { not: null } } }),
      this.prisma.trainingAssignment.count({ where: { status: { not: 'COMPLETE' }, dueDate: { not: null } } }),
      this.prisma.ssePairing.count({ where: { evalStatus: 'DUE' } }),
      // The client's SSE / mentor rating forms (no open status of their own).
      this.prisma.handoffRecord.count({ where: { dataset: 'supp_sse_mentor_ratings' } }),
      this.prisma.bonusDeduction.findMany({ where: { createdAt: { gte: qStart } }, select: { amount: true, reason: true } }),
      this.prisma.salesTicket.aggregate({
        _sum: { submittedHours: true },
        where: { status: { in: ['APPROVED', 'ADJUSTED'] }, workOrder: { serviceDate: { gte: start, lt: endEx } } },
      }),
      this.prisma.workOrder.count({ where: cycleJobs }),
      workOrdersMissingForms(this.prisma, cycleJobs),
      this.prisma.dispatchAssignment.findMany({
        where: { employeeId: { not: null }, status: { notIn: NOT_ON_JOB }, workOrder: cycleJobs },
        orderBy: { workOrder: { serviceDate: 'asc' } },
        select: { employeeId: true, workOrder: { select: { id: true, code: true, serviceDate: true, customer: { select: { name: true } } } } },
      }),
      this.prisma.onCallAssignment.findMany({
        where: { date: { gte: today } },
        orderBy: { date: 'asc' },
        take: 40,
        select: { date: true, employee: { select: { firstName: true, lastName: true } } },
      }),
    ]);

    const entryGroups = entries;
    const docsOf = crewDocs(crewJobs, missingForms);
    // The cycle's crew: everyone with hours or a job in it.
    const employeeIds = [...new Set([...entryGroups.map((row) => row.employeeId), ...docsOf.keys()])];
    const people = employeeIds.length
      ? await this.prisma.employee.findMany({
          where: { id: { in: employeeIds } },
          select: { id: true, code: true, payRate: true, firstName: true, lastName: true },
        })
      : [];
    // Pay maths is for admins only; rates live encrypted (plain column only until the v8 step moves it).
    const codes = [...people.map((p) => p.code), ...ptoApproved.map((r) => r.employee.code)];
    const { rates: sealed, unreadable } = admin ? await payRates(this.prisma, codes) : { rates: new Map<string, number>(), unreadable: 0 };
    const rateFor = (e: { code: string; payRate: unknown }) => (admin ? (sealed.get(e.code) ?? num(e.payRate)) : 0);
    const rateOf = new Map(people.map((row) => [row.id, rateFor(row)]));
    // ---- gross payroll
    let regH = 0, otH = 0, regV = 0, otV = 0;
    // The same hours Payroll Review works pay out from, so both give the same gross.
    for (const e of entryGroups.filter(inPayBasis)) {
      const h = num(e._sum.hours);
      const rate = rateOf.get(e.employeeId) ?? 0;
      if (e.category === TimeEntryCategory.OVERTIME) { otH += h; otV += h * rate * 1.5; }
      else { regH += h; regV += h * rate; }
    }
    let ptoH = ptoApproved.reduce((a, r) => a + num(r.hoursRequested), 0);
    let ptoV = ptoApproved.reduce((a, r) => a + num(r.hoursRequested) * rateFor(r.employee), 0);
    let otherV = 0;
    let otherH = 0;
    /** False when the pay checks give hours without saying which are overtime or PTO, as the client's recent ones do. */
    let split = true;
    const techIds = new Set(entryGroups.map((e) => e.employeeId));
    let techCount = techIds.size;
    // The pay checks issued for the cycle are what was paid (Payroll Review's rule); hours × rate only without them.
    const checks = admin && cycle ? await cycleChecks(this.prisma, cycle.code) : [];
    if (checks.length) {
      const sum = (f: (c: (typeof checks)[number]) => number) => checks.reduce((a, c) => a + f(c), 0);
      regH = sum((c) => c.regularHours); regV = sum((c) => c.regularPay);
      otH = sum((c) => c.overtimeHours); otV = sum((c) => c.overtimePay);
      ptoH = sum((c) => c.ptoHours); ptoV = sum((c) => c.ptoPay);
      otherV = sum((c) => c.otherPay);
      otherH = sum((c) => c.otherHours);
      split = !checks.some((c) => c.unclassifiedHours);
      techCount = checks.length;
    }
    // Hours but no pay found (no rate on file, or no key to read it): not available, never $0. The same when only a
    // part of the pay can be read (some of it sealed and no key on this server): a part is not the total.
    const partial = checks.length ? checks.some((c) => !c.hasPay) : unreadable > 0;
    const noPay = partial || (regV + otV + ptoV + otherV === 0 && regH + otH + ptoH > 0);
    const pay = (value: number) => (noPay ? null : value);
    const countGroups = (rows: typeof entryGroups) => rows.reduce((sum, row) => sum + row._count._all, 0);

    // ---- time entry approval
    const total = countGroups(entryGroups);
    const approved = countGroups(entryGroups.filter((e) => e.status === TimeEntryStatus.APPROVED || e.status === TimeEntryStatus.LOCKED));
    const pending = countGroups(entryGroups.filter((e) => e.status === TimeEntryStatus.PENDING));
    const gps = countGroups(entryGroups.filter((e) => e.gpsFlagged));
    const blocked = countGroups(entryGroups.filter((e) => e.status === TimeEntryStatus.MISSING_CO || e.status === TimeEntryStatus.REJECTED));

    // ---- docs: the cycle's jobs with their forms filed, the rule the operations and safety dashboards use too.
    const docsReq = jobs;
    const docsSub = jobs - missingForms.size;
    // BBS cards this quarter (imported cards carry a date and names, not employee ids).
    const [bbsQuarter] = await this.prisma.$queryRaw<Array<{ n: number; latest: string | null }>>`
      SELECT COUNT(*) FILTER (WHERE payload->>'date' >= ${qStart.toISOString().slice(0, 10)})::int AS n, MAX(payload->>'date') AS latest
      FROM "HandoffRecord" WHERE dataset = 'bbs'`.catch((): Array<{ n: number; latest: string | null }> => []);
    const workedH = entryGroups.filter((e) => e.billable).reduce((a, e) => a + num(e._sum.hours), 0);
    // With no timesheet rows the crew table and approval card are empty: say up to which day timesheets go.
    const lastEntry = entryGroups.length
      ? null
      : await this.prisma.timeEntry.aggregate({ _max: { workDate: true } });
    const billedH = num(ticketAgg._sum.submittedHours);

    // ---- crew compliance (most hours first)
    const hoursOf = new Map<string, number>();
    for (const e of entryGroups) hoursOf.set(e.employeeId, (hoursOf.get(e.employeeId) ?? 0) + num(e._sum.hours));
    const nameOf = new Map(people.map((person) => [person.id, short(person.firstName, person.lastName)]));
    const expiries = certsWithExpiry
      ? await this.prisma.trainingCertificate.groupBy({
          by: ['employeeId', 'label'],
          where: { employeeId: { in: employeeIds }, expiryAt: { not: null } },
          _max: { expiryAt: true },
        })
      : [];
    // BBS cards this cycle, by observer name (the imported cards carry names, not employee ids).
    const fullOf = new Map(people.map((e) => [e.id, `${e.firstName.trim()} ${e.lastName.trim()}`.toUpperCase()]));
    const bbsRows = await this.prisma.$queryRaw<Array<{ name: string; n: number }>>`
      SELECT upper(trim(payload->>'observer')) AS name, count(*)::int AS n FROM "HandoffRecord"
      WHERE dataset = 'bbs' AND payload->>'date' >= ${start.toISOString().slice(0, 10)} AND payload->>'date' <= ${end.toISOString().slice(0, 10)}
      GROUP BY 1
    `.catch((): Array<{ name: string; n: number }> => []);
    const bbsBy = new Map(bbsRows.map((row) => [row.name, row.n]));
    const crew = employeeIds
      .sort((a, b) => (hoursOf.get(b) ?? 0) - (hoursOf.get(a) ?? 0))
      .map((id) => {
        const docs = docsOf.get(id);
        return {
          id,
          name: nameOf.get(id) ?? '—',
          /** null: on a job in the cycle but no time entry. */
          hours: hoursOf.get(id) ?? null,
          jobs: docs?.total ?? 0,
          jobsFiled: docs?.filed ?? 0,
          jobsMissing: (docs?.open ?? []).map((w) => ({
            id: w.id,
            code: w.code,
            date: w.serviceDate?.toISOString().slice(0, 10) ?? null,
            customer: w.customer?.name ?? null,
          })),
          bbs: bbsBy.get(fullOf.get(id) ?? '') ?? 0,
          /** null: no certificate of anyone has an expiry date, so there is nothing to say. */
          certs: certsWithExpiry
            ? certState(expiries.flatMap((c) => (c.employeeId === id && c._max.expiryAt ? [c._max.expiryAt] : [])), today, in60)
            : null,
          bonus: docsTrack(docs),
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
    const yearEnd = new Date(Date.UTC(today.getUTCFullYear(), 11, 31));
    let weekendsLeft = 0;
    for (let d = new Date(today); d <= yearEnd; d = new Date(d.getTime() + DAY)) if (d.getUTCDay() === 6) weekendsLeft += 1;

    // New hires are news, not a decision.
    const decisions = pendingEdits + timeOffPending + gpsPending;
    /** The Time Entries filter that shows what still blocks the cycle. */
    const blockingStatus = pending
      ? TimeEntryStatus.PENDING
      : ([TimeEntryStatus.MISSING_CO, TimeEntryStatus.REJECTED].find((s) => entryGroups.some((e) => e.status === s)) ?? null);

    return {
      data: {
        syncedAt: now.toISOString(),
        period,
        cycle: {
          number: cycle?.cycleNumber ?? 0,
          code: cycle?.code ?? null,
          status: cycle?.status ?? null,
          day,
          totalDays,
          lockIn: state === 'OPEN' ? lockLabel(cycle?.lockAt ?? null, now) : cycleStatusLabel(state, paidOn),
          latestEntryDay: lastEntry?._max.workDate?.toISOString().slice(0, 10) ?? null,
        },
        kpis: {
          staff, blockedAtGate: needReview, leaving,
          // Nothing required: no percentage (not a green 0%).
          docsPct: docsReq > 0 ? pct(docsSub, docsReq) : null, docsSubmitted: docsSub, docsRequired: docsReq,
          decisions, blocking: pending + blocked, blockingStatus,
        },
        gross: admin
          ? {
              total: pay(regV + otV + ptoV + otherV), split, other: pay(otherV),
              // Every hour paid, as "Paid hours" on Payroll Review.
              hours: regH + otH + ptoH + otherH, techs: techCount,
              cycleCode: cycle?.code ?? null,
              // The client codes a cycle by the year it ends (2027-01 runs DEC 27 - JAN 9), so screens show its dates.
              cycleDates: cycle ? `${shortDay(cycle.startDate)} - ${shortDay(cycle.endDate)}` : null,
              source: checks.length ? 'PAY_CHECKS' : 'TIME_ENTRIES',
              regular: { hours: regH, value: pay(regV) }, overtime: { hours: otH, value: pay(otV) }, pto: { hours: ptoH, value: pay(ptoV) },
            }
          : null,
        timeEntry: { pct: pct(approved, total), approved, total, pending, gps, blocked },
        decisionsDetail: {
          timeEdits: { count: pendingEdits, clarify: editsClarify },
          timeOff: { count: timeOffPending, needsCoverage: timeOffCoverage },
          gpsFlags: { count: gpsPending, explained: gpsExplained, awaiting: Math.max(0, gpsPending - gpsExplained) },
          newHires: { count: newHires },
        },
        bonus: {
          // No worked hours: there is nothing to divide by, so no billing percentage (not 0%).
          quarter, billingPct: workedH > 0 ? pct(billedH, workedH) : null, docPct: docsReq > 0 ? pct(docsSub, docsReq) : null,
          deductionCount: deductions.length, deductionTotal: admin ? deductions.reduce((a, d) => a + num(d.amount), 0) : null,
          bbsCards: bbsQuarter?.n ?? 0, bbsLatest: bbsQuarter?.latest ?? null,
        },
        certs: {
          expiring: certs.map((c) => ({
            label: c.label.toUpperCase(),
            who: short(c.employee.firstName, c.employee.lastName),
            days: Math.max(0, Math.ceil((c.expiryAt!.getTime() - today.getTime()) / DAY)),
          })),
          withExpiry: certsWithExpiry,
          assignmentsDue,
          sseOpen,
          sseForms,
        },
        crew,
        onCall: { weekends, unassigned: unassigned.map((u) => u.label), weekendsLeft },
      },
    };
  }
}
