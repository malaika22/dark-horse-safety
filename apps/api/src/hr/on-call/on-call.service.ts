import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  OnCallCoverage,
  OnCallPattern,
  OnCallStatus,
  OnCallSwapStatus,
  OnCallSwapType,
  OnCallZone,
  Prisma,
  TimeOffStatus,
} from '@prisma/client';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { PrismaService } from '../../prisma/prisma.service';
import { yardTodayYmd } from '../../common/utils/yard-time.util';
import { NOT_STAFF } from '../employees/staff';
import { actorName } from '../payroll-review/cycle-checks';
import {
  CreateOnCallSwapDto,
  GenerateOnCallDto,
  OnCallMonthQueryDto,
  UpdateOnCallAssignmentDto,
} from './dto/on-call.dto';

function shortName(first: string, last: string) {
  const initial = first.trim().charAt(0).toUpperCase();
  return `${initial}. ${last.trim().toUpperCase()}`;
}

function parseDate(value?: string | null) {
  if (!value?.trim()) return null;
  const d = new Date(value.includes('T') ? value : `${value}T12:00:00.000Z`);
  if (Number.isNaN(d.getTime())) {
    throw new BadRequestException(`Invalid date: ${value}`);
  }
  return d;
}

function monthBounds(year: number, month: number) {
  const start = new Date(Date.UTC(year, month - 1, 1));
  const end = new Date(Date.UTC(year, month, 0));
  return { start, end, daysInMonth: end.getUTCDate() };
}

const DAY_MS = 86_400_000;
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const shiftDay = (day: string, n: number) => ymd(new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS));

/** Field roles that take on-call: technicians and the field service supervisor, never imported contacts. */
export const ON_CALL_POOL: Prisma.EmployeeWhereInput = {
  archivedAt: null,
  status: 'ACTIVE',
  NOT: NOT_STAFF,
  OR: [
    { roleTitle: { startsWith: 'Field Tech', mode: 'insensitive' } },
    { roleTitle: { startsWith: 'Field Service', mode: 'insensitive' } },
    // The titles the Add Employee form gives: Technician, Tech II · Lead.
    { roleTitle: { startsWith: 'Tech', mode: 'insensitive' } },
  ],
};

/** What a swap request names, for the list and for the decision. */
const SWAP_FACTS = {
  assignment: true,
  fromEmployee: { select: { id: true, firstName: true, lastName: true } },
  toEmployee: { select: { id: true, firstName: true, lastName: true } },
} satisfies Prisma.OnCallSwapRequestInclude;
type SwapRow = Prisma.OnCallSwapRequestGetPayload<{ include: typeof SWAP_FACTS }>;

const swapView = (row: SwapRow) => ({
  id: row.id,
  assignmentId: row.assignmentId,
  date: ymd(row.assignment.date),
  from: row.fromEmployee ? { id: row.fromEmployee.id, name: shortName(row.fromEmployee.firstName, row.fromEmployee.lastName) } : null,
  to: row.toEmployee ? { id: row.toEmployee.id, name: shortName(row.toEmployee.firstName, row.toEmployee.lastName) } : null,
  swapType: row.swapType,
  reason: row.reason,
  status: row.status,
  requestedAt: row.createdAt,
  decidedAt: row.decidedAt,
  decidedByName: row.decidedByName,
  decisionNote: row.decisionNote,
});

/**
 * Who is on the shift once a swap is approved. A full swap hands it over. A partial one names no hours, so both stay on
 * it: the technician keeps the shift and the other one becomes the backup, and both see it on the phone.
 */
export function afterSwap(shift: { employeeId: string | null; backupId: string | null }, toId: string, type: OnCallSwapType) {
  if (type === OnCallSwapType.PARTIAL_SHIFT) return { employeeId: shift.employeeId, backupId: toId };
  // The backup who takes the shift can't back themself up.
  return { employeeId: toId, backupId: shift.backupId === toId ? null : shift.backupId };
}

export type PlanRow = { date: string; employeeId: string | null; backupId: string | null };

