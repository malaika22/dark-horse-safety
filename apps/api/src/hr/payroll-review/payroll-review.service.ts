import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  type PayCycle,
  Prisma,
  TimeEntryStatus,
  TimeEditRequestStatus,
  TimeOffStatus,
  TimeOffType,
} from '@prisma/client';
import { parsePage, paginate } from '../../common/utils/pagination.util';
import { YARD_TZ, yardTodayYmd } from '../../common/utils/yard-time.util';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { askAboutHours, hoursAnswered, hoursChanged, mustHavePhone, tell, timeEditsDecided } from '../../mobile/notices';
import { clockMinutes, shiftInstants } from '../../mobile/shift-instants';
import { requiredFormsOf } from '../../forms/required-forms';
import { PrismaService } from '../../prisma/prisma.service';
import { PayrollReviewQueryDto } from './dto/payroll-review.dto';
import { WAITING_FOR_DECISION } from '../time-off/time-off-status';
import {
  NOT_AVAILABLE,
  actorName,
  auditPay,
  cycleChecks,
  type CycleCheck,
} from './cycle-checks';
import { NOT_STAFF } from '../employees/staff';
import { APP_ENTRY, isClientRow, refuseClientRow } from '../time-entries/client-rows';
import { payRatesByCode } from '../employees/restricted.service';
import {
  canLock,
  currentCycle,
  cycleStatus,
  cycleStatusLabel,
  dashboardCycle,
  ensureCycles,
  isLocked,
  paidDates,
  refusePaid,
} from '../pay-cycle/cycle-calendar';
import {
  CYCLE_HISTORY,
  lockCheck,
  lockCycle,
  unlockCycle,
} from '../pay-cycle/cycle-lock';
import {
  payBasis,
  payrollStatus,
  requestHours,
  round2,
  timesheetHours,
  type HoursEntry,
  type PayrollStatus,
} from './payroll-hours';

function dec(n: Prisma.Decimal | number | null | undefined, fallback = 0) {
  if (n == null) return fallback;
  return Number(n);
}

function money(n: number) {
  return Math.round(n * 100) / 100;
}

function hoursLabel(n: number) {
  return `${n.toLocaleString('en-US', { maximumFractionDigits: 2 })} h`;
}

const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;
const ymd = (d: Date) => d.toISOString().slice(0, 10);

