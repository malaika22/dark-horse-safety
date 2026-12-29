import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  RecurringSeriesFrequency,
  RecurringSeriesStatus,
  type RecurringSeriesOccurrence,
  type RecurringWorkOrderSeries,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { parsePage } from '../../common/utils/pagination.util';
import { yardTodayYmd, yardYmd } from '../../common/utils/yard-time.util';
import { type AuthUser } from '../../common/decorators/current-user.decorator';
import { actorName } from '../../hr/payroll-review/cycle-checks';
import {
  CancelRecurringSeriesDto,
  CreateRecurringSeriesDto,
  RecurringSeriesListQueryDto,
  UpdateRecurringSeriesDto,
} from './dto/recurring-series.dto';
import { withShownStatus } from '../../crm/work-orders/job-shown';
import {
  dayRuleLabel,
  longDayLabel,
  nextOccurrenceYmd,
} from './recurring-schedule';

function hoursNum(n: Prisma.Decimal | number | null | undefined) {
  if (n == null) return null;
  const v = Number(n);
  return Number.isFinite(v) ? v : null;
}

/** Blank text clears the field (null), so the screen shows "—" instead of an empty row. */
const textOrNull = (v: string | null | undefined) => v?.trim() || null;

type SeriesWithCustomer = RecurringWorkOrderSeries & {
  customer: { id: string; name: string; code: string };
};

type LinkedWorkOrder = { id: string; code: string; status: string; shownStatus: string };

const CUSTOMER_SELECT = {
  select: { id: true, name: true, code: true },
} as const;

/**
 * Nothing in the app makes work orders from a series yet (whether it should is a client question), so a series
 * is a plan: `nextOccurrence` holds its first service day and the next day is worked out from it on every read.
 */
@Injectable()
export class RecurringSeriesService {
  constructor(private readonly prisma: PrismaService) {}

  private mapOccurrence(
    row: RecurringSeriesOccurrence,
    totalPlanned: number,
    linked?: LinkedWorkOrder,
  ) {
    const n = String(row.occurrenceNumber).padStart(2, '0');
    const total = String(totalPlanned).padStart(2, '0');
    return {
      id: row.id,
      occurrenceNumber: row.occurrenceNumber,
      occurrenceLabel: `${n} / ${total}`,
      workOrderId: linked ? row.workOrderId : null,
      workOrderCode: linked?.code ?? row.workOrderCode,
      serviceDate: row.serviceDate.toISOString(),
      serviceDateLabel: longDayLabel(yardYmd(row.serviceDate)),
      crewLabel: row.crewLabel,
      status: linked?.status ?? row.status,
      // The linked job's status as its own page words it; null for an occurrence with no job yet.
      shownStatus: linked?.shownStatus ?? null,
    };
  }

