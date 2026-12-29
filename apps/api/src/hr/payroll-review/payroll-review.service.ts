import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  TimeEntryCategory,
  TimeEntryStatus,
  TimeEditRequestStatus,
  TimeOffStatus,
  TimeOffType,
} from '@prisma/client';
import { parsePage, paginate } from '../../common/utils/pagination.util';
import { YARD_TZ, yardTodayYmd } from '../../common/utils/yard-time.util';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { timeEditsDecided } from '../../mobile/notices';
import { PrismaService } from '../../prisma/prisma.service';
import { PayrollReviewQueryDto } from './dto/payroll-review.dto';
import { WAITING_FOR_DECISION } from '../time-off/time-off-status';
import {
  NOT_AVAILABLE,
  actorName,
  auditPay,
  cycleChecks,
} from './cycle-checks';
import { NOT_STAFF } from '../employees/staff';
import { APP_ENTRY, refuseClientRow } from '../time-entries/client-rows';
import { payRatesByCode } from '../employees/restricted.service';
import {
  canLock,
  currentCycle,
  cycleStatus,
  cycleStatusLabel,
  dashboardCycle,
  ensureCycles,
  isLocked,
  lockCycleRow,
} from '../pay-cycle/cycle-calendar';

function dec(n: Prisma.Decimal | number | null | undefined, fallback = 0) {
  if (n == null) return fallback;
  return Number(n);
}

function money(n: number) {
  return Math.round(n * 100) / 100;
}

function hoursLabel(n: number) {
  return `${n.toFixed(1)}H`;
}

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

type ExceptionKind = 'clock-out' | 'edit' | 'gps' | 'docs' | 'form' | 'locked';

type ExceptionChip = {
  id: string;
  label: string;
  tone: ExceptionTone;
  kind: ExceptionKind;
  targetId?: string;
  href?: string;
};

type PayrollStatus = 'READY' | 'REVIEW' | 'BLOCK';

type PayrollRow = {
  id: string;
  employeeId: string;
  name: string;
  code: string;
  rtHours: number;
  otHours: number;
  holidayHours: number;
  sickHours: number;
  vacationHours: number;
  otherHours: number;
  totalHours: number;
  /** Null when not known: no pay rate on file, or the pay checks' amounts could not be read. Never made up. */
  gross: number | null;
  payRate: number | null;
  sortName: string;
  search: string;
  exceptions: ExceptionChip[];
  status: PayrollStatus;
  missingDocs: number;
  adpEmployeeId?: string | null;
  reviewerName?: string;
  /** Actual pay from the cycle's pay checks; `known` is false when their amounts could not be read. */
  pay?: {
    rt: number;
    ot: number;
    leave: number;
    other: number;
    known: boolean;
  };
  /** True when the hours are the pay checks' (the cycle has no timesheet rows). */
  hoursFromChecks?: boolean;
  /** Hours before per-row rounding, so cycle totals match the dashboard (which sums unrounded hours). */
  raw?: { rt: number; ot: number; leave: number };
};

@Injectable()
export class PayrollReviewService {
  constructor(private readonly prisma: PrismaService) {}

  /** The cycle on screen: the asked one, else the one the dashboards open on. */
  private async resolveCycle(cycleId?: string) {
    if (cycleId) return this.namedCycle(cycleId);
    const { cycle } = await dashboardCycle(this.prisma);
    if (!cycle) throw new NotFoundException('No pay cycles configured');
    return cycle;
  }

  /** For approve, lock, unlock and export: never a default, so an old cycle can't be changed by accident. */
  private async namedCycle(cycleId?: string) {
    if (!cycleId) throw new BadRequestException('Choose a pay cycle first');
    const row = await this.prisma.payCycle.findUnique({
      where: { id: cycleId },
    });
    if (!row) throw new NotFoundException('Pay cycle not found');
    return row;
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
    return {
      data: rows.map((c) => ({
        id: c.id,
        code: c.code,
        dateRange: `${dayLabel(c.startDate)} – ${dayLabel(c.endDate)}`,
        status: cycleStatusLabel(cycleStatus(c, today)),
        locked: isLocked(c),
      })),
    };
  }

