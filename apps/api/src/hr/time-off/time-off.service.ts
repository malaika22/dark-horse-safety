import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, TimeOffStatus, TimeOffType } from '@prisma/client';
import {
  containsCi,
  orderByFrom,
  paginate,
  parsePage,
} from '../../common/utils/pagination.util';
import { personWhere } from '../../common/utils/person-search.util';
import { yardTodayYmd } from '../../common/utils/yard-time.util';
import { knownValue } from '../../common/utils/known-value.util';
import { PrismaService } from '../../prisma/prisma.service';
import { tell } from '../../mobile/notices';
import {
  CreateTimeOffDto,
  DecideTimeOffDto,
  PreviewTimeOffDto,
  TimeOffCalendarQueryDto,
  TimeOffQueryDto,
} from './dto/time-off.dto';
import {
  NO_APPROVAL_RECORDED,
  WAITING_FOR_DECISION,
  coverNeededWhere,
  isImported,
  shownStatus,
  statusWhere,
} from './time-off-status';

const SORT_MAP: Record<string, string> = {
  startDate: 'startDate',
  endDate: 'endDate',
  status: 'status',
  type: 'type',
  requestedAt: 'requestedAt',
  hours: 'hoursRequested',
  employee: 'employeeId',
};

// A request is covered when someone is assigned; the stored `coverage` column defaults to COVERED on import.
const COVERED: Prisma.TimeOffRequestWhereInput = {
  OR: [{ coveragePersonId: { not: null } }, { coveragePersonName: { not: null } }],
};
const DAY_MS = 86_400_000;
/** UTC midnight of the yard's today: @db.Date columns compare against it. */
function yardToday() {
  return new Date(`${yardTodayYmd()}T00:00:00.000Z`);
}
function coverageWhere(coverage?: string): Prisma.TimeOffRequestWhereInput | undefined {
  if (coverage === 'COVERED') return COVERED;
  if (coverage === 'NEEDED') return coverNeededWhere(yardToday());
  return undefined;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/**
 * Days a search for a date as the list shows it ("Jun 6", "Jun 6, 2024") means: that day in the given year, or in
 * every year from 2015 to next year. Null when the text is not such a date.
 */
export function searchDays(q: string, thisYear = Number(yardTodayYmd().slice(0, 4))) {
  const m = /^([a-z]{3})[a-z]*\.?\s+(\d{1,2})(?:,?\s+(\d{4}))?$/i.exec(q.trim());
  const month = m ? MONTHS.indexOf(m[1].toLowerCase()) : -1;
  if (!m || month < 0) return null;
  const dayOfMonth = Number(m[2]);
  const years = m[3] ? [Number(m[3])] : Array.from({ length: thisYear + 2 - 2015 }, (_, i) => 2015 + i);
  return years
    .map((y) => new Date(Date.UTC(y, month, dayOfMonth)))
    .filter((d) => d.getUTCDate() === dayOfMonth);
}

const employeeInclude = {
  employee: {
    select: {
      id: true,
      code: true,
      firstName: true,
      lastName: true,
      displayName: true,
      ptoBalance: true,
      ptoAnnual: true,
      ptoUsed: true,
      sickBalance: true,
      sickAnnual: true,
      sickUsed: true,
      crew: true,
    },
  },
} as const;

type Row = Prisma.TimeOffRequestGetPayload<{ include: typeof employeeInclude }>;

type JobRow = { code: string; date: string; label?: string };

function dec(n: Prisma.Decimal | number | null | undefined) {
  return Number(n ?? 0);
}

function techName(row: Row) {
  return (
    row.employee.displayName ||
    `${row.employee.firstName} ${row.employee.lastName}`.trim()
  );
}

function dateLabel(d: Date) {
  return d
    .toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC',
    })
    .toUpperCase();
}

type Balances = {
  ptoBalance: Prisma.Decimal | number;
  ptoAnnual: Prisma.Decimal | number;
  ptoUsed: Prisma.Decimal | number;
  sickBalance: Prisma.Decimal | number;
  sickAnnual: Prisma.Decimal | number;
  sickUsed: Prisma.Decimal | number;
};