  private mapRow(row: SeriesWithCustomer, today = yardTodayYmd()) {
    const totalPlanned = row.endsAfterOccurrences;
    const isEnded = row.status === RecurringSeriesStatus.ENDED;
    const start = row.nextOccurrence ? yardYmd(row.nextOccurrence) : null;
    const next =
      isEnded || !start
        ? null
        : nextOccurrenceYmd(
            start,
            row.frequency,
            row.generatedCount,
            totalPlanned,
            today,
          );
    return {
      id: row.id,
      code: row.code,
      customerId: row.customerId,
      customerName: row.customer.name,
      jobType: row.jobType,
      frequency: row.frequency,
      startDate: start,
      startDateLabel: start ? longDayLabel(start) : null,
      nextOccurrence: next ? `${next}T00:00:00.000Z` : null,
      nextOccurrenceLabel: next ? longDayLabel(next) : null,
      nextOccurrenceLongLabel: next ? longDayLabel(next) : null,
      generatedCount: row.generatedCount,
      remainingCount: isEnded
        ? 0
        : Math.max(0, totalPlanned - row.generatedCount),
      status: row.status,
      dayRule: start ? dayRuleLabel(start, row.frequency) : null,
      endsAfterOccurrences: row.endsAfterOccurrences,
      crewTemplate: row.crewTemplate,
      estimatedDurationHours: hoursNum(row.estimatedDurationHours),
      requiredForms: row.requiredForms,
      requiredEquipment: row.requiredEquipment,
      notes: row.notes,
      totalPlanned,
      generatedOfLabel: `${row.generatedCount} OF ${totalPlanned} MADE`,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private async mapDetail(
    row: SeriesWithCustomer & { occurrences: RecurringSeriesOccurrence[] },
  ) {
    const base = this.mapRow(row);
    const ids = row.occurrences
      .map((o) => o.workOrderId)
      .filter((v): v is string => !!v);
    const linked = new Map(
      (ids.length
        ? await withShownStatus(
            this.prisma,
            await this.prisma.workOrder.findMany({
              where: { id: { in: ids }, archivedAt: null },
              select: { id: true, code: true, status: true },
            }),
          )
        : []
      ).map((w) => [w.id, w]),
    );
    const isEnded = base.status === RecurringSeriesStatus.ENDED;
    const remaining = base.remainingCount;
    return {
      ...base,
      isEnded,
      statusHeadline: isEnded ? 'ENDED' : null,
      settings: {
        frequency: row.frequency,
        dayRule: base.dayRule ?? '—',
        startLabel: base.startDateLabel ?? '—',
        generateLabel: 'NOT ACTIVE YET · WORK ORDERS ARE MADE BY HAND',
        endsLabel: `AFTER ${row.endsAfterOccurrences} OCCURRENCE${row.endsAfterOccurrences === 1 ? '' : 'S'}`,
        footerNote: isEnded
          ? 'Series ended. Work orders already made stay as they are.'
          : 'Changes apply to this series only. Work orders already made are not changed.',
        footerTone: isEnded ? ('muted' as const) : ('warning' as const),
      },
      template: {
        crewTemplate: row.crewTemplate || '—',
        estimatedDuration:
          row.estimatedDurationHours != null
            ? `${hoursNum(row.estimatedDurationHours)} HOURS PER OCCURRENCE`
            : '—',
        requiredForms: row.requiredForms || '—',
        requiredEquipment: row.requiredEquipment || '—',
      },
      cancelPreview: {
        question: 'End this series?',
        remainingHeadline: `${remaining} planned occurrence${remaining === 1 ? '' : 's'} will be dropped.`,
        intactNote:
          row.generatedCount === 1
            ? '1 work order already made stays as it is.'
            : `${row.generatedCount} work orders already made stay as they are.`,
        keepLabel: 'Keep Series',
        confirmLabel: 'End Series',
      },
      occurrences: row.occurrences
        .slice()
        .sort((a, b) => a.occurrenceNumber - b.occurrenceNumber)
        .map((o) =>
          this.mapOccurrence(
            o,
            base.totalPlanned,
            o.workOrderId ? linked.get(o.workOrderId) : undefined,
          ),
        ),
    };
  }

  private async nextCode() {
    const latest = await this.prisma.recurringWorkOrderSeries.findFirst({
      orderBy: { code: 'desc' },
      select: { code: true },
    });
    let seq = 1;
    if (latest?.code) {
      const n = Number(latest.code.replace(/\D/g, ''));
      if (Number.isFinite(n)) seq = n + 1;
    }
    return `SER-${String(seq).padStart(4, '0')}`;
  }

  private async findLive(id: string) {
    const row = await this.prisma.recurringWorkOrderSeries.findFirst({
      where: { id, archivedAt: null },
    });
    if (!row) {
      throw new NotFoundException({
        code: 'SERIES_NOT_FOUND',
        message: 'Recurring series not found',
      });
    }
    return row;
  }

  async list(query: RecurringSeriesListQueryDto) {
    const { page, pageSize, skip, take } = parsePage(
      query.page,
      query.pageSize ?? 25,
    );

    const filter: Prisma.RecurringWorkOrderSeriesWhereInput = {
      archivedAt: null,
    };
    const status = query.status?.trim().toUpperCase();
    if (status === 'ACTIVE' || status === 'ENDED') filter.status = status;
    const q = query.q?.trim();
    const where: Prisma.RecurringWorkOrderSeriesWhereInput = q
      ? {
          AND: [
            filter,
            {
              OR: [
                { code: { contains: q, mode: 'insensitive' } },
                { jobType: { contains: q, mode: 'insensitive' } },
                { customer: { name: { contains: q, mode: 'insensitive' } } },
              ],
            },
          ],
        }
      : filter;

    const [rows, total, activeCount, allCount] = await Promise.all([
      this.prisma.recurringWorkOrderSeries.findMany({
        where,
        include: { customer: CUSTOMER_SELECT },
        orderBy: [{ code: 'desc' }],
        skip,
        take,
      }),
      this.prisma.recurringWorkOrderSeries.count({ where }),
      this.prisma.recurringWorkOrderSeries.count({
        where: { archivedAt: null, status: RecurringSeriesStatus.ACTIVE },
      }),
      this.prisma.recurringWorkOrderSeries.count({
        where: { archivedAt: null },
      }),
    ]);

    const today = yardTodayYmd();
    return {
      data: {
        items: rows.map((r) => this.mapRow(r, today)),
        page,
        pageSize,
        total,
      },
      summary: {
        total: allCount,
        active: activeCount,
        label: `${allCount} SERIES · ${activeCount} ACTIVE`,
      },
    };
  }

  async getOne(id: string) {
    const row = await this.prisma.recurringWorkOrderSeries.findFirst({
      where: { id, archivedAt: null },
      include: {
        customer: CUSTOMER_SELECT,
        occurrences: { orderBy: { occurrenceNumber: 'asc' } },
      },
    });
    if (!row) {
      throw new NotFoundException({
        code: 'SERIES_NOT_FOUND',
        message: 'Recurring series not found',
      });
    }
    return { data: await this.mapDetail(row) };
  }

  async create(dto: CreateRecurringSeriesDto) {
    const customer = await this.prisma.customer.findFirst({
      where: { id: dto.customerId, archivedAt: null },
      select: { id: true },
    });
    if (!customer) {
      throw new NotFoundException({
        code: 'CUSTOMER_NOT_FOUND',
        message: 'Customer not found',
      });
    }

    const endsAfter =
      dto.endsAfterOccurrences ??
      (dto.remainingCount ?? 0) + (dto.generatedCount ?? 0);
    if (endsAfter < 1) {
      throw new BadRequestException({
        code: 'SERIES_ENDS_AFTER_REQUIRED',
        message: 'Say how many occurrences the series has',
      });
    }

    const firstWo = dto.firstWorkOrderId
      ? await this.prisma.workOrder.findFirst({
          where: { id: dto.firstWorkOrderId, archivedAt: null },
          select: {
            id: true,
            code: true,
            status: true,
            customerId: true,
            serviceDate: true,
          },
        })
      : null;
    if (dto.firstWorkOrderId && firstWo?.customerId !== dto.customerId) {
      throw new BadRequestException({
        code: 'SERIES_FIRST_WO_INVALID',
        message: "The first work order wasn't found for this customer",
      });
    }

    const start = new Date(`${dto.nextOccurrence}T00:00:00.000Z`);
    if (Number.isNaN(start.getTime())) {
      throw new BadRequestException({
        code: 'SERIES_START_INVALID',
        message: 'Start date is not a real day',
      });
    }
    const frequency = dto.frequency;
    const generated = firstWo ? 1 : 0;
    const code = await this.nextCode();
    const row = await this.prisma.recurringWorkOrderSeries.create({
      data: {
        code,
        customerId: dto.customerId,
        jobType: dto.jobType.trim().toUpperCase(),
        frequency,
        nextOccurrence: start,
        generatedCount: generated,
        remainingCount: endsAfter - generated,
        status: RecurringSeriesStatus.ACTIVE,
        dayRule: dayRuleLabel(dto.nextOccurrence, frequency),
        endsAfterOccurrences: endsAfter,
        endsNever: false,
        crewTemplate: textOrNull(dto.crewTemplate),
        estimatedDurationHours: dto.estimatedDurationHours ?? null,
        requiredForms: textOrNull(dto.requiredForms),
        requiredEquipment: textOrNull(dto.requiredEquipment),
        notes: textOrNull(dto.notes),
        ...(firstWo
          ? {
              occurrences: {
                create: {
                  occurrenceNumber: 1,
                  workOrderId: firstWo.id,
                  workOrderCode: firstWo.code,
                  serviceDate: firstWo.serviceDate ?? start,
                  crewLabel: '—',
                  status: firstWo.status,
                },
              },
            }
          : {}),
      },
      include: { customer: CUSTOMER_SELECT, occurrences: true },
    });
    return { data: await this.mapDetail(row) };
  }

  async update(id: string, dto: UpdateRecurringSeriesDto) {
    const existing = await this.findLive(id);
    if (existing.status === RecurringSeriesStatus.ENDED) {
      throw new BadRequestException({
        code: 'SERIES_ENDED',
        message: 'Ended series cannot be edited',
      });
    }
    if (
      dto.endsAfterOccurrences != null &&
      dto.endsAfterOccurrences < existing.generatedCount
    ) {
      throw new BadRequestException({
        code: 'SERIES_ENDS_BEFORE_MADE',
        message: `${existing.generatedCount} work orders are already made; the series can't end before that`,
      });
    }
    const frequency = dto.frequency as RecurringSeriesFrequency;

    const row = await this.prisma.recurringWorkOrderSeries.update({
      where: { id },
      data: {
        ...(dto.jobType != null
          ? { jobType: dto.jobType.trim().toUpperCase() }
          : {}),
        ...(dto.frequency != null
          ? {
              frequency,
              ...(existing.nextOccurrence
                ? {
                    dayRule: dayRuleLabel(
                      yardYmd(existing.nextOccurrence),
                      frequency,
                    ),
                  }
                : {}),
            }
          : {}),
        ...(dto.endsAfterOccurrences != null
          ? {
              endsAfterOccurrences: dto.endsAfterOccurrences,
              remainingCount:
                dto.endsAfterOccurrences - existing.generatedCount,
            }
          : {}),
        ...(dto.crewTemplate !== undefined
          ? { crewTemplate: textOrNull(dto.crewTemplate) }
          : {}),
        ...(dto.estimatedDurationHours !== undefined
          ? { estimatedDurationHours: dto.estimatedDurationHours }
          : {}),
        ...(dto.requiredForms !== undefined
          ? { requiredForms: textOrNull(dto.requiredForms) }
          : {}),
        ...(dto.requiredEquipment !== undefined
          ? { requiredEquipment: textOrNull(dto.requiredEquipment) }
          : {}),
        ...(dto.notes !== undefined ? { notes: textOrNull(dto.notes) } : {}),
      },
      include: {
        customer: CUSTOMER_SELECT,
        occurrences: { orderBy: { occurrenceNumber: 'asc' } },
      },
    });

    return {
      data: {
        ...(await this.mapDetail(row)),
        lastUpdate: {
          message: 'Series saved. Work orders already made are not changed.',
        },
      },
    };
  }

  async cancel(id: string, dto: CancelRecurringSeriesDto, actor: AuthUser) {
    const existing = await this.findLive(id);
    if (existing.status === RecurringSeriesStatus.ENDED) {
      throw new BadRequestException({
        code: 'SERIES_ALREADY_ENDED',
        message: 'This series is already ended',
      });
    }

    const remainingBefore = Math.max(
      0,
      existing.endsAfterOccurrences - existing.generatedCount,
    );
    const note = `[ENDED ${yardTodayYmd()} BY ${await actorName(this.prisma, actor)}] ${dto.reason.trim()}`;

    const row = await this.prisma.recurringWorkOrderSeries.update({
      where: { id },
      data: {
        status: RecurringSeriesStatus.ENDED,
        remainingCount: 0,
        notes: existing.notes ? `${existing.notes}\n${note}` : note,
      },
      include: {
        customer: CUSTOMER_SELECT,
        occurrences: { orderBy: { occurrenceNumber: 'asc' } },
      },
    });
    return {
      data: {
        ...(await this.mapDetail(row)),
        cancelResult: {
          remainingStopped: remainingBefore,
          generatedIntact: existing.generatedCount,
          message: `Series ended. ${remainingBefore} planned occurrence(s) dropped; ${existing.generatedCount} work order(s) already made stay as they are.`,
        },
      },
    };
  }

  /** Job types from the client's work orders (imported ones in jobType, app-made ones in category). */
  async options() {
    const [jobTypeRows, appJobTypeRows] = await Promise.all([
      this.prisma.workOrder.groupBy({
        by: ['jobType'],
        where: { archivedAt: null, jobType: { not: null } },
      }),
      this.prisma.workOrder.groupBy({
        by: ['category'],
        where: {
          archivedAt: null,
          submissionNumber: null,
          category: { not: null },
        },
      }),
    ]);
    const jobTypes = [
      ...new Set(
        [
          ...jobTypeRows.map((r) => r.jobType),
          ...appJobTypeRows.map((r) => r.category),
        ]
          .map((v) => v?.trim().toUpperCase())
          .filter((v): v is string => !!v),
      ),
    ].sort();
    return {
      data: {
        frequencies: [
          { value: 'WEEKLY', label: 'Weekly' },
          { value: 'FORTNIGHTLY', label: 'Every 2 weeks' },
          { value: 'MONTHLY', label: 'Monthly' },
          { value: 'QUARTERLY', label: 'Quarterly' },
          { value: 'ANNUALLY', label: 'Annually' },
        ],
        jobTypes: jobTypes.map((v) => ({ value: v, label: v })),
      },
    };
  }
}
