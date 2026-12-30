import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CrmRecordStatus,
  DispatchAssignmentStatus,
  DispatchConflictKind,
  DispatchJobType,
  Prisma,
  TimeOffStatus,
} from '@prisma/client';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { RecordEventsService } from '../../common/services/record-events.service';
import { paginate, parsePage } from '../../common/utils/pagination.util';
import {
  YARD_TZ,
  yardTodayYmd,
  yardYmd,
} from '../../common/utils/yard-time.util';
import { ACTIVE_STAFF, fieldStaffWhere, namedLike } from '../../hr/employees/staff';
import { actorName } from '../../hr/payroll-review/cycle-checks';
import { NOT_CLIENT } from '../../common/client-record';
import { dispatchRefusal } from '../../crm/work-orders/job-flow';
import { cardTrucks, noteTruck, type JobTruck } from '../../crm/work-orders/job-trucks';
import { chosenTrucks, truckKey } from '../../fleet/trucks/trucks.snapshot';
import { jobPosted, postedThread, settle } from '../../mobile/notices';
import { PrismaService } from '../../prisma/prisma.service';
import { appendNote, CARD_INCLUDE, changeAssignment, INACTIVE, movedTo, shortName, type AssignmentRow } from './assignment-change';
import { blocksOf, byOutcome, checkId, onTimeOff, personName, sentences, type Check } from './checks';
import { blockedBy, DispatchChecks, JOB_FACTS, type Asked } from './checks.service';
import { addDaysYmd, daysToMove, jobDays } from './job-date';
import { dateRefusal, JobDateService } from './job-date.service';
import { clockTime } from './job-hours';
import { answerStatus, declineOf, isUnanswered, postedNow, unanswered } from './response-window';
import {
  AssignDispatchJobDto,
  AssignmentTruckDto,
  CancelDispatchDto,
  DispatchChecksQueryDto,
  DispatchAcceptanceQueryDto,
  DispatchRangeQueryDto,
  OverrideDispatchDto,
  ReassignDispatchDto,
  RescheduleDispatchDto,
} from './dto/dispatch.dto';

/** A yard day ("YYYY-MM-DD", or an instant's yard day) as the UTC midnight that @db.Date columns compare with. */
export function parseDay(value?: string | null) {
  if (!value?.trim()) return null;
  const instant = new Date(value);
  const ymd =
    value.includes('T') && !Number.isNaN(instant.getTime())
      ? yardYmd(instant)
      : value.trim();
  const d = new Date(`${ymd}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd) || Number.isNaN(d.getTime())) {
    throw new BadRequestException(`Invalid date: ${value}`);
  }
  return d;
}

function dayKey(d: Date) {
  return d.toISOString().slice(0, 10);
}

function addDays(d: Date, n: number) {
  const x = new Date(d);
  x.setUTCDate(x.getUTCDate() + n);
  return x;
}

function startOfWeekMonday(d: Date) {
  return addDays(d, -((d.getUTCDay() + 6) % 7));
}

/** "Sep 14" for the yard day of a stored value. */
function fmtMd(d: Date) {
  return new Date(`${yardYmd(d)}T00:00:00.000Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

function fmtDayLabel(d: Date) {
  return d
    .toLocaleDateString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    })
    .toUpperCase();
}

/** "SEP 14 – SEP 20, 2026"; both years when the week crosses New Year. */
function fmtRangeLabel(from: Date, to: Date) {
  const [y1, y2] = [from.getUTCFullYear(), to.getUTCFullYear()];
  return (
    y1 === y2
      ? `${fmtMd(from)} – ${fmtMd(to)}, ${y2}`
      : `${fmtMd(from)}, ${y1} – ${fmtMd(to)}, ${y2}`
  ).toUpperCase();
}

/** Search and filters, ANDed onto a range where (search narrows the filters, never replaces them). */
export function filterWhere(query: {
  q?: string;
  crew?: string;
  customerId?: string;
}): Prisma.DispatchAssignmentWhereInput[] {
  const and: Prisma.DispatchAssignmentWhereInput[] = [];
  const crew = query.crew?.trim();
  const customerId = query.customerId?.trim();
  const q = query.q?.trim();
  if (crew)
    and.push({ employee: { crew: { equals: crew, mode: 'insensitive' } } });
  if (customerId) and.push({ workOrder: { customerId } });
  if (q) {
    const like = { contains: q, mode: 'insensitive' as const };
    and.push({
      OR: [
        { workOrder: { code: like } },
        { workOrder: { title: like } },
        { workOrder: { location: { name: like } } },
        { workOrder: { customer: { name: like } } },
        { employee: { OR: [{ firstName: like }, { lastName: like }] } },
      ],
    });
  }
  return and;
}

/** The statuses of a job that can still take people (job-flow: dispatchRefusal). */
const DISPATCHABLE: CrmRecordStatus[] = [CrmRecordStatus.DRAFT, CrmRecordStatus.PENDING, CrmRecordStatus.OPEN, CrmRecordStatus.IN_PROGRESS];

/** Statuses that mean "on this job". Once the job is finished or cancelled that is what its card says, not the last answer. */
const ON_JOB: DispatchAssignmentStatus[] = ['TO_DISPATCH', 'POSTED', 'ACCEPTED', 'NO_RESPONSE', 'CONFLICT'];
const JOB_OVER: CrmRecordStatus[] = [CrmRecordStatus.COMPLETE, CrmRecordStatus.ARCHIVED];

/** What a card says. Worked out from the job; the stored answer of the technician stays as it is. */
export function shownAssignment(status: DispatchAssignmentStatus, job: CrmRecordStatus) {
  if (!JOB_OVER.includes(job) || !ON_JOB.includes(status)) return status;
  return job === CrmRecordStatus.COMPLETE ? ('COMPLETED' as const) : DispatchAssignmentStatus.CANCELLED;
}