/**
 * One primary per day, rotating through `techIds` from `start`. A tech is skipped on a day they are off, after
 * `maxConsecutive` days in a row, or until `minGap` free days have passed since their last stretch. A day nobody can
 * take stays empty (a conflict). With `requireBackup`, the backup is the next tech in the rotation who is not off.
 */
export function planRotation(
  days: string[],
  techIds: string[],
  opts: { start?: number; maxConsecutive?: number | null; minGap?: number; requireBackup?: boolean; off?: (id: string, day: string) => boolean },
): PlanRow[] {
  const n = techIds.length;
  const off = opts.off ?? (() => false);
  const last = new Map<string, string>();
  const run = new Map<string, number>();
  let ptr = n ? (((opts.start ?? 0) % n) + n) % n : 0;
  return days.map((day) => {
    const prev = shiftDay(day, -1);
    let pick = -1;
    for (let k = 0; k < n && pick < 0; k += 1) {
      const i = (ptr + k) % n;
      const id = techIds[i];
      if (off(id, day)) continue;
      const l = last.get(id);
      if (l === prev) {
        if (opts.maxConsecutive && (run.get(id) ?? 0) >= opts.maxConsecutive) continue;
      } else if (l && (Date.parse(day) - Date.parse(l)) / DAY_MS - 1 < (opts.minGap ?? 0)) continue;
      pick = i;
    }
    if (pick < 0) return { date: day, employeeId: null, backupId: null };
    const id = techIds[pick];
    run.set(id, last.get(id) === prev ? (run.get(id) ?? 0) + 1 : 1);
    last.set(id, day);
    ptr = (pick + 1) % n;
    let backupId: string | null = null;
    for (let k = 1; opts.requireBackup && k < n && !backupId; k += 1) {
      const b = techIds[(pick + k) % n];
      if (!off(b, day)) backupId = b;
    }
    return { date: day, employeeId: id, backupId };
  });
}

@Injectable()
export class OnCallService {
  constructor(private readonly prisma: PrismaService) {}

  async getMonth(query: OnCallMonthQueryDto) {
    const today = yardTodayYmd();
    const year = query.year ?? Number(today.slice(0, 4));
    const month = query.month ?? Number(today.slice(5, 7));

    const { start, end, daysInMonth } = monthBounds(year, month);
    const who = { select: { id: true, firstName: true, lastName: true } };
    const [assignments, pendingSwaps, todayRow] = await Promise.all([
      this.prisma.onCallAssignment.findMany({
        where: { date: { gte: start, lte: end } },
        orderBy: { date: 'asc' },
        include: {
          employee: {
            select: { id: true, firstName: true, lastName: true },
          },
          backup: {
            select: { id: true, firstName: true, lastName: true },
          },
        },
      }),
      this.prisma.onCallSwapRequest.count({
        // Any month: the list under the figure shows every request that waits.
        where: { status: OnCallSwapStatus.PENDING },
      }),
      // Today's yard day, whatever month is on screen.
      this.prisma.onCallAssignment.findUnique({
        where: { date: new Date(`${today}T00:00:00.000Z`) },
        include: { employee: who, backup: who },
      }),
    ]);

    // Every day of the month without a person on it, rows or not.
    const covered = new Set(
      assignments
        .filter((a) => a.employeeId && a.status !== OnCallStatus.UNASSIGNED)
        .map((a) => ymd(a.date)),
    );
    const unassigned = daysInMonth - covered.size;

    const countMap = new Map<string, { name: string; days: number }>();
    for (const a of assignments) {
      if (!a.employee) continue;
      const name = shortName(a.employee.firstName, a.employee.lastName);
      const cur = countMap.get(a.employee.id) ?? { name, days: 0 };
      cur.days += 1;
      countMap.set(a.employee.id, cur);
    }
    const techCounts = [...countMap.entries()]
      .map(([id, v]) => ({ id, name: v.name, days: v.days }))
      .sort((a, b) => b.days - a.days);
    const maxDays = Math.max(1, ...techCounts.map((t) => t.days));

    const monthLabel = start.toLocaleString('en-US', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    });