  private async buildRows(cycle: {
    id: string;
    code: string;
    startDate: Date;
    endDate: Date;
  }): Promise<PayrollRow[]> {
    const settings = await this.prisma.payCycleSettings.findUnique({
      where: { id: 'default' },
    });
    const otMultiplier = dec(settings?.otMultiplier, 1.5);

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
          hours: true,
          payrollHours: true,
          billableHours: true,
          billable: true,
          category: true,
          status: true,
          locked: true,
          gpsFlagged: true,
          missingDocs: true,
          docsRequired: true,
          docsSubmitted: true,
          payrollBlockCount: true,
        },
      }),
      this.prisma.timeOffRequest.findMany({
        where: {
          status: TimeOffStatus.APPROVED,
          OR: [
            {
              startDate: { lte: cycle.endDate },
              endDate: { gte: cycle.startDate },
            },
          ],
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
        rtHours: 0,
        otHours: 0,
        holidayHours: 0,
        sickHours: 0,
        vacationHours: 0,
        otherHours: 0,
        totalHours: 0,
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

    const missingCo = new Map<string, string>();
    const gpsFirst = new Map<string, string>();
    const gpsCount = new Map<string, number>();
    const docsMissing = new Map<string, number>();
    const formFirst = new Map<string, { entryId: string; formName: string }>();
    const lockedFirst = new Map<string, string>();

    for (const e of entries) {
      const row = byEmp.get(e.employeeId);
      if (!row) continue;

      const hrs = dec(
        e.payrollHours ?? e.billableHours ?? e.hours,
        dec(e.hours),
      );

      if (
        e.billable &&
        (e.status === TimeEntryStatus.APPROVED ||
          e.status === TimeEntryStatus.LOCKED)
      ) {
        if (e.category === TimeEntryCategory.OVERTIME) {
          row.otHours += hrs;
        } else if (
          e.category === TimeEntryCategory.REGULAR ||
          e.category === TimeEntryCategory.ON_JOB_TRAINING
        ) {
          row.rtHours += hrs;
        }
      }

      if (e.status === TimeEntryStatus.MISSING_CO) {
        if (!missingCo.has(e.employeeId)) missingCo.set(e.employeeId, e.id);
      }
      if (e.status === TimeEntryStatus.LOCKED || e.locked) {
        if (!lockedFirst.has(e.employeeId)) {
          lockedFirst.set(e.employeeId, e.id);
        }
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

    const DAY = 86400000;
    for (const to of timeOff) {
      const row = byEmp.get(to.employeeId);
      if (!row) continue;
      // Only the part of the request inside this cycle.
      const days = (a: Date, b: Date) =>
        Math.round((b.getTime() - a.getTime()) / DAY) + 1;
      const from =
        to.startDate > cycle.startDate ? to.startDate : cycle.startDate;
      const until = to.endDate < cycle.endDate ? to.endDate : cycle.endDate;
      const hrs =
        (dec(to.hoursRequested) * Math.max(0, days(from, until))) /
        Math.max(1, days(to.startDate, to.endDate));
      if (to.type === TimeOffType.HOLIDAY) row.holidayHours += hrs;
      else if (to.type === TimeOffType.SICK) row.sickHours += hrs;
      else if (
        to.type === TimeOffType.PTO ||
        to.type === TimeOffType.BEREAVEMENT
      ) {
        row.vacationHours += hrs;
      }
    }

    // The pay checks the client issued for this cycle are what was paid: gross comes from them. Their hours are used
    // when the cycle has no timesheet rows (imported timesheets can end before it).
    const idByName = new Map(
      employees
        .filter((e) => e.code.startsWith('PAY-') && e.displayName)
        .map((e) => [e.displayName!.trim(), e.id]),
    );
    // Per person: someone paid with no RT / OT timesheet hours in the cycle shows the hours on their check (as their
    // Pay checks tab does). Taken before the loop so a second check of the same person is added too.
    const noTimesheet = new Set(
      [...byEmp.values()]
        .filter((r) => r.rtHours + r.otHours === 0)
        .map((r) => r.employeeId),
    );
    for (const c of await cycleChecks(this.prisma, cycle.code)) {
      const row = byEmp.get(idByName.get(c.employeeName.trim()) ?? '');
      if (!row) continue;
      if (noTimesheet.has(row.employeeId)) {
        row.hoursFromChecks = true;
        row.rtHours += c.regularHours;
        row.otHours += c.overtimeHours;
        row.vacationHours += c.ptoHours;
        row.otherHours += c.otherHours;
      }
      row.pay = {
        rt: (row.pay?.rt ?? 0) + c.regularPay,
        ot: (row.pay?.ot ?? 0) + c.overtimePay,
        leave: (row.pay?.leave ?? 0) + c.ptoPay,
        other: (row.pay?.other ?? 0) + c.otherPay,
        known: (row.pay?.known ?? true) && c.hasPay,
      };
    }

    const rows: PayrollRow[] = [];
    for (const row of byEmp.values()) {
      row.raw = {
        rt: row.rtHours,
        ot: row.otHours,
        leave:
          row.holidayHours + row.sickHours + row.vacationHours + row.otherHours,
      };
      row.rtHours = Math.round(row.rtHours * 10) / 10;
      row.otHours = Math.round(row.otHours * 10) / 10;
      row.holidayHours = Math.round(row.holidayHours * 10) / 10;
      row.sickHours = Math.round(row.sickHours * 10) / 10;
      row.vacationHours = Math.round(row.vacationHours * 10) / 10;
      row.otherHours = Math.round(row.otherHours * 10) / 10;
      row.totalHours =
        Math.round(
          (row.rtHours +
            row.otHours +
            row.holidayHours +
            row.sickHours +
            row.vacationHours +
            row.otherHours) *
            10,
        ) / 10;

      const split = this.paySplit(row, otMultiplier);
      row.gross = split
        ? money(split.rt + split.ot + split.leave + split.other)
        : null;

      const exceptions: ExceptionChip[] = [];
      const edits = editCount.get(row.employeeId) ?? 0;
      if (edits > 0) {
        exceptions.push({
          id: 'edit',
          label: `${edits} EDIT →`,
          tone: 'warn',
          kind: 'edit',
          targetId: editFirstId.get(row.employeeId),
        });
      }
      if (missingCo.has(row.employeeId)) {
        exceptions.push({
          id: 'clock-out',
          label: 'CLOCK-OUT →',
          tone: 'danger',
          kind: 'clock-out',
          targetId: missingCo.get(row.employeeId),
        });
      }
      const gps = gpsCount.get(row.employeeId) ?? 0;
      if (gps > 0) {
        exceptions.push({
          id: 'gps',
          label: `GPS ${gps} →`,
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
          label: `${docs} DOCS →`,
          tone: 'danger',
          kind: 'docs',
          targetId: row.employeeId,
        });
      }
      const form = formFirst.get(row.employeeId);
      if (form) {
        exceptions.push({
          id: 'form',
          label: 'FORM →',
          tone: 'danger',
          kind: 'form',
          targetId: form.entryId,
        });
      }
      if (lockedFirst.has(row.employeeId)) {
        exceptions.push({
          id: 'locked',
          label: 'LOCKED →',
          tone: 'warn',
          kind: 'locked',
          targetId: lockedFirst.get(row.employeeId),
        });
      }
      row.exceptions = exceptions;

      if (missingCo.has(row.employeeId) || docs > 0 || form) {
        row.status = 'BLOCK';
      } else if (edits > 0 || gps > 0) {
        row.status = 'REVIEW';
      } else {
        row.status = 'READY';
      }

      // row.pay: salaried checks carry gross pay with no hours.
      if (row.totalHours > 0 || row.pay || exceptions.length > 0) {
        rows.push(row);
      }
    }

    return rows;
  }

  /** RT / OT / leave / other pay of a row: from its pay checks, else hours × its pay rate; null when not known. */
  private paySplit(row: PayrollRow, otMultiplier: number) {
    if (row.pay) return row.pay.known ? row.pay : null;
    if (row.payRate == null) return null;
    const leave = row.holidayHours + row.sickHours + row.vacationHours;
    return {
      rt: row.rtHours * row.payRate,
      ot: row.otHours * row.payRate * otMultiplier,
      leave: leave * row.payRate,
      other: 0,
    };
  }

  private async otMultiplier() {
    const settings = await this.prisma.payCycleSettings.findUnique({
      where: { id: 'default' },
    });
    return dec(settings?.otMultiplier, 1.5);
  }

  private mapRow(row: PayrollRow) {
    return {
      id: row.id,
      employeeId: row.employeeId,
      name: row.name,
      code: row.code,
      rtHours: row.rtHours,
      otHours: row.otHours,
      holidayHours: row.holidayHours,
      sickHours: row.sickHours,
      vacationHours: row.vacationHours,
      otherHours: row.otherHours,
      totalHours: row.totalHours,
      hoursFromChecks: Boolean(row.hoursFromChecks),
      gross: row.gross,
      grossLabel: payLabel(row.gross),
      exceptions: row.exceptions,
      status: row.status,
    };
  }

  async kpi(cycleId?: string) {
    const cycle = await this.resolveCycle(cycleId);
    const rows = await this.buildRows(cycle);
    const otMultiplier = await this.otMultiplier();

    let rt = 0;
    let ot = 0;
    let leave = 0;
    let exceptions = 0;
    let missingDocs = 0;
    const pay = { rt: 0, ot: 0, leave: 0, other: 0 };
    let unknownPay = 0;

    for (const r of rows) {
      const leaveHrs =
        r.holidayHours + r.sickHours + r.vacationHours + r.otherHours;
      rt += r.raw?.rt ?? r.rtHours;
      ot += r.raw?.ot ?? r.otHours;
      leave += r.raw?.leave ?? leaveHrs;
      const split = this.paySplit(r, otMultiplier);
      if (split) {
        pay.rt += split.rt;
        pay.ot += split.ot;
        pay.leave += split.leave + split.other;
      } else unknownPay += 1;
      if (r.exceptions.length > 0) exceptions += 1;
      missingDocs += r.missingDocs;
    }

    const anyPay = rows.length > unknownPay;
    const label = (n: number) =>
      rows.length ? payLabel(anyPay ? money(n) : null) : 'No pay yet';
    const totalHours = Math.round((rt + ot + leave) * 10) / 10;
    const hasChecks = rows.some((r) => r.pay);
    const fromChecks = rows.filter((r) => r.hoursFromChecks).length;
    const timesheet = rows.some(
      (r) => !r.hoursFromChecks && r.rtHours + r.otHours > 0,
    );
    const state = cycleStatus(cycle);

    return {
      data: {
        cycleId: cycle.id,
        cycleCode: cycle.code,
        cycleLabel: cycle.label,
        dateRange: `${dayLabel(cycle.startDate)} – ${dayLabel(cycle.endDate)}`,
        cycleStatus: cycleStatusLabel(state),
        locked: isLocked(cycle),
        canLock: canLock(state),
        payrollApprovedAt: cycle.payrollApprovedAt?.toISOString() ?? null,
        payrollApprovedLabel: cycle.payrollApprovedAt
          ? `${ctStamp(cycle.payrollApprovedAt)}${cycle.payrollApprovedBy ? ` by ${cycle.payrollApprovedBy}` : ''}`
          : null,
        payrollExportedLabel: cycle.payrollReportAt
          ? ctStamp(cycle.payrollReportAt)
          : null,
        ...(await this.otherCycles(cycle.id, !rows.length)),
        banner: !rows.length
          ? 'No time entries or pay checks in this cycle yet.'
          : fromChecks && !timesheet
            ? `No timesheet rows for cycle ${cycle.code}: hours and gross are the pay checks from the client's payroll export (recent exports do not split RT / OT, so all hours show as RT).`
            : hasChecks
              ? `Hours come from approved billable time entries (breaks, travel and standby are excluded from RT / OT). Gross is the pay checks from the client's payroll export.${fromChecks ? ` ${fromChecks} ${fromChecks === 1 ? 'person' : 'people'} paid with no timesheet hours in this cycle show the hours on their pay check.` : ''}`
              : 'Hours come from approved billable time entries (breaks, travel and standby are excluded from RT / OT). Gross is hours × the pay rate on file; people with no rate show "Not available".',
        regularTimeTotal: hoursLabel(Math.round(rt * 10) / 10),
        regularTimeMeta: label(pay.rt),
        overTimeTotal: hoursLabel(Math.round(ot * 10) / 10),
        overTimeMeta: label(pay.ot),
        leaveTotal: hoursLabel(Math.round(leave * 10) / 10),
        leaveMeta: label(pay.leave),
        totalGross: label(pay.rt + pay.ot + pay.leave),
        totalGrossMeta: unknownPay
          ? `${hoursLabel(totalHours)} · ${unknownPay} WITHOUT PAY`
          : hoursLabel(totalHours),
        exceptions,
        exceptionsMeta: `${missingDocs} Missing Docs`,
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
          r.code.toLowerCase().includes(q),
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
          ? r.totalHours
          : sort === 'status'
            ? r.status
            : sort === 'rt'
              ? r.rtHours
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
    ];
    return [
      header.join(','),
      ...rows.map((r) =>
        [
          r.name,
          r.code,
          r.rtHours.toFixed(1),
          r.otHours.toFixed(1),
          r.holidayHours.toFixed(1),
          r.sickHours.toFixed(1),
          r.vacationHours.toFixed(1),
          r.otherHours.toFixed(1),
          r.totalHours.toFixed(1),
          r.gross == null ? '' : r.gross.toFixed(2),
          r.status,
          r.exceptions.map((e) => e.label).join('; '),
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

  async resolveContext(kind: string, targetId: string) {
    if (!targetId) throw new BadRequestException('targetId is required');

    if (
      kind === 'clock-out' ||
      kind === 'gps' ||
      kind === 'form' ||
      kind === 'locked'
    ) {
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
              issue: 'MISSING CLOCK-OUT',
              clockIn: entry.clockIn || '',
              clockOut: entry.clockOut || '',
            },
          },
        };
      }

      if (kind === 'gps') {
        return {
          data: {
            kind,
            targetId,
            metaLine: [name, 'CLOCK-IN', dateLabel, entry.clockIn || '']
              .filter(Boolean)
              .join(' · '),
            location: '',
            jobSite: '',
            flagReason: '',
            entry: {
              location:
                entry.clockInDistanceMi != null
                  ? `${entry.clockInDistanceMi.toFixed(1)} MI FROM JOB SITE`
                  : entry.gpsLabel || '',
              jobSite: [wo, entry.customerName].filter(Boolean).join(' · '),
              flagReason:
                entry.gpsStatusLabel ||
                entry.gpsLabel ||
                'OUTSIDE GEOFENCE AT CLOCK-IN',
            },
          },
        };
      }

      if (kind === 'form') {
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
              form: 'JSA — JOB SAFETY ANALYSIS',
              status: 'INCOMPLETE',
              impact: 'BLOCKS PAYROLL APPROVAL',
            },
          },
        };
      }

      // locked
      return {
        data: {
          kind,
          targetId,
          metaLine: [name, wo, `CYCLE ${entry.cycleLabel}`]
            .filter(Boolean)
            .join(' · '),
          lockedOn: '',
          payrollExported: '',
          impact: '',
          entry: {
            lockedOn: entry.updatedAt
              .toLocaleDateString('en-US', {
                month: 'short',
                day: 'numeric',
                year: 'numeric',
                timeZone: YARD_TZ,
              })
              .toUpperCase(),
            payrollExported: 'YES',
            impact: 'CANNOT EDIT WITHOUT UNLOCK APPROVAL',
          },
        },
      };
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
            outstanding: 'PERMIT TO WORK, AQR',
            impact: 'BLOCKS PAYROLL APPROVAL',
          },
        },
      };
    }

    throw new BadRequestException(`Unknown resolve kind: ${kind}`);
  }

  async resolveClockOut(entryId: string, clockOut?: string) {
    const entry = await this.prisma.timeEntry.findUnique({
      where: { id: entryId },
    });
    if (!entry) throw new NotFoundException('Time entry not found');
    refuseClientRow(entry);
    const value = clockOut?.trim();
    if (!value) {
      throw new BadRequestException('Clock-out time is required');
    }
    const updated = await this.prisma.timeEntry.update({
      where: { id: entryId },
      data: {
        clockOut: value.toUpperCase(),
        status: TimeEntryStatus.PENDING,
      },
    });
    return {
      data: {
        id: updated.id,
        clockOut: updated.clockOut,
        message: 'Clock-out saved',
      },
    };
  }

  async askEmployee(targetId: string, message?: string) {
    const note =
      message?.trim() ||
      'Please complete your missing clock-out for payroll review.';
    const entry = await this.prisma.timeEntry.findUnique({
      where: { id: targetId },
    });
    if (entry) {
      refuseClientRow(entry);
      await this.prisma.timeEntry.update({
        where: { id: targetId },
        data: {
          adminNote: note,
          correctionRequested: true,
        },
      });
      return { data: { message: 'Employee notified via time-entry note' } };
    }
    const emp = await this.prisma.employee.findUnique({
      where: { id: targetId },
    });
    if (!emp) throw new NotFoundException('Target not found');
    const notes = Array.isArray(emp.notes)
      ? ([...(emp.notes as object[])] as Record<string, unknown>[])
      : [];
    notes.unshift({
      id: `note-${Date.now()}`,
      text: note,
      createdAt: new Date().toISOString(),
      source: 'payroll-ask',
    });
    await this.prisma.employee.update({
      where: { id: targetId },
      data: { notes: notes as Prisma.InputJsonValue },
    });
    return { data: { message: 'Note added to employee record' } };
  }

  async resolveDocs(employeeId: string) {
    await this.prisma.timeEntry.updateMany({
      where: { employeeId, missingDocs: true, ...APP_ENTRY },
      data: { missingDocs: false, payrollBlockCount: 0 },
    });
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
    const rows = await this.buildRows(cycle);
    const missingCo = rows.filter((r) =>
      r.exceptions.some((e) => e.kind === 'clock-out'),
    ).length;
    const gps = rows.filter((r) =>
      r.exceptions.some((e) => e.kind === 'gps'),
    ).length;
    const pendingTo = await this.prisma.timeOffRequest.count({
      where: {
        ...WAITING_FOR_DECISION,
        startDate: { lte: cycle.endDate },
        endDate: { gte: cycle.startDate },
      },
    });
    const totalHours = rows.reduce(
      (s, r) => s + (r.raw ? r.raw.rt + r.raw.ot + r.raw.leave : r.totalHours),
      0,
    );
    const known = rows.filter((r) => r.gross != null);
    const gross = known.reduce((s, r) => s + (r.gross ?? 0), 0);
    return {
      data: {
        cycleId: cycle.id,
        cycle: cycle.code,
        locked: isLocked(cycle),
        dateRange: `${dayLabel(cycle.startDate, false)} – ${dayLabel(cycle.endDate)}`,
        employees: `${rows.length} ON PAYROLL`,
        totalHours: hoursLabel(Math.round(totalHours * 10) / 10),
        grossTotal: payLabel(known.length ? money(gross) : null),
        unresolved: [
          {
            id: 'clock-out',
            label: `${missingCo} MISSING CLOCK-OUTS`,
            count: missingCo,
            tone: 'danger' as const,
          },
          {
            id: 'gps',
            label: `${gps} GPS-FLAGGED ENTR${gps === 1 ? 'Y' : 'IES'}`,
            count: gps,
            tone: 'warn' as const,
          },
          {
            id: 'time-off',
            label: `${pendingTo} PENDING TIME-OFF REQUESTS`,
            count: pendingTo,
            tone: 'warn' as const,
          },
        ],
        warning:
          'Locking this cycle finalizes hours for payroll export. Once locked, entries can only be changed through an approved unlock request, which is permanently logged to the audit trail.',
      },
    };
  }

  async lockCycle(cycleId?: string) {
    const cycle = await this.namedCycle(cycleId);
    const updated = await lockCycleRow(this.prisma, cycle);
    return {
      data: {
        id: updated.id,
        status: updated.status,
        message: `Cycle ${cycle.code} locked`,
      },
    };
  }

  async unlockPreview(cycleId?: string) {
    const cycle = await this.resolveCycle(cycleId);
    const settings = await this.prisma.payCycleSettings.findUnique({
      where: { id: 'default' },
    });
    const lockedAt = cycle.lockAt || cycle.closedAt;
    return {
      data: {
        cycleId: cycle.id,
        metaLine: `CYCLE ${cycle.code} · ${dayLabel(cycle.startDate, false)} – ${dayLabel(cycle.endDate)}`,
        lockedOn: '',
        lockedBy: '',
        payrollExported: '',
        exportedBadge: cycle.payrollReportAt ? 'EXPORTED' : 'NOT EXPORTED',
        entry: {
          // Imported cycles arrive closed with no lock time; who locked is not recorded.
          lockedOn: lockedAt ? ctStamp(lockedAt) : '—',
          lockedBy: '—',
          payrollExported: cycle.payrollReportAt
            ? `YES — EXPORTED ${ctStamp(cycle.payrollReportAt)}`
            : 'NO',
        },
        auditItems: [
          'WHO UNLOCKED AND SUBMITTED THE REQUEST',
          'TIMESTAMP OF THE UNLOCK',
          'ORIGINAL VS. NEW HOURS FOR EVERY CHANGED ENTRY',
          'DOLLAR DELTA PER ENTRY',
          'THE OFF-CYCLE ADJUSTMENT RUN IT LANDS IN',
        ],
        notes: settings?.notes ?? null,
      },
    };
  }

  async requestUnlock(cycleId: string | undefined, reason: string) {
    const text = reason?.trim();
    if (!text) throw new BadRequestException('Reason is required');
    const cycle = await this.namedCycle(cycleId);
    const settings = await this.ensureSettingsRow();
    const stamp = ctStamp(new Date());
    const line = `[UNLOCK REQUEST ${stamp}] ${cycle.code}: ${text}`;
    await this.prisma.payCycleSettings.update({
      where: { id: settings.id },
      data: {
        notes: settings.notes ? `${settings.notes}\n${line}` : line,
      },
    });
    return {
      data: {
        message: 'Unlock request submitted',
        cycleId: cycle.id,
      },
    };
  }

  private async ensureSettingsRow() {
    return this.prisma.payCycleSettings.upsert({
      where: { id: 'default' },
      create: { id: 'default' },
      update: {},
    });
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

  private mapAdpRow(
    row: PayrollRow,
    cycle: { id: string; code: string; payrollReportAt: Date | null },
  ) {
    const ptoHours = row.holidayHours + row.sickHours + row.vacationHours;
    const ptoDays = Math.round((ptoHours / 8) * 10) / 10;
    let exportStatus: 'READY' | 'EXPORTED' | 'HOLD' | 'ERROR' = 'READY';
    if (!row.adpEmployeeId?.trim()) {
      exportStatus = 'ERROR';
    } else if (row.status === 'BLOCK' || row.status === 'REVIEW') {
      exportStatus = 'HOLD';
    } else if (cycle.payrollReportAt) {
      exportStatus = 'EXPORTED';
    }
    // Never made up: no ADP employee ID on file shows as missing.
    const adpCode = row.adpEmployeeId?.trim() || null;
    return {
      id: row.employeeId,
      employeeId: row.employeeId,
      name: row.name,
      sortName: row.sortName,
      search: row.search,
      code: row.code,
      // The employee code used on every other screen (PAY-0004), not a second made-up one.
      exportCode: row.code,
      cycleCode: cycle.code,
      rtHours: row.rtHours,
      otHours: row.otHours,
      ptoHours,
      otherHours: row.otherHours,
      ptoDays,
      gross: row.gross,
      adpCode,
      reviewerName: row.reviewerName || '—',
      status: exportStatus,
      errorReason: exportStatus === 'ERROR' ? 'Missing ADP employee ID' : null,
    };
  }

  private async adpRows(cycleId?: string) {
    const cycle = await this.resolveCycle(cycleId);
    const rows = (await this.buildRows(cycle)).map((r) =>
      this.mapAdpRow(r, cycle),
    );
    return { cycle, rows };
  }

  /** What the export file holds: rows with an ADP id and no open exceptions. Preview and file both use this. */
  private exportable<T extends { status: string }>(rows: T[]) {
    return rows.filter((r) => r.status === 'READY' || r.status === 'EXPORTED');
  }

  private publicAdpRow(r: ReturnType<PayrollReviewService['mapAdpRow']>) {
    const rest = { ...r, grossLabel: payLabel(r.gross) };
    delete (rest as Partial<typeof r>).sortName;
    delete (rest as Partial<typeof r>).search;
    return rest;
  }

  async adpExportKpi(cycleId?: string) {
    const { cycle, rows } = await this.adpRows(cycleId);
    const ready = rows.filter((r) => r.status === 'READY').length;
    const exported = rows.filter((r) => r.status === 'EXPORTED').length;
    const holds = rows.filter((r) => r.status === 'HOLD').length;
    const errors = rows.filter((r) => r.status === 'ERROR').length;
    const known = rows.filter((r) => r.gross != null);
    const gross = money(known.reduce((s, r) => s + (r.gross ?? 0), 0));
    return {
      data: {
        cycleId: cycle.id,
        cycleCode: cycle.code,
        dateRange: `${dayLabel(cycle.startDate)} – ${dayLabel(cycle.endDate)}`,
        cycleStatus: cycleStatusLabel(cycleStatus(cycle)),
        // "(derived)": dates worked out from the client's pay check dates; "(generated)": added by the app's biweekly calendar.
        cycleSource: /\(generated\)/.test(cycle.label)
          ? 'generated'
          : /\(derived\)/.test(cycle.label)
            ? 'derived'
            : null,
        ...(await this.otherCycles(cycle.id, !rows.length)),
        exportedLabel: cycle.payrollReportAt
          ? ctStamp(cycle.payrollReportAt)
          : null,
        ready,
        readyMeta: 'Approved and ready to export',
        exported,
        exportedMeta: 'Exported to ADP this cycle',
        holds,
        holdsMeta: 'Open exceptions',
        errors,
        errorsMeta: errors ? 'Missing ADP employee ID' : 'None',
        gross: payLabel(known.length ? gross : null),
        grossMeta:
          known.length < rows.length
            ? `Before deductions · ${rows.length - known.length} without pay`
            : 'Before deductions, this cycle',
      },
    };
  }

  /** The cycle's export rows after search and filter, sorted. */
  private async adpFiltered(query: PayrollReviewQueryDto) {
    const { cycle, rows: all } = await this.adpRows(query.cycleId);
    let rows = all;

    const q = query.q?.trim().toLowerCase();
    if (q) {
      rows = rows.filter(
        (r) =>
          r.name.toLowerCase().includes(q) ||
          r.search.includes(q) ||
          r.code.toLowerCase().includes(q) ||
          r.cycleCode.toLowerCase().includes(q) ||
          (r.adpCode ?? '').toLowerCase().includes(q),
      );
    }
    if (query.status && query.status !== 'ANY') {
      rows = rows.filter((r) => r.status === query.status);
    }

    const sort = query.sort ?? 'name';
    const dir = query.direction === 'desc' ? -1 : 1;
    const value = (r: (typeof rows)[number]) =>
      sort === 'gross'
        ? (r.gross ?? -1)
        : sort === 'status'
          ? r.status
          : sort === 'cycle'
            ? r.cycleCode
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

  /** CSV of every export row matching the search and filter, as the table shows them; logged, it holds pay amounts. */
  async adpTableCsv(query: PayrollReviewQueryDto, actor: AuthUser) {
    const { cycle, rows } = await this.adpFiltered(query);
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
    ];
    return {
      data: {
        csv: [
          header.join(','),
          ...rows.map((r) =>
            [
              r.name,
              r.code,
              r.cycleCode,
              r.rtHours,
              r.otHours,
              r.ptoHours,
              r.otherHours,
              r.gross ?? NOT_AVAILABLE,
              r.adpCode ?? '',
              r.reviewerName,
              r.status,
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

  async adpExportList(query: PayrollReviewQueryDto) {
    const { cycle, rows } = await this.adpFiltered(query);
    const { page, pageSize, skip, take } = parsePage(
      query.page,
      query.pageSize,
    );
    return {
      data: paginate(
        rows.slice(skip, skip + take).map((r) => this.publicAdpRow(r)),
        rows.length,
        page,
        pageSize,
      ),
      meta: { cycleId: cycle.id, cycleCode: cycle.code },
    };
  }

  async adpConfirmPreview(cycleId?: string) {
    const { cycle, rows } = await this.adpRows(cycleId);
    const exportable = this.exportable(rows);
    const exceptions = rows.length - exportable.length;
    const totalHours = exportable.reduce(
      (s, r) => s + r.rtHours + r.otHours + r.ptoHours + r.otherHours,
      0,
    );
    const known = exportable.filter((r) => r.gross != null);
    const gross = money(known.reduce((s, r) => s + (r.gross ?? 0), 0));
    return {
      data: {
        cycleId: cycle.id,
        payCycle: cycle.code,
        employeeCount: `${exportable.length} TO EXPORT`,
        exportableCount: exportable.length,
        totalHours: hoursLabel(Math.round(totalHours * 10) / 10),
        grossTotal: payLabel(known.length ? gross : null),
        fileFormat: 'CSV',
        // Nothing is sent to ADP: the file downloads, and someone uploads it to ADP.
        destination: 'FILE DOWNLOAD — UPLOAD IT TO ADP YOURSELF',
        exceptionsRemaining: exceptions,
        cycleLocked: isLocked(cycle),
        warning:
          exceptions > 0
            ? `${exceptions} ROW${exceptions === 1 ? '' : 'S'} ON HOLD OR MISSING AN ADP ID ${exceptions === 1 ? 'IS' : 'ARE'} LEFT OUT OF THE FILE.`
            : null,
      },
    };
  }

  async adpExportNow(cycleId: string | undefined, actor: AuthUser) {
    await this.namedCycle(cycleId);
    const { cycle, rows } = await this.adpRows(cycleId);
    const missingAdp = rows.filter((r) => r.status === 'ERROR');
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
          r.adpCode,
          r.cycleCode,
          r.rtHours.toFixed(1),
          r.otHours.toFixed(1),
          r.ptoHours.toFixed(1),
          r.otherHours.toFixed(1),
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
          : `CYCLE ${cycle.code} IS NOT LOCKED YET. LOCK IT TO FINALIZE THIS PAYROLL.`,
      },
    };
  }
}
