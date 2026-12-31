import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, RecurringSeriesStatus } from '@prisma/client';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { nextCode } from '../../common/services/next-code';
import { RecordEventsService } from '../../common/services/record-events.service';
import { paginate, parsePage } from '../../common/utils/pagination.util';
import { yardTodayYmd } from '../../common/utils/yard-time.util';
import { CUSTOMER_FACTS, customerNotes } from '../../crm/common/customer-check';
import { billedByJob } from '../../crm/common/job-billing';
import { withShownStatus } from '../../crm/work-orders/job-shown';
import { WorkOrdersService } from '../../crm/work-orders/work-orders.service';
import { truckKey } from '../../fleet/trucks/trucks.snapshot';
import { PrismaService } from '../../prisma/prisma.service';
import { daysBetween } from '../dispatch/job-date';
import { clockTime } from '../dispatch/job-hours';
import type {
  CreateRecurringSeriesDto,
  MakeNextWorkOrderDto,
  RecurringSeriesListQueryDto,
  UpdateRecurringSeriesDto,
} from './dto/recurring-series.dto';
import {
  dayWords,
  jobOn,
  nextPlannedDay,
  repeatWords,
} from './recurring-schedule';

const PERSON = { select: { id: true, firstName: true, lastName: true } };
const SERIES = {
  customer: { select: { ...CUSTOMER_FACTS, id: true, requiresPo: true } },
  location: { select: { id: true, name: true } },
  contact: { select: { id: true, fullName: true } },
  technicians: {
    select: { employeeId: true, truckName: true, employee: PERSON },
    orderBy: { employee: { lastName: 'asc' } },
  },
  workOrders: { select: { seriesDay: true } },
} satisfies Prisma.RecurringWorkOrderSeriesInclude;
type Series = Prisma.RecurringWorkOrderSeriesGetPayload<{
  include: typeof SERIES;
}>;
type Tx = Prisma.TransactionClient;

/** What can be done with a series, from which state, and how its history says it. */
const MOVES = {
  PAUSE: { from: ['ACTIVE'], to: 'PAUSED', action: 'SERIES_PAUSED' },
  RESUME: { from: ['PAUSED'], to: 'ACTIVE', action: 'SERIES_RESUMED' },
  END: { from: ['ACTIVE', 'PAUSED'], to: 'ENDED', action: 'SERIES_ENDED' },
} satisfies Record<
  string,
  {
    from: RecurringSeriesStatus[];
    to: RecurringSeriesStatus;
    action: string;
  }
>;

const dateOf = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);
const ymd = (date: Date | null) => date?.toISOString().slice(0, 10) ?? null;
const textOrNull = (text: string | null | undefined) => text?.trim() || null;
const fullName = (one: { firstName: string; lastName: string }) =>
  `${one.firstName} ${one.lastName}`.trim();

/** The next planned day, whatever the series' status; null when all its work orders are made. */
function nextDay(series: Series, today: string) {
  const start = ymd(series.nextOccurrence);
  const made = series.workOrders.flatMap((job) => ymd(job.seriesDay) ?? []);
  return (
    start &&
    nextPlannedDay(
      start,
      series.frequency,
      made,
      series.endsAfterOccurrences,
      today,
    )
  );
}

/** The fields as the history says them: names, not ids. */
const words = (series: Series) => ({
  site: series.location?.name ?? null,
  contact: series.contact?.fullName ?? null,
  jobType: series.jobType,
  title: series.title,
  scope: series.scope,
  poNumber: series.poNumber,
  startTime: series.startTime,
  endTime: series.endTime,
  jobDays: String(series.jobDays),
  repeats:
    series.nextOccurrence &&
    repeatWords(ymd(series.nextOccurrence)!, series.frequency),
  countedFrom: ymd(series.nextOccurrence),
  endsAfter: String(series.endsAfterOccurrences),
  crew:
    series.technicians
      .map(({ employee, truckName }) =>
        [fullName(employee), truckName].filter(Boolean).join(' in '),
      )
      .join(', ') || null,
});

/**
 * A job that repeats. The series is the plan: a manager makes the work order of the next planned day by hand, and
 * nothing is made by itself until the client says how far ahead (WO-10). Rules:
 *  - next is the first planned day from today on that has no work order; a day that passed without one is skipped;
 *  - a cancelled work order, and one moved to another day, keep their planned day: it is not made a second time;
 *  - a paused or ended series makes none; it is done after `endsAfterOccurrences` work orders, cancelled ones included.
 */