@Injectable()
export class DispatchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: RecordEventsService,
    private readonly checks: DispatchChecks,
    private readonly jobDate: JobDateService,
  ) {}

  /** Cards to show, each with the trucks the job page and the work order list show for that job. */
  private async cards(rows: AssignmentRow[]) {
    const trucksOf = await cardTrucks(this.prisma, rows);
    return rows.map((row) => this.mapCard(row, trucksOf(row)));
  }

  private mapCard(
    row: AssignmentRow,
    trucks: JobTruck[] = row.truckName ? [{ name: row.truckName, old: false }] : [],
  ) {
    const emp = row.employee;
    const wo = row.workOrder;
    const loc = wo.location;
    return {
      id: row.id,
      workOrderId: wo.id,
      workOrderCode: wo.code,
      workOrderStatus: wo.status,
      /** Why nobody can be assigned, moved or posted on this job (held, cancelled, finished, the client's); null when they can. */
      dispatchBlocked: dispatchRefusal(wo),
      // The client's job type (job_type); wo_type when the job has none.
      workOrderType: wo.jobType ?? wo.category ?? null,
      customerName: wo.customer.name,
      locationName: loc?.name ?? wo.title ?? '—',
      locationMeta: loc?.county ?? null,
      jobType: row.jobType,
      category: wo.category,
      scheduledDate: dayKey(row.scheduledDate),
      startTime: row.startTime,
      endTime: row.endTime,
      status: row.status,
      /** What to show: COMPLETED on a finished job, NO_RESPONSE once the time to answer has passed, else the status. */
      shownStatus: shownAssignment(answerStatus(row), wo.status),
      conflictKind: row.conflictKind,
      conflictLabel: row.conflictLabel,
      highPriority: wo.highPriority,
      declineReason: row.status === DispatchAssignmentStatus.DECLINED ? (declineOf(row.declineReason)?.text ?? null) : null,
      notes: row.notes,
      postedAt: row.postedAt?.toISOString() ?? null,
      /** Until when the technician has to answer; null when answered, or without a limit. */
      respondBy: row.status === DispatchAssignmentStatus.POSTED ? (row.respondBy?.toISOString() ?? null) : null,
      acceptedAt: row.acceptedAt?.toISOString() ?? null,
      responseMinutes: row.responseMinutes,
      employeeId: emp?.id ?? null,
      employeeName: emp ? shortName(emp.firstName, emp.lastName) : 'Unassigned',
      crew: emp?.crew ?? null,
      /** The truck given to this technician for this job. */
      truck: row.truckName,
      /** What to show: that truck, or the ones the job itself names (client and older jobs). */
      trucks,
      overrideReason: row.overrideReason,
      overriddenAt: row.overriddenAt?.toISOString() ?? null,
    };
  }

  /**
   * Refuses writes on cancelled/reassigned rows and on completed jobs (client history is read-only).
   * `assigning`: the write puts someone on the job or sends it to a phone, so a held or cancelled job refuses it too.
   * Taking someone off a held job stays possible.
   */
  private assertActive(
    row: { status: DispatchAssignmentStatus; workOrder: { code: string; status: CrmRecordStatus; recordKind: string | null } },
    assigning = false,
  ) {
    if (INACTIVE.includes(row.status)) {
      throw new ConflictException(
        `This assignment is already ${row.status.toLowerCase()}.`,
      );
    }
    if (row.workOrder.status === CrmRecordStatus.COMPLETE) {
      throw new ConflictException(
        'This job is complete. Its dispatch history is read-only.',
      );
    }
    const refusal = assigning ? dispatchRefusal(row.workOrder) : null;
    if (refusal) throw new ConflictException({ code: 'JOB_NOT_OPEN', message: refusal });
  }

  private async findRow(id: string) {
    const row = await this.prisma.dispatchAssignment.findUnique({
      where: { id },
      include: CARD_INCLUDE,
    });
    if (!row) throw new NotFoundException('Assignment not found');
    return row;
  }

  private resolveRange(query: DispatchRangeQueryDto) {
    const from =
      parseDay(query.from) ?? startOfWeekMonday(parseDay(yardTodayYmd())!);
    const to = parseDay(query.to) ?? addDays(from, 6);
    return { from, to };
  }

  /** Someone who works here, with the name the dialogs show. */
  private async findTech(id: string) {
    const person = await this.prisma.employee.findFirst({
      where: { id, archivedAt: null },
      select: { id: true, firstName: true, lastName: true },
    });
    if (!person) throw new NotFoundException('Technician not found');
    return { ...person, name: shortName(person.firstName, person.lastName) };
  }

  /** A saved assignment as the checks read it; `next` is what it is about to become. */
  private async askedOf(
    row: Pick<AssignmentRow, 'id' | 'workOrderId' | 'employeeId' | 'scheduledDate' | 'startTime' | 'endTime' | 'truckName'>,
    next: { employeeId?: string; date?: Date; truck?: string | null } = {},
  ): Promise<Asked> {
    const job = await this.prisma.workOrder.findUniqueOrThrow({ where: { id: row.workOrderId }, select: JOB_FACTS });
    return {
      job,
      assignmentId: row.id,
      employeeId: next.employeeId ?? row.employeeId,
      day: dayKey(next.date ?? row.scheduledDate),
      startTime: row.startTime,
      endTime: row.endTime,
      truck: next.truck === undefined ? row.truckName : next.truck,
    };
  }

  /** The history line of an override, and the columns that keep it on the assignment. */
  private async overrideData(blocks: Check[], reason: string | undefined, user: AuthUser) {
    return this.checks.overrideColumns(blocks, reason, blocks.length ? await actorName(this.prisma, user) : '');
  }

  private noteOverride(tx: Prisma.TransactionClient, user: AuthUser, saved: AssignmentRow, blocks: Check[], reason: string | undefined, was?: { dispatchStatus: string; conflict: string | null }) {
    const technician = saved.employee ? shortName(saved.employee.firstName, saved.employee.lastName) : null;
    return this.checks.noteOverride(tx, user, { ...saved, technician }, blocks, reason, was);
  }

  /** The checks for a choice made in a dialog, before anything is saved. */
  previewChecks(query: DispatchChecksQueryDto) {
    const { date, endDate, poRequired, ...asked } = query;
    const [day, last] = [parseDay(date), parseDay(endDate)];
    return this.checks.preview({ ...asked, endDate: last && dayKey(last), poRequired: poRequired && poRequired === 'true', day: day && dayKey(day) });
  }

  /** The checks of a whole job: its own once, and each technician's. None for a job that takes nobody (finished, held, the client's). */
  private async jobEligibility(workOrderId: string) {
    const wo = await this.prisma.workOrder.findUnique({
      where: { id: workOrderId },
      select: {
        ...JOB_FACTS,
        title: true,
        customer: { select: { name: true, requiresPo: true } },
        location: { select: { name: true } },
        dispatchAssignments: {
          where: { status: { notIn: [...INACTIVE, DispatchAssignmentStatus.DECLINED] }, employeeId: { not: null } },
          orderBy: [{ scheduledDate: 'asc' }, { id: 'asc' }],
          include: { employee: { select: { firstName: true, lastName: true } } },
        },
      },
    });
    if (!wo) throw new NotFoundException('Work order not found');

    const refusal = dispatchRefusal(wo);
    const rows = refusal ? [] : wo.dispatchAssignments;
    const [ofJob = [], ...ofRows] = refusal
      ? []
      : await this.checks.standing([
          { job: wo, day: null },
          ...rows.map((row) => ({ job: wo, assignmentId: row.id, employeeId: row.employeeId, day: dayKey(row.scheduledDate), startTime: row.startTime, endTime: row.endTime, truck: row.truckName })),
        ]);
    const technicians = rows.map((row, index) => {
      const checks = ofRows[index].filter((check) => check.about !== 'JOB');
      return {
        employeeId: row.employeeId!,
        name: shortName(row.employee!.firstName, row.employee!.lastName),
        assignmentId: row.id,
        assignmentStatus: answerStatus(row),
        scheduledDate: dayKey(row.scheduledDate),
        truck: row.truckName,
        blocked: blocksOf(checks).length > 0,
        checks,
      };
    });
    const issueCount = technicians.filter((person) => person.blocked).length;

    return {
      workOrderId: wo.id,
      workOrderCode: wo.code,
      workOrderStatus: wo.status,
      dispatchBlocked: refusal,
      customerName: wo.customer.name,
      locationName: wo.location?.name ?? wo.title ?? '—',
      blocked: issueCount > 0,
      issueCount,
      checks: ofJob.filter((check) => check.about === 'JOB'),
      technicians,
    };
  }

  async kpi(query: DispatchRangeQueryDto) {
    const { from, to } = this.resolveRange(query);
    const today = parseDay(yardTodayYmd())!;
    // A finished or cancelled job needs nothing any more, whatever the technician answered.
    const and = [...filterWhere(query), { workOrder: { status: { notIn: JOB_OVER } } }];

    const base: Prisma.DispatchAssignmentWhereInput = {
      scheduledDate: { gte: from, lte: to },
      status: { not: DispatchAssignmentStatus.CANCELLED },
      AND: and,
    };

    const [toDispatch, posted, accepted, needsReassign, noResponse, conflicts] =
      await Promise.all([
        this.prisma.dispatchAssignment.count({
          where: {
            status: DispatchAssignmentStatus.TO_DISPATCH,
            scheduledDate: { gte: today, lte: addDays(today, 6) },
            AND: and,
          },
        }),
        this.prisma.dispatchAssignment.count({
          where: { ...base, status: DispatchAssignmentStatus.POSTED, NOT: unanswered() },
        }),
        this.prisma.dispatchAssignment.count({
          where: { ...base, status: DispatchAssignmentStatus.ACCEPTED },
        }),
        this.prisma.dispatchAssignment.count({
          where: {
            ...base,
            OR: [{ status: { in: [DispatchAssignmentStatus.DECLINED, DispatchAssignmentStatus.NO_RESPONSE] } }, unanswered()],
          },
        }),
        this.prisma.dispatchAssignment.count({
          where: {
            ...base,
            ...unanswered(),
          },
        }),
        this.prisma.dispatchAssignment.count({
          where: {
            ...base,
            OR: [
              { status: DispatchAssignmentStatus.CONFLICT },
              { conflictKind: { not: DispatchConflictKind.NONE } },
            ],
          },
        }),
      ]);

    return {
      data: {
        toDispatch,
        toDispatchMeta: 'Next 7 days',
        postedToMobile: posted,
        postedMeta: 'Awaiting acceptance',
        accepted,
        acceptedMeta: 'Crews confirmed',
        needsReassign,
        needsReassignMeta: 'Declined · No response',
        noResponse,
        noResponseMeta: 'Not answered in time',
        conflicts,
        conflictsMeta: 'Cert · Asset · Overlap',
        rangeLabel: fmtRangeLabel(from, to),
        from: dayKey(from),
        to: dayKey(to),
      },
    };
  }

  async scheduleBoard(query: DispatchRangeQueryDto) {
    const { from, to } = this.resolveRange(query);
    const days: Date[] = [];
    for (let d = new Date(from); d <= to; d = addDays(d, 1))
      days.push(new Date(d));

    const and = filterWhere(query);
    const [q, crew] = [query.q?.trim(), query.crew?.trim()];
    const where: Prisma.DispatchAssignmentWhereInput = {
      scheduledDate: { gte: from, lte: to },
      status: { not: DispatchAssignmentStatus.CANCELLED },
      AND: and,
    };

    const [assignments, roster, timeOff] = await Promise.all([
      this.prisma.dispatchAssignment.findMany({
        where,
        orderBy: [
          { scheduledDate: 'asc' },
          { startTime: 'asc' },
          { id: 'asc' },
        ],
        include: CARD_INCLUDE,
      }),
      // Everybody who does field work, with or without a job that week. Under a filter only the people with matching
      // jobs, and whoever the search names: that is how somebody who is not in the list is found.
      and.length && (!q || query.customerId?.trim())
        ? Promise.resolve([])
        : this.prisma.employee.findMany({
            where: q ? { AND: [ACTIVE_STAFF, namedLike(q), crew ? { crew: { equals: crew, mode: 'insensitive' } } : {}] } : await fieldStaffWhere(this.prisma),
            orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }, { id: 'asc' }],
            select: { id: true, firstName: true, lastName: true, crew: true },
          }),
      this.prisma.timeOffRequest.findMany({
        where: {
          status: TimeOffStatus.APPROVED,
          startDate: { lte: to },
          endDate: { gte: from },
        },
        select: { employeeId: true, startDate: true, endDate: true },
      }),
    ]);

    const cards = await this.cards(assignments);
    const employees: Array<{
      id: string;
      firstName: string;
      lastName: string;
      crew: string | null;
    }> = [...roster];
    const techIds = new Set(employees.map((e) => e.id));
    for (const a of assignments) {
      if (a.employee && !techIds.has(a.employee.id)) {
        employees.push(a.employee);
        techIds.add(a.employee.id);
      }
    }
    employees.sort(
      (a, b) =>
        a.lastName.localeCompare(b.lastName) ||
        a.firstName.localeCompare(b.firstName),
    );

    const rows = employees.map((emp) => {
      const name = shortName(emp.firstName, emp.lastName);
      const cells = days.map((day) => {
        const key = dayKey(day);
        const dayCards = cards.filter(
          (c) => c.employeeId === emp.id && c.scheduledDate === key,
        );
        const onPto = timeOff.some(
          (t) => t.employeeId === emp.id && onTimeOff(t, key),
        );
        if (onPto && dayCards.length === 0) {
          return {
            date: key,
            cards: [
              {
                id: `pto-${emp.id}-${key}`,
                workOrderId: null,
                workOrderCode: null,
                workOrderStatus: null,
                workOrderType: null,
                customerName: null,
                locationName: 'PTO',
                locationMeta: null,
                jobType: null,
                category: null,
                scheduledDate: key,
                startTime: null,
                endTime: null,
                status: DispatchAssignmentStatus.PTO,
                shownStatus: DispatchAssignmentStatus.PTO,
                conflictKind: DispatchConflictKind.PTO,
                conflictLabel: 'Time Off',
                highPriority: false,
                declineReason: null,
                notes: null,
                postedAt: null,
                respondBy: null,
                acceptedAt: null,
                responseMinutes: null,
                employeeId: emp.id,
                employeeName: name,
                crew: emp.crew,
                truck: null,
                trucks: [],
                overrideReason: null,
                overriddenAt: null,
                isPto: true,
              },
            ],
          };
        }
        return { date: key, cards: dayCards };
      });
      return { employeeId: emp.id, employeeName: name, crew: emp.crew, cells };
    });

    return {
      data: {
        from: dayKey(from),
        to: dayKey(to),
        rangeLabel: fmtRangeLabel(from, to),
        days: days.map((d) => ({
          date: dayKey(d),
          label: fmtDayLabel(d),
          weekday: d
            .toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' })
            .toUpperCase(),
          dayNum: d.getUTCDate(),
        })),
        rows,
        unassigned: cards.filter((c) => !c.employeeId),
      },
    };
  }

  async acceptanceList(query: DispatchAcceptanceQueryDto) {
    const { page, pageSize, skip, take } = parsePage(
      query.page,
      query.pageSize ?? 25,
    );
    const where: Prisma.DispatchAssignmentWhereInput = {
      status: query.status ?? {
        notIn: [
          DispatchAssignmentStatus.CANCELLED,
          DispatchAssignmentStatus.TO_DISPATCH,
          DispatchAssignmentStatus.PTO,
        ],
      },
      AND: filterWhere(query),
    };
    // Not answered in time is worked out from the posted ones.
    if (query.status === DispatchAssignmentStatus.POSTED) where.NOT = unanswered();
    if (query.status === DispatchAssignmentStatus.NO_RESPONSE) {
      delete where.status;
      where.OR = [{ status: DispatchAssignmentStatus.NO_RESPONSE }, unanswered()];
    }
    if (query.from || query.to) {
      where.scheduledDate = {};
      if (query.from) where.scheduledDate.gte = parseDay(query.from)!;
      if (query.to) where.scheduledDate.lte = parseDay(query.to)!;
    }

    const [total, rows] = await Promise.all([
      this.prisma.dispatchAssignment.count({ where }),
      this.prisma.dispatchAssignment.findMany({
        where,
        skip,
        take,
        orderBy: [
          { scheduledDate: 'asc' },
          { postedAt: { sort: 'desc', nulls: 'last' } },
          { id: 'asc' },
        ],
        include: CARD_INCLUDE,
      }),
    ]);
    const cards = await this.cards(rows);

    return {
      data: paginate(
        rows.map((r, index) => {
          const card = cards[index];
          return {
            ...card,
            techLabel: card.employeeName,
            postedLabel: r.postedAt
              ? r.postedAt
                  .toLocaleString('en-US', {
                    month: 'short',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                    hour12: false,
                    timeZone: YARD_TZ,
                  })
                  .toUpperCase()
              : '—',
            responseLabel:
              r.responseMinutes != null ? `${r.responseMinutes} MIN` : '—',
            reasonLabel:
              r.conflictLabel ||
              card.declineReason ||
              (card.shownStatus === DispatchAssignmentStatus.NO_RESPONSE
                ? 'Timed out'
                : null),
          };
        }),
        total,
        page,
        pageSize,
      ),
    };
  }

  async getAssignment(id: string) {
    return { data: (await this.cards([await this.findRow(id)]))[0] };
  }

  async eligibility(workOrderId: string) {
    return { data: await this.jobEligibility(workOrderId) };
  }

  async assign(dto: AssignDispatchJobDto, user: AuthUser) {
    const truck = await this.pickTruck(dto.truck);
    const plan = await this.checkAssign(dto, truck);
    const created = await this.prisma.$transaction(async (tx) => {
      await this.checks.lockPeople(tx, [plan.asked], [plan.blocks]);
      return this.saveAssign(tx, dto, plan, user, { from: null, to: truck });
    });
    return { data: this.mapCard(created) };
  }

  /** The truck asked for: left out keeps the one it `has`, which stays allowed after it has left the fleet list. */
  private async pickTruck(
    asked: string | null | undefined,
    has: string | null = null,
  ) {
    if (asked === undefined || truckKey(asked) === has) return has;
    return (await chosenTrucks(this.prisma, [asked]))[0];
  }

  /** Sets, changes or takes off the truck of one assignment. Taking it off stays possible while the job is held. */
  async setTruck(id: string, dto: AssignmentTruckDto, user: AuthUser) {
    const row = await this.findRow(id);
    this.assertActive(row, Boolean(truckKey(dto.truck)));
    const truckName = await this.pickTruck(dto.truck, row.truckName);
    if (truckName === row.truckName) return { data: this.mapCard(row) };
    // Only the truck is new here, so only what is wrong with the truck counts.
    const [blocks] = truckName
      ? await this.checks.allow([await this.askedOf(row, { truck: truckName })], dto.overrideReason, (check) => check.about === 'TRUCK')
      : [[]];
    const override = blocks.length ? await this.overrideData(blocks, dto.overrideReason, user) : {};
    const updated = await this.prisma.$transaction(async (tx) => {
      const saved = await changeAssignment(tx, row, user, { truckName, ...override });
      await this.noteTruck(tx, user, saved, row.truckName);
      await this.noteOverride(tx, user, saved, blocks, dto.overrideReason);
      return saved;
    });
    return { data: this.mapCard(updated) };
  }

  private noteTruck(
    tx: Prisma.TransactionClient,
    user: AuthUser,
    row: AssignmentRow,
    from: string | null,
  ) {
    return noteTruck(this.events, tx, user, {
      workOrderId: row.workOrderId,
      assignmentId: row.id,
      technician: row.employee
        ? shortName(row.employee.firstName, row.employee.lastName)
        : null,
      from,
      to: row.truckName,
    });
  }

  /**
   * Everything that is decided before an assignment is saved. A block refuses it (409 DISPATCH_BLOCKED) unless a reason
   * to override is given. `replacing`: the assignment this one takes the place of.
   */
  private async checkAssign(dto: AssignDispatchJobDto, truck: string | null, replacing?: string) {
    const date = parseDay(dto.scheduledDate);
    if (!date) throw new BadRequestException('scheduledDate is required');

    const wo = await this.prisma.workOrder.findUnique({
      where: { id: dto.workOrderId },
      include: { customer: JOB_FACTS.customer, quote: JOB_FACTS.quote },
    });
    if (!wo || wo.archivedAt)
      throw new NotFoundException('Work order not found');
    if (wo.status === CrmRecordStatus.COMPLETE) {
      throw new ConflictException(
        'This job is complete. Its dispatch history is read-only.',
      );
    }
    const refusal = dispatchRefusal(wo, dto.postToMobile ? 'posted' : 'assigned');
    if (refusal) throw new ConflictException({ code: 'JOB_NOT_OPEN', message: refusal });
    const duplicate = await this.prisma.dispatchAssignment.count({
      where: {
        workOrderId: wo.id,
        employeeId: dto.employeeId,
        scheduledDate: date,
        status: { notIn: INACTIVE },
        ...(replacing ? { id: { not: replacing } } : {}),
      },
    });
    if (duplicate)
      throw new ConflictException(
        'This technician is already on this job that day.',
      );

    const tech = await this.findTech(dto.employeeId);
    // The job's own start and end are a date and a time; an assignment keeps the time.
    const startTime = dto.startTime?.trim() || clockTime(wo.scheduledStart);
    const endTime = dto.endTime?.trim() || clockTime(wo.scheduledEnd);
    const asked = { job: wo, employeeId: tech.id, day: dayKey(date), startTime, endTime, truck, assignmentId: replacing };
    const [blocks] = await this.checks.allow([asked], dto.overrideReason);
    return { date, wo, tech, startTime, endTime, asked, blocks };
  }

  private async saveAssign(
    tx: Prisma.TransactionClient,
    dto: AssignDispatchJobDto,
    { date, wo, startTime, endTime, blocks }: Awaited<ReturnType<DispatchService['checkAssign']>>,
    user: AuthUser,
    truck: { from: string | null; to: string | null },
  ) {
    const status = dto.postToMobile ? DispatchAssignmentStatus.POSTED : DispatchAssignmentStatus.TO_DISPATCH;
    const created = await tx.dispatchAssignment.create({
      data: {
        workOrderId: dto.workOrderId,
        employeeId: dto.employeeId,
        scheduledDate: date,
        startTime,
        endTime,
        jobType: dto.jobType ?? DispatchJobType.VISIT,
        status,
        notes: dto.notes?.trim() || null,
        truckName: truck.to,
        ...(status === DispatchAssignmentStatus.POSTED ? await postedNow(tx) : {}),
        ...(await this.overrideData(blocks, dto.overrideReason, user)),
      },
      include: CARD_INCLUDE,
    });
    await this.noteTruck(tx, user, created, truck.from);
    await this.noteOverride(tx, user, created, blocks, dto.overrideReason);

    if (!wo.crewAssignedAt) {
      await tx.workOrder.update({
        where: { id: wo.id },
        data: { crewAssignedAt: new Date() },
      });
    }
    if (status === DispatchAssignmentStatus.POSTED) {
      await jobPosted(tx, user.id, [created]);
      await this.notePosted(tx, user, [created]);
    }
    return created;
  }

  /** "Posted to the phone" in each job's history: once per job, with everybody it went to. */
  private async notePosted(tx: Prisma.TransactionClient, user: AuthUser, rows: Array<Pick<AssignmentRow, 'workOrderId' | 'scheduledDate'> & { employee: { firstName: string; lastName: string } | null }>) {
    for (const id of new Set(rows.map((row) => row.workOrderId))) {
      const mine = rows.filter((row) => row.workOrderId === id);
      const technician = mine.flatMap(({ employee }) => (employee ? [shortName(employee.firstName, employee.lastName)] : [])).join(', ');
      await this.events.record(tx, { type: 'WORK_ORDER', id, action: 'POSTED', new: { technician, day: dayKey(mine[0].scheduledDate) }, user });
    }
  }

  /**
   * Assigned jobs waiting to post on one yard day (the day only; never other dates), checked again in one read: what
   * passes, and what is left out with the reasons.
   */
  async postToMobilePreview(date?: string) {
    const day = parseDay(date) ?? parseDay(yardTodayYmd())!;
    const waiting = await this.prisma.dispatchAssignment.findMany({
      where: {
        // CONFLICT: rows from before a blocked person was refused.
        status: { in: [DispatchAssignmentStatus.TO_DISPATCH, DispatchAssignmentStatus.CONFLICT] },
        employeeId: { not: null },
        scheduledDate: day,
        // A cancelled or finished job, or one of the client's, has nothing to send.
        workOrder: { ...NOT_CLIENT.JOB, status: { in: [...DISPATCHABLE, CrmRecordStatus.ON_HOLD] } },
      },
      include: {
        employee: { select: { id: true, firstName: true, lastName: true } },
        workOrder: { select: JOB_FACTS },
      },
      orderBy: { id: 'asc' },
    });
    const checks = await this.checks.standing(
      waiting.map((row) => ({
        job: row.workOrder,
        assignmentId: row.id,
        employeeId: row.employeeId,
        day: dayKey(row.scheduledDate),
        startTime: row.startTime,
        endTime: row.endTime,
        truck: row.truckName,
      })),
    );
    const leftOut = waiting.flatMap((row, index) => {
      const refusal = dispatchRefusal(row.workOrder, 'posted');
      const blocks = blocksOf(checks[index]);
      const saved = row.status === DispatchAssignmentStatus.CONFLICT || row.conflictKind !== DispatchConflictKind.NONE;
      if (!refusal && !blocks.length && !saved) return [];
      return [
        {
          assignmentId: row.id,
          workOrderId: row.workOrderId,
          workOrderCode: row.workOrder.code,
          technician: personName(row.employee!.firstName, row.employee!.lastName),
          reasons: refusal
            ? [{ text: refusal, href: `/operations/work-orders/${row.workOrderId}` }]
            : blocks.length
              ? blocks.map(({ text, href }) => ({ text, href }))
              : [{ text: `Saved earlier with a conflict${row.conflictLabel ? `: ${row.conflictLabel}` : ''}. Reschedule or reassign it.`, href: null }],
          checks: refusal ? [] : checks[index],
        },
      ];
    });
    const out = new Set(leftOut.map((row) => row.assignmentId));
    const rows = waiting.filter((row) => !out.has(row.id));

    const techMap = new Map<
      string,
      { employeeId: string; name: string; assignmentIds: string[] }
    >();
    for (const row of rows) {
      if (!row.employeeId || !row.employee) continue;
      const existing = techMap.get(row.employeeId);
      if (existing) existing.assignmentIds.push(row.id);
      else
        techMap.set(row.employeeId, {
          employeeId: row.employeeId,
          name: shortName(row.employee.firstName, row.employee.lastName),
          assignmentIds: [row.id],
        });
    }

    const technicians = [...techMap.values()];
    const dateLabel = fmtMd(day).toUpperCase();
    return {
      data: {
        kind: 'post' as const,
        jobs: rows.length,
        technicianCount: technicians.length,
        dateLabel,
        scheduleDate: dayKey(day),
        summaryLine: `${rows.length} JOBS · ${technicians.length} TECHNICIANS · ${dateLabel}`,
        technicians,
        assignmentIds: rows.map((r) => r.id),
        leftOut,
      },
    };
  }

  /** Posts the day's assigned jobs: the mobile app lists POSTED jobs. No push or text message is sent. */
  async postToMobile(
    dto: { ids?: string[]; date?: string } | undefined,
    user: AuthUser,
  ) {
    const preview = (await this.postToMobilePreview(dto?.date)).data;
    const ids = dto?.ids?.length
      ? dto.ids.filter((id) => preview.assignmentIds.includes(id))
      : preview.assignmentIds;
    if (!ids.length) {
      // Asked for by name and left out: say why, in the job's own words.
      const asked = dto?.ids?.length
        ? await this.prisma.dispatchAssignment.findMany({ where: { id: { in: dto.ids } }, select: { workOrder: { select: { code: true, status: true, recordKind: true } } } })
        : [];
      const refusal = asked.map((row) => dispatchRefusal(row.workOrder, 'posted')).find(Boolean);
      if (refusal) throw new ConflictException({ code: 'JOB_NOT_OPEN', message: refusal });
      const blocked = preview.leftOut.filter((row) => !dto?.ids?.length || dto.ids.includes(row.assignmentId)).flatMap((row) => row.checks);
      if (blocksOf(blocked).length) throw blockedBy(blocked);
      throw new ConflictException(
        `No assigned jobs are waiting to post on ${preview.dateLabel}.`,
      );
    }

    const posted = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.dispatchAssignment.updateManyAndReturn({
        where: {
          id: { in: ids },
          status: DispatchAssignmentStatus.TO_DISPATCH,
          employeeId: { not: null },
        },
        data: { status: DispatchAssignmentStatus.POSTED, ...(await postedNow(tx)) },
        include: { workOrder: true, employee: { select: { firstName: true, lastName: true } } },
      });
      await jobPosted(tx, user.id, rows);
      await this.notePosted(tx, user, rows);
      return rows.length;
    });
    const technicians = preview.technicians
      .filter((t) => t.assignmentIds.some((id) => ids.includes(id)))
      .map((t) => ({ ...t, status: 'POSTED' as const }));

    return {
      data: {
        ok: true as const,
        outcome: 'success' as const,
        jobs: posted,
        technicianCount: technicians.length,
        deliveredCount: technicians.length,
        dateLabel: preview.dateLabel,
        title: `SCHEDULE POSTED — ${posted} JOBS TO ${technicians.length} TECHNICIANS`,
        message:
          'TECHNICIANS SEE THESE JOBS IN THE MOBILE APP JOB LIST. NO PUSH NOTIFICATION OR TEXT IS SENT.',
        banner: `${posted} JOBS POSTED · ${preview.dateLabel}`,
        summaryLine: preview.summaryLine,
        technicians,
        updated: posted,
        /** Of that day: what was not posted, and why. */
        leftOut: preview.leftOut,
      },
    };
  }

  /** Asks the same technician again after the time to answer has passed: a new notice and a new deadline. */
  async postAgain(id: string, user: AuthUser) {
    const row = await this.findRow(id);
    this.assertActive(row, true);
    if (!isUnanswered(row)) {
      throw new ConflictException({ code: 'INVALID_STATE', message: 'Only a job that was not answered in time can be posted again.' });
    }
    if (dayKey(row.scheduledDate) < yardTodayYmd()) {
      throw new ConflictException({ code: 'DAY_PASSED', message: 'The day of this job has passed. Reschedule it instead.' });
    }
    const asked = await this.askedOf(row);
    // What a manager let past when it was sent the first time does not have to be let past again.
    const [blocks] = await this.checks.allow([asked], row.overrideReason ?? undefined);
    const updated = await this.prisma.$transaction(async (tx) => {
      await this.checks.lockPeople(tx, [asked], [blocks]);
      // Not if it was answered, given away or posted again a moment ago.
      const { count } = await tx.dispatchAssignment.updateMany({
        where: { id, status: DispatchAssignmentStatus.POSTED, employeeId: row.employeeId, scheduledDate: row.scheduledDate, respondBy: row.respondBy },
        data: await postedNow(tx),
      });
      if (!count) throw new ConflictException('This assignment was just changed by someone else. Open it again.');
      await settle(tx, [row.employeeId], [postedThread(id)]);
      await jobPosted(tx, user.id, [row]);
      await this.notePosted(tx, user, [row]);
      return tx.dispatchAssignment.findUniqueOrThrow({ where: { id }, include: CARD_INCLUDE });
    });
    return { data: this.mapCard(updated) };
  }

  notifyTechs() {
    throw new ConflictException(
      "Push and text notifications aren't connected yet. Techs see posted jobs in the mobile app.",
    );
  }

  async reschedule(id: string, dto: RescheduleDispatchDto, user: AuthUser) {
    const row = await this.findRow(id);
    this.assertActive(row, true);

    const nextEmpId = dto.employeeId ?? row.employeeId;
    const nextDate = parseDay(dto.scheduledDate) ?? row.scheduledDate;
    if (!nextEmpId) throw new BadRequestException('Technician is required');

    const tech = await this.findTech(nextEmpId);
    const to = dayKey(nextDate);
    const job = await this.jobDates(row, to);
    // Left out, or nothing to move the job by: only this card moves.
    const plan = dto.moveJob && job?.days ? await this.jobDate.plan(row.workOrderId, job.days, { id, day: to, employeeId: nextEmpId }) : null;
    const asked = plan?.asked ?? [await this.askedOf(row, { employeeId: nextEmpId, date: nextDate })];

    // Without force this only previews; the move is written only on the confirmed call.
    if (!dto.force) {
      return {
        data: {
          preview: true,
          jobLabel: `${row.workOrder.location?.name ?? row.workOrder.title ?? 'Job'} · ${row.workOrder.code}`,
          fromLabel: `${row.employee ? shortName(row.employee.firstName, row.employee.lastName) : 'Unassigned'} · ${fmtDayLabel(row.scheduledDate)}`,
          toLabel: `${tech.name} · ${fmtDayLabel(nextDate)}`,
          job,
          checks: byOutcome([...new Map((await this.checks.check(asked)).flat().map((check) => [checkId(check), check])).values()]),
        },
      };
    }
    const reason = dto.reason?.trim();
    if (!reason) throw new BadRequestException('Reason is required');

    const blocks = await this.checks.allow(asked, dto.overrideReason);
    const actor = await actorName(this.prisma, user);
    if (plan) {
      const saved = await this.prisma.$transaction((tx) => this.jobDate.save(tx, plan, blocks, { user, actor, reason, overrideReason: dto.overrideReason }));
      return { data: { preview: false, assignment: this.mapCard(saved.find((one) => one.id === id)!), movedJob: { ...plan.after, cards: saved.length } } };
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      await this.checks.lockPeople(tx, asked, blocks);
      const saved = await changeAssignment(tx, row, user, {
        ...movedTo(row, nextDate, actor, reason),
        employeeId: nextEmpId,
        ...this.checks.overrideColumns(blocks[0], dto.overrideReason, actor),
      });
      await this.noteOverride(tx, user, saved, blocks[0], dto.overrideReason);
      return saved;
    });

    return { data: { preview: false, assignment: this.mapCard(updated), movedJob: null } };
  }

  /** For the question of the Reschedule dialog: does the job's own date move with this card? Null when the card stays on its day, or the job has no date. */
  private async jobDates(row: AssignmentRow, to: string) {
    const from = dayKey(row.scheduledDate);
    const dates = from === to ? null : jobDays(row.workOrder);
    if (!dates) return null;
    const rows = await this.prisma.dispatchAssignment.findMany({
      where: { workOrderId: row.workOrderId, id: { not: row.id }, employeeId: { not: null }, status: { notIn: [...INACTIVE, DispatchAssignmentStatus.DECLINED] } },
      orderBy: [{ scheduledDate: 'asc' }, { id: 'asc' }],
      select: { employeeId: true, scheduledDate: true, employee: { select: { firstName: true, lastName: true } } },
    });
    const days = daysToMove(dates, from, to);
    const why = dateRefusal(row.workOrder);
    // Inside the job's days nothing disagrees, so there is nothing to ask.
    const ask = !why && (to < dates.start || to > dates.end);
    const alone = rows.every((one) => one.employeeId === row.employeeId);
    return {
      ...dates,
      days,
      next: { start: addDaysYmd(dates.start, days), end: addDaysYmd(dates.end, days) },
      ask,
      /** Why the job keeps its date (work has started). */
      why,
      suggested: ask && alone && dates.start === dates.end ? ('JOB' as const) : null,
      others: rows.map((one) => ({ name: shortName(one.employee!.firstName, one.employee!.lastName), date: dayKey(one.scheduledDate), next: addDaysYmd(dayKey(one.scheduledDate), days) })),
    };
  }

  /** The people of a dialog's list: those who do field work, or everybody who works here whose name is searched. `total` says when the list is cut. */
  private async people(q?: string, not?: string | null) {
    const where: Prisma.EmployeeWhereInput = {
      AND: [q?.trim() ? { AND: [ACTIVE_STAFF, namedLike(q)] } : await fieldStaffWhere(this.prisma), not ? { id: { not } } : {}],
    };
    const [total, rows] = await Promise.all([
      this.prisma.employee.count({ where }),
      this.prisma.employee.findMany({
        where,
        orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }, { id: 'asc' }],
        take: 100,
        select: { id: true, firstName: true, lastName: true, crew: true, assignedTruck: true },
      }),
    ]);
    return { total, rows };
  }

  /** For the technician field of the dialogs. */
  async technicians(q?: string) {
    const { total, rows } = await this.people(q);
    return { data: { total, items: rows.map((row) => ({ value: row.id, label: shortName(row.firstName, row.lastName), crew: row.crew })) } };
  }

  async reassignCandidates(id: string, q?: string) {
    const row = await this.findRow(id);
    const { total, rows: techs } = await this.people(q, row.employeeId);
    // Everybody in one read. The truck is picked in the dialog, so only what is about the person counts here.
    const asked = await this.askedOf(row, { truck: null });
    const found = await this.checks.check(techs.map((tech) => ({ ...asked, employeeId: tech.id })));
    const candidates = techs.map((tech, index) => {
      const checks = found[index].filter((check) => check.about === 'PERSON');
      const blocks = blocksOf(checks);
      return {
        employeeId: tech.id,
        name: shortName(tech.firstName, tech.lastName),
        truck: tech.assignedTruck || null,
        eligible: !blocks.length,
        // What stops them, else their other jobs around that day.
        detail: sentences(blocks.length ? blocks : checks.filter((check) => check.key === 'OTHER_JOB')),
        checks,
      };
    });

    const eligible = candidates.filter((c) => c.eligible);
    const originally = row.employee
      ? shortName(row.employee.firstName, row.employee.lastName)
      : '—';
    const dateLabel = fmtDayLabel(row.scheduledDate);
    const jobType = (row.jobType || 'VISIT').replace(/_/g, ' ').toUpperCase();
    const customer = row.workOrder.customer.name.toUpperCase();
    const location = (row.workOrder.location?.name ?? '—').toUpperCase();

    return {
      data: {
        assignmentId: row.id,
        workOrderId: row.workOrderId,
        workOrderCode: row.workOrder.code,
        customerName: customer,
        locationName: location,
        scheduledDate: dayKey(row.scheduledDate),
        dateLabel,
        jobTypeLabel: jobType,
        summaryLine: `${row.workOrder.code} · ${customer} · ${location}`,
        scheduleLine: `${dateLabel} · ${jobType}`,
        truck: row.truckName,
        originally,
        currentBanner: `CURRENTLY: ${originally.toUpperCase()} · ${answerStatus(row).replace(/_/g, ' ')}`,
        declineReason:
          row.status === 'DECLINED'
            ? (declineOf(row.declineReason)?.text ?? 'No reason given').toUpperCase()
            : null,
        eligibleCount: eligible.length,
        blockedCount: candidates.length - eligible.length,
        /** More than the list holds: searching finds the others. */
        total,
        candidates,
      },
    };
  }

  async reassign(id: string, dto: ReassignDispatchDto, user: AuthUser) {
    const row = await this.findRow(id);
    this.assertActive(row, true);

    const originalName = row.employee
      ? shortName(row.employee.firstName, row.employee.lastName)
      : '—';
    const posted = dto.notifyTechnician !== false;
    const next: AssignDispatchJobDto = {
      workOrderId: row.workOrderId,
      employeeId: dto.employeeId,
      scheduledDate: dayKey(row.scheduledDate),
      jobType: row.jobType,
      startTime: row.startTime ?? undefined,
      endTime: row.endTime ?? undefined,
      notes: dto.note?.trim() || undefined,
      postToMobile: posted,
      overrideReason: dto.overrideReason,
    };
    const truck = await this.pickTruck(dto.truck, row.truckName);
    const plan = await this.checkAssign(next, truck, id);
    const newName = plan.tech.name;
    const checked = plan.blocks.length ? 'OVERRIDE RECORDED' : 'CHECKS PASSED';
    // One leaves and the other comes, both or neither.
    await this.prisma.$transaction(async (tx) => {
      await this.checks.lockPeople(tx, [plan.asked], [plan.blocks]);
      await changeAssignment(tx, row, user, {
        status: DispatchAssignmentStatus.REASSIGNED,
        reassignedAt: new Date(),
      });
      const taken = await this.saveAssign(tx, next, plan, user, {
        from: row.truckName,
        to: truck,
      });
      await tx.dispatchAssignment.update({ where: { id: row.id }, data: { replacedById: taken.id } });
    });

    return {
      data: {
        ok: true as const,
        workOrderId: row.workOrderId,
        workOrderCode: row.workOrder.code,
        newTechnicianName: newName.toUpperCase(),
        oldTechnicianName: originalName.toUpperCase(),
        message: `${newName.toUpperCase()} ASSIGNED TO ${row.workOrder.code}. ${originalName.toUpperCase()} REMOVED.`,
        banner: posted
          ? `${checked} · POSTED TO THE NEW TECHNICIAN IN THE MOBILE APP`
          : `${checked} · NOT POSTED YET`,
        notifiedNew: posted,
      },
    };
  }

  async leaveUnassigned(id: string, user: AuthUser) {
    const row = await this.findRow(id);
    this.assertActive(row);
    const updated = await this.prisma.$transaction((tx) =>
      changeAssignment(tx, row, user, {
        employeeId: null,
        status: DispatchAssignmentStatus.TO_DISPATCH,
        declineReason: null,
        conflictKind: DispatchConflictKind.NONE,
        conflictLabel: null,
      }),
    );
    return { data: this.mapCard(updated) };
  }

  async override(id: string, dto: OverrideDispatchDto, user: AuthUser) {
    const reason = dto.reason?.trim();
    if (!reason) throw new BadRequestException('Reason is required');
    const row = await this.findRow(id);
    this.assertActive(row, true);

    // Waiting jobs are posted; posted or accepted jobs keep their status (the override is only recorded).
    const posts =
      row.status === DispatchAssignmentStatus.TO_DISPATCH ||
      row.status === DispatchAssignmentStatus.CONFLICT;
    if (
      !posts &&
      row.status !== DispatchAssignmentStatus.POSTED &&
      row.status !== DispatchAssignmentStatus.ACCEPTED
    ) {
      throw new ConflictException(
        `A ${row.status.replace(/_/g, ' ').toLowerCase()} job can't be overridden. Reassign it instead.`,
      );
    }

    const overrideByName = await actorName(this.prisma, user);
    // What stops it now goes into the history with the reason, so posting and releasing don't ask again.
    const asked = await this.askedOf(row);
    const [blocks] = await this.checks.allow([asked], reason);
    const updated = await this.prisma.$transaction(async (tx) => {
      await this.checks.lockPeople(tx, [asked], [blocks]);
      const saved = await changeAssignment(tx, row, user, {
        conflictKind: DispatchConflictKind.NONE,
        conflictLabel: null,
        overrideReason: reason,
        overrideByName,
        overriddenAt: new Date(),
        ...(posts
          ? { status: DispatchAssignmentStatus.POSTED }
          : {}),
      });
      await this.noteOverride(tx, user, saved, blocks, reason, { dispatchStatus: row.status, conflict: sentences(blocks) || row.conflictLabel });
      return saved;
    });

    return {
      data: {
        assignment: this.mapCard(updated),
        posted: posts,
        message: `Override recorded for ${row.employee ? shortName(row.employee.firstName, row.employee.lastName) : 'assignment'}`,
      },
    };
  }

  async cancel(id: string, dto: CancelDispatchDto, user: AuthUser) {
    const reason = dto.reason?.trim();
    if (!reason) throw new BadRequestException('Reason is required');
    const row = await this.findRow(id);
    this.assertActive(row);
    const actor = await actorName(this.prisma, user);
    const updated = await this.prisma.$transaction((tx) =>
      changeAssignment(tx, row, user, {
        status: DispatchAssignmentStatus.CANCELLED,
        notes: appendNote(row.notes, 'CANCELLED', actor, reason),
      }),
    );
    return { data: this.mapCard(updated) };
  }

  /** The lists of the dialogs. `jobId`: a job that has to be among them, whatever is searched; left out when it takes nobody. */
  async options(woQ?: string, jobId?: string) {
    const like = woQ?.trim()
      ? { contains: woQ.trim(), mode: 'insensitive' as const }
      : null;
    const open = { archivedAt: null, ...NOT_CLIENT.JOB, status: { in: DISPATCHABLE } } satisfies Prisma.WorkOrderWhereInput;
    const select = {
      id: true,
      code: true,
      serviceDate: true,
      serviceEndDate: true,
      customer: { select: { name: true } },
      location: { select: { name: true } },
    } satisfies Prisma.WorkOrderSelect;
    const [technicians, found, asked, crews, customers] = await Promise.all([
      this.technicians(),
      // Jobs still to be worked only: nobody is put on a held, cancelled, finished or client job.
      this.prisma.workOrder.findMany({
        where: {
          ...open,
          ...(like
            ? {
                OR: [
                  { code: like },
                  { customer: { name: like } },
                  { location: { name: like } },
                ],
              }
            : {}),
        },
        orderBy: [
          { serviceDate: { sort: 'desc', nulls: 'last' } },
          { code: 'desc' },
        ],
        take: 50,
        select,
      }),
      jobId ? this.prisma.workOrder.findFirst({ where: { ...open, id: jobId }, select }) : null,
      this.prisma.employee.findMany({
        where: { ...ACTIVE_STAFF, crew: { not: null } },
        distinct: ['crew'],
        select: { crew: true },
      }),
      // Every customer that has dispatch rows, so the filter never hides a job on the board.
      this.prisma.customer.findMany({
        where: {
          workOrders: {
            some: {
              dispatchAssignments: {
                some: { status: { not: DispatchAssignmentStatus.CANCELLED } },
              },
            },
          },
        },
        orderBy: { name: 'asc' },
        select: { id: true, name: true },
      }),
    ]);
    const workOrders = asked && !found.some((job) => job.id === asked.id) ? [asked, ...found] : found;

    return {
      data: {
        technicians: technicians.data.items,
        workOrders: workOrders.map((w) => ({
          value: w.id,
          label: `${w.code} · ${w.customer.name}${w.location?.name ? ` · ${w.location.name}` : ''}`,
          serviceDate: w.serviceDate ? yardYmd(w.serviceDate) : null,
          /** The last day of a job that runs over several. */
          serviceEndDate: w.serviceEndDate ? yardYmd(w.serviceEndDate) : null,
        })),
        crews: crews
          .map((c) => c.crew)
          .filter((v): v is string => Boolean(v))
          .map((v) => ({ value: v, label: v.toUpperCase() })),
        customers: customers.map((c) => ({
          value: c.id,
          label: c.name.toUpperCase(),
        })),
      },
    };
  }
}