/**
 * Hours the request is checked against, or why it is not: unpaid, bereavement and holiday leave use no balance, and
 * an employee with no balance or accrual on file has nothing to check (the handoff has no accrual data).
 */
export function balanceFor(employee: Balances, type: TimeOffType): { hours: number | null; note: string | null } {
  if (type !== TimeOffType.PTO && type !== TimeOffType.SICK) {
    return { hours: null, note: `${type.toLowerCase()} leave uses no balance` };
  }
  const sick = type === TimeOffType.SICK;
  const [balance, annual] = (
    sick ? [employee.sickBalance, employee.sickAnnual] : [employee.ptoBalance, employee.ptoAnnual]
  ).map(Number);
  // Days used (counted from the forms) are not a balance: only a balance or an accrual on file is checked.
  if (!balance && !annual) {
    return { hours: null, note: `No ${sick ? 'sick' : 'PTO'} balance on file` };
  }
  return { hours: balance, note: null };
}

function daysBetween(start: Date, end: Date) {
  const ms = end.getTime() - start.getTime();
  return Math.max(1, Math.floor(ms / 86400000) + 1);
}

/** Days shown for a request: the form's day count when it fits the dates, else the inclusive date span. */
export function requestDays(start: Date, end: Date, stored: number | null | undefined) {
  const span = daysBetween(start, end);
  return stored != null && stored >= 1 && stored <= span ? stored : span;
}

function overlapDays(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date) {
  const start = Math.max(aStart.getTime(), bStart.getTime());
  const end = Math.min(aEnd.getTime(), bEnd.getTime());
  if (end < start) return 0;
  return Math.floor((end - start) / 86400000) + 1;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === 'string');
}

function asJobs(value: unknown): JobRow[] {
  if (!Array.isArray(value)) return [];
  const out: JobRow[] = [];
  for (const v of value) {
    if (!v || typeof v !== 'object') continue;
    const row = v as Record<string, unknown>;
    if (typeof row.code !== 'string' || typeof row.date !== 'string') continue;
    out.push({
      code: row.code,
      date: row.date,
      ...(typeof row.label === 'string' ? { label: row.label } : {}),
    });
  }
  return out;
}

function isoDay(d: Date) {
  return d.toISOString().slice(0, 10);
}

/** Leave type, reason and what hints at them (balance used, notes, files): for admins and supervisors only. */
const PRIVATE = [
  'type',
  'formType',
  'reason',
  'partDayDetail',
  'decisionNote',
  'attachments',
  'balanceAfter',
] as const;
type Mapped = ReturnType<TimeOffService['mapRow']>;
type Private = (typeof PRIVATE)[number];

/** A request as the caller may see it: everyone gets who is off and the dates, managers the rest. */
export function requestFor(manager: boolean, row: Mapped) {
  const shown: Omit<Mapped, Private> & Partial<Pick<Mapped, Private>> = {
    ...row,
  };
  if (!manager) for (const key of PRIVATE) delete shown[key];
  return shown;
}

@Injectable()
export class TimeOffService {
  constructor(private readonly prisma: PrismaService) {}

  private resolveType(raw: string): TimeOffType {
    const upper = (raw || '').trim().toUpperCase();
    if (upper === 'VACATION') return TimeOffType.PTO;
    if (Object.values(TimeOffType).includes(upper as TimeOffType)) {
      return upper as TimeOffType;
    }
    throw new BadRequestException('Invalid leave type');
  }

  private calcHours(
    start: Date,
    end: Date,
    durationMode?: string,
    partialHours?: number,
  ) {
    const dayCount = daysBetween(start, end);
    const mode = (durationMode || 'ALL_DAY').toUpperCase();
    if (mode === 'PARTIAL') {
      const hrs = Number(partialHours ?? 0);
      if (!Number.isFinite(hrs) || hrs <= 0) {
        throw new BadRequestException('Enter hours for a partial day request');
      }
      return {
        dayCount,
        hoursRequested: hrs,
        durationMode: 'PARTIAL' as const,
      };
    }
    return {
      dayCount,
      hoursRequested: dayCount * 8,
      durationMode: 'ALL_DAY' as const,
    };
  }