    // Calendar grid: Mon-first to match design
    const firstDow = start.getUTCDay(); // 0=Sun
    const mondayOffset = (firstDow + 6) % 7;
    const prevMonthLast = new Date(Date.UTC(year, month - 1, 0)).getUTCDate();
    const cells: Array<{
      day: number;
      inMonth: boolean;
      iso: string | null;
      assignment: ReturnType<OnCallService['mapAssignment']> | null;
    }> = [];

    for (let i = 0; i < mondayOffset; i += 1) {
      const day = prevMonthLast - mondayOffset + i + 1;
      cells.push({ day, inMonth: false, iso: null, assignment: null });
    }
    for (let day = 1; day <= daysInMonth; day += 1) {
      const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const row = assignments.find(
        (a) => a.date.toISOString().slice(0, 10) === iso,
      );
      cells.push({
        day,
        inMonth: true,
        iso,
        assignment: row ? this.mapAssignment(row) : null,
      });
    }
    while (cells.length % 7 !== 0) {
      cells.push({
        day: cells.length % 7,
        inMonth: false,
        iso: null,
        assignment: null,
      });
    }
    // fix trailing day numbers
    let nextDay = 1;
    for (let i = mondayOffset + daysInMonth; i < cells.length; i += 1) {
      cells[i] = {
        day: nextDay++,
        inMonth: false,
        iso: null,
        assignment: null,
      };
    }

