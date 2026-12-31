import { randomUUID } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  type Employee,
  type PayCycle,
  Prisma,
  type TimeEditRequest,
  TimeEntryStatus,
  TimeEditRequestStatus,
  TimeOffStatus,
  TimeOffType,
} from '@prisma/client';
import { parsePage, paginate } from '../../common/utils/pagination.util';
import { YARD_TZ, yardTodayYmd } from '../../common/utils/yard-time.util';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { askAboutHours, hoursAnswered, hoursChanged, mustHavePhone, tell, timeEditsDecided } from '../../mobile/notices';
import { changedTime, clockMinutes } from '../../mobile/shift-instants';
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
import { isClientRow, refuseClientRow } from '../time-entries/client-rows';
import {
  decryptRow,
  encryptRow,
  keyFromEnv,
  keyIdOf,
  payRatesByCode,
} from '../employees/restricted.service';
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
  holdCycle,
  lockCheck,
  lockCycle,
  unlockCycle,
} from '../pay-cycle/cycle-lock';
import {
  addPay,
  payBasis,
  payFromChecks,
  payFromHours,
  payrollStatus,
  requestHours,
  round2,
  timesheetHours,
  type HoursEntry,
  type Pay,
  type PayrollStatus,
} from './payroll-hours';

function dec(n: Prisma.Decimal | number | null | undefined, fallback = 0) {
  if (n == null) return fallback;
  return Number(n);
}

function hoursLabel(n: number) {
  return `${n.toLocaleString('en-US', { maximumFractionDigits: 2 })} h`;
}

const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;
const ymd = (d: Date) => d.toISOString().slice(0, 10);