export function moneyLabel(n: number) {
  return `$${n.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/** "Not available" when the amount is not known: no pay rate on file, or sealed and this server has no key. */
function payLabel(n: number | null) {
  return n == null ? NOT_AVAILABLE : moneyLabel(n);
}

/** "F. LAST". Payroll display names are "LAST, FIRST"; others are "First Last". */
export function shortName(
  first: string,
  last: string,
  display?: string | null,
) {
  const comma = display?.trim().match(/^([^,]+),\s*(.+)$/);
  if (comma) return `${comma[2].trim()[0]}. ${comma[1].trim()}`.toUpperCase();
  if (display?.trim()) {
    const parts = display.trim().split(/\s+/);
    if (parts.length >= 2) {
      return `${parts[0][0]}. ${parts.slice(1).join(' ')}`.toUpperCase();
    }
    return display.trim().toUpperCase();
  }
  const f = first.trim();
  const l = last.trim();
  if (!f) return l.toUpperCase();
  return `${f[0]}. ${l}`.toUpperCase();
}

/** "last first" for sorting by surname. */
function sortName(first: string, last: string, display?: string | null) {
  const comma = display?.trim().match(/^([^,]+),\s*(.+)$/);
  if (comma) return `${comma[1]} ${comma[2]}`.trim().toLowerCase();
  return `${last} ${first}`.trim().toLowerCase();
}

/** One CSV cell: quoted when it holds a comma, quote or line break. */
export function csvCell(value: string | number | null | undefined) {
  const text = value == null ? '' : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** "DEC 27, 2026 · 8:30 PM CT" in yard time. */
function ctStamp(d: Date) {
  return `${d
    .toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
      timeZone: YARD_TZ,
    })
    .toUpperCase()
    .replace(/, (\d+:)/, ' · $1')} CT`;
}

function dayLabel(d: Date, year = true) {
  return d
    .toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      ...(year ? { year: 'numeric' as const } : {}),
      timeZone: 'UTC',
    })
    .toUpperCase();
}

type ExceptionTone = 'warn' | 'danger' | 'info';

type ExceptionKind = 'clock-out' | 'edit' | 'gps' | 'docs' | 'form';

type ExceptionChip = {
  id: string;
  label: string;
  tone: ExceptionTone;
  kind: ExceptionKind;
  targetId?: string;
  href?: string;
};

type PayrollRow = {
  id: string;
  employeeId: string;
  name: string;
  code: string;
  /** Approved timesheet hours: billable jobs, and all other work with training. Together they are workedHours. */
  jobHours: number;
  otherWorkHours: number;
  workedHours: number;
  /** workedHours again, split at the weekly overtime limit (or as the pay check splits it). */
  rtHours: number;
  otHours: number;
  /** Timesheet leave, plus time-off requests for days the timesheet has none on. */
  holidayHours: number;
  sickHours: number;
  vacationHours: number;
  /** PTO and other hours of a pay check, which does not say what kind they are. Only with hoursFromChecks. */
  ptoHours: number;
  otherHours: number;
  /** Everything above added up. */
  totalHours: number;
  /** All hours on the pay checks; 0 when a check gives none (salaried), null without a check. */
  paidHours: number | null;
  /** What pay is worked out from while there is no pay check: see payBasis(). */
  basis: { rt: number; ot: number; leave: number };
  /** Null when not known: no pay rate on file, or the pay checks' amounts could not be read. Never made up. */
  gross: number | null;
  payRate: number | null;
  sortName: string;
  search: string;
  exceptions: ExceptionChip[];
  status: PayrollStatus;
  missingDocs: number;
  adpEmployeeId: string | null;
  reviewerName: string;
  /** Actual pay from the cycle's pay checks; `known` is false when their amounts could not be read. */
  pay?: {
    rt: number;
    ot: number;
    leave: number;
    other: number;
    known: boolean;
  };
  /** The hours are the pay check's own split: the person has no timesheet in the cycle. */
  hoursFromChecks: boolean;
  /** The overtime is what the pay check says; false: worked out from the timesheet. */
  overtimeFromCheck: boolean;
};

type ReviewCycle = PayCycle & {
  /** The client's check date when the cycle is paid. */
  paidOn: string | null;
};

@Injectable()
export class PayrollReviewService {
  constructor(private readonly prisma: PrismaService) {}

  /** The cycle on screen: the asked one, else the one the dashboards open on. */
  private async resolveCycle(cycleId?: string): Promise<ReviewCycle> {
    if (cycleId) return this.namedCycle(cycleId);
    const { cycle, paidOn } = await dashboardCycle(this.prisma);
    if (!cycle) throw new NotFoundException('No pay cycles configured');
    return { ...cycle, paidOn };
  }

  /** For approve, lock, unlock and export: never a default, so an old cycle can't be changed by accident. */
  private async namedCycle(cycleId?: string): Promise<ReviewCycle> {
    if (!cycleId) throw new BadRequestException('Choose a pay cycle first');
    const row = await this.prisma.payCycle.findUnique({
      where: { id: cycleId },
    });
    if (!row) throw new NotFoundException('Pay cycle not found');
    const paidOn = (await paidDates(this.prisma)).get(row.code) ?? null;
    return { ...row, paidOn };
  }

  /** Where the banner can lead: from an empty cycle to the latest worked one, from an older cycle to the current one. */
  private async otherCycles(shownId: string, empty: boolean) {
    const [current, { cycle: latest }] = await Promise.all([
      currentCycle(this.prisma),
      dashboardCycle(this.prisma),
    ]);
    const link = (c: typeof latest) =>
      c && c.id !== shownId
        ? { id: c.id, dateRange: `${dayLabel(c.startDate, false)} – ${dayLabel(c.endDate)}` }
        : null;
    return {
      latestWithData: empty ? link(latest) : null,
      currentCycle: link(current),
      // Only while the current one is empty does the screen open on another by itself.
      currentIsEmpty: Boolean(current && latest && current.id !== latest.id && latest.id === shownId),
    };
  }

  /** Every pay cycle, newest first, for the cycle picker. */
  async cycles() {
    await ensureCycles(this.prisma);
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
        startDate: ymd(c.startDate),
        endDate: ymd(c.endDate),
        dateRange: `${dayLabel(c.startDate)} – ${dayLabel(c.endDate)}`,
        status: cycleStatusLabel(
          cycleStatus(c, today, paid.get(c.code)),
          paid.get(c.code),
        ),
        locked: isLocked(c),
      })),
    };
  }

  private async buildRows(cycle: ReviewCycle): Promise<PayrollRow[]> {
    const settings = await this.prisma.payCycleSettings.findUnique({
      where: { id: 'default' },
    });
    const otMultiplier = dec(settings?.otMultiplier, 1.5);
    const weeklyLimit = dec(settings?.weeklyOtThresholdHrs, 40);

    const [employees, entries, timeOff, editRequests] = await Promise.all([
      this.prisma.employee.findMany({
        where: { archivedAt: null, NOT: NOT_STAFF },
        select: {
          id: true,
          code: true,
          firstName: true,
          lastName: true,
          displayName: true,
          payRate: true,
          status: true,
          adpEmployeeId: true,
          supervisor: {
            select: {
              firstName: true,
              lastName: true,
              displayName: true,
            },
          },
        },
      }),
      this.prisma.timeEntry.findMany({
        where: {
          archivedAt: null,
          duplicateOfId: null,
          workDate: { gte: cycle.startDate, lte: cycle.endDate },
          status: {
            in: [
              TimeEntryStatus.APPROVED,
              TimeEntryStatus.PENDING,
              TimeEntryStatus.MISSING_CO,
              TimeEntryStatus.LOCKED,
            ],
          },
        },
        select: {
          id: true,
          employeeId: true,
          workDate: true,
          hours: true,
          payrollHours: true,
          billableHours: true,
          billable: true,
          category: true,
          nonBillableReason: true,
          status: true,
          gpsFlagged: true,
          missingDocs: true,
          docsRequired: true,
          docsSubmitted: true,
          payrollBlockCount: true,
          clockIn: true,
          clockOut: true,
          source: true,
          importKey: true,
        },
      }),
      this.prisma.timeOffRequest.findMany({
        where: {
          status: TimeOffStatus.APPROVED,
          archivedAt: null,
          startDate: { lte: cycle.endDate },
          endDate: { gte: cycle.startDate },
        },
        select: {
          employeeId: true,
          type: true,
          hoursRequested: true,
          startDate: true,
          endDate: true,
        },
      }),
      this.prisma.timeEditRequest.findMany({
        where: {
          workDate: { gte: cycle.startDate, lte: cycle.endDate },
          status: {
            in: [
              TimeEditRequestStatus.PENDING,
              TimeEditRequestStatus.NEEDS_CLARIFICATION,
            ],
          },
        },
        select: { employeeId: true, id: true },
      }),
    ]);

    const byEmp = new Map<string, PayrollRow>();
    // Rates live encrypted; the plain column is only read until the v8 step has moved it.
    const rates = await payRatesByCode(this.prisma, employees.map((e) => e.code));

    for (const emp of employees) {
      const reviewer = emp.supervisor
        ? shortName(
            emp.supervisor.firstName,
            emp.supervisor.lastName,
            emp.supervisor.displayName,
          )
        : '';
      byEmp.set(emp.id, {
        id: emp.id,
        employeeId: emp.id,
        name: shortName(emp.firstName, emp.lastName, emp.displayName),
        code: emp.code,
        jobHours: 0,
        otherWorkHours: 0,
        workedHours: 0,
        rtHours: 0,
        otHours: 0,
        holidayHours: 0,
        sickHours: 0,
        vacationHours: 0,
        ptoHours: 0,
        otherHours: 0,
        totalHours: 0,
        paidHours: null,
        basis: { rt: 0, ot: 0, leave: 0 },
        hoursFromChecks: false,
        overtimeFromCheck: false,
        gross: null,
        // No rate on file means no gross from hours; never a made-up rate.
        payRate: rates.get(emp.code) ?? (emp.payRate == null ? null : Number(emp.payRate)),
        sortName: sortName(emp.firstName, emp.lastName, emp.displayName),
        search: [
          emp.firstName,
          emp.lastName,
          `${emp.firstName} ${emp.lastName}`,
          emp.displayName ?? '',
        ]
          .join(' | ')
          .toLowerCase(),
        exceptions: [],
        status: 'READY',
        missingDocs: 0,
        adpEmployeeId: emp.adpEmployeeId,
        reviewerName: reviewer,
      });
    }

    const editCount = new Map<string, number>();
    const editFirstId = new Map<string, string>();
    for (const er of editRequests) {
      editCount.set(er.employeeId, (editCount.get(er.employeeId) ?? 0) + 1);
      if (!editFirstId.has(er.employeeId)) {
        editFirstId.set(er.employeeId, er.id);
      }
    }

    const today = yardTodayYmd();
    const missingCo = new Map<string, string>();
    const gpsFirst = new Map<string, string>();
    const gpsCount = new Map<string, number>();
    const docsMissing = new Map<string, number>();
    const formFirst = new Map<string, { entryId: string; formName: string }>();

    const timesheets = new Map<string, HoursEntry[]>();

    for (const e of entries) {
      if (!byEmp.has(e.employeeId)) continue;
      const sheet = timesheets.get(e.employeeId) ?? [];
      sheet.push(e);
      timesheets.set(e.employeeId, sheet);

      // Clocked in on an earlier day and never out, as the lock counts it. Today's is somebody still at work.
      if (
        e.status === TimeEntryStatus.MISSING_CO ||
        (e.clockIn && !e.clockOut && !isClientRow(e) && ymd(e.workDate) < today)
      ) {
        if (!missingCo.has(e.employeeId)) missingCo.set(e.employeeId, e.id);
      }
      if (e.gpsFlagged) {
        gpsCount.set(e.employeeId, (gpsCount.get(e.employeeId) ?? 0) + 1);
        if (!gpsFirst.has(e.employeeId)) gpsFirst.set(e.employeeId, e.id);
      }
      if (e.missingDocs || (e.docsRequired ?? 0) > (e.docsSubmitted ?? 0)) {
        const gap = Math.max(0, (e.docsRequired ?? 0) - (e.docsSubmitted ?? 0));
        const add = gap > 0 ? gap : e.missingDocs ? 1 : 0;
        if (add > 0) {
          docsMissing.set(
            e.employeeId,
            (docsMissing.get(e.employeeId) ?? 0) + add,
          );
        }
      }
      if ((e.payrollBlockCount ?? 0) > 0) {
        docsMissing.set(
          e.employeeId,
          (docsMissing.get(e.employeeId) ?? 0) + e.payrollBlockCount,
        );
        if (!formFirst.has(e.employeeId)) {
          formFirst.set(e.employeeId, {
            entryId: e.id,
            formName: 'JSA — JOB SAFETY ANALYSIS',
          });
        }
      }
    }

    const leaveDays = new Map<string, Set<number>>();
    for (const [id, sheet] of timesheets) {
      const row = byEmp.get(id)!;
      const h = timesheetHours(sheet, weeklyLimit);
      row.jobHours = h.job;
      row.otherWorkHours = h.otherWork;
      row.workedHours = h.worked;
      row.otHours = h.overtime;
      row.holidayHours = h.holiday;
      row.sickHours = h.sick;
      row.vacationHours = h.vacation;
      row.basis = { ...payBasis(sheet), leave: 0 };
      leaveDays.set(id, h.leaveDays);
    }
    /** Hours on the timesheet, before time off is added. */
    const onTimesheet = new Set(
      [...byEmp.values()]
        .filter(
          (r) =>
            r.workedHours + r.holidayHours + r.sickHours + r.vacationHours > 0,
        )
        .map((r) => r.employeeId),
    );

    for (const to of timeOff) {
      const row = byEmp.get(to.employeeId);
      if (!row) continue;
      const kind =
        to.type === TimeOffType.HOLIDAY
          ? 'holidayHours'
          : to.type === TimeOffType.SICK
            ? 'sickHours'
            : to.type === TimeOffType.PTO || to.type === TimeOffType.BEREAVEMENT
              ? 'vacationHours'
              : null;
      if (!kind) continue;
      const h = requestHours(to, cycle, leaveDays.get(to.employeeId));
      row[kind] += h.notOnTimesheet;
      row.basis.leave += h.all;
    }

    // The pay checks the client issued for this cycle are what was paid: gross and paid hours come from them.
    const idByName = new Map(
      employees
        .filter((e) => e.code.startsWith('PAY-') && e.displayName)
        .map((e) => [e.displayName!.trim(), e.id]),
    );
    const checksOf = new Map<string, CycleCheck[]>();
    for (const c of await cycleChecks(this.prisma, cycle.code)) {
      const id = idByName.get(c.employeeName.trim());
      if (id) checksOf.set(id, [...(checksOf.get(id) ?? []), c]);
    }
    for (const [id, checks] of checksOf) {
      const row = byEmp.get(id)!;
      const sum = (f: (c: CycleCheck) => number) =>
        checks.reduce((total, c) => total + f(c), 0);
      row.pay = {
        rt: sum((c) => c.regularPay),
        ot: sum((c) => c.overtimePay),
        leave: sum((c) => c.ptoPay),
        other: sum((c) => c.otherPay),
        known: checks.every((c) => c.hasPay),
      };
      const overtime = sum((c) => c.overtimeHours);
      const worked = sum((c) => c.regularHours) + overtime;
      const pto = sum((c) => c.ptoHours);
      const other = sum((c) => c.otherHours);
      row.paidHours = round2(worked + pto + other);
      // Checks up to 2023 split their hours; later ones give one number, which says nothing about overtime or leave.
      if (!row.paidHours || checks.some((c) => c.unclassifiedHours)) continue;
      row.overtimeFromCheck = true;
      if (onTimesheet.has(id)) {
        row.otHours = Math.min(overtime, row.workedHours);
        continue;
      }
      row.hoursFromChecks = true;
      row.workedHours = worked;
      row.otHours = overtime;
      row.ptoHours = pto;
      row.otherHours = other;
      // The check's PTO is the leave that was paid: a request for it is not counted on top.
      if (pto) row.holidayHours = row.sickHours = row.vacationHours = 0;
    }

    const rows: PayrollRow[] = [];
    for (const row of byEmp.values()) {
      // Two decimals, as the timesheet gives them, so the figures on top add up to the rows.
      row.workedHours = round2(row.workedHours);
      row.otHours = round2(row.otHours);
      row.rtHours = round2(row.workedHours - row.otHours);
      row.holidayHours = round2(row.holidayHours);
      row.sickHours = round2(row.sickHours);
      row.vacationHours = round2(row.vacationHours);
      row.totalHours = round2(
        row.workedHours +
          row.holidayHours +
          row.sickHours +
          row.vacationHours +
          row.ptoHours +
          row.otherHours,
      );

      row.basis.leave = Math.round(row.basis.leave * 10) / 10;
      const split = this.paySplit(row, otMultiplier);
      row.gross = split
        ? money(split.rt + split.ot + split.leave + split.other)
        : null;

      const exceptions: ExceptionChip[] = [];
      const edits = editCount.get(row.employeeId) ?? 0;
      if (edits > 0) {
        exceptions.push({
          id: 'edit',
          label: `${edits} time ${edits === 1 ? 'edit' : 'edits'}`,
          tone: 'warn',
          kind: 'edit',
          targetId: editFirstId.get(row.employeeId),
        });
      }
      if (missingCo.has(row.employeeId)) {
        exceptions.push({
          id: 'clock-out',
          label: 'No clock-out',
          tone: 'danger',
          kind: 'clock-out',
          targetId: missingCo.get(row.employeeId),
        });
      }
      const gps = gpsCount.get(row.employeeId) ?? 0;
      if (gps > 0) {
        exceptions.push({
          id: 'gps',
          label: `${gps} GPS ${gps === 1 ? 'flag' : 'flags'}`,
          tone: 'warn',
          kind: 'gps',
          targetId: gpsFirst.get(row.employeeId),
        });
      }
      const docs = docsMissing.get(row.employeeId) ?? 0;
      if (docs > 0) {
        row.missingDocs = docs;
        exceptions.push({
          id: 'docs',
          label: `${docs} missing ${docs === 1 ? 'document' : 'documents'}`,
          tone: 'danger',
          kind: 'docs',
          targetId: row.employeeId,
        });
      }
      const form = formFirst.get(row.employeeId);
      if (form) {
        exceptions.push({
          id: 'form',
          label: 'Form missing',
          tone: 'danger',
          kind: 'form',
          targetId: form.entryId,
        });
      }
      row.exceptions = exceptions;

      row.status = payrollStatus(
        {
          hasCheck: Boolean(row.pay),
          blocked: missingCo.has(row.employeeId) || docs > 0 || Boolean(form),
          toReview: edits > 0 || gps > 0,
        },
        cycle,
      );

      // row.pay: salaried checks carry gross pay with no hours.
      if (row.totalHours > 0 || row.pay || exceptions.length > 0) {
        rows.push(row);
      }
    }

    return rows;
  }

  /** RT / OT / leave / other pay of a row: from its pay checks, else the pay basis × its pay rate; null when not known. */
  private paySplit(row: PayrollRow, otMultiplier: number) {
    if (row.pay) return row.pay.known ? row.pay : null;
    if (row.payRate == null) return null;
    // Never workedHours or otHours: those also hold time the client has not said it wants paid this way.
    return {
      rt: row.basis.rt * row.payRate,
      ot: row.basis.ot * row.payRate * otMultiplier,
      leave: row.basis.leave * row.payRate,
      other: 0,
    };
  }

  private mapRow(row: PayrollRow) {
    return {
      id: row.id,
      employeeId: row.employeeId,
      name: row.name,
      code: row.code,
      jobHours: row.jobHours,
      otherWorkHours: row.otherWorkHours,
      workedHours: row.workedHours,
      rtHours: row.rtHours,
      otHours: row.otHours,
      holidayHours: row.holidayHours,
      sickHours: row.sickHours,
      vacationHours: row.vacationHours,
      ptoHours: row.ptoHours,
      otherHours: row.otherHours,
      totalHours: row.totalHours,
      paidHours: row.paidHours,
      hoursFromChecks: row.hoursFromChecks,
      gross: row.gross,
      grossLabel: payLabel(row.gross),
      adpCode: row.adpEmployeeId?.trim() || null,
      reviewerName: row.reviewerName,
      exceptions: row.exceptions,
      status: row.status,
    };
  }

  /** The figures of a cycle, the same on Payroll Review and Payroll Export: every total is the sum of the rows. */
  async kpi(cycleId?: string) {
    const cycle = await this.resolveCycle(cycleId);
    const [rows, settings] = await Promise.all([
      this.buildRows(cycle),
      this.prisma.payCycleSettings.findUnique({ where: { id: 'default' } }),
    ]);
    const otMultiplier = dec(settings?.otMultiplier, 1.5);

    const sum = (f: (r: PayrollRow) => number) =>
      round2(rows.reduce((total, r) => total + f(r), 0));
    const splits = rows.flatMap((r) => this.paySplit(r, otMultiplier) ?? []);
    const pay = (f: (p: (typeof splits)[number]) => number) =>
      money(splits.reduce((total, p) => total + f(p), 0));
    // One number for all hours says nothing about what was paid for overtime or leave.
    const splitKnown = rows.some((r) => r.overtimeFromCheck);
    const statuses: Partial<Record<PayrollStatus, number>> = {};
    for (const r of rows) statuses[r.status] = (statuses[r.status] ?? 0) + 1;
    const noAdp = rows.filter((r) => !r.adpEmployeeId?.trim());
    const toExport = !cycle.paidOn && !cycle.payrollReportAt;
    const state = cycleStatus(cycle, yardTodayYmd(), cycle.paidOn);

    return {
      data: {
        cycleId: cycle.id,
        cycleCode: cycle.code,
        startDate: ymd(cycle.startDate),
        endDate: ymd(cycle.endDate),
        cycleStatus: cycleStatusLabel(state, cycle.paidOn),
        /** The check date of the client's pay checks: the cycle is paid and nothing can be done to it here. */
        paidOn: cycle.paidOn,
        locked: isLocked(cycle),
        canLock: canLock(state),
        // "(derived)": dates worked out from the client's pay check dates; "(generated)": added by the app's biweekly calendar.
        cycleSource: /\(generated\)/.test(cycle.label)
          ? 'generated'
          : /\(derived\)/.test(cycle.label)
            ? 'derived'
            : null,
        payrollApprovedAt: cycle.payrollApprovedAt?.toISOString() ?? null,
        payrollApprovedBy: cycle.payrollApprovedBy ?? null,
        payrollExportedAt: cycle.payrollReportAt?.toISOString() ?? null,
        ...(await this.otherCycles(cycle.id, !rows.length)),
        people: rows.length,
        checks: rows.filter((r) => r.pay).length,
        hours: {
          job: sum((r) => r.jobHours),
          otherWork: sum((r) => r.otherWorkHours),
          worked: sum((r) => r.workedHours),
          regular: sum((r) => r.rtHours),
          overtime: sum((r) => r.otHours),
          holiday: sum((r) => r.holidayHours),
          sick: sum((r) => r.sickHours),
          vacation: sum((r) => r.vacationHours),
          pto: sum((r) => r.ptoHours),
          other: sum((r) => r.otherHours),
          total: sum((r) => r.totalHours),
          paid: sum((r) => r.paidHours ?? 0),
        },
        withTimesheet: rows.filter((r) => r.totalHours && !r.hoursFromChecks)
          .length,
        /** People whose hours are only on their pay check, with no timesheet. */
        noTimesheet: rows.filter(
          (r) => r.paidHours && (r.hoursFromChecks || !r.totalHours),
        ).length,
        overtimeFromChecks: splitKnown,
        weeklyLimit: dec(settings?.weeklyOtThresholdHrs, 40),
        gross: payLabel(
          splits.length ? pay((p) => p.rt + p.ot + p.leave + p.other) : null,
        ),
        withoutPay: rows.length - splits.length,
        grossParts:
          splitKnown && splits.length
            ? {
                regular: moneyLabel(pay((p) => p.rt)),
                overtime: moneyLabel(pay((p) => p.ot)),
                leave: moneyLabel(pay((p) => p.leave)),
                other: moneyLabel(pay((p) => p.other)),
              }
            : null,
        /** Hours the app would pay without a pay check: approved billable job time (and approved time-off hours). */
        basisHours: sum((r) => r.basis.rt + r.basis.ot + r.basis.leave),
        exceptions: rows.filter((r) => r.exceptions.length).length,
        missingDocs: sum((r) => r.missingDocs),
        statuses,
        anyAdp: noAdp.length < rows.length,
        anyReviewer: rows.some((r) => r.reviewerName),
        /** Only while the cycle still has to be exported. */
        missingAdp:
          toExport && noAdp.length
            ? { people: noAdp.length, firstEmployeeId: noAdp[0].employeeId }
            : null,
      },
    };
  }

  /** The cycle's rows after search and filters, sorted (ties by surname). */
  private async filtered(query: PayrollReviewQueryDto) {
    const cycle = await this.resolveCycle(query.cycleId);
    let rows = await this.buildRows(cycle);

    const q = query.q?.trim().toLowerCase();
    if (q) {
      rows = rows.filter(
        (r) =>
          r.name.toLowerCase().includes(q) ||
          r.search.includes(q) ||
          r.code.toLowerCase().includes(q) ||
          (r.adpEmployeeId ?? '').toLowerCase().includes(q),
      );
    }

    if (query.status && query.status !== 'ANY') {
      rows = rows.filter((r) => r.status === query.status);
    }

    if (query.hasExceptions === 'YES') {
      rows = rows.filter((r) => r.exceptions.length > 0);
    } else if (query.hasExceptions === 'NO') {
      rows = rows.filter((r) => r.exceptions.length === 0);
    }

    const sort = query.sort ?? 'name';
    const dir = query.direction === 'desc' ? -1 : 1;
    const value = (r: PayrollRow) =>
      sort === 'gross'
        ? (r.gross ?? -1)
        : sort === 'total'
          ? r.totalHours || (r.paidHours ?? 0)
          : sort === 'status'
            ? r.status
            : sort === 'rt'
              ? r.rtHours
              : sort === 'ot'
                ? r.otHours
                : sort === 'paid'
                  ? (r.paidHours ?? -1)
                  : r.sortName;
    rows.sort((a, b) => {
      const av = value(a);
      const bv = value(b);
      if (av < bv) return -1 * dir;
      if (av > bv) return 1 * dir;
      return a.sortName.localeCompare(b.sortName);
    });
    return { cycle, rows };
  }

  async list(query: PayrollReviewQueryDto) {
    const { cycle, rows } = await this.filtered(query);

    const { page, pageSize, skip, take } = parsePage(
      query.page,
      query.pageSize,
    );
    const total = rows.length;
    const slice = rows.slice(skip, skip + take);

    return {
      data: paginate(
        slice.map((r) => this.mapRow(r)),
        total,
        page,
        pageSize,
      ),
      meta: {
        cycleId: cycle.id,
        cycleCode: cycle.code,
      },
    };
  }

  async approve(cycleId: string | undefined, actor: AuthUser) {
    const cycle = await this.namedCycle(cycleId);
    await refusePaid(this.prisma, cycle, 'approved');
    if (isLocked(cycle))
      throw new BadRequestException(
        `Cycle ${cycle.code} is locked; its payroll can no longer be approved`,
      );
    if (cycle.payrollApprovedAt)
      throw new BadRequestException(
        `Payroll for ${cycle.code} is already approved`,
      );
    const rows = await this.buildRows(cycle);
    const blocked = rows.filter((r) => r.status === 'BLOCK');
    if (blocked.length > 0) {
      throw new BadRequestException(
        `Cannot approve payroll: ${blocked.length} employee(s) are blocked`,
      );
    }

    const updated = await this.prisma.payCycle.update({
      where: { id: cycle.id },
      data: {
        payrollApprovedAt: new Date(),
        payrollApprovedBy: await actorName(this.prisma, actor),
      },
    });

    return {
      data: {
        id: updated.id,
        payrollApprovedAt: updated.payrollApprovedAt?.toISOString() ?? null,
        payrollApprovedBy: updated.payrollApprovedBy,
        message: `Payroll total approved for ${cycle.code}`,
      },
    };
  }

  private reviewCsv(rows: PayrollRow[]) {
    const header = [
      'Employee',
      'Code',
      'RT',
      'OT',
      'Holiday',
      'Sick',
      'Vacation',
      'Other',
      'Total',
      'Gross',
      'Status',
      'Exceptions',
      'Job hours',
      'Other work',
      'PTO (kind not given)',
      'Paid hours',
      'Overtime from',
    ];
    return [
      header.join(','),
      ...rows.map((r) =>
        [
          r.name,
          r.code,
          r.rtHours.toFixed(2),
          r.otHours.toFixed(2),
          r.holidayHours.toFixed(2),
          r.sickHours.toFixed(2),
          r.vacationHours.toFixed(2),
          r.otherHours.toFixed(2),
          r.totalHours.toFixed(2),
          r.gross == null ? '' : r.gross.toFixed(2),
          r.status,
          r.exceptions.map((e) => e.label).join('; '),
          r.jobHours.toFixed(2),
          r.otherWorkHours.toFixed(2),
          r.ptoHours.toFixed(2),
          r.paidHours == null ? '' : r.paidHours.toFixed(2),
          r.overtimeFromCheck ? 'PAY CHECK' : r.otHours ? 'CALCULATED' : '',
        ]
          .map(csvCell)
          .join(','),
      ),
    ].join('\n');
  }

  /** The payroll report file. A GET: it writes nothing. */
  async generateReport(cycleId: string | undefined, actor: AuthUser) {
    const cycle = await this.resolveCycle(cycleId);
    const rows = await this.buildRows(cycle);
    await auditPay(
      this.prisma,
      actor,
      'PAY AMOUNTS EXPORTED',
      `PAYROLL REPORT ${cycle.code}`,
    );
    return {
      data: {
        csv: this.reviewCsv(rows),
        filename: `payroll-review-${cycle.code}.csv`,
        cycleId: cycle.id,
        cycleCode: cycle.code,
      },
    };
  }

  /** Every row matching the list's search, filters and sort (not only the current page). */
  async exportCsv(query: PayrollReviewQueryDto, actor: AuthUser) {
    const { cycle, rows } = await this.filtered(query);
    await auditPay(
      this.prisma,
      actor,
      'PAY AMOUNTS EXPORTED',
      `PAYROLL REVIEW ${cycle.code}`,
    );
    return {
      data: {
        csv: this.reviewCsv(rows),
        filename: `payroll-export-${cycle.code}.csv`,
      },
    };
  }

  /** The required forms still missing on the jobs of these entries. */
  private async missingForms(entries: Array<{ workOrderCode: string | null }>) {
    const jobs = await this.prisma.workOrder.findMany({
      where: { code: { in: entries.flatMap((entry) => entry.workOrderCode ?? []) } },
      select: { id: true },
    });
    const forms = [...(await requiredFormsOf(this.prisma, jobs.map((job) => job.id))).values()].flat();
    return [...new Set(forms.filter((form) => !form.filed).map((form) => form.name))];
  }

  async resolveContext(kind: string, targetId: string) {
    if (!targetId) throw new BadRequestException('targetId is required');

    if (kind === 'clock-out' || kind === 'gps' || kind === 'form') {
      const entry = await this.prisma.timeEntry.findUnique({
        where: { id: targetId },
        include: {
          employee: {
            select: {
              id: true,
              code: true,
              firstName: true,
              lastName: true,
              displayName: true,
            },
          },
        },
      });
      if (!entry) throw new NotFoundException('Time entry not found');
      const name = shortName(
        entry.employee.firstName,
        entry.employee.lastName,
        entry.employee.displayName,
      );
      const dateLabel = entry.workDate
        .toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
          timeZone: 'UTC',
        })
        .toUpperCase();
      const wo =
        entry.workOrderCode || entry.workOrderShort || entry.customerName || '';

      if (kind === 'clock-out') {
        return {
          data: {
            kind,
            targetId,
            metaLine: [name, dateLabel, wo].filter(Boolean).join(' · '),
            issue: '',
            clockIn: '',
            clockOut: '',
            entry: {
              issue: 'Missing clock-out',
              clockIn: entry.clockIn || '',
              clockOut: entry.clockOut || '',
            },
          },
        };
      }

      if (kind === 'gps') {
        const noGpsOut = Boolean(entry.clockOut) && entry.clockOutLat == null;
        return {
          data: {
            kind,
            targetId,
            metaLine: [
              name,
              noGpsOut ? 'CLOCK-IN AND CLOCK-OUT' : 'CLOCK-IN',
              dateLabel,
              [entry.clockIn, noGpsOut && entry.clockOut]
                .filter(Boolean)
                .join(' – '),
            ]
              .filter(Boolean)
              .join(' · '),
            location: '',
            jobSite: '',
            flagReason: '',
            entry: {
              location: [
                entry.clockInLat == null
                  ? 'NO GPS AT CLOCK-IN'
                  : entry.clockInDistanceMi != null
                    ? `${entry.clockInDistanceMi.toFixed(1)} MI FROM JOB SITE`
                    : entry.gpsLabel,
                noGpsOut && 'NO GPS AT CLOCK-OUT',
              ]
                .filter(Boolean)
                .join(' · '),
              jobSite: [wo, entry.customerName].filter(Boolean).join(' · '),
              flagReason:
                entry.gpsStatusLabel ||
                entry.gpsLabel ||
                'Outside the job site at clock-in',
            },
          },
        };
      }

      if (kind === 'form') {
        const missing = await this.missingForms([entry]);
        return {
          data: {
            kind,
            targetId,
            metaLine: [name, entry.jobType || '', dateLabel]
              .filter(Boolean)
              .join(' · '),
            form: '',
            status: '',
            impact: '',
            entry: {
              form: missing.join(', ') || 'No required form of this job is missing',
              status: missing.length ? 'Not filed' : 'Marked as missing on the time entry',
              impact: 'Blocks payroll approval',
            },
          },
        };
      }
    }

    if (kind === 'edit') {
      const req = await this.prisma.timeEditRequest.findUnique({
        where: { id: targetId },
        include: {
          employee: {
            select: {
              firstName: true,
              lastName: true,
              displayName: true,
            },
          },
        },
      });
      if (!req) throw new NotFoundException('Time edit request not found');
      const name = shortName(
        req.employee.firstName,
        req.employee.lastName,
        req.employee.displayName,
      );
      return {
        data: {
          kind,
          targetId,
          metaLine: [
            name,
            req.differenceKind,
            req.dateLabel,
            `REQUESTED ${req.relativeTime || ''}`.trim(),
          ]
            .filter(Boolean)
            .join(' · '),
          original: '',
          requested: '',
          difference: '',
          entry: {
            original: `${req.originalClockIn ?? '—'} → ${req.originalClockOut ?? '—'}`,
            requested: `${req.requestedClockIn ?? '—'} → ${req.requestedClockOut ?? '—'}`,
            difference: req.deltaLabel || `${dec(req.deltaHours)}H`,
            deltaLabel: req.deltaLabel || `${dec(req.deltaHours).toFixed(2)}H`,
          },
        },
      };
    }

    if (kind === 'docs') {
      const emp = await this.prisma.employee.findUnique({
        where: { id: targetId },
      });
      if (!emp) throw new NotFoundException('Employee not found');
      const entries = await this.prisma.timeEntry.findMany({
        where: {
          employeeId: targetId,
          OR: [{ missingDocs: true }, { payrollBlockCount: { gt: 0 } }],
        },
        take: 5,
        orderBy: { workDate: 'desc' },
      });
      const required = entries.reduce((s, e) => s + (e.docsRequired || 0), 0);
      const submitted = entries.reduce((s, e) => s + (e.docsSubmitted || 0), 0);
      const missing = Math.max(0, required - submitted) || entries.length;
      const name = shortName(emp.firstName, emp.lastName, emp.displayName);
      const wo = entries[0]?.workOrderCode || '';
      const forms = await this.missingForms(entries);
      return {
        data: {
          kind,
          targetId,
          metaLine: [name, wo, `PAYROLL CYCLE ${entries[0]?.cycleLabel || ''}`]
            .filter(Boolean)
            .join(' · '),
          missingDocuments: '',
          outstanding: '',
          impact: '',
          entry: {
            missingDocuments: `${missing} OF ${required || missing} REQUIRED`,
            outstanding: forms.join(', ') || 'No required form of these jobs is missing',
            impact: 'Blocks payroll approval',
          },
        },
      };
    }

    throw new BadRequestException(`Unknown resolve kind: ${kind}`);
  }

  async resolveClockOut(entryId: string, answer: string | undefined, user: AuthUser) {
    const entry = await this.prisma.timeEntry.findUnique({
      where: { id: entryId },
    });
    if (!entry) throw new NotFoundException('Time entry not found');
    refuseClientRow(entry);
    const value = answer?.trim();
    if (!value) {
      throw new BadRequestException('Clock-out time is required');
    }
    if (entry.status === TimeEntryStatus.LOCKED)
      throw new BadRequestException('Locked entries cannot be edited');
    const minutes = clockMinutes(value);
    if (minutes === null)
      throw new BadRequestException('Enter the time like 17:00 or 5:00 PM');
    const clockOut = [Math.floor(minutes / 60), minutes % 60]
      .map((n) => String(n).padStart(2, '0'))
      .join(':');
    // Before the clock-in means the next day.
    const { clockInAt, clockOutAt } = shiftInstants({ ...entry, clockOut, clockOutAt: null });
    if (!clockInAt || !clockOutAt)
      throw new BadRequestException('This entry has no clock-in time');
    if (clockOutAt > new Date())
      throw new BadRequestException('That time has not come yet');
    const actor = await actorName(this.prisma, user);
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.timeEntryPause.updateMany({
        where: { timeEntryId: entryId, endedAt: null, startedAt: { lt: clockOutAt } },
        data: { endedAt: clockOutAt },
      });
      const pauses = await tx.timeEntryPause.findMany({ where: { timeEntryId: entryId, endedAt: { not: null } } });
      const paused = pauses.reduce((sum, p) => sum + p.endedAt!.getTime() - p.startedAt.getTime(), 0);
      // The same sum as a clock-out on the phone.
      const hours = round2(Math.max(0, clockOutAt.getTime() - clockInAt.getTime() - paused) / 3_600_000);
      const saved = await tx.timeEntry.update({
        where: { id: entryId },
        data: {
          clockOut,
          clockOutAt,
          hours,
          workHours: hours,
          billableHours: entry.billable ? hours : 0,
          nonBillableHours: entry.billable ? undefined : hours,
          status: TimeEntryStatus.PENDING,
          editHistory: [
            { id: `h-${Date.now()}`, at: new Date().toISOString(), label: 'Clock-out entered by the office', detail: `${clockOut}, ${hours} hours`, actor },
            ...(Array.isArray(entry.editHistory) ? entry.editHistory : []),
          ],
        },
      });
      await hoursAnswered(tx, entry);
      await hoursChanged(tx, user.id, entry, saved);
      return saved;
    });
    return {
      data: {
        id: updated.id,
        clockOut: updated.clockOut,
        message: `Clock-out saved: ${dec(updated.hours)} hours, waiting for approval`,
      },
    };
  }

  /** `targetId`: a time entry, or an employee for a question that is not about one entry. */
  async askEmployee(targetId: string, message: string | undefined, userId: string) {
    const question =
      message?.trim() ||
      'Please complete your missing clock-out for payroll review.';
    const note = { id: `note-${Date.now()}`, createdAt: new Date().toISOString() };
    const entry = await this.prisma.timeEntry.findUnique({
      where: { id: targetId },
    });
    if (entry) refuseClientRow(entry);
    const sent = await this.prisma.$transaction(async (tx) => {
      if (entry) {
        const asked = await askAboutHours(tx, userId, entry, 'QUESTION', question);
        await tx.timeEntry.update({
          where: { id: targetId },
          data: {
            notes: [{ ...note, text: `Asked: ${question}` }, ...(Array.isArray(entry.notes) ? entry.notes : [])],
            correctionRequested: true,
          },
        });
        return asked;
      }
      const person = await tx.employee.findUnique({
        where: { id: targetId },
        select: { notes: true },
      });
      if (!person) throw new NotFoundException('Target not found');
      await mustHavePhone(tx, targetId);
      await tell(tx, userId, [{ to: targetId, thread: `ask:${targetId}`, at: new Date(), type: 'OFFICE_QUESTION', title: 'Question from the office', body: question }]);
      await tx.employee.update({
        where: { id: targetId },
        data: {
          notes: [{ ...note, text: question, source: 'payroll-ask' }, ...(Array.isArray(person.notes) ? person.notes : [])],
        },
      });
      return true;
    });
    return { data: { message: sent ? 'Question sent. It shows when the phone app is opened.' : 'Saved on the entry. No notice is sent for time on a test job.' } };
  }

  async resolveDocs(employeeId: string) {
    // Every mark the list counts, or the person would stay blocked after "resolved".
    const fields = this.prisma.timeEntry.fields;
    const marked = await this.prisma.timeEntry.findMany({
      where: {
        employeeId,
        AND: [
          APP_ENTRY,
          { OR: [{ missingDocs: true }, { payrollBlockCount: { gt: 0 } }, { docsRequired: { gt: fields.docsSubmitted } }] },
        ],
      },
      select: { id: true, docsRequired: true, docsSubmitted: true },
    });
    await this.prisma.$transaction(
      marked.map((entry) =>
        this.prisma.timeEntry.update({
          where: { id: entry.id },
          data: { missingDocs: false, payrollBlockCount: 0, docsSubmitted: Math.max(entry.docsSubmitted, entry.docsRequired) },
        }),
      ),
    );
    return { data: { message: 'Documents marked resolved' } };
  }

  async resolveForm(entryId: string) {
    const entry = await this.prisma.timeEntry.findUnique({
      where: { id: entryId },
    });
    if (!entry) throw new NotFoundException('Time entry not found');
    refuseClientRow(entry);
    await this.prisma.timeEntry.update({
      where: { id: entryId },
      data: {
        payrollBlockCount: 0,
        missingDocs: false,
        docsSubmitted: Math.max(entry.docsSubmitted, entry.docsRequired || 1),
      },
    });
    return { data: { message: 'Form marked complete' } };
  }

  async resolveGps(entryId: string, action: 'confirm' | 'error') {
    const entry = await this.prisma.timeEntry.findUnique({
      where: { id: entryId },
    });
    if (!entry) throw new NotFoundException('Time entry not found');
    refuseClientRow(entry);
    if (action === 'error') {
      await this.prisma.timeEntry.update({
        where: { id: entryId },
        data: {
          gpsFlagged: false,
          gpsLabel: 'CLEAR',
          gpsStatusLabel: 'GPS ERROR — CLEARED',
        },
      });
      return { data: { message: 'Marked as GPS error (cleared)' } };
    }
    await this.prisma.timeEntry.update({
      where: { id: entryId },
      data: {
        gpsStatusLabel: 'FLAG CONFIRMED',
        adminNote: [entry.adminNote, 'GPS flag confirmed in payroll review']
          .filter(Boolean)
          .join(' · '),
      },
    });
    return { data: { message: 'GPS flag confirmed' } };
  }

  async lockPreview(cycleId?: string) {
    const cycle = await this.resolveCycle(cycleId);
    await refusePaid(this.prisma, cycle, 'locked');
    const [rows, { problems, toLock }, timeOffWaiting] = await Promise.all([
      this.buildRows(cycle),
      lockCheck(this.prisma, cycle),
      this.prisma.timeOffRequest.count({
        where: {
          ...WAITING_FOR_DECISION,
          startDate: { lte: cycle.endDate },
          endDate: { gte: cycle.startDate },
        },
      }),
    ]);
    const known = rows.filter((r) => r.gross != null);
    const gross = known.reduce((s, r) => s + (r.gross ?? 0), 0);
    return {
      data: {
        cycleId: cycle.id,
        cycle: cycle.code,
        startDate: ymd(cycle.startDate),
        endDate: ymd(cycle.endDate),
        canLock: canLock(cycleStatus(cycle)),
        employees: people(rows.length),
        totalHours: hoursLabel(
          round2(rows.reduce((s, r) => s + r.totalHours, 0)),
        ),
        grossTotal: payLabel(known.length ? money(gross) : null),
        /** Each one stops the lock. */
        problems,
        /** Approved app entries that the lock closes. */
        toLock,
        /** Worth knowing; it does not stop the lock. */
        timeOffWaiting,
      },
    };
  }

  async lockCycle(cycleId: string | undefined, actor: AuthUser) {
    const cycle = await this.namedCycle(cycleId);
    const updated = await lockCycle(this.prisma, cycle.id, actor);
    return {
      data: {
        id: updated.id,
        status: updated.status,
        message: `Cycle ${cycle.code} locked`,
      },
    };
  }

  async unlockPreview(cycleId?: string) {
    const cycle = await this.namedCycle(cycleId);
    await refusePaid(this.prisma, cycle, 'unlocked');
    // A cycle that arrived closed in the client's files has no lock time and nobody who locked it.
    const lock = cycle.closedAt
      ? await this.prisma.recordEvent.findFirst({
          where: {
            recordType: CYCLE_HISTORY,
            recordId: cycle.id,
            action: 'LOCK',
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          select: { userName: true },
        })
      : null;
    return {
      data: {
        cycleId: cycle.id,
        cycle: cycle.code,
        startDate: ymd(cycle.startDate),
        endDate: ymd(cycle.endDate),
        lockedAt: cycle.closedAt?.toISOString() ?? null,
        lockedBy: lock?.userName ?? null,
        exportedAt: cycle.payrollReportAt?.toISOString() ?? null,
      },
    };
  }

  async unlockCycle(
    cycleId: string | undefined,
    reason: string,
    actor: AuthUser,
  ) {
    const cycle = await this.namedCycle(cycleId);
    const updated = await unlockCycle(this.prisma, cycle.id, reason, actor);
    return {
      data: { id: updated.id, message: `Cycle ${cycle.code} unlocked` },
    };
  }

  async offCycleKpi() {
    const rows = await this.prisma.timeEditRequest.findMany({
      where: {
        OR: [{ lockedCycle: true }, { offCycleRunLabel: { not: null } }],
      },
    });
    const pending = rows.filter(
      (r) =>
        r.status === TimeEditRequestStatus.PENDING ||
        r.status === TimeEditRequestStatus.NEEDS_CLARIFICATION,
    );
    const processed = rows.filter(
      (r) => r.status === TimeEditRequestStatus.APPROVED,
    );
    const hasDollars = rows.some((r) => r.dollarDelta != null);
    const deltaHours = rows.reduce((s, r) => s + dec(r.deltaHours), 0);
    const deltaDollars = rows.reduce((s, r) => s + dec(r.dollarDelta), 0);
    const approvedBy =
      processed.find((r) => r.overrideByName)?.overrideByName || '—';
    // Off-cycle check runs the client already paid in ADP (supp_off_cycle_runs); amounts left out.
    const pastRuns = await this.prisma.$queryRaw<
      Array<{
        code: string;
        checkDate: string;
        periodStart: string;
        periodEnd: string;
        checks: number;
        hours: number;
        status: string;
      }>
    >`
      SELECT payload->>'code' code, payload->>'check_date' "checkDate", payload->>'pay_period_start' "periodStart",
             payload->>'pay_period_end' "periodEnd", (payload->>'checks')::int checks, (payload->>'hours')::float hours,
             payload->>'status' status
      FROM "HandoffRecord" WHERE dataset = 'supp_off_cycle_runs'
      ORDER BY payload->>'check_date' DESC`;
    return {
      data: {
        pastRuns,
        entriesReopened: rows.length,
        totalDeltaHours:
          deltaHours >= 0
            ? `+${deltaHours.toFixed(1)}H`
            : `${deltaHours.toFixed(1)}H`,
        totalDeltaDollars: !hasDollars
          ? rows.length
            ? NOT_AVAILABLE
            : 'None'
          : deltaDollars >= 0
            ? `+${moneyLabel(money(deltaDollars))}`
            : `-${moneyLabel(money(Math.abs(deltaDollars)))}`,
        approvedBy: approvedBy === '—' ? '—' : approvedBy.toUpperCase(),
        runStatus:
          pending.length > 0
            ? 'PENDING'
            : processed.length > 0
              ? 'PROCESSED'
              : 'NOTHING TO PROCESS',
        pendingCount: pending.length,
        processedCount: processed.length,
      },
    };
  }

  private offCycleWhere(query: PayrollReviewQueryDto) {
    const where: Prisma.TimeEditRequestWhereInput = {
      OR: [{ lockedCycle: true }, { offCycleRunLabel: { not: null } }],
    };
    if (query.q?.trim()) {
      const q = query.q.trim();
      where.AND = [
        {
          OR: [
            { cycleLabel: { contains: q, mode: 'insensitive' } },
            { technicianReason: { contains: q, mode: 'insensitive' } },
            { employee: { code: { contains: q, mode: 'insensitive' } } },
            { employee: { lastName: { contains: q, mode: 'insensitive' } } },
            { employee: { firstName: { contains: q, mode: 'insensitive' } } },
            { employee: { displayName: { contains: q, mode: 'insensitive' } } },
          ],
        },
      ];
    }
    if (query.status === 'PENDING') {
      where.status = {
        in: [
          TimeEditRequestStatus.PENDING,
          TimeEditRequestStatus.NEEDS_CLARIFICATION,
        ],
      };
    } else if (query.status === 'PROCESSED') {
      where.status = TimeEditRequestStatus.APPROVED;
    }
    return where;
  }

  /** Off-cycle entries matching the search and status, newest first; all of them without `window`. */
  private async offCycleRows(
    where: Prisma.TimeEditRequestWhereInput,
    window: { skip?: number; take?: number } = {},
  ) {
    const rows = await this.prisma.timeEditRequest.findMany({
      where,
      include: {
        employee: {
          select: {
            id: true,
            code: true,
            firstName: true,
            lastName: true,
            displayName: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      ...window,
    });
    return rows.map((r) => ({
      id: r.id,
      employeeId: r.employeeId,
      name: shortName(
        r.employee.firstName,
        r.employee.lastName,
        r.employee.displayName,
      ),
      code: r.employee.code,
      originalCycle: r.payrollCycleLabel || r.cycleLabel,
      reason: r.technicianReason || r.differenceKind || '—',
      original: `${r.originalClockIn ?? '—'} → ${r.originalClockOut ?? '—'}`,
      updated: `${r.requestedClockIn ?? '—'} → ${r.requestedClockOut ?? '—'}`,
      delta: r.deltaLabel || `${dec(r.deltaHours).toFixed(1)}H`,
      dollarImpact:
        r.dollarDeltaLabel ||
        (r.dollarDelta == null
          ? NOT_AVAILABLE
          : moneyLabel(dec(r.dollarDelta))),
      status:
        r.status === TimeEditRequestStatus.APPROVED ? 'PROCESSED' : 'PENDING',
    }));
  }

  async offCycleList(query: PayrollReviewQueryDto) {
    const { page, pageSize, skip, take } = parsePage(
      query.page,
      query.pageSize,
    );
    const where = this.offCycleWhere(query);
    const [total, rows] = await Promise.all([
      this.prisma.timeEditRequest.count({ where }),
      this.offCycleRows(where, { skip, take }),
    ]);
    return { data: paginate(rows, total, page, pageSize) };
  }

  /** CSV of every off-cycle entry matching the search; logged, it holds pay amounts. */
  async offCycleCsv(query: PayrollReviewQueryDto, actor: AuthUser) {
    const rows = await this.offCycleRows(this.offCycleWhere(query));
    await auditPay(
      this.prisma,
      actor,
      'PAY AMOUNTS EXPORTED',
      `OFF-CYCLE RUN (${rows.length} ENTRIES)`,
    );
    const header = [
      'Employee',
      'Code',
      'Original cycle',
      'Reason',
      'Original',
      'Updated',
      'Delta',
      'Impact',
      'Status',
    ];
    return {
      data: {
        csv: [
          header.join(','),
          ...rows.map((r) =>
            [
              r.name,
              r.code,
              r.originalCycle,
              r.reason,
              r.original,
              r.updated,
              r.delta,
              r.dollarImpact,
              r.status,
            ]
              .map(csvCell)
              .join(','),
          ),
        ].join('\n'),
        filename: 'off-cycle-run.csv',
      },
    };
  }

  async processOffCycleRun(actor: AuthUser) {
    const pending = await this.prisma.timeEditRequest.findMany({
      where: {
        OR: [{ lockedCycle: true }, { offCycleRunLabel: { not: null } }],
        status: {
          in: [
            TimeEditRequestStatus.PENDING,
            TimeEditRequestStatus.NEEDS_CLARIFICATION,
          ],
        },
      },
    });
    const label = `OFF-CYCLE ${yardTodayYmd()}`;
    const approver = await actorName(this.prisma, actor);
    // Approved and told together; one that was answered meanwhile is left as it is.
    const processed = await this.prisma.$transaction(async (tx) => {
      const approved = await tx.timeEditRequest.updateManyAndReturn({
        where: {
          id: { in: pending.map((row) => row.id) },
          status: {
            in: [
              TimeEditRequestStatus.PENDING,
              TimeEditRequestStatus.NEEDS_CLARIFICATION,
            ],
          },
        },
        data: {
          status: TimeEditRequestStatus.APPROVED,
          resolvedAt: new Date(),
          offCycleRunLabel: label,
          overrideByName: approver,
          decidedByName: approver,
          overrideAt: new Date(),
        },
      });
      await timeEditsDecided(tx, actor.id, approved, 'APPROVED');
      return approved.length;
    });
    return {
      data: {
        processed,
        runLabel: label,
        message: `Processed ${processed} off-cycle adjustment(s)`,
      },
    };
  }

  /** What the export file holds: rows with an ADP id and no open exceptions. Preview and file both use this. */
  private exportable(rows: PayrollRow[]) {
    return rows.filter(
      (r) =>
        r.adpEmployeeId?.trim() &&
        (r.status === 'READY' || r.status === 'EXPORTED'),
    );
  }

  /** CSV of every export row matching the search and filter; logged, it holds pay amounts. */
  async adpTableCsv(query: PayrollReviewQueryDto, actor: AuthUser) {
    const { cycle, rows } = await this.filtered(query);
    await auditPay(
      this.prisma,
      actor,
      'PAY AMOUNTS EXPORTED',
      `PAYROLL EXPORT TABLE ${cycle.code}`,
    );
    const header = [
      'Employee',
      'Code',
      'Cycle',
      'RT',
      'OT',
      'PTO',
      'Other',
      'Gross',
      'ADP',
      'Reviewer',
      'Status',
      'Paid hours',
    ];
    return {
      data: {
        csv: [
          header.join(','),
          ...rows.map((r) =>
            [
              r.name,
              r.code,
              cycle.code,
              r.rtHours,
              r.otHours,
              // Every kind of leave: holiday, sick, vacation and the checks' own PTO.
              round2(
                r.holidayHours + r.sickHours + r.vacationHours + r.ptoHours,
              ),
              r.otherHours,
              r.gross ?? NOT_AVAILABLE,
              r.adpEmployeeId?.trim() ?? '',
              r.reviewerName,
              r.status,
              r.paidHours,
            ]
              .map(csvCell)
              .join(','),
          ),
        ].join('\n'),
        filename: `payroll-export-table-${cycle.code}.csv`,
        rows: rows.length,
      },
    };
  }

  async adpConfirmPreview(cycleId?: string) {
    const cycle = await this.resolveCycle(cycleId);
    await refusePaid(this.prisma, cycle, 'exported');
    const rows = await this.buildRows(cycle);
    const exportable = this.exportable(rows);
    // The export stops while anybody has no ADP number; people with an open exception are only left out.
    const noAdp = rows.filter((r) => !r.adpEmployeeId?.trim()).length;
    const exceptions = rows.length - exportable.length - noAdp;
    const inFile = round2(
      exportable.reduce(
        (s, r) => s + r.basis.rt + r.basis.ot + r.basis.leave,
        0,
      ),
    );
    const counted = exportable.reduce((s, r) => s + r.totalHours, 0);
    // The basis is rounded to a tenth of an hour, so a smaller gap is only rounding.
    const leftOut = round2(counted - inFile);
    const known = exportable.filter((r) => r.gross != null);
    const gross = money(known.reduce((s, r) => s + (r.gross ?? 0), 0));
    return {
      data: {
        cycleId: cycle.id,
        payCycle: cycle.code,
        employeeCount: people(exportable.length),
        exportableCount: exportable.length,
        totalHours: hoursLabel(inFile),
        grossTotal: payLabel(known.length ? gross : null),
        fileFormat: 'CSV',
        // Nothing is sent to ADP: the file downloads, and someone uploads it to ADP.
        destination: 'File download. Upload it to ADP yourself.',
        exceptionsRemaining: exceptions,
        cycleLocked: isLocked(cycle),
        warning:
          [
            noAdp
              ? `${people(noAdp)} without an ADP employee ID: the export stops until everybody has one.`
              : null,
            exceptions > 0
              ? `Left out of the file: ${people(exceptions)} with an open exception.`
              : null,
            leftOut >= 1
              ? `The file holds approved job hours only. ${hoursLabel(leftOut)} of other work and leave on the timesheet is not in it.`
              : null,
          ]
            .filter(Boolean)
            .join(' ') || null,
      },
    };
  }

  async adpExportNow(cycleId: string | undefined, actor: AuthUser) {
    const cycle = await this.namedCycle(cycleId);
    await refusePaid(this.prisma, cycle, 'exported');
    const rows = await this.buildRows(cycle);
    const missingAdp = rows.filter((r) => !r.adpEmployeeId?.trim());
    if (missingAdp.length > 0) {
      return {
        data: {
          ok: false as const,
          errorReason: `${missingAdp.length} employee${missingAdp.length === 1 ? ' has' : 's have'} no ADP employee ID on file. Add the ADP employee ID to these records and retry the export.`,
          missingCount: missingAdp.length,
          log: missingAdp
            .map((r) => `${r.code} ${r.name}: missing ADP employee ID`)
            .join('\n'),
        },
      };
    }

    const toExport = this.exportable(rows);
    if (!toExport.length)
      throw new BadRequestException(
        'Nothing to export: every row is on hold. Resolve the exceptions first.',
      );
    const filename = `PAYROLL_${cycle.code}_EXPORT.CSV`;
    const header = [
      'Employee',
      'Code',
      'ADP Code',
      'Cycle',
      'RT',
      'OT',
      'PTO',
      'Other',
      'Gross',
      'Reviewer',
    ];
    const csv = [
      header.join(','),
      ...toExport.map((r) =>
        [
          r.name,
          r.code,
          r.adpEmployeeId?.trim(),
          cycle.code,
          // ADP pays what this file says, so it stays on the pay basis: no calculated overtime, no newly counted hours.
          r.basis.rt.toFixed(1),
          r.basis.ot.toFixed(1),
          r.basis.leave.toFixed(1),
          '0.0',
          r.gross == null ? '' : r.gross.toFixed(2),
          r.reviewerName,
        ]
          .map(csvCell)
          .join(','),
      ),
    ].join('\n');

    // Only the export time: the cycle's imported totals and its approval stay as they are.
    const now = new Date();
    await this.prisma.payCycle.update({
      where: { id: cycle.id },
      data: { payrollReportAt: now },
    });
    await auditPay(
      this.prisma,
      actor,
      'PAY AMOUNTS EXPORTED',
      `ADP EXPORT ${cycle.code}`,
    );

    const locked = isLocked(cycle);
    const known = toExport.filter((r) => r.gross != null);
    return {
      data: {
        ok: true as const,
        csv,
        filename,
        file: filename,
        payCycle: cycle.code,
        employees: toExport.length,
        grossTotal: payLabel(
          known.length
            ? money(known.reduce((s, r) => s + (r.gross ?? 0), 0))
            : null,
        ),
        timestamp: ctStamp(now),
        cycleLocked: locked,
        cycleId: cycle.id,
        warning: locked
          ? null
          : `Cycle ${cycle.code} is not locked yet. Lock it to finalize this payroll.`,
      },
    };
  }
}