  /** The whole request: answer with `requestFor`. */
  mapRow(row: Row, today = yardToday()) {
    return {
      id: row.id,
      employeeId: row.employeeId,
      employee: {
        id: row.employee.id,
        code: row.employee.code,
        name: techName(row),
        crew: row.employee.crew,
      },
      type: row.type,
      // An old form with no approval on it reads NO_APPROVAL_RECORDED, not PENDING: nobody is asked to decide it.
      status: shownStatus(row),
      startDate: isoDay(row.startDate),
      endDate: isoDay(row.endDate),
      startLabel: row.startLabel,
      endLabel: row.endLabel,
      dayCount: requestDays(row.startDate, row.endDate, row.dayCount),
      hoursRequested: dec(row.hoursRequested),
      balanceAfter: row.balanceAfter != null ? dec(row.balanceAfter) : null,
      // No cover recorded on a request that is over or denied: nothing is needed (null shows as "—").
      coverage:
        row.coveragePersonId || row.coveragePersonName
          ? 'COVERED'
          : row.endDate >= today && row.status !== TimeOffStatus.DENIED
            ? 'NEEDED'
            : null,
      durationMode: row.durationMode,
      partialHours:
        row.partialHours != null ? dec(row.partialHours) : null,
      coveragePersonId: row.coveragePersonId,
      coveragePersonName: row.coveragePersonName,
      allowOverride: row.allowOverride,
      overrideRoles: asStringArray(row.overrideRoles),
      requireOverrideReason: row.requireOverrideReason,
      notifySupervisor: row.notifySupervisor,
      attachments: Array.isArray(row.attachments)
        ? (row.attachments as Array<{ name: string; size?: string }>)
        : [],
      // Imported requests keep the form's request date in requestedLabel; requestedAt is the import day.
      requestedAt: /^\d{4}-\d{2}-\d{2}$/.test(row.requestedLabel) ? `${row.requestedLabel}T00:00:00.000Z` : row.requestedAt.toISOString(),
      requestedLabel: row.requestedLabel,
      reason: row.reason,
      imported: isImported(row),
      submissionNumber: row.submissionNumber,
      returnDate: row.returnDate ? isoDay(row.returnDate) : null,
      partDayDetail: row.partDayDetail,
      formType: row.formType,
      formStatus: row.formStatus,
      formFlags: asStringArray(row.formFlags),
      decisionNote: row.decisionNote,
      decidedAt: row.decidedAt?.toISOString() ?? null,
      onCallDates: asStringArray(row.onCallDates),
      assignedJobs: asJobs(row.assignedJobs),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private async load(id: string) {
    const row = await this.prisma.timeOffRequest.findUnique({
      where: { id },
      include: employeeInclude,
    });
    if (!row || row.archivedAt) {
      throw new NotFoundException('Time off request not found');
    }
    return row;
  }

  async kpi() {
    const base = { archivedAt: null };
    // Yard days: a request starting today counts as upcoming all day long.
    const today = yardToday();
    const in14 = new Date(today.getTime() + 14 * DAY_MS);

    const [pending, approved, denied, upcoming, coverageNeeded] =
      await Promise.all([
        this.prisma.timeOffRequest.count({ where: WAITING_FOR_DECISION }),
        this.prisma.timeOffRequest.count({
          where: { ...base, status: TimeOffStatus.APPROVED },
        }),
        this.prisma.timeOffRequest.count({
          where: { ...base, status: TimeOffStatus.DENIED },
        }),
        this.prisma.timeOffRequest.count({
          where: {
            ...base,
            status: TimeOffStatus.APPROVED,
            startDate: { gte: today, lte: in14 },
          },
        }),
        this.prisma.timeOffRequest.count({
          where: { ...base, ...coverNeededWhere(today) },
        }),
      ]);

    return {
      data: {
        pending,
        pendingMeta: 'Awaiting approval',
        approved,
        approvedMeta: 'All approved requests',
        denied,
        deniedMeta: 'All denied requests',
        upcoming,
        upcomingMeta: 'Approved, next 14 days',
        coverageNeeded,
        coverageNeededMeta: 'No cover person set',
      },
    };
  }

  /** `manager`: an admin or supervisor asks; for others the leave type and reason can't be filtered, sorted or searched on either. */
  async list(query: TimeOffQueryDto, manager: boolean) {
    const { page, pageSize, skip, take } = parsePage(query.page, query.pageSize);
    const and: Prisma.TimeOffRequestWhereInput[] = [{ archivedAt: null }];

    const status = statusWhere(query.status);
    if (status) and.push(status);
    if (manager && query.type && query.type !== 'ANY') {
      and.push({ type: knownValue(query.type, TimeOffType, 'leave type') });
    }
    const coverage = coverageWhere(query.coverage);
    if (coverage) and.push(coverage);
    if (query.employeeId && query.employeeId !== 'ANY') {
      and.push({ employeeId: query.employeeId });
    }
    if (query.q?.trim()) and.push(this.searchWhere(query.q, manager));

    const where: Prisma.TimeOffRequestWhereInput = { AND: and };
    const [total, rows] = await Promise.all([
      this.prisma.timeOffRequest.count({ where }),
      this.prisma.timeOffRequest.findMany({
        where,
        include: employeeInclude,
        orderBy: orderByFrom(!manager && query.sort === 'type' ? undefined : query.sort, query.direction, SORT_MAP, {
          startDate: 'asc',
        }),
        skip,
        take,
      }),
    ]);

    return {
      data: paginate(
        rows.map((r) => requestFor(manager, this.mapRow(r))),
        total,
        page,
        pageSize,
      ),
    };
  }

  /** Search what the list shows: name, code, dates (ISO or "Jun 6"), comments, type and coverage. */
  private searchWhere(text: string, manager: boolean): Prisma.TimeOffRequestWhereInput {
    const q = text.trim();
    const like = containsCi(q);
    const or: Prisma.TimeOffRequestWhereInput[] = [
      { employee: personWhere(q) },
      { employee: { code: like } },
      { startLabel: like },
      { endLabel: like },
      ...(manager ? [{ reason: like }, { formType: like }] : []),
    ];
    const days = searchDays(q);
    if (days) or.push({ startDate: { in: days } }, { endDate: { in: days } });
    const coverage = coverageWhere(q.toUpperCase());
    if (coverage) or.push(coverage);
    const typeMatch = Object.values(TimeOffType).find(
      (t) => t === q.toUpperCase() || t.startsWith(q.toUpperCase()),
    );
    if (manager && typeMatch) or.push({ type: typeMatch });
    return { OR: or };
  }

  async calendar(query: TimeOffCalendarQueryDto, manager: boolean) {
    const [thisYear, thisMonth] = yardTodayYmd().split('-').map(Number);
    const year = query.year ?? thisYear;
    const month = query.month ?? thisMonth;
    const monthStart = new Date(Date.UTC(year, month - 1, 1));
    const monthEnd = new Date(Date.UTC(year, month, 0, 23, 59, 59, 999));

    const and: Prisma.TimeOffRequestWhereInput[] = [
      { archivedAt: null },
      { startDate: { lte: monthEnd } },
      { endDate: { gte: monthStart } },
    ];

    // Denied requests show only when asked for.
    and.push(statusWhere(query.status) ?? { status: { in: [TimeOffStatus.APPROVED, TimeOffStatus.PENDING] } });
    if (manager && query.type && query.type !== 'ANY') {
      and.push({ type: knownValue(query.type, TimeOffType, 'leave type') });
    }
    const coverage = coverageWhere(query.coverage);
    if (coverage) and.push(coverage);
    if (query.q?.trim()) and.push(this.searchWhere(query.q, manager));

    const rows = await this.prisma.timeOffRequest.findMany({
      where: { AND: and },
      include: employeeInclude,
      orderBy: [{ startDate: 'asc' }, { createdAt: 'asc' }],
    });

    const events = rows.map((r) => {
      const mapped = this.mapRow(r);
      return {
        id: mapped.id,
        employeeName: mapped.employee.name,
        ...(manager ? { type: mapped.type } : {}),
        status: mapped.status,
        startDate: mapped.startDate,
        endDate: mapped.endDate,
        startLabel: mapped.startLabel,
        endLabel: mapped.endLabel,
        coverage: mapped.coverage,
      };
    });

    return {
      data: {
        year,
        month,
        monthLabel: monthStart
          .toLocaleDateString('en-US', {
            month: 'long',
            year: 'numeric',
            timeZone: 'UTC',
          })
          .toUpperCase(),
        events,
      },
    };
  }

  async getOne(id: string, manager: boolean) {
    return { data: requestFor(manager, this.mapRow(await this.load(id))) };
  }

  async review(id: string) {
    const row = await this.load(id);
    const mapped = this.mapRow(row);
    const { hours: current, note } = balanceFor(row.employee, row.type);
    const requested = mapped.hoursRequested;
    // Imported forms give days, not hours: nothing to check a balance with.
    const after =
      current == null || requested <= 0
        ? null
        : // While it waits, the balance can change: work it out now. After the decision, the saved one counts.
          ((row.status === TimeOffStatus.PENDING ? null : mapped.balanceAfter) ?? Number((current - requested).toFixed(1)));

    const overlaps = await this.prisma.timeOffRequest.findMany({
      where: {
        archivedAt: null,
        id: { not: row.id },
        employeeId: { not: row.employeeId },
        status: { in: [TimeOffStatus.APPROVED, TimeOffStatus.PENDING] },
        startDate: { lte: row.endDate },
        endDate: { gte: row.startDate },
        ...(row.employee.crew
          ? { employee: { crew: row.employee.crew } }
          : {}),
      },
      include: employeeInclude,
      orderBy: { startDate: 'asc' },
      take: 10,
    });

    const coverageChecks: Array<{
      id: string;
      kind: 'OVERLAP' | 'CONFLICT';
      label: string;
      detail: string;
      tone: 'warning' | 'danger';
    }> = [];

    for (const other of overlaps) {
      const days = overlapDays(
        row.startDate,
        row.endDate,
        other.startDate,
        other.endDate,
      );
      if (days <= 0) continue;
      const name = techName(other);
      coverageChecks.push({
        id: `overlap-${other.id}`,
        kind: 'OVERLAP',
        label: `Who else is off (${dateLabel(row.startDate)} – ${dateLabel(row.endDate)})`,
        detail: `${name} — ${other.type}, ${dateLabel(other.startDate)} – ${dateLabel(other.endDate)} (overlaps ${days} day${days === 1 ? '' : 's'})`,
        tone: 'warning',
      });
    }

    const onCall = asStringArray(row.onCallDates).filter((d) => {
      const dt = new Date(`${d}T12:00:00.000Z`);
      return dt >= row.startDate && dt <= row.endDate;
    });
    if (onCall.length > 0) {
      coverageChecks.push({
        id: 'on-call',
        kind: 'CONFLICT',
        label: 'On-call status',
        detail: `Yes — scheduled on-call ${onCall.map((d) => dateLabel(new Date(`${d}T12:00:00.000Z`))).join(', ')}`,
        tone: 'danger',
      });
    } else {
      coverageChecks.push({
        id: 'on-call-clear',
        kind: 'OVERLAP',
        label: 'On-call status',
        detail: 'No — not scheduled on-call during this window',
        tone: 'warning',
      });
      // Remove clear on-call from conflict count — only keep real conflicts
      coverageChecks.pop();
    }

    const jobs = asJobs(row.assignedJobs).filter((j) => {
      const dt = new Date(`${j.date}T12:00:00.000Z`);
      return dt >= row.startDate && dt <= row.endDate;
    });
    if (jobs.length > 0) {
      const j = jobs[0];
      coverageChecks.push({
        id: 'jobs',
        kind: 'CONFLICT',
        label: 'Dispatched jobs',
        detail: `Yes — assigned to WO ${j.code}, dispatched ${dateLabel(new Date(`${j.date}T12:00:00.000Z`))}`,
        tone: 'danger',
      });
    }

    // Only count real conflicts (overlaps + conflict-kind items that are actual issues)
    const conflictItems = coverageChecks.filter(
      (c) =>
        c.kind === 'CONFLICT' ||
        (c.kind === 'OVERLAP' && c.id.startsWith('overlap-')),
    );

    return {
      data: {
        request: mapped,
        summary: `${mapped.employee.name} · ${mapped.type} · ${dateLabel(row.startDate)} – ${dateLabel(row.endDate)} · Requested ${dateLabel(new Date(mapped.requestedAt))}`,
        conflictCount: conflictItems.length,
        coverageChecks: conflictItems,
        balance: {
          current,
          requested,
          requestedDays: mapped.dayCount,
          after,
          status:
            after == null
              ? ('NOT_CHECKED' as const)
              : after >= 0
                ? ('SUFFICIENT' as const)
                : ('INSUFFICIENT' as const),
          note: note ?? (after == null ? 'No hours on the form' : null),
        },
      },
    };
  }

  async preview(dto: PreviewTimeOffDto) {
    const employee = await this.prisma.employee.findFirst({
      where: { id: dto.employeeId, archivedAt: null },
    });
    if (!employee) throw new NotFoundException('Employee not found');

    const start = new Date(`${dto.startDate}T12:00:00.000Z`);
    const end = new Date(`${dto.endDate}T12:00:00.000Z`);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      throw new BadRequestException('Invalid dates');
    }
    if (end < start) {
      throw new BadRequestException('End date must be on or after start date');
    }

    const type = this.resolveType(dto.type);
    const { dayCount, hoursRequested, durationMode } = this.calcHours(
      start,
      end,
      dto.durationMode,
      dto.partialHours,
    );
    const { hours: balanceBefore, note: balanceNote } = balanceFor(employee, type);
    const balanceAfter =
      balanceBefore == null ? null : Number((balanceBefore - hoursRequested).toFixed(1));
    const shortfall =
      balanceBefore == null ? 0 : Math.max(0, Number((hoursRequested - balanceBefore).toFixed(1)));
    const insufficient = balanceAfter != null && balanceAfter < 0;

    let coverageConflict: {
      message: string;
      personName: string;
      rangeLabel: string;
    } | null = null;

    const coverageId = dto.coveragePersonId?.trim();
    const coverageName = dto.coveragePersonName?.trim();
    if (coverageId || coverageName) {
      const covering = await this.prisma.timeOffRequest.findMany({
        where: {
          archivedAt: null,
          status: { in: [TimeOffStatus.APPROVED, TimeOffStatus.PENDING] },
          startDate: { lte: end },
          endDate: { gte: start },
          OR: [
            ...(coverageId ? [{ coveragePersonId: coverageId }] : []),
            ...(coverageName
              ? [
                  {
                    coveragePersonName: {
                      equals: coverageName,
                      mode: 'insensitive' as const,
                    },
                  },
                ]
              : []),
          ],
        },
        orderBy: { startDate: 'asc' },
        take: 5,
      });

      if (covering.length > 0) {
        const hit = covering[0];
        const person =
          coverageName ||
          hit.coveragePersonName ||
          'Selected coverage person';
        const rangeLabel = `${hit.startLabel}–${hit.endLabel}`;
        coverageConflict = {
          personName: person,
          rangeLabel,
          message: `Conflict detected — ${person} is already covering another shift ${rangeLabel}. Choose a different coverage person or confirm they can still cover both.`,
        };
      } else if (coverageId) {
        // Also flag if coverage person themselves is off during the window
        const selfOff = await this.prisma.timeOffRequest.findFirst({
          where: {
            archivedAt: null,
            employeeId: coverageId,
            status: { in: [TimeOffStatus.APPROVED, TimeOffStatus.PENDING] },
            startDate: { lte: end },
            endDate: { gte: start },
          },
        });
        if (selfOff) {
          const person = coverageName || 'Selected coverage person';
          const rangeLabel = `${selfOff.startLabel}–${selfOff.endLabel}`;
          coverageConflict = {
            personName: person,
            rangeLabel,
            message: `Conflict detected — ${person} is already covering another shift ${rangeLabel}. Choose a different coverage person or confirm they can still cover both.`,
          };
        }
      }
    }

    return {
      data: {
        dayCount,
        hoursRequested,
        durationMode,
        balanceBefore,
        balanceAfter,
        shortfall,
        insufficient,
        balanceBeforeLabel: balanceBefore == null ? 'Not checked' : `${balanceBefore.toFixed(1)} HRS`,
        balanceAfterLabel: balanceAfter == null ? 'Not checked' : `${balanceAfter.toFixed(1)} HRS`,
        balanceNote,
        insufficientMessage: insufficient
          ? `Insufficient balance — this request exceeds available ${type === TimeOffType.SICK ? 'sick' : 'PTO'} time by ${shortfall.toFixed(1)} hours. Submitting requires an approved override from an eligible role below.`
          : null,
        coverageConflict,
      },
    };
  }

  async create(dto: CreateTimeOffDto) {
    const employee = await this.prisma.employee.findFirst({
      where: { id: dto.employeeId, archivedAt: null },
    });
    if (!employee) throw new NotFoundException('Employee not found');

    const start = new Date(`${dto.startDate}T12:00:00.000Z`);
    const end = new Date(`${dto.endDate}T12:00:00.000Z`);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      throw new BadRequestException('Invalid dates');
    }
    if (end < start) {
      throw new BadRequestException('End date must be on or after start date');
    }

    const type = this.resolveType(dto.type);
    const { dayCount, hoursRequested, durationMode } = this.calcHours(
      start,
      end,
      dto.durationMode,
      dto.partialHours,
    );
    const bal = balanceFor(employee, type).hours;
    const balanceAfter = bal == null ? null : Number((bal - hoursRequested).toFixed(1));
    const now = new Date();

    const coveragePersonId = dto.coveragePersonId?.trim() || null;
    let coveragePersonName = dto.coveragePersonName?.trim() || null;
    if (coveragePersonId === employee.id) throw new BadRequestException('The person who is off cannot cover for themself');
    if (coveragePersonId) {
      const cover = await this.prisma.employee.findFirst({
        where: { id: coveragePersonId, archivedAt: null },
        select: {
          displayName: true,
          firstName: true,
          lastName: true,
        },
      });
      if (!cover) throw new BadRequestException('The person who covers was not found');
      coveragePersonName ||= cover.displayName || `${cover.firstName} ${cover.lastName}`.trim();
    }

    // Sent twice (a double click, a slow connection): one request is enough.
    const same = await this.prisma.timeOffRequest.findFirst({
      where: {
        employeeId: employee.id,
        type,
        startDate: start,
        endDate: end,
        durationMode,
        archivedAt: null,
        status: { in: [TimeOffStatus.PENDING, TimeOffStatus.APPROVED] },
      },
    });
    if (same) throw new BadRequestException('This time off is already requested');

    const created = await this.prisma.timeOffRequest.create({
      data: {
        employeeId: employee.id,
        type,
        status: TimeOffStatus.PENDING,
        startDate: start,
        endDate: end,
        // ISO labels, like the imported rows, so search and the review dialog read one format.
        startLabel: dto.startDate,
        endLabel: dto.endDate,
        dayCount,
        hoursRequested,
        balanceAfter,
        coverage: coveragePersonId || coveragePersonName ? 'COVERED' : 'NEEDED',
        durationMode,
        partialHours:
          durationMode === 'PARTIAL' ? hoursRequested : null,
        coveragePersonId,
        coveragePersonName,
        allowOverride: Boolean(dto.allowOverride),
        overrideRoles: (dto.overrideRoles?.length
          ? dto.overrideRoles
          : []),
        requireOverrideReason: Boolean(dto.requireOverrideReason),
        notifySupervisor: dto.notifySupervisor !== false,
        // shortcut: no private file storage for HR documents, so the form sends no attachments (mobile adds a signature URL).
        attachments: [] as Prisma.InputJsonValue,
        requestedAt: now,
        requestedLabel: yardTodayYmd(now),
        reason: dto.reason?.trim() || null,
      },
      include: employeeInclude,
    });

    return { data: this.mapRow(created) };
  }