export function moneyLabel(n: number) {
  return `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/** "Not available" when the amount is not known: no pay rate on file, or sealed and this server has no key. */
function payLabel(n: number | null) {
  return n == null ? NOT_AVAILABLE : moneyLabel(n);
}

/** The gross of these people together, of those whose pay is known. */
function grossLabel(rows: Array<{ pay: Pay | null }>) {
  const known = rows.flatMap((r) => r.pay?.total ?? []);
  return payLabel(known.length ? addPay(known) : null);
}

/** Its last day is not over: more time can still come in. */
const isRunning = (cycle: Pick<PayCycle, 'endDate'>) =>
  ymd(cycle.endDate) >= yardTodayYmd();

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

type ExceptionKind = 'clock-out' | 'approval' | 'edit' | 'gps' | 'docs' | 'form';

type ExceptionChip = {
  id: string;
  label: string;
  tone: ExceptionTone;
  kind: ExceptionKind;
  /** The time entry a missing clock-out is entered on, in payroll itself. */
  targetId?: string;
  /** Every other one is solved on the page it belongs to, so it is decided in one place. */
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
  pay: Pay | null;
  payRate: number | null;
  sortName: string;
  search: string;
  exceptions: ExceptionChip[];
  status: PayrollStatus;
  missingDocs: number;
  adpEmployeeId: string | null;
  reviewerName: string;
  /** The hours on the cycle's pay checks, as the client splits them. Only once there is a check. */
  check?: {
    rt: number;
    ot: number;
    leave: number;
    other: number;
    /** False when a check gives one number of hours without saying what they are for. */
    split: boolean;
  };
  /** The file for ADP this person is in, with the hours it holds. */
  exported?: { number: number; at: Date; hours: number };
  /** The hours are the pay check's own split: the person has no timesheet in the cycle. */
  hoursFromChecks: boolean;
  /** The overtime is what the pay check says; false: worked out from the timesheet. */
  overtimeFromCheck: boolean;
};

type ReviewCycle = PayCycle & {
  /** The client's check date when the cycle is paid. */
  paidOn: string | null;
};

/** Somebody the file for ADP does not hold, and why. */
type LeftOut = {
  employeeId: string;
  name: string;
  code: string;
  reason: string;
};

/** What the file tells ADP to pay a person for. */
const fileHours = (row: PayrollRow) =>
  round2(row.basis.rt + row.basis.ot + row.basis.leave);

const exportFilename = (code: string, number: number) =>
  `PAYROLL_${code}_EXPORT-${number}.CSV`;

/** The sealed copy of an export file, as the other sealed rows. */
const EXPORT_DATASET = 'payroll_export';

/** Time changed after its cycle was locked. */
const OFF_CYCLE = {
  OR: [{ lockedCycle: true }, { offCycleRunLabel: { not: null } }],
} satisfies Prisma.TimeEditRequestWhereInput;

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

  /** Everybody in the cycle, with the hours and pay every screen and file shows. Pay data: for admins only. */
  async buildRows(cycle: ReviewCycle): Promise<PayrollRow[]> {
    const settings = await this.prisma.payCycleSettings.findUnique({
      where: { id: 'default' },
    });
    const otMultiplier = dec(settings?.otMultiplier, 1.5);
    const weeklyLimit = dec(settings?.weeklyOtThresholdHrs, 40);

    const [employees, entries, timeOff, editRequests, exported] = await Promise.all([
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
      this.prisma.payrollExportPerson.findMany({
        where: { cycleId: cycle.id },
        include: { export: { select: { number: true, createdAt: true } } },
      }),
    ]);
    const openFlags = new Map<string, string[]>();
    for (const flag of await this.prisma.hrGpsFlag.findMany({
      where: {
        timeEntryId: { in: entries.filter((e) => e.gpsFlagged).map((e) => e.id) },
        decision: { in: ['PENDING', 'MORE_INFO'] },
      },
      orderBy: { eventAt: 'asc' },
      select: { id: true, timeEntryId: true },
    }))
      openFlags.set(flag.timeEntryId!, [...(openFlags.get(flag.timeEntryId!) ?? []), flag.id]);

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
        pay: null,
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
    const notApproved = new Map<string, number>();
    const gpsFirst = new Map<string, string | undefined>();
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
      } else if (e.status === TimeEntryStatus.PENDING && !isClientRow(e)) {
        notApproved.set(e.employeeId, (notApproved.get(e.employeeId) ?? 0) + 1);
      }
      if (e.gpsFlagged) {
        const flags = openFlags.get(e.id) ?? [];
        gpsCount.set(e.employeeId, (gpsCount.get(e.employeeId) ?? 0) + (flags.length || 1));
        if (!gpsFirst.get(e.employeeId)) gpsFirst.set(e.employeeId, flags[0]);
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
      row.pay = payFromChecks(checks);
      const overtime = sum((c) => c.overtimeHours);
      const regular = sum((c) => c.regularHours);
      const worked = regular + overtime;
      const pto = sum((c) => c.ptoHours);
      const other = sum((c) => c.otherHours);
      row.check = {
        rt: regular,
        ot: overtime,
        leave: pto,
        other,
        split: !checks.some((c) => c.unclassifiedHours),
      };
      row.paidHours = round2(worked + pto + other);
      // Checks up to 2023 split their hours; later ones give one number, which says nothing about overtime or leave.
      if (!row.paidHours || !row.check.split) continue;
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

    for (const e of exported) {
      const row = byEmp.get(e.employeeId);
      if (row)
        row.exported = {
          number: e.export.number,
          at: e.export.createdAt,
          hours: round2(dec(e.regularHours) + dec(e.overtimeHours) + dec(e.leaveHours)),
        };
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
      // Never from workedHours or otHours: those also hold time the client has not said it wants paid this way.
      if (!row.check) row.pay = payFromHours(row.basis, row.payRate, otMultiplier);

      const entriesHref = `/hr/time-entries?cycle=${cycle.id}&tech=${row.employeeId}`;
      const exceptions: ExceptionChip[] = [];
      const edits = editCount.get(row.employeeId) ?? 0;
      if (edits > 0) {
        exceptions.push({
          id: 'edit',
          label: `${edits} time ${edits === 1 ? 'edit' : 'edits'}`,
          tone: 'warn',
          kind: 'edit',
          href: `/hr/time-entries?tab=edit-requests&status=OPEN&id=${editFirstId.get(row.employeeId)}`,
        });
      }
      const waiting = notApproved.get(row.employeeId) ?? 0;
      if (waiting > 0) {
        exceptions.push({
          id: 'approval',
          label: `${waiting} not approved`,
          tone: 'warn',
          kind: 'approval',
          href: `${entriesHref}&status=TO_APPROVE`,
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
          href: `/hr/time-entries?tab=gps-flags${gpsFirst.get(row.employeeId) ? `&id=${gpsFirst.get(row.employeeId)}` : ''}`,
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
          href: entriesHref,
        });
      }
      const form = formFirst.get(row.employeeId);
      if (form) {
        exceptions.push({
          id: 'form',
          label: 'Form missing',
          tone: 'danger',
          kind: 'form',
          href: `/hr/time-entries/${form.entryId}`,
        });
      }
      row.exceptions = exceptions;

      row.status = payrollStatus(
        {
          hasCheck: Boolean(row.check),
          exported: Boolean(row.exported),
          blocked: missingCo.has(row.employeeId) || docs > 0 || Boolean(form),
          toReview: edits > 0 || gps > 0 || waiting > 0,
        },
        cycle,
      );

      // A salaried check carries gross pay with no hours.
      if (row.totalHours > 0 || row.check || row.exported || exceptions.length > 0) {
        rows.push(row);
      }
    }

    return rows;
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
      gross: row.pay?.total ?? null,
      grossLabel: payLabel(row.pay?.total ?? null),
      adpCode: row.adpEmployeeId?.trim() || null,
      reviewerName: row.reviewerName,
      exceptions: row.exceptions,
      status: row.status,
      exportNumber: row.exported?.number ?? null,
    };
  }

  /** The figures of a cycle, the same on Payroll Review and Payroll Export: every total is the sum of the rows. */
  async kpi(cycleId?: string) {
    const cycle = await this.resolveCycle(cycleId);
    const [rows, settings] = await Promise.all([
      this.buildRows(cycle),
      this.prisma.payCycleSettings.findUnique({ where: { id: 'default' } }),
    ]);

    const sum = (f: (r: PayrollRow) => number) =>
      round2(rows.reduce((total, r) => total + f(r), 0));
    const known = rows.flatMap((r) => r.pay ?? []);
    const pay = (part: keyof Pay) => addPay(known.map((p) => p[part]));
    // One number for all hours says nothing about what was paid for overtime or leave.
    const splitKnown = rows.some((r) => r.overtimeFromCheck);
    const statuses: Partial<Record<PayrollStatus, number>> = {};
    for (const r of rows) statuses[r.status] = (statuses[r.status] ?? 0) + 1;
    const noAdp = rows.filter((r) => !r.adpEmployeeId?.trim());
    const waitForAdp = cycle.paidOn ? [] : noAdp.filter((r) => !r.exported);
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
        running: isRunning(cycle),
        ...(await this.otherCycles(cycle.id, !rows.length)),
        people: rows.length,
        checks: rows.filter((r) => r.check).length,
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
        gross: payLabel(known.length ? pay('total') : null),
        withoutPay: rows.length - known.length,
        grossParts:
          splitKnown && known.length
            ? {
                regular: moneyLabel(pay('rt')),
                overtime: moneyLabel(pay('ot')),
                leave: moneyLabel(pay('leave')),
                other: moneyLabel(pay('other')),
              }
            : null,
        /** Hours the app would pay without a pay check: approved billable job time (and approved time-off hours). */
        basisHours: sum((r) => r.basis.rt + r.basis.ot + r.basis.leave),
        exceptions: rows.filter((r) => r.exceptions.length).length,
        missingDocs: sum((r) => r.missingDocs),
        statuses,
        anyAdp: noAdp.length < rows.length,
        anyReviewer: rows.some((r) => r.reviewerName),
        /** People who still have to be exported and can't be without a number. */
        missingAdp: waitForAdp.length
          ? {
              people: waitForAdp.length,
              firstEmployeeId: waitForAdp[0].employeeId,
            }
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
        ? (r.pay?.total ?? -1)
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
          r.pay?.total.toFixed(2),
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

  /** What the dialog for a forgotten clock-out shows. The other exceptions are solved on their own page. */
  async resolveContext(kind: string, targetId: string) {
    if (kind !== 'clock-out')
      throw new BadRequestException(`Unknown resolve kind: ${kind}`);
    const entry = await this.prisma.timeEntry.findUnique({
      where: { id: targetId },
      include: {
        employee: {
          select: { firstName: true, lastName: true, displayName: true },
        },
      },
    });
    if (!entry) throw new NotFoundException('Time entry not found');
    const { firstName, lastName, displayName } = entry.employee;
    return {
      data: {
        kind,
        targetId,
        metaLine: [
          shortName(firstName, lastName, displayName),
          dayLabel(entry.workDate, false),
          entry.workOrderCode || entry.workOrderShort || entry.customerName,
        ]
          .filter(Boolean)
          .join(' · '),
        entry: {
          issue: 'Missing clock-out',
          clockIn: entry.clockIn || '',
          clockOut: entry.clockOut || '',
        },
      },
    };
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
    const shift = { ...entry, clockOutAt: null };
    const clockOutAt = changedTime(shift, { clockOut }, [])?.clockOutAt;
    if (!clockOutAt)
      throw new BadRequestException('This entry has no clock-in time');
    if (clockOutAt > new Date())
      throw new BadRequestException('That time has not come yet');
    const actor = await actorName(this.prisma, user);
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.timeEntryPause.updateMany({
        where: { timeEntryId: entryId, endedAt: null, startedAt: { lt: clockOutAt } },
        data: { endedAt: clockOutAt },
      });
      const pauses = await tx.timeEntryPause.findMany({ where: { timeEntryId: entryId } });
      const time = changedTime(shift, { clockOut }, pauses)!;
      const saved = await tx.timeEntry.update({
        where: { id: entryId },
        data: {
          ...time,
          status: TimeEntryStatus.PENDING,
          editHistory: [
            { id: `h-${Date.now()}`, at: new Date().toISOString(), label: 'Clock-out entered by the office', detail: `${clockOut}, ${time.hours} hours`, actor },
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
        grossTotal: grossLabel(rows),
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
      where: OFF_CYCLE,
      include: { employee: { select: { code: true, payRate: true } } },
    });
    const pending = rows.filter(
      (r) =>
        r.status === TimeEditRequestStatus.PENDING ||
        r.status === TimeEditRequestStatus.NEEDS_CLARIFICATION,
    );
    const processed = rows.filter(
      (r) => r.status === TimeEditRequestStatus.APPROVED,
    );
    const amounts = [...(await this.offCyclePay(rows)).values()].flatMap((n) => n ?? []);
    const deltaHours = rows.reduce((s, r) => s + dec(r.deltaHours), 0);
    const deltaDollars = addPay(amounts);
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
        totalDeltaDollars: !amounts.length
          ? rows.length
            ? NOT_AVAILABLE
            : 'None'
          : deltaDollars >= 0
            ? `+${moneyLabel(round2(deltaDollars))}`
            : `-${moneyLabel(round2(Math.abs(deltaDollars)))}`,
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

  /** What each change is worth: the amount on the request, else its hours at the person's normal rate; null when not known. */
  private async offCyclePay(
    rows: Array<Pick<TimeEditRequest, 'id' | 'deltaHours' | 'dollarDelta'> & { employee: Pick<Employee, 'code' | 'payRate'> }>,
  ) {
    const rates = await payRatesByCode(this.prisma, rows.map((r) => r.employee.code));
    return new Map(
      rows.map(({ id, deltaHours, dollarDelta, employee: { code, payRate } }) => {
        const rate = rates.get(code) ?? (payRate == null ? null : Number(payRate));
        const pay = dollarDelta != null ? dec(dollarDelta) : payFromHours({ rt: dec(deltaHours), ot: 0, leave: 0 }, rate, 1)?.total;
        return [id, pay ?? null];
      }),
    );
  }

  private offCycleWhere(query: PayrollReviewQueryDto) {
    const where: Prisma.TimeEditRequestWhereInput = { ...OFF_CYCLE };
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
            payRate: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      ...window,
    });
    const pay = await this.offCyclePay(rows);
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
        r.dollarDeltaLabel || payLabel(pay.get(r.id) ?? null),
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

  /** What a run would do, before anybody presses the button: who, how many hours, what pay, and who is not ready. */
  async offCyclePreview() {
    const rows = await this.prisma.timeEditRequest.findMany({
      where: {
        ...OFF_CYCLE,
        status: {
          in: [
            TimeEditRequestStatus.PENDING,
            TimeEditRequestStatus.NEEDS_CLARIFICATION,
          ],
        },
      },
      include: {
        employee: {
          select: {
            code: true,
            firstName: true,
            lastName: true,
            displayName: true,
            payRate: true,
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });
    const pay = await this.offCyclePay(rows);
    const all = rows.map((r) => {
      const { code, firstName, lastName, displayName } = r.employee;
      return {
        id: r.id,
        employeeId: r.employeeId,
        name: shortName(firstName, lastName, displayName),
        code,
        cycle: r.payrollCycleLabel || r.cycleLabel,
        hours: dec(r.deltaHours),
        pay: pay.get(r.id) ?? null,
        waiting: r.status === TimeEditRequestStatus.NEEDS_CLARIFICATION,
      };
    });
    const ready = all.filter((r) => !r.waiting);
    const known = ready.flatMap((r) => r.pay ?? []);
    return {
      data: {
        ready,
        /** Waiting for the technician's answer: not in the run. */
        notReady: all.filter((r) => r.waiting),
        people: new Set(ready.map((r) => r.employeeId)).size,
        hours: round2(ready.reduce((sum, r) => sum + r.hours, 0)),
        pay: known.length ? addPay(known) : null,
        withoutPay: ready.length - known.length,
      },
    };
  }

  /** Approves exactly the requests that were shown and confirmed. It changes no hours and pays nobody. */
  async processOffCycleRun(ids: string[], actor: AuthUser) {
    const label = `OFF-CYCLE ${yardTodayYmd()}`;
    const approver = await actorName(this.prisma, actor);
    const now = new Date();
    // Approved and told together, or not at all when one of them was answered or changed meanwhile.
    const processed = await this.prisma.$transaction(async (tx) => {
      const approved = await tx.timeEditRequest.updateManyAndReturn({
        where: {
          ...OFF_CYCLE,
          id: { in: ids },
          status: TimeEditRequestStatus.PENDING,
        },
        data: {
          status: TimeEditRequestStatus.APPROVED,
          resolvedAt: now,
          offCycleRunLabel: label,
          decidedByName: approver,
          overrideByName: approver,
          overrideAt: now,
        },
      });
      if (approved.length !== new Set(ids).size)
        throw new ConflictException({
          code: 'RUN_CHANGED',
          message: 'A request in this run changed meanwhile. Nothing was processed; open the run again.',
        });
      await timeEditsDecided(tx, actor.id, approved, 'APPROVED');
      return approved.length;
    });
    return {
      data: {
        processed,
        runLabel: label,
        message: `Processed ${processed} off-cycle ${processed === 1 ? 'adjustment' : 'adjustments'}`,
      },
    };
  }

  /**
   * Who the next file holds, who is in an earlier one, and who is left out and why. Everybody in the cycle is in
   * exactly one of the three.
   */
  private exportSplit(rows: PayrollRow[]) {
    const ready: PayrollRow[] = [];
    const already: Array<LeftOut & { number: number }> = [];
    const leftOut: LeftOut[] = [];
    for (const row of rows) {
      const who = { employeeId: row.employeeId, name: row.name, code: row.code };
      if (row.exported) {
        const now = fileHours(row);
        const { number, hours } = row.exported;
        const reason =
          now === hours
            ? `In export ${number}`
            : `In export ${number} with ${hoursLabel(hours)}, now ${hoursLabel(now)}. Correct the difference in ADP yourself`;
        already.push({ ...who, number, reason });
        continue;
      }
      const reasons = [
        ...row.exceptions.map((e) => e.label),
        ...(row.adpEmployeeId?.trim() ? [] : ['No ADP employee ID']),
        ...(fileHours(row) ? [] : ['No approved job time or leave to pay']),
      ];
      if (reasons.length) leftOut.push({ ...who, reason: reasons.join(', ') });
      else ready.push(row);
    }
    return { ready, already, leftOut };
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
              r.pay?.total ?? NOT_AVAILABLE,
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
    const { ready, already, leftOut } = this.exportSplit(rows);
    const inFile = round2(ready.reduce((s, r) => s + fileHours(r), 0));
    // The basis is rounded to a tenth of an hour, so a smaller gap is only rounding.
    const notInFile = round2(ready.reduce((s, r) => s + r.totalHours, 0) - inFile);
    const running = isRunning(cycle);
    return {
      data: {
        cycleId: cycle.id,
        payCycle: cycle.code,
        cyclePeople: rows.length,
        employeeCount: people(ready.length),
        exportableCount: running ? 0 : ready.length,
        already,
        leftOut,
        totalHours: hoursLabel(inFile),
        grossTotal: grossLabel(ready),
        fileFormat: 'CSV',
        // Nothing is sent to ADP: the file downloads, and someone uploads it to ADP.
        destination: 'File download. Upload it to ADP yourself.',
        cycleLocked: isLocked(cycle),
        warning:
          [
            running ? this.runningMessage(cycle) : null,
            notInFile >= 1
              ? `The file holds approved job hours only. ${hoursLabel(notInFile)} of other work and leave on the timesheet is not in it.`
              : null,
          ]
            .filter(Boolean)
            .join(' ') || null,
      },
    };
  }

  /** Nobody is exported twice, so hours that come in after the export would never reach ADP. */
  private runningMessage(cycle: PayCycle) {
    return `This cycle runs until ${dayLabel(cycle.endDate)}. It can be exported once it is over, so no hours are missed.`;
  }

  async adpExportNow(cycleId: string | undefined, actor: AuthUser) {
    const cycle = await this.namedCycle(cycleId);
    await refusePaid(this.prisma, cycle, 'exported');
    if (isRunning(cycle))
      throw new ConflictException({ code: 'CYCLE_RUNNING', message: this.runningMessage(cycle) });
    const rows = await this.buildRows(cycle);
    const exportedByName = await actorName(this.prisma, actor);
    const id = randomUUID();
    const now = new Date();
    const made = await this.prisma.$transaction(async (tx) => {
      // Two people exporting at once: the second waits here, and sees who the first one took.
      await refusePaid(tx, await holdCycle(tx, cycle.id), 'exported');
      const taken = new Set(
        (
          await tx.payrollExportPerson.findMany({
            where: { cycleId: cycle.id },
            select: { employeeId: true },
          })
        ).map((p) => p.employeeId),
      );
      const toExport = this.exportSplit(rows).ready.filter((r) => !taken.has(r.employeeId));
      if (!toExport.length)
        throw new BadRequestException(
          'Nothing to export: nobody is ready who is not in an earlier export.',
        );
      const number = (await tx.payrollExport.count({ where: { cycleId: cycle.id } })) + 1;
      const csv = this.adpCsv(toExport, cycle.code, number);
      const key = keyFromEnv(process.env.RESTRICTED_DATA_KEY);
      await tx.payrollExport.create({
        data: {
          id,
          cycleId: cycle.id,
          number,
          exportedByName,
          createdAt: now,
          ...(key ? encryptRow(key, EXPORT_DATASET, id, { csv }) : {}),
        },
      });
      await tx.payrollExportPerson.createMany({
        data: toExport.map((r) => ({
          exportId: id,
          cycleId: cycle.id,
          employeeId: r.employeeId,
          regularHours: r.basis.rt,
          overtimeHours: r.basis.ot,
          leaveHours: r.basis.leave,
        })),
      });
      // Only the export time: the cycle's imported totals and its approval stay as they are.
      await tx.payCycle.update({
        where: { id: cycle.id },
        data: { payrollReportAt: now },
      });
      return { number, csv, toExport };
    });
    const { number, csv, toExport } = made;
    await auditPay(
      this.prisma,
      actor,
      'PAY AMOUNTS EXPORTED',
      `ADP EXPORT ${cycle.code} NO. ${number}`,
    );

    const locked = isLocked(cycle);
    const filename = exportFilename(cycle.code, number);
    return {
      data: {
        id,
        number,
        csv,
        filename,
        file: filename,
        payCycle: cycle.code,
        employees: toExport.length,
        /** Everybody else in the cycle: in an earlier file, or left out with the reason. */
        others: rows.length - toExport.length,
        grossTotal: grossLabel(toExport),
        timestamp: ctStamp(now),
        cycleLocked: locked,
        cycleId: cycle.id,
        warning: locked
          ? null
          : `Cycle ${cycle.code} is not locked yet. Lock it to finalize this payroll.`,
      },
    };
  }

  private adpCsv(rows: PayrollRow[], cycle: string, number: number) {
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
      'Export',
    ];
    return [
      header.join(','),
      ...rows.map((r) =>
        [
          r.name,
          r.code,
          r.adpEmployeeId?.trim(),
          cycle,
          // ADP pays what this file says, so it stays on the pay basis: no calculated overtime, no newly counted hours.
          r.basis.rt.toFixed(1),
          r.basis.ot.toFixed(1),
          r.basis.leave.toFixed(1),
          '0.0',
          r.pay?.total.toFixed(2),
          r.reviewerName,
          number,
        ]
          .map(csvCell)
          .join(','),
      ),
    ].join('\n');
  }

  /** Every file made for ADP in the cycle, the newest first, with the people it holds. */
  async adpExports(cycleId?: string) {
    const cycle = await this.resolveCycle(cycleId);
    const rows = await this.prisma.payrollExport.findMany({
      where: { cycleId: cycle.id },
      orderBy: { number: 'desc' },
      select: {
        id: true,
        number: true,
        createdAt: true,
        exportedByName: true,
        keyId: true,
        people: {
          include: {
            employee: {
              select: { code: true, firstName: true, lastName: true, displayName: true },
            },
          },
        },
      },
    });
    return {
      data: rows.map(({ people: held, keyId, createdAt, ...row }) => ({
        ...row,
        at: createdAt.toISOString(),
        filename: exportFilename(cycle.code, row.number),
        /** The file itself was kept, so it can be downloaded again. */
        kept: Boolean(keyId),
        people: held
          .map((p) => ({
            employeeId: p.employeeId,
            code: p.employee.code,
            name: shortName(p.employee.firstName, p.employee.lastName, p.employee.displayName),
            hours: round2(dec(p.regularHours) + dec(p.overtimeHours) + dec(p.leaveHours)),
          }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      })),
    };
  }

  /** An earlier file exactly as it was made; logged, it holds pay amounts. */
  async adpExportFile(id: string, actor: AuthUser) {
    const row = await this.prisma.payrollExport.findUnique({
      where: { id },
      include: { cycle: { select: { code: true } } },
    });
    if (!row) throw new NotFoundException('Export not found');
    const { keyId, iv, tag, data, cycle, number } = row;
    const key = keyFromEnv(process.env.RESTRICTED_DATA_KEY);
    if (!key || keyId !== keyIdOf(key) || !iv || !tag || !data)
      throw new ConflictException({
        code: 'FILE_NOT_KEPT',
        message: 'This file cannot be opened on this server. The people and hours it held are listed on the page.',
      });
    const { csv } = decryptRow(key, { dataset: EXPORT_DATASET, recordKey: id, keyId, iv, tag, data });
    await auditPay(
      this.prisma,
      actor,
      'PAY AMOUNTS EXPORTED',
      `ADP EXPORT ${cycle.code} NO. ${number} AGAIN`,
    );
    return { data: { csv: String(csv), filename: exportFilename(cycle.code, number) } };
  }
}
