import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, TimeOffStatus, TimeOffType } from '@prisma/client';
import {
  orderByFrom,
  paginate,
  parsePage,
} from '../../common/utils/pagination.util';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CreateTimeOffDto,
  DecideTimeOffDto,
  PreviewTimeOffDto,
  TimeOffCalendarQueryDto,
  TimeOffQueryDto,
} from './dto/time-off.dto';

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
const NEEDED: Prisma.TimeOffRequestWhereInput = { coveragePersonId: null, coveragePersonName: null };
function coverageWhere(coverage?: string) {
  if (coverage === 'COVERED') return COVERED;
  if (coverage === 'NEEDED') return NEEDED;
  return undefined;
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
      sickBalance: true,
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
      timeZone: 'UTC',
    })
    .toUpperCase();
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

  private balanceFor(
    employee: {
      ptoBalance: Prisma.Decimal | number;
      sickBalance: Prisma.Decimal | number;
    },
    type: TimeOffType,
  ) {
    return type === TimeOffType.SICK
      ? Number(employee.sickBalance)
      : Number(employee.ptoBalance);
  }

  private mapRow(row: Row) {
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
      status: row.status,
      startDate: isoDay(row.startDate),
      endDate: isoDay(row.endDate),
      startLabel: row.startLabel,
      endLabel: row.endLabel,
      dayCount: requestDays(row.startDate, row.endDate, row.dayCount),
      hoursRequested: dec(row.hoursRequested),
      balanceAfter: row.balanceAfter != null ? dec(row.balanceAfter) : null,
      coverage: row.coveragePersonId || row.coveragePersonName ? 'COVERED' : 'NEEDED',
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
      adminNote: row.adminNote,
      crossesPayCycle: row.crossesPayCycle,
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

  private currentBalance(row: Row) {
    if (row.type === TimeOffType.SICK) return dec(row.employee.sickBalance);
    if (row.type === TimeOffType.UNPAID || row.type === TimeOffType.BEREAVEMENT) {
      return dec(row.employee.ptoBalance);
    }
    return dec(row.employee.ptoBalance);
  }

  async kpi() {
    const base = { archivedAt: null as null };
    const now = new Date();
    const in14 = new Date(now);
    in14.setUTCDate(in14.getUTCDate() + 14);

    const [pending, approved, denied, upcoming, coverageNeeded, crossed] =
      await Promise.all([
        this.prisma.timeOffRequest.count({
          where: { ...base, status: TimeOffStatus.PENDING },
        }),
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
            startDate: { gte: now, lte: in14 },
          },
        }),
        this.prisma.timeOffRequest.count({
          where: {
            ...base,
            ...NEEDED,
            status: { in: [TimeOffStatus.PENDING, TimeOffStatus.APPROVED] },
            // Past time off needs no cover any more.
            endDate: { gte: now },
          },
        }),
        this.prisma.timeOffRequest.count({
          where: {
            ...base,
            status: TimeOffStatus.APPROVED,
            crossesPayCycle: true,
          },
        }),
      ]);

    return {
      data: {
        pending,
        pendingMeta: 'Awaiting supervisor approval',
        approved,
        approvedMeta: `${crossed} have crossed pay cycles`,
        denied,
        deniedMeta: 'Eligible to resubmit',
        upcoming,
        upcomingMeta: 'Starting within 14 days',
        coverageNeeded,
        coverageNeededMeta: 'Shifts without backup coverage',
      },
    };
  }

  async list(query: TimeOffQueryDto) {
    const { page, pageSize, skip, take } = parsePage(query.page, query.pageSize);
    const and: Prisma.TimeOffRequestWhereInput[] = [{ archivedAt: null }];

    if (query.status && query.status !== 'ANY') {
      and.push({ status: query.status as TimeOffStatus });
    }
    if (query.type && query.type !== 'ANY') {
      and.push({ type: query.type as TimeOffType });
    }
    const coverage = coverageWhere(query.coverage);
    if (coverage) and.push(coverage);
    if (query.employeeId && query.employeeId !== 'ANY') {
      and.push({ employeeId: query.employeeId });
    }
    if (query.q?.trim()) {
      const q = query.q.trim();
      const or: Prisma.TimeOffRequestWhereInput[] = [
        { employee: { displayName: { contains: q, mode: 'insensitive' } } },
        { employee: { firstName: { contains: q, mode: 'insensitive' } } },
        { employee: { lastName: { contains: q, mode: 'insensitive' } } },
        { startLabel: { contains: q, mode: 'insensitive' } },
        { endLabel: { contains: q, mode: 'insensitive' } },
        { reason: { contains: q, mode: 'insensitive' } },
        { coverage: { contains: q, mode: 'insensitive' } },
      ];
      const typeMatch = Object.values(TimeOffType).find(
        (t) => t === q.toUpperCase() || t.startsWith(q.toUpperCase()),
      );
      if (typeMatch) or.push({ type: typeMatch });
      and.push({ OR: or });
    }

    const where: Prisma.TimeOffRequestWhereInput = { AND: and };
    const [total, rows] = await Promise.all([
      this.prisma.timeOffRequest.count({ where }),
      this.prisma.timeOffRequest.findMany({
        where,
        include: employeeInclude,
        orderBy: orderByFrom(query.sort, query.direction, SORT_MAP, {
          startDate: 'asc',
        }),
        skip,
        take,
      }),
    ]);

    return {
      data: paginate(
        rows.map((r) => this.mapRow(r)),
        total,
        page,
        pageSize,
      ),
    };
  }

  async calendar(query: TimeOffCalendarQueryDto) {
    const now = new Date();
    const year = query.year ?? now.getUTCFullYear();
    const month = query.month ?? now.getUTCMonth() + 1;
    const monthStart = new Date(Date.UTC(year, month - 1, 1));
    const monthEnd = new Date(Date.UTC(year, month, 0, 23, 59, 59, 999));

    const and: Prisma.TimeOffRequestWhereInput[] = [
      { archivedAt: null },
      { status: { in: [TimeOffStatus.APPROVED, TimeOffStatus.PENDING] } },
      { startDate: { lte: monthEnd } },
      { endDate: { gte: monthStart } },
    ];

    if (query.status && query.status !== 'ANY') {
      and.push({ status: query.status as TimeOffStatus });
    }
    if (query.type && query.type !== 'ANY') {
      and.push({ type: query.type as TimeOffType });
    }
    const coverage = coverageWhere(query.coverage);
    if (coverage) and.push(coverage);
    if (query.q?.trim()) {
      const q = query.q.trim();
      and.push({
        OR: [
          { employee: { displayName: { contains: q, mode: 'insensitive' } } },
          { employee: { firstName: { contains: q, mode: 'insensitive' } } },
          { employee: { lastName: { contains: q, mode: 'insensitive' } } },
        ],
      });
    }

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
        type: mapped.type,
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

  async getOne(id: string) {
    return { data: this.mapRow(await this.load(id)) };
  }

  async review(id: string) {
    const row = await this.load(id);
    const mapped = this.mapRow(row);
    const currentBalance = this.currentBalance(row);
    const requested = mapped.hoursRequested;
    const balanceAfter =
      mapped.balanceAfter != null
        ? mapped.balanceAfter
        : Math.max(0, currentBalance - requested);
    const sufficient = balanceAfter >= 0 && currentBalance >= requested;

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
        label: `Who else is off (${mapped.startLabel}–${mapped.endLabel})`,
        detail: `${name} — ${other.type}, ${other.startLabel} – ${other.endLabel} (overlaps ${days} day${days === 1 ? '' : 's'})`,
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
        summary: `${mapped.employee.name} · ${mapped.type} · ${mapped.startLabel} – ${mapped.endLabel} · Requested ${mapped.requestedLabel}`,
        conflictCount: conflictItems.length,
        coverageChecks: conflictItems,
        balance: {
          current: currentBalance,
          requested,
          after: balanceAfter,
          status: sufficient ? 'SUFFICIENT' : 'INSUFFICIENT',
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
    const balanceBefore = this.balanceFor(employee, type);
    const balanceAfter = Number((balanceBefore - hoursRequested).toFixed(1));
    const shortfall = Math.max(0, Number((hoursRequested - balanceBefore).toFixed(1)));
    const insufficient = balanceAfter < 0;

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
        balanceBeforeLabel: `${balanceBefore.toFixed(1)} HRS`,
        balanceAfterLabel: `${balanceAfter.toFixed(1)} HRS`,
        insufficientMessage: insufficient
          ? `Insufficient balance — this request exceeds available ${type === TimeOffType.SICK ? 'sick' : 'vacation'} time by ${shortfall.toFixed(1)} hours. Submitting requires an approved override from an eligible role below.`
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
    const bal = this.balanceFor(employee, type);
    const balanceAfter = Number((bal - hoursRequested).toFixed(1));
    const now = new Date();

    let coveragePersonId = dto.coveragePersonId?.trim() || null;
    let coveragePersonName = dto.coveragePersonName?.trim() || null;
    if (coveragePersonId && !coveragePersonName) {
      const cover = await this.prisma.employee.findFirst({
        where: { id: coveragePersonId, archivedAt: null },
        select: {
          displayName: true,
          firstName: true,
          lastName: true,
        },
      });
      if (cover) {
        coveragePersonName =
          cover.displayName ||
          `${cover.firstName} ${cover.lastName}`.trim();
      }
    }

    const created = await this.prisma.timeOffRequest.create({
      data: {
        employeeId: employee.id,
        type,
        status: TimeOffStatus.PENDING,
        startDate: start,
        endDate: end,
        startLabel: dateLabel(start),
        endLabel: dateLabel(end),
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
          : []) as Prisma.InputJsonValue,
        requireOverrideReason: Boolean(dto.requireOverrideReason),
        notifySupervisor: dto.notifySupervisor !== false,
        attachments: (dto.attachments?.length
          ? dto.attachments.map((a) => ({
              name: a.name,
              ...(a.size ? { size: a.size } : {}),
            }))
          : []) as Prisma.InputJsonValue,
        requestedAt: now,
        requestedLabel: dateLabel(now),
        reason: dto.reason?.trim() || null,
      },
      include: employeeInclude,
    });

    return { data: this.mapRow(created as Row) };
  }

  async approve(id: string, dto: DecideTimeOffDto) {
    const row = await this.load(id);
    if (row.status !== TimeOffStatus.PENDING) {
      throw new BadRequestException('Only pending requests can be approved');
    }
    const updated = await this.prisma.timeOffRequest.update({
      where: { id },
      data: {
        status: TimeOffStatus.APPROVED,
        adminNote: dto.adminNote?.trim() || row.adminNote,
      },
      include: employeeInclude,
    });
    return { data: this.mapRow(updated) };
  }

  async deny(id: string, dto: DecideTimeOffDto) {
    const row = await this.load(id);
    if (row.status !== TimeOffStatus.PENDING) {
      throw new BadRequestException('Only pending requests can be denied');
    }
    const reason = dto.reason?.trim();
    if (!reason) {
      throw new BadRequestException('Reason for denial is required');
    }
    const updated = await this.prisma.timeOffRequest.update({
      where: { id },
      data: {
        status: TimeOffStatus.DENIED,
        adminNote: reason,
      },
      include: employeeInclude,
    });
    return { data: this.mapRow(updated) };
  }

  async exportCsv(query: TimeOffQueryDto) {
    const res = await this.list({ ...query, page: 1, pageSize: 200 });
    const header = [
      'employee',
      'type',
      'from',
      'to',
      'days',
      'hours',
      'balanceAfter',
      'coverage',
      'requested',
      'status',
    ];
    const lines = res.data.items.map((r) =>
      [
        r.employee.name,
        r.type,
        r.startLabel,
        r.endLabel,
        r.dayCount,
        r.hoursRequested,
        r.balanceAfter ?? '',
        r.coverage,
        r.requestedLabel,
        r.status,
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