@Injectable()
export class RecurringSeriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workOrders: WorkOrdersService,
    private readonly events: RecordEventsService,
  ) {}

  private async find(db: Tx, id: string): Promise<Series> {
    const series = await db.recurringWorkOrderSeries.findFirst({
      where: { id, archivedAt: null },
      include: SERIES,
    });
    if (!series) {
      throw new NotFoundException({
        code: 'SERIES_NOT_FOUND',
        message: 'Recurring series not found',
      });
    }
    return series;
  }

  /** The series as it is now, and nobody else changes it or makes its next work order until this is saved. */
  private async lock(tx: Tx, id: string) {
    await tx.$queryRaw`SELECT id FROM "RecurringWorkOrderSeries" WHERE id = ${id} FOR UPDATE`;
    return this.find(tx, id);
  }

  private row(series: Series, today: string) {
    const start = ymd(series.nextOccurrence);
    const made = series.workOrders.length;
    return {
      id: series.id,
      code: series.code,
      status: series.status,
      customer: { id: series.customer.id, name: series.customer.name },
      site: series.location,
      jobType: series.jobType,
      frequency: series.frequency,
      repeats: start && repeatWords(start, series.frequency),
      startDate: start,
      /** Null when nothing is planned: paused, ended, or all made. */
      nextDay: series.status === 'ACTIVE' ? nextDay(series, today) : null,
      endsAfter: series.endsAfterOccurrences,
      made,
      crew: series.technicians.map(({ employee, truckName }) => ({
        id: employee.id,
        name: fullName(employee),
        truck: truckName,
      })),
    };
  }

  async list(query: RecurringSeriesListQueryDto) {
    const { page, pageSize, skip, take } = parsePage(
      query.page,
      query.pageSize ?? 25,
    );
    const q = query.q?.trim();
    const like = { contains: q, mode: 'insensitive' as const };
    const where: Prisma.RecurringWorkOrderSeriesWhereInput = {
      archivedAt: null,
      ...(q
        ? {
            OR: [
              { code: like },
              { jobType: like },
              { title: like },
              { customer: { name: like } },
              { location: { name: like } },
            ],
          }
        : {}),
    };
    // shortcut: the next day is worked out, so every series is read to sort by it; store it past a few thousand series.
    const all = await this.prisma.recurringWorkOrderSeries.findMany({
      where,
      include: SERIES,
      orderBy: { code: 'desc' },
    });
    const today = yardTodayYmd();
    const items = all
      .filter((one) => !query.status || one.status === query.status)
      .map((one) => this.row(one, today))
      .sort((a, b) => (a.nextDay ?? '9').localeCompare(b.nextDay ?? '9'));
    const count = (status: RecurringSeriesStatus) =>
      all.filter((one) => one.status === status).length;
    return {
      data: {
        ...paginate(
          items.slice(skip, skip + take),
          items.length,
          page,
          pageSize,
        ),
        /** For the same search, whatever the status. */
        counts: {
          ALL: all.length,
          ACTIVE: count('ACTIVE'),
          PAUSED: count('PAUSED'),
          ENDED: count('ENDED'),
        },
      },
    };
  }

  async getOne(id: string) {
    const series = await this.find(this.prisma, id);
    const jobs = await withShownStatus(
      this.prisma,
      await this.prisma.workOrder.findMany({
        where: { seriesId: id },
        orderBy: { seriesDay: 'desc' },
        select: {
          id: true,
          code: true,
          status: true,
          serviceDate: true,
          seriesDay: true,
          dispatchAssignments: {
            where: { status: { notIn: ['CANCELLED', 'REASSIGNED'] } },
            orderBy: { createdAt: 'asc' },
            select: { employee: PERSON },
          },
        },
      }),
    );
    const billed = await billedByJob(
      this.prisma,
      jobs.map((job) => job.id),
    );
    const { stop, warning } = customerNotes(series.customer);
    return {
      data: {
        ...this.row(series, yardTodayYmd()),
        customer: {
          id: series.customer.id,
          name: series.customer.name,
          requiresPo: series.customer.requiresPo,
          /** What needs a manager's reason before a work order is made, and what is only worth knowing. */
          stop,
          warning,
        },
        contact: series.contact && {
          id: series.contact.id,
          name: series.contact.fullName,
        },
        title: series.title,
        scope: series.scope,
        startTime: series.startTime,
        endTime: series.endTime,
        jobDays: series.jobDays,
        poNumber: series.poNumber,
        createdAt: series.createdAt.toISOString(),
        workOrders: jobs.map((job) => ({
          id: job.id,
          code: job.code,
          status: job.status,
          shownStatus: job.shownStatus,
          plannedDay: ymd(job.seriesDay),
          /** Its own day now: another one when it was moved. */
          day: ymd(job.serviceDate),
          crew: job.dispatchAssignments.flatMap(({ employee }) =>
            employee ? { id: employee.id, name: fullName(employee) } : [],
          ),
          billed: billed.get(job.id) ?? null,
        })),
      },
    };
  }

  /** The first work order and its series, in one transaction. The series takes over what the job was given. */
  async create(dto: CreateRecurringSeriesDto, user: AuthUser) {
    const { job } = dto;
    const start = job.serviceDate?.slice(0, 10);
    const jobType = job.category?.trim();
    if (!start || !jobType) {
      throw new BadRequestException({
        code: 'SERIES_JOB_INCOMPLETE',
        message: 'A job that repeats needs a first day and a job type.',
      });
    }
    const last = job.serviceEndDate?.slice(0, 10) ?? start;
    let seriesId = '';
    const { data } = await this.workOrders.create(job, user, async (tx, wo) => {
      const series = await tx.recurringWorkOrderSeries.create({
        data: {
          code: await nextCode(tx, 'recurringSeries'),
          customerId: job.customerId,
          jobType,
          frequency: dto.frequency,
          nextOccurrence: dateOf(start),
          endsAfterOccurrences: dto.endsAfterOccurrences,
          endsNever: false,
          locationId: job.locationId,
          contactId: job.contactId,
          title: textOrNull(job.title),
          scope: textOrNull(job.scope),
          startTime: clockTime(job.scheduledStart),
          endTime: clockTime(job.scheduledEnd),
          jobDays: daysBetween(start, last) + 1,
          technicians: {
            create: [...new Set(job.technicianIds)].map((employeeId) => ({
              employeeId,
              truckName: truckKey(
                job.trucks?.find((one) => one.technicianId === employeeId)
                  ?.truck,
              ),
            })),
          },
        },
      });
      seriesId = series.id;
      await this.tie(tx, series, wo, start, 'SERIES_STARTED', user);
    });
    return { data: { id: data.id, code: data.code, seriesId } };
  }

  /** The job knows its series and planned day; both histories say so. */
  private async tie(
    tx: Tx,
    series: { id: string; code: string },
    job: { id: string; code: string },
    day: string,
    action: 'SERIES_STARTED' | 'SERIES_JOB_MADE',
    user: AuthUser,
  ) {
    await tx.workOrder.update({
      where: { id: job.id },
      data: { seriesId: series.id, seriesDay: dateOf(day) },
    });
    await this.events.record(tx, {
      type: 'RECURRING_SERIES',
      id: series.id,
      action,
      new: { job: job.code, jobId: job.id, day },
      user,
    });
    await this.events.record(tx, {
      type: 'WORK_ORDER',
      id: job.id,
      action: 'IN_SERIES',
      new: { series: series.code, day },
      user,
    });
  }

  /** The series, when `day` is the next day it has no work order for; refused with 409 otherwise. */
  private planned(series: Series, day: string) {
    const { code, status, endsAfterOccurrences } = series;
    if (status !== 'ACTIVE') {
      throw new ConflictException({
        code: 'SERIES_NOT_ACTIVE',
        message:
          status === 'PAUSED'
            ? `${code} is paused, so it makes no work orders. Resume it first.`
            : `${code} has ended, so it makes no work orders.`,
      });
    }
    const next = nextDay(series, yardTodayYmd());
    if (!next) {
      throw new ConflictException({
        code: 'SERIES_DONE',
        message: `All ${endsAfterOccurrences} work orders of ${code} are made.`,
      });
    }
    if (next !== day) {
      throw new ConflictException({
        code: 'SERIES_DAY_TAKEN',
        message: `${code} was changed, or its work order was made, since you opened it. The next planned day is now ${dayWords(next)}.`,
      });
    }
    return series;
  }

  /** Makes the work order of the next planned day, with the same code and checks as any other work order. */
  async makeNext(id: string, dto: MakeNextWorkOrderDto, user: AuthUser) {
    const { day } = dto;
    const series = this.planned(await this.find(this.prisma, id), day);
    const going = series.technicians.filter(
      (one) => !dto.leaveOut?.includes(one.employeeId),
    );
    try {
      const { data } = await this.workOrders.create(
        {
          ...jobOn(day, series),
          customerId: series.customerId,
          locationId: series.locationId ?? undefined,
          contactId: series.contactId ?? undefined,
          category: series.jobType,
          title: series.title ?? undefined,
          scope: series.scope ?? undefined,
          poNumber: series.poNumber ?? undefined,
          status: 'OPEN',
          technicianIds: going.map((one) => one.employeeId),
          trucks: going.flatMap(({ employeeId, truckName }) =>
            truckName ? { technicianId: employeeId, truck: truckName } : [],
          ),
          overrideReason: dto.overrideReason,
        },
        user,
        async (tx, wo) => {
          // Of two people at once the second waits here, and then sees that the day has its work order.
          this.planned(await this.lock(tx, id), day);
          await this.tie(tx, series, wo, day, 'SERIES_JOB_MADE', user);
        },
      );
      return { data: { id: data.id, code: data.code, day } };
    } catch (err) {
      // Taken meanwhile? That says more than a check which the other person's work order set off.
      this.planned(await this.find(this.prisma, id), day);
      throw err;
    }
  }

  async update(id: string, dto: UpdateRecurringSeriesDto, user: AuthUser) {
    const was = await this.find(this.prisma, id);
    // Only asked where something changed: a contact may have left the customer since.
    await this.workOrders.checkOwnership(
      was.customerId,
      dto.locationId !== was.locationId ? dto.locationId : null,
      dto.contactId !== was.contactId ? dto.contactId : null,
    );
    const people = await this.workOrders.checkTechnicians(
      dto.crew?.map((one) => one.technicianId),
      was.nextOccurrence,
    );
    const trucks = await this.workOrders.checkTrucks(
      people,
      dto.crew?.flatMap(({ technicianId, truck }) =>
        truck ? { technicianId, truck } : [],
      ),
    );
    const text = (
      key: 'title' | 'scope' | 'poNumber' | 'startTime' | 'endTime',
    ) => (dto[key] === undefined ? {} : { [key]: textOrNull(dto[key]) });
    await this.prisma.$transaction(async (tx) => {
      const before = await this.lock(tx, id);
      const made = before.workOrders.length;
      if (before.status === 'ENDED') {
        throw new ConflictException({
          code: 'SERIES_ENDED',
          message: `${before.code} has ended, so it can't be changed.`,
        });
      }
      if (dto.endsAfterOccurrences && dto.endsAfterOccurrences < made) {
        throw new BadRequestException({
          code: 'SERIES_ENDS_BEFORE_MADE',
          message: `${made} work orders are made already, so the series can't end after fewer.`,
        });
      }
      if (dto.crew) {
        await tx.recurringSeriesTechnician.deleteMany({
          where: { seriesId: id },
        });
        await tx.recurringSeriesTechnician.createMany({
          data: people.map((employeeId) => ({
            seriesId: id,
            employeeId,
            truckName: trucks.get(employeeId) ?? null,
          })),
        });
      }
      const after = await tx.recurringWorkOrderSeries.update({
        where: { id },
        data: {
          jobType: dto.jobType?.trim(),
          frequency: dto.frequency,
          nextOccurrence: dto.startDate ? dateOf(dto.startDate) : undefined,
          endsAfterOccurrences: dto.endsAfterOccurrences,
          locationId: dto.locationId,
          contactId: dto.contactId,
          jobDays: dto.jobDays,
          ...text('title'),
          ...text('scope'),
          ...text('poNumber'),
          ...text('startTime'),
          ...text('endTime'),
        },
        include: SERIES,
      });
      if (
        after.jobDays === 1 &&
        after.startTime &&
        after.endTime &&
        after.endTime < after.startTime
      ) {
        throw new BadRequestException({
          code: 'END_BEFORE_START',
          message:
            'The end is before the start. For work past midnight, say that it runs 2 days.',
        });
      }
      const [old, now] = [words(before), words(after)];
      if (JSON.stringify(old) !== JSON.stringify(now)) {
        await this.events.record(tx, {
          type: 'RECURRING_SERIES',
          id,
          action: 'SERIES_EDITED',
          old,
          new: now,
          user,
        });
      }
    });
    return this.getOne(id);
  }

  /** Pauses, resumes or ends a series. The work orders it made stay as they are. */
  async move(
    id: string,
    move: keyof typeof MOVES,
    user: AuthUser,
    reason?: string,
  ) {
    if (move !== 'RESUME' && !reason?.trim()) {
      throw new BadRequestException({
        code: 'REASON_REQUIRED',
        message: `Write down why the series is ${move === 'PAUSE' ? 'paused' : 'ended'}.`,
      });
    }
    const { from, to, action } = MOVES[move];
    await this.prisma.$transaction(async (tx) => {
      const { code, status } = await this.lock(tx, id);
      if (!(from as RecurringSeriesStatus[]).includes(status)) {
        throw new ConflictException({
          code: 'INVALID_MOVE',
          message: `${code} is ${status.toLowerCase()} already.`,
        });
      }
      await tx.recurringWorkOrderSeries.update({
        where: { id },
        data: { status: to },
      });
      await this.events.record(tx, {
        type: 'RECURRING_SERIES',
        id,
        action,
        reason,
        user,
      });
    });
    return this.getOne(id);
  }
}