    return {
      data: {
        year,
        month,
        monthLabel,
        kpis: {
          onCallToday: todayRow?.employee
            ? shortName(todayRow.employee.firstName, todayRow.employee.lastName)
            : '—',
          onCallTodayMeta: todayRow?.employee
            ? [
                todayRow.zone ? `${todayRow.zone} zone` : null,
                todayRow.backup
                  ? `Backup ${shortName(todayRow.backup.firstName, todayRow.backup.lastName)}`
                  : 'No backup',
              ]
                .filter(Boolean)
                .join(' · ')
            : 'No assignment today',
          unassignedDays: unassigned,
          unassignedMeta: 'This month',
          swapRequests: pendingSwaps,
          swapMeta: 'Pending review',
        },
        calendar: {
          weekdays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
          cells,
        },
        techCounts: techCounts.map((t) => ({
          ...t,
          pct: Math.round((t.days / maxDays) * 100),
          barTone:
            t.days === maxDays
              ? ('orange' as const)
              : t.days <= 3
                ? ('blue' as const)
                : ('gray' as const),
        })),
      },
    };
  }

  private mapAssignment(a: {
    id: string;
    date: Date;
    zone: OnCallZone | null;
    status: OnCallStatus;
    notes: string | null;
    startTime: string | null;
    endTime: string | null;
    responseMinutes: number | null;
    dispatchAssignmentId: string | null;
    published: boolean;
    employeeId: string | null;
    backupId: string | null;
    employee: { id: string; firstName: string; lastName: string } | null;
    backup: { id: string; firstName: string; lastName: string } | null;
  }) {
    return {
      id: a.id,
      date: a.date.toISOString().slice(0, 10),
      dateLabel: a.date.toLocaleString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        timeZone: 'UTC',
      }),
      employeeId: a.employeeId,
      employeeName: a.employee
        ? shortName(a.employee.firstName, a.employee.lastName)
        : null,
      backupId: a.backupId,
      backupName: a.backup
        ? shortName(a.backup.firstName, a.backup.lastName)
        : null,
      zone: a.zone,
      status: a.status,
      notes: a.notes,
      startTime: a.startTime,
      endTime: a.endTime,
      responseMinutes: a.responseMinutes,
      dispatchAssignmentId: a.dispatchAssignmentId,
      published: a.published,
      unassigned: a.status === OnCallStatus.UNASSIGNED || !a.employeeId,
    };
  }

  async getOne(id: string) {
    const row = await this.prisma.onCallAssignment.findUnique({
      where: { id },
      include: {
        employee: {
          select: { id: true, firstName: true, lastName: true },
        },
        backup: {
          select: { id: true, firstName: true, lastName: true },
        },
      },
    });
    if (!row) throw new NotFoundException('Assignment not found');
    return { data: this.mapAssignment(row) };
  }

  /** The jobs the shift can be linked to: those dispatched to technicians that day, and the one linked now. */
  async jobs(id: string) {
    const shift = await this.prisma.onCallAssignment.findUnique({ where: { id }, select: { date: true, dispatchAssignmentId: true } });
    if (!shift) throw new NotFoundException('Assignment not found');
    const rows = await this.prisma.dispatchAssignment.findMany({
      where: {
        employeeId: { not: null },
        OR: [
          { scheduledDate: shift.date, status: { in: ['POSTED', 'ACCEPTED'] }, workOrder: { archivedAt: null } },
          ...(shift.dispatchAssignmentId ? [{ id: shift.dispatchAssignmentId }] : []),
        ],
      },
      orderBy: [{ startTime: 'asc' }, { id: 'asc' }],
      select: { id: true, employeeId: true, startTime: true, workOrder: { select: { code: true, customer: { select: { name: true } } } } },
    });
    return {
      data: {
        jobs: rows.map((r) => ({ id: r.id, employeeId: r.employeeId, startTime: r.startTime, code: r.workOrder.code, customer: r.workOrder.customer.name })),
      },
    };
  }

  async update(id: string, dto: UpdateOnCallAssignmentDto) {
    const existing = await this.prisma.onCallAssignment.findUnique({
      where: { id },
    });
    if (!existing) throw new NotFoundException('Assignment not found');
    const employeeId = dto.employeeId === undefined ? existing.employeeId : dto.employeeId || null;
    const backupId = dto.backupId === undefined ? existing.backupId : dto.backupId || null;
    // Only a change is checked: old rows are left alone.
    if (backupId && backupId === employeeId && (dto.employeeId !== undefined || dto.backupId !== undefined))
      throw new BadRequestException('The backup must be someone else than the technician on call');
    // The phone opens the job of the shift, so it must be a job of someone on the shift.
    const jobId = dto.dispatchAssignmentId === undefined ? existing.dispatchAssignmentId : dto.dispatchAssignmentId || null;
    const job = jobId
      ? await this.prisma.dispatchAssignment.findUnique({ where: { id: jobId }, select: { employeeId: true } })
      : null;
    const jobFits = Boolean(job?.employeeId && [employeeId, backupId].includes(job.employeeId));
    if (dto.dispatchAssignmentId && !job) throw new BadRequestException('That job assignment does not exist');
    if (dto.dispatchAssignmentId && !jobFits) {
      throw new BadRequestException('That job belongs to someone who is not on this shift');
    }

    const updated = await this.prisma.onCallAssignment.update({
      where: { id },
      data: {
        employeeId,
        backupId,
        zone: dto.zone === undefined ? undefined : dto.zone,
        // A day that had nobody is confirmed once someone, or only a backup, takes it.
        status: dto.status ?? ((employeeId || backupId) && existing.status === OnCallStatus.UNASSIGNED ? OnCallStatus.CONFIRMED : undefined),
        notes:
          dto.notes === undefined ? undefined : dto.notes?.trim() || null,
        startTime: dto.startTime,
        endTime: dto.endTime,
        responseMinutes: dto.responseMinutes,
        // A new person on the shift does not take over the other one's job.
        dispatchAssignmentId: jobFits ? jobId : null,
      },
      include: {
        employee: {
          select: { id: true, firstName: true, lastName: true },
        },
        backup: {
          select: { id: true, firstName: true, lastName: true },
        },
      },
    });
    return { data: this.mapAssignment(updated) };
  }

  async createSwap(dto: CreateOnCallSwapDto) {
    const assignment = await this.prisma.onCallAssignment.findUnique({
      where: { id: dto.assignmentId },
    });
    if (!assignment) throw new NotFoundException('Assignment not found');
    if (!assignment.employeeId) throw new BadRequestException('Nobody is on call that day. Assign a technician instead of asking for a swap');
    if (ymd(assignment.date) < yardTodayYmd()) throw new BadRequestException('That shift is over');
    if (dto.toEmployeeId === assignment.employeeId) throw new BadRequestException('That technician already has the shift');
    await this.canTake(this.prisma, dto.toEmployeeId, assignment.date);

    const created = await this.prisma.$transaction(async (tx) => {
      // Two requests at once: the second waits for the shift and then sees the first.
      await tx.$queryRaw`SELECT id FROM "OnCallAssignment" WHERE id = ${dto.assignmentId} FOR UPDATE`;
      if (await tx.onCallSwapRequest.count({ where: { assignmentId: dto.assignmentId, status: OnCallSwapStatus.PENDING } })) {
        throw new ConflictException('A swap request for this shift is already waiting');
      }
      const swap = await tx.onCallSwapRequest.create({
        data: {
          assignmentId: dto.assignmentId,
          fromEmployeeId: assignment.employeeId,
          toEmployeeId: dto.toEmployeeId,
          swapType: dto.swapType ?? OnCallSwapType.FULL_SHIFT,
          reason: dto.reason?.trim() || null,
          status: OnCallSwapStatus.PENDING,
        },
      });
      await tx.onCallAssignment.update({
        where: { id: dto.assignmentId },
        data: { status: OnCallStatus.PENDING_SWAP },
      });
      return swap;
    });

    return { data: created };
  }

  /** Refuses somebody who does not take on-call, or is off that day. */
  private async canTake(db: PrismaService | Prisma.TransactionClient, employeeId: string, date: Date) {
    const person = await db.employee.findFirst({ where: { ...ON_CALL_POOL, id: employeeId }, select: { firstName: true, lastName: true } });
    if (!person) throw new BadRequestException('That technician does not take on-call');
    const off = await db.timeOffRequest.count({
      where: { archivedAt: null, employeeId, status: TimeOffStatus.APPROVED, startDate: { lte: date }, endDate: { gte: date } },
    });
    if (off) throw new ConflictException(`${shortName(person.firstName, person.lastName)} has approved time off that day`);
  }

  /** Every request that waits, the first shift first, and the ten decided last. */
  async listSwaps() {
    const [pending, decided] = await Promise.all([
      this.prisma.onCallSwapRequest.findMany({
        where: { status: OnCallSwapStatus.PENDING },
        orderBy: [{ assignment: { date: 'asc' } }, { createdAt: 'asc' }, { id: 'asc' }],
        include: SWAP_FACTS,
      }),
      this.prisma.onCallSwapRequest.findMany({
        where: { status: { not: OnCallSwapStatus.PENDING }, decidedAt: { not: null } },
        orderBy: [{ decidedAt: 'desc' }, { id: 'asc' }],
        take: 10,
        include: SWAP_FACTS,
      }),
    ]);
    return { data: { pending: pending.map(swapView), decided: decided.map(swapView) } };
  }

  async decideSwap(id: string, decision: 'APPROVED' | 'REJECTED', note: string | undefined, user: AuthUser) {
    const by = await actorName(this.prisma, user);
    const saved = await this.prisma.$transaction(async (tx) => {
      const found = await tx.onCallSwapRequest.findUnique({ where: { id }, select: { assignmentId: true } });
      if (!found) throw new NotFoundException('Swap request not found');
      // Of two managers at once, the second waits here and is then told it is decided.
      await tx.$queryRaw`SELECT id FROM "OnCallAssignment" WHERE id = ${found.assignmentId} FOR UPDATE`;
      const swap = await tx.onCallSwapRequest.findUnique({ where: { id }, include: SWAP_FACTS });
      if (!swap) throw new NotFoundException('Swap request not found');
      if (swap.status !== OnCallSwapStatus.PENDING) {
        throw new ConflictException(`This request is already ${swap.status === OnCallSwapStatus.APPROVED ? 'approved' : 'declined'}`);
      }
      const shift = swap.assignment;
      if (decision === 'APPROVED') {
        if (ymd(shift.date) < yardTodayYmd()) throw new ConflictException('That shift is over. Decline the request to close it');
        if (!swap.toEmployeeId) throw new ConflictException('The request names nobody to take the shift. Decline it and ask again');
        if (!shift.employeeId || shift.employeeId !== swap.fromEmployeeId) {
          throw new ConflictException('Somebody else is on this shift since the request was made. Decline it and ask again');
        }
        await this.canTake(tx, swap.toEmployeeId, shift.date);
        const crew = afterSwap(shift, swap.toEmployeeId, swap.swapType);
        // The linked job stays only when it is a job of someone still on the shift, as when the shift is edited.
        const job = shift.dispatchAssignmentId
          ? await tx.dispatchAssignment.findUnique({ where: { id: shift.dispatchAssignmentId }, select: { employeeId: true } })
          : null;
        const jobFits = Boolean(job?.employeeId && [crew.employeeId, crew.backupId].includes(job.employeeId));
        await tx.onCallAssignment.update({
          where: { id: shift.id },
          data: { ...crew, status: OnCallStatus.CONFIRMED, ...(jobFits ? {} : { dispatchAssignmentId: null }) },
        });
      } else if (shift.status === OnCallStatus.PENDING_SWAP) {
        await tx.onCallAssignment.update({
          where: { id: shift.id },
          data: { status: shift.employeeId ? OnCallStatus.CONFIRMED : OnCallStatus.UNASSIGNED },
        });
      }
      return tx.onCallSwapRequest.update({
        where: { id },
        data: { status: decision, decidedByName: by, decidedAt: new Date(), decisionNote: note?.trim() || null },
        include: SWAP_FACTS,
      });
    });
    return { data: swapView(saved) };
  }

  /** The rotation for the wizard's choices and the saved On-Call Rules, and how many assignments it would replace. */
  private async plan(dto: GenerateOnCallDto) {
    const from = parseDate(dto.fromDate);
    const to = parseDate(dto.toDate);
    if (!from || !to || to < from) {
      throw new BadRequestException('Choose a From and To date (To on or after From)');
    }
    if ((to.getTime() - from.getTime()) / DAY_MS > 366) {
      throw new BadRequestException('Generate at most one year at a time');
    }
    if (dto.pattern === OnCallPattern.WEIGHTED_SENIORITY) {
      throw new BadRequestException('Weighted by seniority is not available');
    }
    const ids = [...new Set(dto.technicianIds ?? [])];
    const employees = await this.prisma.employee.findMany({
      where: { ...ON_CALL_POOL, id: { in: ids } },
      select: { id: true, firstName: true, lastName: true },
    });
    const byId = new Map(employees.map((e) => [e.id, e]));
    const techIds = ids.filter((id) => byId.has(id));
    if (!techIds.length) throw new BadRequestException('Select at least one technician');

    const coverage = dto.coverage ?? OnCallCoverage.BOTH;
    const days: string[] = [];
    for (let t = from.getTime(); t <= to.getTime(); t += DAY_MS) {
      const d = new Date(t);
      const weekend = d.getUTCDay() === 0 || d.getUTCDay() === 6;
      if (
        coverage === OnCallCoverage.BOTH ||
        (coverage === OnCallCoverage.WEEKENDS && weekend) ||
        (coverage === OnCallCoverage.WEEKNIGHTS && !weekend)
      ) {
        days.push(ymd(d));
      }
    }
    const first = new Date(`${ymd(from)}T00:00:00.000Z`);
    const last = new Date(`${ymd(to)}T00:00:00.000Z`);

    const [rules, timeOff, previous, existing] = await Promise.all([
      this.prisma.onCallRules.findUnique({ where: { id: 'default' } }),
      dto.respectTimeOff === false
        ? Promise.resolve([])
        : this.prisma.timeOffRequest.findMany({
            where: {
              archivedAt: null,
              employeeId: { in: techIds },
              status: { in: [TimeOffStatus.APPROVED, TimeOffStatus.PENDING] },
              startDate: { lte: last },
              endDate: { gte: first },
            },
            select: { employeeId: true, startDate: true, endDate: true },
          }),
      // Round robin carries on after whoever was last on call before this period.
      this.prisma.onCallAssignment.findFirst({
        where: { date: { lt: first }, employeeId: { in: techIds } },
        orderBy: { date: 'desc' },
        select: { employeeId: true },
      }),
      this.prisma.onCallAssignment.count({ where: { date: { gte: first, lte: last } } }),
    ]);
    const offDays = new Set(
      timeOff.flatMap((r) => {
        const out: string[] = [];
        for (let t = r.startDate.getTime(); t <= r.endDate.getTime(); t += DAY_MS) out.push(`${r.employeeId}|${ymd(new Date(t))}`);
        return out;
      }),
    );
    const maxConsecutive = dto.maxConsecutive ?? rules?.maxConsecutiveDays ?? null;
    const minGap = dto.minGap ?? rules?.minRestDays ?? 0;
    const requireBackup = rules?.requireBackup ?? false;
    const start =
      dto.pattern === OnCallPattern.MANUAL_ORDER || !previous?.employeeId
        ? 0
        : techIds.indexOf(previous.employeeId) + 1;
    const rows = planRotation(days, techIds, {
      start,
      maxConsecutive,
      minGap,
      requireBackup,
      off: (id, day) => offDays.has(`${id}|${day}`),
    });
    const name = (id: string | null) => {
      const e = id ? byId.get(id) : null;
      return e ? shortName(e.firstName, e.lastName) : null;
    };
    return { rows, name, existing, rules: { maxConsecutive, minGap, requireBackup }, from: first, to: last };
  }

  async previewGenerate(dto: GenerateOnCallDto) {
    const { rows, name, existing, rules } = await this.plan(dto);
    const ok = rows.filter((r) => r.employeeId).length;
    const conflicts = rows.length - ok;
    return {
      data: {
        assignments: rows.map((r) => ({
          date: r.date,
          dateLabel: new Date(`${r.date}T00:00:00.000Z`).toLocaleString('en-US', {
            month: 'short',
            day: '2-digit',
            timeZone: 'UTC',
          }),
          name: name(r.employeeId),
          backupName: name(r.backupId),
          status: r.employeeId ? ('OK' as const) : ('CONFLICT' as const),
        })),
        summary: {
          generated: ok,
          conflicts,
          existing,
          label: `${ok} assignments · ${conflicts} day${conflicts === 1 ? '' : 's'} nobody can take`,
        },
        rules,
      },
    };
  }

  async generate(dto: GenerateOnCallDto) {
    const { rows, existing, from, to } = await this.plan(dto);
    if (existing > 0 && !dto.replaceExisting) {
      throw new ConflictException(
        `${existing} assignment${existing === 1 ? '' : 's'} already in this period would be replaced. Confirm to replace them.`,
      );
    }
    await this.prisma.$transaction(async (tx) => {
      // Swap requests on the replaced days go with them (cascade).
      await tx.onCallAssignment.deleteMany({ where: { date: { gte: from, lte: to } } });
      await tx.onCallAssignment.createMany({
        data: rows.map((r) => ({
          date: new Date(`${r.date}T00:00:00.000Z`),
          employeeId: r.employeeId,
          backupId: r.backupId,
          status: r.employeeId ? OnCallStatus.CONFIRMED : OnCallStatus.UNASSIGNED,
          published: false,
        })),
      });
    });
    const created = rows.filter((r) => r.employeeId).length;
    return {
      data: {
        created,
        conflicts: rows.length - created,
        replaced: existing,
        pattern: dto.pattern ?? OnCallPattern.ROUND_ROBIN,
      },
    };
  }

  async publish(year?: number, month?: number) {
    const today = yardTodayYmd();
    const y = year ?? Number(today.slice(0, 4));
    const m = month ?? Number(today.slice(5, 7));
    const { start, end } = monthBounds(y, m);
    const result = await this.prisma.onCallAssignment.updateMany({
      where: {
        date: { gte: start, lte: end },
        // A day with only a backup goes out too: that person is on standby.
        OR: [{ status: { not: OnCallStatus.UNASSIGNED } }, { backupId: { not: null } }],
        published: false,
      },
      data: { published: true },
    });
    return { data: { published: result.count } };
  }

  async poolOptions() {
    const employees = await this.prisma.employee.findMany({
      where: ON_CALL_POOL,
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
      select: { id: true, firstName: true, lastName: true },
    });
    return {
      data: {
        technicians: employees.map((e) => ({
          id: e.id,
          name: shortName(e.firstName, e.lastName),
        })),
      },
    };
  }
}