  /** adminNote keeps the loader's import marker; the decision goes in its own columns. Only a waiting request changes. */
  private async decide(id: string, status: TimeOffStatus, note: string | null, userId: string) {
    const request = await this.load(id);
    if (isImported(request)) {
      throw new BadRequestException("This request comes from the client's old forms. It can't be approved or denied here.");
    }
    const word = status === TimeOffStatus.APPROVED ? 'approved' : 'denied';
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.timeOffRequest.updateMany({
        where: { id, ...WAITING_FOR_DECISION },
        data: { status, decisionNote: note, decidedById: userId, decidedAt: new Date() },
      });
      if (!count) {
        throw new BadRequestException(`Only pending requests can be ${word}`);
      }
      // The kind of time off (sick, bereavement) is private, so the notice does not name it.
      const [from, to] = [request.startDate, request.endDate].map((day) => day.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }));
      await tell(tx, userId, [
        {
          to: request.employeeId,
          thread: `to:${id}:${status}`,
          type: `TIME_OFF_${status}`,
          title: `Time off ${word}`,
          body: `Your time off for ${from === to ? from : `${from} to ${to}`} was ${word}${note ? `: ${note}` : '.'}`,
          reference: { type: 'TIME_OFF', id },
        },
      ]);
    });
    return { data: this.mapRow(await this.load(id)) };
  }

  approve(id: string, dto: DecideTimeOffDto, userId: string) {
    return this.decide(id, TimeOffStatus.APPROVED, dto.adminNote?.trim() || null, userId);
  }

  async deny(id: string, dto: DecideTimeOffDto, userId: string) {
    const reason = dto.reason?.trim();
    if (!reason) {
      throw new BadRequestException('Reason for denial is required');
    }
    return this.decide(id, TimeOffStatus.DENIED, reason, userId);
  }

  async exportCsv(query: TimeOffQueryDto, manager: boolean) {
    // Every matching row, 200 per query.
    const items: Awaited<ReturnType<TimeOffService['list']>>['data']['items'] = [];
    for (let page = 1; ; page += 1) {
      const res = await this.list({ ...query, page, pageSize: 200 }, manager);
      items.push(...res.data.items);
      if (items.length >= res.data.total || !res.data.items.length) break;
    }
    const header = [
      'employee',
      ...(manager ? ['type'] : []),
      'from',
      'to',
      'days',
      'hours',
      ...(manager ? ['balanceAfter'] : []),
      'coverage',
      'requested',
      'status',
    ];
    const lines = items.map((r) =>
      [
        r.employee.name,
        ...(manager ? [r.type] : []),
        r.startDate,
        r.endDate,
        r.dayCount,
        r.hoursRequested,
        ...(manager ? [r.balanceAfter ?? ''] : []),
        r.coverage ?? '',
        r.requestedAt.slice(0, 10),
        r.status === NO_APPROVAL_RECORDED ? 'NO APPROVAL RECORDED' : r.status,
      ]
        .map((v) => `"${String(v).replaceAll('"', '""')}"`)
        .join(','),
    );
    return {
      data: {
        csv: [header.join(','), ...lines].join('\n'),
        filename: 'time-off-requests.csv',
      },
    };
  }
}
