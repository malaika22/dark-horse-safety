import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CloseoutStatus,
  CrmRecordStatus,
  DispatchAssignmentStatus,
  Prisma,
  SalesActivityType,
  SalesTicketStatus,
} from '@prisma/client';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { CodeGeneratorService } from '../../common/services/code-generator.service';
import { RecordEventsService } from '../../common/services/record-events.service';
import {
  containsCi,
  orderByFrom,
  paginate,
  parsePage,
} from '../../common/utils/pagination.util';
import { parseCrmRecordStatus } from '../../common/utils/crm-status.util';
import { linkedWorkOrderPhotos, notSignature } from '../../common/r2-media';
import { PrismaService } from '../../prisma/prisma.service';
import { billedByJob, invoicedTotals } from '../common/job-billing';
import { isJobLabel, jobLabels } from '../common/job-label';
import { openWorkOrderWhere, REAL_WORK_ORDER } from '../common/open-jobs.util';
import { accountOwnerWhere } from '../common/rep.util';
import { cycleWorkOrderGaps, opsPayCycle } from '../../operations/common/cycle-work-orders';
import { pickTicketPo } from '../../operations/common/ticket-hours';
import { poTotal } from '../../operations/common/po-total';
import { MailService } from '../../auth/mail.service';
import { yardDayRangeWhere, yardDayStart, yardTodayYmd } from '../../common/utils/yard-time.util';
import { auditPay, revealedAmount } from '../../hr/payroll-review/cycle-checks';
import { currentStaffWhere } from '../../hr/employees/staff';
import type { ConvertQuoteToWorkOrderDto } from '../quotes/dto/quote.dto';
import { recordFormId, type RecordKind } from '../../forms/form-records';
import { assetForms, calibrationForms, jobCharges, openItems, uniqueForms, type FiledForm } from './work-order-detail';
import {
  AttachPurchaseOrderDto,
  CancelWorkOrderDto,
  CreateWorkOrderDto,
  ExportJobPacketDto,
  HoldCancelWorkOrderDto,
  RequestDocumentDto,
  RequestPurchaseOrderDto,
  UpdateWorkOrderDto,
  WorkOrderListQueryDto,
} from './dto/work-order.dto';

const SORT_MAP: Record<string, string> = {
  code: 'code',
  title: 'title',
  status: 'status',
  serviceDate: 'serviceDate',
  createdAt: 'createdAt',
};

/** Quote statuses allowed to convert (approved / accepted path). */
const CONVERTIBLE_QUOTE_STATUSES: CrmRecordStatus[] = [
  CrmRecordStatus.WON,
  CrmRecordStatus.SENT,
  CrmRecordStatus.OPEN,
  CrmRecordStatus.SUBMITTED,
  CrmRecordStatus.PENDING,
];

export type ConvertEligibilityCheck = {
  key: 'msa' | 'customer' | 'pricing' | 'formRules' | 'quoteStatus';
  label: string;
  ok: boolean;
  detail: string;
};

type LineSnapshot = {
  item: string;
  quantity: number;
  rate: number;
  amount: number;
};

function shortPersonName(user?: {
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
} | null) {
  if (!user) return '—';
  const initial = user.firstName?.trim()?.[0];
  const last = user.lastName?.trim();
  if (initial && last) return `${initial}. ${last}`;
  if (last) return last;
  if (user.firstName?.trim()) return user.firstName.trim();
  return user.email?.trim() || '—';
}

const technicians = (n: number) => `${n} ${n === 1 ? 'TECHNICIAN' : 'TECHNICIANS'}`;

function fmtMsaDate(d: Date) {
  return d
    .toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    })
    .replace(',', '');
}

function shortEmployeeName(emp?: {
  firstName?: string | null;
  lastName?: string | null;
} | null) {
  if (!emp) return '—';
  const initial = emp.firstName?.trim()?.[0];
  const last = emp.lastName?.trim();
  if (initial && last) return `${initial}. ${last}`.toUpperCase();
  return (last || emp.firstName || '—').toUpperCase();
}

/** The client's own tech name text ("John Smith") in the same short form as a matched employee ("J. SMITH"). */
export function clientTechName(text: string) {
  const [first, ...rest] = text.trim().split(/\s+/);
  return shortEmployeeName({ firstName: first, lastName: rest.join(' ') });
}

function ageLabel(from: Date, now = new Date()) {
  const ms = Math.max(0, now.getTime() - from.getTime());
  const hrs = Math.floor(ms / 3_600_000);
  if (hrs < 48) return `${Math.max(1, hrs)} HRS`;
  const days = Math.floor(hrs / 24);
  return `${days} DAYS`;
}

function fmtShortDate(d?: Date | null) {
  if (!d) return '—';
  return d
    .toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      // Most jobs are historical imports: show the year unless it is this (yard) year.
      ...(d.getUTCFullYear() !== Number(yardTodayYmd().slice(0, 4)) ? { year: 'numeric' as const } : {}),
      // Date-only values keep their UTC day; real timestamps (mobile forms) show the yard day.
      timeZone: d.toISOString().endsWith('T00:00:00.000Z') ? 'UTC' : 'America/Chicago',
    })
    .toUpperCase();
}

/** UTC midnight of the yard day `plus` days from today (job days are stored date-only, at UTC midnight). */
function yardDayAt(plus = 0) {
  return new Date(Date.parse(`${yardTodayYmd()}T00:00:00.000Z`) + plus * 86_400_000);
}

/** "•••• 1234": restricted values show their last 4 until an admin reveals them (same as the HR screens). */
export function maskLast4(value: string | null | undefined) {
  const digits = (value ?? '').replace(/\D/g, '');
  if (!value?.trim()) return null;
  return digits.length >= 4 ? `•••• ${digits.slice(-4)}` : '••••••';
}

/** Job range in days from its date-only start and end ("YYYY-MM-DD" compare as text). */
export function jobRange(days: Array<Date | null | undefined>) {
  const ymds = days.filter((d): d is Date => d instanceof Date).map((d) => d.toISOString().slice(0, 10)).sort();
  if (!ymds.length) return null;
  const start = ymds[0];
  const end = ymds[ymds.length - 1];
  const span = Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000) + 1;
  return { start: new Date(`${start}T00:00:00.000Z`), end: new Date(`${end}T00:00:00.000Z`), span };
}

/** Completed and cancelled work orders (all client history is COMPLETE) are read-only. */
function assertWritable(wo: { code: string; status: CrmRecordStatus }, action: string) {
  if (wo.status === CrmRecordStatus.COMPLETE || wo.status === CrmRecordStatus.ARCHIVED) {
    throw new ConflictException({
      code: 'WORK_ORDER_READ_ONLY',
      message: `${wo.code} is ${wo.status === CrmRecordStatus.COMPLETE ? 'complete' : 'cancelled'}, so it can't be ${action}.`,
    });
  }
}

/** "2024-04-01 07:00 AM" / "2024-04-01T07:00" -> "APR 1, 2024 07:00 AM": one date format on the job packet. */
function fmtSchedule(value: string | null) {
  const m = /^(\d{4}-\d{2}-\d{2})(?:[T ](.*))?$/.exec(value ?? '');
  if (!m) return value;
  return [fmtShortDate(new Date(`${m[1]}T00:00:00.000Z`)), m[2]?.trim()].filter(Boolean).join(' ');
}

function normalizeItem(s: string) {
  return s.trim().toLowerCase().replace(/\s+/g, ' ');
}

function locationLabelOf(loc: {
  name: string;
  city?: string | null;
  state?: string | null;
  county?: string | null;
}) {
  const region = [loc.city, loc.state].filter(Boolean).join(', ');
  if (region) return `${loc.name} · ${region}`;
  if (loc.county) return `${loc.name} · ${loc.county}`;
  return loc.name;
}

/**
 * Handoff job type; app-made orders keep it in category. Never the title (often the submission number).
 * The client's rig work order form has no job type question, so those jobs read "RIG" (their category).
 */
export function woJobType(wo: { jobType: string | null; category: string | null; submissionNumber: string | null }) {
  return (wo.jobType || (wo.submissionNumber && wo.category !== 'RIG' ? null : wo.category) || '—').toUpperCase();
}

/** The API's rule for approving: one safety or site form filed, or every form on the closeout's list submitted. */
function formsDone(filed: number, closeoutForms: unknown) {
  const forms = Array.isArray(closeoutForms) ? (closeoutForms as Array<{ status?: string }>) : [];
  return filed > 0 || (forms.length > 0 && forms.every((f) => String(f.status ?? '').toUpperCase().includes('SUBMIT')));
}

const FORM_KIND_LABEL: Partial<Record<FiledForm['kind'], string>> = { AIR: 'Air Quality Report', SITE: 'Site Equipment Inspection' };

/** Clocked hours per technician from the time entries on a work order. */
function timesheetRows(
  entries: Array<{ hours: Prisma.Decimal; billable: boolean; employee: { firstName: string; lastName: string } }>,
) {
  const rows = new Map<string, { technician: string; clocked: number; billable: number; nonBillable: number }>();
  for (const e of entries) {
    const technician = shortEmployeeName(e.employee);
    const row = rows.get(technician) ?? { technician, clocked: 0, billable: 0, nonBillable: 0 };
    const hours = Number(e.hours);
    row.clocked += hours;
    if (e.billable) row.billable += hours;
    else row.nonBillable += hours;
    rows.set(technician, row);
  }
  return [...rows.values()];
}

@Injectable()
export class WorkOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly codes: CodeGeneratorService,
    private readonly mail: MailService,
    private readonly events: RecordEventsService,
  ) {}

  /**
   * Jobs that run over more than one day: the client's end date (serviceEndDate), dispatches or timesheet days on
   * different days. Each with its range and how many pay cycles that range touches.
   * shortcut: returns every multi-day id (~1k) for an IN list; move to a SQL view if it grows past ~10k.
   */
  private multiDayRanges() {
    return this.prisma.$queryRaw<Array<{ id: string; cycles: number }>>`
      WITH r AS (
        SELECT w.id, LEAST(w."serviceDate"::date, d.mn, t.mn) s, GREATEST(w."serviceEndDate"::date, w."serviceDate"::date, d.mx, t.mx) e
        FROM "WorkOrder" w
        LEFT JOIN (SELECT "workOrderId", min("scheduledDate") mn, max("scheduledDate") mx FROM "DispatchAssignment"
                   WHERE status <> 'CANCELLED' GROUP BY 1) d ON d."workOrderId" = w.id
        LEFT JOIN (SELECT "workOrderCode", min("workDate")::date mn, max("workDate")::date mx FROM "TimeEntry"
                   WHERE "archivedAt" IS NULL AND "duplicateOfId" IS NULL AND "workOrderCode" IS NOT NULL GROUP BY 1) t
          ON t."workOrderCode" = w.code
      )
      SELECT r.id, (SELECT count(*)::int FROM "PayCycle" pc WHERE pc."startDate"::date <= r.e AND pc."endDate"::date >= r.s) cycles
      FROM r WHERE r.e > r.s`;
  }

  private async where(query: WorkOrderListQueryDto): Promise<Prisma.WorkOrderWhereInput> {
    const wanted = (query.status ?? '').split(',').map((value) => value.trim());
    // Not stored statuses: client jobs that are COMPLETE in name only (common/job-label).
    const labels = wanted.filter(isJobLabel);
    const statuses = wanted
      .filter((value) => !isJobLabel(value))
      .map((value) => parseCrmRecordStatus(value))
      .filter((value): value is CrmRecordStatus => Boolean(value));
    // Cancelling archives the row, so the Cancelled filter has to look past archivedAt.
    const and: Prisma.WorkOrderWhereInput[] = [
      statuses.includes(CrmRecordStatus.ARCHIVED)
        ? { OR: [{ archivedAt: null }, { status: CrmRecordStatus.ARCHIVED }] }
        : { archivedAt: null },
      REAL_WORK_ORDER,
    ];
    if (query.customerId) and.push({ customerId: query.customerId });
    if (query.locationId) and.push({ locationId: query.locationId });
    if (query.quoteId) and.push({ quoteId: query.quoteId });
    if (query.rep) and.push({ customer: accountOwnerWhere(query.rep) });
    if (query.from || query.to)
      and.push(yardDayRangeWhere('serviceDate', query.from?.slice(0, 10) || '1900-01-01', query.to?.slice(0, 10) || '2999-12-31'));
    if (labels.length || statuses.includes(CrmRecordStatus.COMPLETE)) {
      const labelled = await jobLabels(this.prisma);
      const chosen = [...labelled].filter(([, label]) => labels.includes(label)).map(([jobId]) => jobId);
      and.push({
        OR: [
          { status: { in: statuses.filter((status) => status !== CrmRecordStatus.COMPLETE) } },
          ...(statuses.includes(CrmRecordStatus.COMPLETE) ? [{ status: CrmRecordStatus.COMPLETE, id: { notIn: [...labelled.keys()] } }] : []),
          { id: { in: chosen } },
        ],
      });
    } else if (statuses.length) and.push({ status: { in: statuses } });
    const dates = (query.dates ?? '').split(',').map((value) => value.trim()).filter(Boolean);
    if (dates.length) {
      // Yard (Texas) days, whatever the server's zone.
      const today = yardTodayYmd();
      const dateOr: Prisma.WorkOrderWhereInput[] = [];
      if (dates.includes('TODAY')) dateOr.push(yardDayRangeWhere('serviceDate', today, today));
      if (dates.includes('THIS WEEK')) dateOr.push(yardDayRangeWhere('serviceDate', today, yardDayAt(6).toISOString().slice(0, 10)));
      if (dates.includes('FUTURE')) dateOr.push({ serviceDate: { gte: yardDayAt(1) } });
      // Same rule as the Multi-Day KPI.
      if (dates.includes('MULTI-DAY')) dateOr.push({ id: { in: (await this.multiDayRanges()).map((r) => r.id) } });
      if (dates.includes('ROLLED OVER')) dateOr.push({ serviceDate: { lt: yardDayAt(0) }, status: { notIn: [CrmRecordStatus.COMPLETE, CrmRecordStatus.ARCHIVED] } });
      if (dateOr.length) and.push({ OR: dateOr });
    }
    const exceptions = (query.exceptions ?? '').split(',').map((value) => value.trim()).filter(Boolean);
    if (exceptions.length) {
      const exceptionOr: Prisma.WorkOrderWhereInput[] = [];
      if (exceptions.includes('MISSING ST')) exceptionOr.push({ salesTickets: { none: { archivedAt: null } } });
      if (exceptions.includes('MISSING FORMS')) {
        // Matches the Docs column: closed handoff jobs count filed forms (filedCounts), the rest use formsCompletedAt.
        // shortcut: ids of closed jobs with nothing filed go in an IN list; move to a SQL view if it gets slow.
        const noneFiled = await this.prisma.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM "WorkOrder"
          WHERE "archivedAt" IS NULL AND status = 'COMPLETE' AND "formsCompletedAt" IS NULL
            AND id NOT IN (SELECT "workOrderId" FROM "SafetyFormSubmission" WHERE status <> 'DRAFT' AND "workOrderId" IS NOT NULL)
            AND code NOT IN (SELECT payload->>'wo_number' FROM "HandoffRecord"
              WHERE dataset IN ('air_report', 'equipment_inspection') AND payload->>'wo_number' IS NOT NULL)`;
        exceptionOr.push({
          formsCompletedAt: null,
          OR: [
            { status: { not: CrmRecordStatus.COMPLETE } },
            { closeoutReviews: { some: {} } },
            { id: { in: noneFiled.map((r) => r.id) } },
          ],
        });
      }
      if (exceptions.includes('UNDERBILLED')) exceptionOr.push({ salesTickets: { some: { archivedAt: null, status: SalesTicketStatus.UNDER_REVIEW } } });
      // Same source as the Assigned Tech column: no live dispatch.
      if (exceptions.includes('UNASSIGNED')) exceptionOr.push({ dispatchAssignments: { none: { status: { not: DispatchAssignmentStatus.CANCELLED } } } });
      if (exceptions.includes('TIME PENDING')) exceptionOr.push({ closeoutReviews: { some: { status: CloseoutStatus.PENDING } } });
      if (exceptions.includes('WO MISMATCH')) exceptionOr.push({ formCorrectionRequests: { some: {} } });
      if (exceptionOr.length) and.push({ OR: exceptionOr });
    }
    if (query.q?.trim()) {
      const q = query.q.trim();
      and.push({
        OR: [
          { code: containsCi(q) },
          { title: containsCi(q) },
          { notes: containsCi(q) },
          { category: containsCi(q) },
          { customer: { name: containsCi(q) } },
          { location: { name: containsCi(q) } },
          { submissionNumber: containsCi(q) },
          // the app's ticket code (ST-...) and the client's own ticket number
          { salesTickets: { some: { archivedAt: null, OR: [{ code: containsCi(q) }, { submissionNumber: containsCi(q) }] } } },
        ],
      });
    }
    return { AND: and };
  }

  async kpi() {
    const base = { archivedAt: null, AND: [REAL_WORK_ORDER] };
    const weekAgo = new Date(Date.now() - 7 * 86_400_000);
    const today = yardTodayYmd();
    // Client jobs without any paperwork are not counted as completed.
    const labelled = [...(await jobLabels(this.prisma)).keys()];
    const [open, inProgress, pending, completed7d, startingToday] =
      await Promise.all([
        this.prisma.workOrder.count({
          where: {
            ...base,
            status: {
              in: [
                CrmRecordStatus.DRAFT,
                CrmRecordStatus.OPEN,
                CrmRecordStatus.PENDING,
                CrmRecordStatus.IN_PROGRESS,
              ],
            },
          },
        }),
        this.prisma.workOrder.count({
          where: { ...base, status: CrmRecordStatus.IN_PROGRESS },
        }),
        this.prisma.workOrder.count({
          where: {
            ...base,
            status: { in: [CrmRecordStatus.PENDING, CrmRecordStatus.DRAFT] },
          },
        }),
        this.prisma.workOrder.count({
          where: {
            ...base,
            status: CrmRecordStatus.COMPLETE,
            id: { notIn: labelled },
            updatedAt: { gte: weekAgo },
          },
        }),
        this.prisma.workOrder.count({
          where: {
            ...base,
            ...yardDayRangeWhere('serviceDate', today, today),
          },
        }),
      ]);
    return {
      data: {
        open,
        inProgress,
        pending,
        completed7d,
        startingToday,
      },
    };
  }

  /** Operations Work Order list KPI strip (Figma). */
  async opsKpi() {
    const base = { archivedAt: null, AND: [REAL_WORK_ORDER] };
    const multi = await this.multiDayRanges();
    const [
      active,
      activeCustomers,
      multiDay,
      closeoutPending,
      oldestCloseout,
      payrollReady,
      crossed,
    ] = await Promise.all([
      this.prisma.workOrder.count({ where: openWorkOrderWhere() }),
      this.prisma.workOrder.findMany({
        where: openWorkOrderWhere(),
        distinct: ['customerId'],
        select: { customerId: true },
      }),
      this.prisma.workOrder.count({ where: { ...base, id: { in: multi.map((r) => r.id) } } }),
      this.prisma.closeoutReview.count({
        where: {
          status: {
            in: [
              CloseoutStatus.PENDING,
              CloseoutStatus.RETURNED,
              CloseoutStatus.HELD,
            ],
          },
        },
      }),
      this.prisma.closeoutReview.findFirst({
        where: {
          status: {
            in: [
              CloseoutStatus.PENDING,
              CloseoutStatus.RETURNED,
              CloseoutStatus.HELD,
            ],
          },
        },
        orderBy: { submittedAt: 'asc' },
        select: { submittedAt: true },
      }),
      this.prisma.workOrder.count({
        where: {
          ...base,
          formsCompletedAt: { not: null },
          closeoutReviews: { some: { status: CloseoutStatus.ACCEPTED } },
          salesTickets: {
            some: {
              archivedAt: null,
              status: {
                in: [SalesTicketStatus.APPROVED, SalesTicketStatus.ADJUSTED],
              },
            },
          },
        },
      }),
      // Multi-day jobs whose days fall in two or more pay cycles.
      this.prisma.workOrder.count({ where: { ...base, id: { in: multi.filter((r) => r.cycles > 1).map((r) => r.id) } } }),
    ]);

    // Same pay-cycle scope and rules as the operations dashboard, so both screens show the same counts.
    const { cycle, inCycle } = await opsPayCycle(this.prisma);
    const { noTicket: missingStLink, docsMissing } = await cycleWorkOrderGaps(this.prisma, inCycle);
    const cycleLabel = cycle ? `pay cycle ${cycle.code}` : 'this pay cycle';

    const oldestDays = oldestCloseout
      ? Math.max(
          1,
          Math.floor(
            (Date.now() - oldestCloseout.submittedAt.getTime()) / 86_400_000,
          ),
        )
      : 0;

    return {
      data: {
        active,
        activeMeta: `Across ${activeCustomers.length} customer${activeCustomers.length === 1 ? '' : 's'}`,
        multiDayJobs: multiDay,
        multiDayMeta: crossed > 0 ? `${crossed} cross pay cycles · all time` : 'All time',
        missingStLink,
        missingStLinkMeta: missingStLink > 0 ? `No sales ticket · ${cycleLabel}` : `All linked · ${cycleLabel}`,
        closeoutNotSubmitted: closeoutPending,
        closeoutMeta:
          closeoutPending > 0
            ? `${closeoutPending} jobs · oldest ${oldestDays} day${oldestDays === 1 ? '' : 's'}`
            : 'All submitted',
        missingReqDocs: docsMissing,
        missingDocsMeta: `No filed forms · ${cycleLabel}`,
        payrollReadyWos: payrollReady,
        payrollReadyMeta: 'Time + docs approved',
      },
    };
  }

  async list(query: WorkOrderListQueryDto) {
    const { page, pageSize, skip, take } = parsePage(query.page, query.pageSize);
    const where = await this.where(query);
    const [total, items] = await this.prisma.$transaction([
      this.prisma.workOrder.count({ where }),
      this.prisma.workOrder.findMany({
        where,
        skip,
        take,
        orderBy:
          query.sort === 'customer'
            ? [{ customer: { name: query.direction === 'asc' ? 'asc' : 'desc' } }, { id: 'asc' }]
            : orderByFrom(query.sort, query.direction, SORT_MAP, {
                createdAt: 'desc',
              }),
        include: {
          customer: { select: { id: true, name: true, code: true } },
          location: {
            select: {
              id: true,
              name: true,
              code: true,
              city: true,
              state: true,
            },
          },
          quote: { select: { id: true, quoteNumber: true } },
          assignedRep: {
            select: { id: true, firstName: true, lastName: true, email: true },
          },
          dispatchAssignments: {
            where: { status: { not: DispatchAssignmentStatus.CANCELLED } },
            orderBy: { scheduledDate: 'asc' },
            take: 8,
            include: {
              employee: {
                select: { id: true, firstName: true, lastName: true, crew: true },
              },
            },
          },
          salesTickets: {
            where: { archivedAt: null },
            orderBy: { createdAt: 'desc' },
            take: 3,
            select: {
              id: true,
              code: true,
              status: true,
              submittedHours: true,
              submittedValue: true,
              adjustedValue: true,
              submissionNumber: true,
            },
          },
          closeoutReviews: {
            take: 1,
            orderBy: { submittedAt: 'desc' },
            select: {
              id: true,
              status: true,
              submittedAt: true,
              forms: true,
              flagCount: true,
            },
          },
        },
      }),
    ]);

    const submissions = items.map((row) => row.submissionNumber).filter((v): v is string => !!v);
    const [filed, labels, billed, worked, clientRows] = await Promise.all([
      this.filedCounts(items),
      jobLabels(this.prisma, items.map((row) => row.id)),
      billedByJob(this.prisma, items.map((row) => row.id)),
      // Imported jobs have no scheduled start/end; their hours are on the timesheets.
      this.prisma.timeEntry.groupBy({
        by: ['workOrderCode'],
        where: { workOrderCode: { in: items.map((row) => row.code) }, archivedAt: null, duplicateOfId: null },
        _sum: { hours: true },
        // shortcut: earliest "HH:MM" in and latest out across all of the job's entries; a night shift or multi-day job reads as one span.
        _min: { clockIn: true, workDate: true },
        _max: { clockOut: true, workDate: true },
      }),
      // The client's own location and tech text, for jobs whose names did not match a location / employee.
      submissions.length
        ? this.prisma.$queryRaw<Array<{ sn: string; location: string | null; tech: string | null }>>`
            SELECT "recordKey" sn, NULLIF(trim(payload->>'location_name'), '') AS location, NULLIF(trim(payload->>'tech_name'), '') AS tech
            FROM "HandoffRecord" WHERE dataset = 'work_order' AND "recordKey" = ANY(${submissions})`
        : Promise.resolve([] as Array<{ sn: string; location: string | null; tech: string | null }>),
    ]);
    const workedByCode = new Map(worked.map((row) => [row.workOrderCode, row]));
    const clientBySubmission = new Map(clientRows.map((row) => [row.sn, row]));
    // Job range: the job day to its last day (client end date, dispatches, timesheet days).
    const ranges = new Map(
      items.map((row) => {
        const w = workedByCode.get(row.code);
        return [row.id, jobRange([row.serviceDate, row.serviceEndDate, ...row.dispatchAssignments.map((d) => d.scheduledDate), w?._min.workDate, w?._max.workDate])];
      }),
    );
    const multi = [...ranges.values()].filter((r): r is NonNullable<typeof r> => !!r && r.span > 1);
    const cycles = multi.length
      ? await this.prisma.payCycle.findMany({
          where: {
            startDate: { lte: new Date(Math.max(...multi.map((r) => r.end.getTime()))) },
            endDate: { gte: new Date(Math.min(...multi.map((r) => r.start.getTime()))) },
          },
          select: { startDate: true, endDate: true },
        })
      : [];
    const mapped = items.map((row) => {
      const w = workedByCode.get(row.code);
      const range = ranges.get(row.id) ?? null;
      const client = row.submissionNumber ? clientBySubmission.get(row.submissionNumber) : undefined;
      return {
        ...this.mapOpsListRow(row, {
          filed: filed.get(row.code) ?? 0,
          range,
          crossesCycle: !!range && range.span > 1 && cycles.filter((c) => c.startDate <= range.end && c.endDate >= range.start).length > 1,
          clientLocation: client?.location ?? null,
          clientTech: client?.tech ?? null,
        }),
        jobLabel: labels.get(row.id) ?? null,
        // The same total as the job's Billing tab; null when it was not billed.
        billed: billed.get(row.id) ?? null,
        formsFiled: filed.get(row.code) ?? 0,
        hoursWorked: w ? Number(w._sum.hours ?? 0) : null,
        firstClockIn: w?._min.clockIn ?? null,
        lastClockOut: w?._max.clockOut ?? null,
      };
    });
    return { data: paginate(mapped, total, page, pageSize) };
  }

  async getById(id: string) {
    const workOrder = await this.prisma.workOrder.findUnique({
      where: { id },
      include: {
        customer: { select: { id: true, name: true, code: true } },
        location: {
          select: {
            id: true,
            name: true,
            code: true,
            city: true,
            state: true,
            county: true,
          },
        },
        quote: {
          select: {
            id: true,
            quoteNumber: true,
            amount: true,
            status: true,
            convertedAt: true,
            conversionOverrideReason: true,
          },
        },
        assignedRep: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
      },
    });
    if (!workOrder) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Work order not found',
      });
    }
    const stillRequired = this.computeStillRequired(workOrder);
    const labels = await jobLabels(this.prisma, [id]);
    return {
      data: {
        ...workOrder,
        jobLabel: labels.get(id) ?? null,
        stillRequiredBeforeDispatch: stillRequired,
        locationLabel: workOrder.location
          ? locationLabelOf(workOrder.location)
          : null,
        lineItemsSummary: this.summarizeLineItems(
          workOrder.lineItemsSnapshot,
          workOrder.amount != null ? Number(workOrder.amount) : null,
        ),
      },
    };
  }

  async create(dto: CreateWorkOrderDto) {
    // Job days are date-only: stored at UTC midnight of the yard day the form sent.
    const dayOf = (value?: string) => (value ? new Date(`${value.slice(0, 10)}T00:00:00.000Z`) : undefined);
    const serviceDate = dayOf(dto.serviceDate);
    const endDay = dayOf(dto.serviceEndDate);
    if (endDay && serviceDate && endDay < serviceDate) {
      throw new BadRequestException({ code: 'END_BEFORE_START', message: 'The estimated end is before the job start.' });
    }
    const techIds = await this.checkTechnicians(dto.technicianIds, serviceDate);
    const code = await this.codes.next('workOrder');
    const workOrder = await this.prisma.$transaction(async (tx) => {
      const wo = await tx.workOrder.create({
        data: {
          code,
          customerId: dto.customerId,
          title: dto.title,
          category: dto.category,
          status: dto.status ?? CrmRecordStatus.DRAFT,
          serviceDate,
          // only a later day makes it a multi-day job
          serviceEndDate: endDay && serviceDate && endDay > serviceDate ? endDay : undefined,
          poNumber: dto.poNumber?.trim() || undefined,
          scheduledStart: dto.scheduledStart,
          scheduledEnd: dto.scheduledEnd,
          notes: dto.notes,
          locationId: dto.locationId,
          quoteId: dto.quoteId,
          assignedRepId: dto.assignedRepId,
        },
        include: {
          customer: { select: { id: true, name: true, code: true } },
          location: { select: { id: true, name: true, code: true } },
        },
      });
      await this.addCrewAndTruck(tx, wo, techIds, dto.truck);
      return wo;
    });
    return { data: workOrder };
  }

  /** Distinct, existing technicians; a job day is needed to put them on the board. */
  private async checkTechnicians(ids: string[] | undefined, serviceDate: Date | null | undefined) {
    const techIds = [...new Set(ids ?? [])];
    if (!techIds.length) return techIds;
    if (!serviceDate) {
      throw new BadRequestException({ code: 'START_REQUIRED', message: 'Pick the job start to put technicians on the dispatch board.' });
    }
    const found = await this.prisma.employee.count({ where: { id: { in: techIds }, archivedAt: null } });
    if (found !== techIds.length) {
      throw new BadRequestException({ code: 'TECHNICIAN_NOT_FOUND', message: 'A chosen technician was not found.' });
    }
    return techIds;
  }

  /**
   * Chosen technicians go on the dispatch board as "to dispatch" (posting, and any notice, happens there); the
   * truck is saved as a fleet asset on the job. Ones already on the job are skipped.
   */
  private async addCrewAndTruck(
    tx: Prisma.TransactionClient,
    wo: { id: string; serviceDate: Date | null; scheduledStart: string | null; scheduledEnd: string | null },
    techIds: string[],
    truckRaw?: string,
  ) {
    const time = (v: string | null) => /T(\d{2}:\d{2})/.exec(v ?? '')?.[1] ?? null;
    if (techIds.length && wo.serviceDate) {
      const have = new Set(
        (await tx.dispatchAssignment.findMany({ where: { workOrderId: wo.id, employeeId: { in: techIds } }, select: { employeeId: true } })).map((d) => d.employeeId),
      );
      const data = techIds.filter((id) => !have.has(id)).map((employeeId) => ({
        workOrderId: wo.id,
        employeeId,
        scheduledDate: wo.serviceDate!,
        startTime: time(wo.scheduledStart),
        endTime: time(wo.scheduledEnd),
      }));
      if (data.length) await tx.dispatchAssignment.createMany({ data });
    }
    const truck = truckRaw?.trim().toUpperCase();
    if (truck) await tx.workOrderAsset.createMany({ data: [{ workOrderId: wo.id, assetCode: truck }], skipDuplicates: true });
  }

  /** Forms filed against a work order (JSA / permits / site records), or its close-out checklist all submitted. */
  private async formsFiled(wo: { id: string; code: string }) {
    const [filed, closeout] = await Promise.all([
      this.filedCounts([wo]),
      this.prisma.closeoutReview.findFirst({ where: { workOrderId: wo.id }, orderBy: { submittedAt: 'desc' }, select: { forms: true } }),
    ]);
    return formsDone(filed.get(wo.code) ?? 0, closeout?.forms);
  }

  async update(id: string, dto: UpdateWorkOrderDto, user: AuthUser) {
    const existing = await this.ensureExists(id);
    assertWritable(existing, 'changed');
    const now = new Date();
    // Approving (completing) checks the job really has its forms, crew and equipment; it never just stamps them.
    const completing = dto.status === 'COMPLETE';
    if ((completing || dto.formsCompleted === true) && !existing.formsCompletedAt && !(await this.formsFiled(existing))) {
      throw new ConflictException({
        code: 'FORMS_NOT_FILED',
        message: `No forms are filed for ${existing.code} yet, so it can't be approved.`,
      });
    }
    const [crew, equipment] = await Promise.all([
      this.prisma.dispatchAssignment.count({ where: { workOrderId: id, status: { not: DispatchAssignmentStatus.CANCELLED } } }),
      this.prisma.workOrderAsset.count({ where: { workOrderId: id } }),
    ]);
    if (dto.crewAssigned === true && !crew) {
      throw new ConflictException({ code: 'NO_CREW', message: `No technicians are dispatched on ${existing.code}.` });
    }
    if (dto.equipmentAssigned === true && !equipment) {
      throw new ConflictException({ code: 'NO_EQUIPMENT', message: `No fleet assets are on ${existing.code}.` });
    }
    const techIds = await this.checkTechnicians(dto.technicianIds, existing.serviceDate);
    const data = {
      ...(dto.title !== undefined ? { title: dto.title } : {}),
      ...(dto.category !== undefined ? { category: dto.category } : {}),
      ...(dto.status !== undefined ? { status: dto.status } : {}),
      ...(dto.poNumber !== undefined ? { poNumber: dto.poNumber.trim() || null } : {}),
      ...(dto.serviceDate !== undefined
        ? { serviceDate: dto.serviceDate ? new Date(dto.serviceDate) : null }
        : {}),
      ...(dto.scheduledStart !== undefined
        ? { scheduledStart: dto.scheduledStart }
        : {}),
      ...(dto.scheduledEnd !== undefined
        ? { scheduledEnd: dto.scheduledEnd }
        : {}),
      ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
      ...(dto.locationId !== undefined ? { locationId: dto.locationId } : {}),
      ...(dto.assignedRepId !== undefined
        ? { assignedRepId: dto.assignedRepId }
        : {}),
      ...(dto.crewAssigned === true || (completing && crew && !existing.crewAssignedAt) ? { crewAssignedAt: now } : {}),
      ...(dto.equipmentAssigned === true || (completing && equipment && !existing.equipmentAssignedAt)
        ? { equipmentAssignedAt: now }
        : {}),
      ...((dto.formsCompleted === true || completing) && !existing.formsCompletedAt ? { formsCompletedAt: now } : {}),
      ...(dto.eligibilityVerified === true
        ? { eligibilityVerifiedAt: now }
        : {}),
    };
    const workOrder = await this.prisma.$transaction(async (tx) => {
      if (techIds.length || dto.truck?.trim()) await this.addCrewAndTruck(tx, existing, techIds, dto.truck);
      const saved = await tx.workOrder.update({
        where: { id },
        data,
        include: {
          customer: { select: { id: true, name: true, code: true } },
          location: {
        select: {
          id: true,
              name: true,
              code: true,
              city: true,
              state: true,
              county: true,
            },
          },
          quote: { select: { id: true, quoteNumber: true, amount: true } },
          assignedRep: {
            select: { id: true, firstName: true, lastName: true, email: true },
          },
        },
      });
      if (completing || (dto.status !== undefined && dto.status !== existing.status)) {
        const old = Object.fromEntries(Object.keys(data).map((key) => [key, existing[key as keyof typeof existing]]));
        await this.events.record(tx, { type: 'WORK_ORDER', id, action: completing ? 'COMPLETE' : 'STATUS', old, new: data, user });
      }
      return saved;
    });
    return {
      data: {
        ...workOrder,
        stillRequiredBeforeDispatch: this.computeStillRequired(workOrder),
      },
    };
  }

  async convertEligibility(quoteId: string, user?: AuthUser) {
    const quote = await this.loadQuoteForConvert(quoteId);

    const [baseChecks, sites, jobTypeOptions] = await Promise.all([
      this.buildEligibilityChecks(quote),
      this.prisma.location.findMany({
        where: {
          customerId: quote.customerId,
          archivedAt: null,
          status: { not: CrmRecordStatus.INACTIVE },
        },
        orderBy: { name: 'asc' },
        select: {
          id: true,
          name: true,
          code: true,
          city: true,
          state: true,
        },
      }),
      this.buildJobTypeOptions(quote.customerId, quote.lineItems),
    ]);

    const statusOk =
      CONVERTIBLE_QUOTE_STATUSES.includes(quote.status) ||
      quote.approvalStatus === 'APPROVED';
    const checks = baseChecks;
    const eligibilityOk = checks.every((c) => c.ok) && statusOk;
    const canOverride =
      user?.role === 'ADMIN' || user?.role === 'SUPERVISOR';
    const alreadyConverted =
      quote.status === CrmRecordStatus.CONVERTED || Boolean(quote.convertedAt);
    const failed = !statusOk
      ? {
          key: 'quoteStatus' as const,
          label: 'Quote Status',
          detail: `${quote.status} — accept/approve quote first`,
        }
      : checks.find((c) => !c.ok);
    const customerName = quote.customer.name;
    let blockerMessage: string | null = null;
    if (!statusOk) {
      blockerMessage = `Quote status is ${quote.status}. Accept or approve the quote before converting, or override with a reason.`;
    } else if (failed?.key === 'msa') {
      blockerMessage = `${customerName}'s MSA ${
        failed.detail.toLowerCase().startsWith('expired')
          ? failed.detail
          : `issue: ${failed.detail}`
      }. Resolve this before converting, or override with a reason.`;
    } else if (failed) {
      blockerMessage = `${failed.label}: ${failed.detail}. Resolve this before converting, or override with a reason.`;
    }

    return {
      data: {
        quoteId: quote.id,
        quoteNumber: quote.quoteNumber,
        amount: Number(quote.amount),
        quoteStatus: quote.status,
        customer: {
          id: quote.customer.id,
          name: quote.customer.name,
          code: quote.customer.code,
        },
        alreadyConverted,
        canConvert:
          eligibilityOk && !quote.archivedAt && !alreadyConverted,
        canOverride,
        checks,
        blockerMessage,
        jobTypeOptions,
        siteOptions: sites.map((s) => ({
          value: s.id,
          label: s.name,
          hint: [s.city, s.state].filter(Boolean).join(', ') || s.code,
        })),
        defaultServiceDate: new Date(Date.now() + 7 * 86_400_000)
          .toISOString()
          .slice(0, 10),
        lineItemsPreview: quote.lineItems.map((li) => ({
          item: li.item,
          quantity: Number(li.quantity),
          rate: Number(li.rate),
          amount: Number(li.amount),
        })),
      },
    };
  }

  async convertFromQuote(
    quoteId: string,
    dto: ConvertQuoteToWorkOrderDto,
    user?: AuthUser,
  ) {
    const jobType = dto.jobType?.trim();
    const locationId = dto.locationId?.trim();
    const serviceDateRaw = dto.serviceDate?.trim();
    const overrideReason = dto.overrideReason?.trim();

    if (!jobType || !locationId || !serviceDateRaw) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Job type, site, and service date are required',
      });
    }

    const serviceDate = new Date(serviceDateRaw);
    if (Number.isNaN(serviceDate.getTime())) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Invalid service date',
      });
    }

    const quote = await this.loadQuoteForConvert(quoteId);

    if (quote.archivedAt) {
      throw new ConflictException({
        code: 'QUOTE_ARCHIVED',
        message: 'Archived quotes cannot be converted',
      });
    }
    if (
      quote.status === CrmRecordStatus.CONVERTED ||
      quote.convertedAt
    ) {
      throw new ConflictException({
        code: 'ALREADY_CONVERTED',
        message: 'This quote has already been converted to a work order',
      });
    }

    const eligibility = await this.buildEligibilityChecks(quote, jobType);
    const statusOk =
      CONVERTIBLE_QUOTE_STATUSES.includes(quote.status) ||
      quote.approvalStatus === 'APPROVED';
    const canConvert = eligibility.every((c) => c.ok) && statusOk;
    const canOverride =
      user?.role === 'ADMIN' || user?.role === 'SUPERVISOR';

    if (!canConvert) {
      if (!overrideReason) {
        const failed = !statusOk
          ? { key: 'quoteStatus', label: 'Quote Status' }
          : eligibility.find((c) => !c.ok);
        throw new ForbiddenException({
          code: 'CONVERT_BLOCKED',
          message:
            failed?.key === 'msa'
              ? `${quote.customer.name}'s MSA requires resolution before converting.`
              : !statusOk
                ? `Quote status is ${quote.status}. Accept or approve before converting.`
                : `Cannot convert: ${failed?.label ?? 'eligibility check failed'}`,
        });
      }
      if (!canOverride) {
        throw new ForbiddenException({
          code: 'OVERRIDE_FORBIDDEN',
          message: 'Override is shown only to permitted roles',
        });
      }
    }

    const location = await this.prisma.location.findFirst({
      where: {
        id: locationId,
        customerId: quote.customerId,
        archivedAt: null,
      },
      select: {
        id: true,
        name: true,
        code: true,
        city: true,
        state: true,
        county: true,
      },
    });
    if (!location) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: "Site must be one of this customer's locations",
      });
    }

    const amount = Number(quote.amount);
    const lineItemsSnapshot: LineSnapshot[] = quote.lineItems.map((li) => ({
      item: li.item,
      quantity: Number(li.quantity),
      rate: Number(li.rate),
      amount: Number(li.amount),
    }));

    const code = await this.codes.next('workOrder');
    const convertedAt = new Date();
    const converter = user?.id
      ? await this.prisma.user.findUnique({
          where: { id: user.id },
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
          },
        })
      : null;

    const eligibilityVerifiedAt = null;

    const workOrder = await this.prisma.$transaction(async (tx) => {
      const created = await tx.workOrder.create({
        data: {
          code,
          customerId: quote.customerId,
          quoteId: quote.id,
          title: `WO from ${quote.quoteNumber}`,
          notes: quote.notes,
          category: jobType,
          locationId: location.id,
          status: CrmRecordStatus.DRAFT,
          assignedRepId: quote.ownerId,
          serviceDate,
          amount,
          lineItemsSnapshot,
          eligibilityVerifiedAt,
        },
        include: {
          customer: { select: { id: true, name: true, code: true } },
          location: {
            select: {
              id: true,
              name: true,
              code: true,
              city: true,
              state: true,
              county: true,
            },
          },
          quote: { select: { id: true, quoteNumber: true, amount: true } },
          assignedRep: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              email: true,
            },
          },
        },
      });
      await tx.quote.update({
        where: { id: quote.id },
        data: {
          status: CrmRecordStatus.CONVERTED,
          convertedAt,
          convertedById: user?.id ?? null,
          conversionOverrideReason: overrideReason || null,
        },
      });
      await tx.customer.update({
        where: { id: quote.customerId },
        data: { openJobs: { increment: 1 } },
      });

      if (overrideReason) {
        const activityCode = await this.codes.next('salesActivity');
        await tx.salesActivity.create({
          data: {
            activityCode,
            type: SalesActivityType.OTHER,
            subject: `Conversion override · ${quote.quoteNumber}`,
            outcome: 'OVERRIDE',
            notes: overrideReason,
            status: CrmRecordStatus.COMPLETE,
            activityAt: convertedAt,
            customerId: quote.customerId,
            repId: user?.id ?? null,
            linkedQuoteId: quote.id,
          },
        });
      } else {
        const activityCode = await this.codes.next('salesActivity');
        await tx.salesActivity.create({
          data: {
            activityCode,
            type: SalesActivityType.OTHER,
            subject: `Converted ${quote.quoteNumber} to ${code}`,
            outcome: 'WON',
            notes: `Job type: ${jobType}. Site: ${location.name}. Service date: ${serviceDateRaw}.`,
            status: CrmRecordStatus.COMPLETE,
            activityAt: convertedAt,
            customerId: quote.customerId,
            repId: user?.id ?? null,
            linkedQuoteId: quote.id,
          },
        });
      }

      return created;
    });

    const lineItemsSummary = this.summarizeLineItems(lineItemsSnapshot, amount);
    const convertedBy = shortPersonName(converter ?? workOrder.assignedRep);
    const stillRequired = this.computeStillRequired(workOrder);

    return {
      data: {
        ...workOrder,
        value: amount,
        scheduled: workOrder.serviceDate,
        createdBy: convertedBy,
        quoteNumber: quote.quoteNumber,
        quoteId: quote.id,
        outcome: 'WON',
        quoteStatus: 'CONVERTED',
        lineItemsSummary,
        locationLabel: locationLabelOf(location),
        convertedBy,
        convertedOn: convertedAt,
        stillRequiredBeforeDispatch: stillRequired,
        overridden: Boolean(overrideReason),
        conversionOverrideReason: overrideReason || null,
      },
    };
  }

  private async ensureExists(id: string) {
    const found = await this.prisma.workOrder.findUnique({ where: { id } });
    if (!found) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Work order not found',
      });
    }
    return found;
  }

  private async loadQuoteForConvert(quoteId: string) {
    const quote = await this.prisma.quote.findUnique({
      where: { id: quoteId },
      select: {
        id: true,
        quoteNumber: true,
        customerId: true,
        notes: true,
        ownerId: true,
        amount: true,
        status: true,
        approvalStatus: true,
        convertedAt: true,
        archivedAt: true,
        owner: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
        customer: {
          select: {
            id: true,
            name: true,
            code: true,
            status: true,
            msaOnFile: true,
            msaExpiry: true,
            archivedAt: true,
          },
        },
        lineItems: {
          select: { item: true, amount: true, quantity: true, rate: true },
          orderBy: { sortOrder: 'asc' },
        },
      },
    });
    if (!quote) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Quote not found',
      });
    }
    return quote;
  }

  private async buildJobTypeOptions(
    customerId: string,
    lineItems: { item: string }[],
  ) {
    const [formJobs, pricingItems] = await Promise.all([
      this.prisma.formRule.findMany({
        where: {
          customerId,
          status: CrmRecordStatus.ACTIVE,
          archivedAt: null,
          jobType: { not: null },
        },
        select: { jobType: true },
        distinct: ['jobType'],
      }),
      this.prisma.pricingRule.findMany({
        where: {
          customerId,
          status: CrmRecordStatus.ACTIVE,
          archivedAt: null,
        },
        select: { serviceItem: true },
        distinct: ['serviceItem'],
      }),
    ]);

    const seen = new Set<string>();
    const options: { value: string; label: string }[] = [];
    const push = (raw?: string | null) => {
      const label = raw?.trim();
      if (!label) return;
      const key = normalizeItem(label);
      if (seen.has(key)) return;
      seen.add(key);
      options.push({ value: label, label });
    };

    for (const li of lineItems) push(li.item);
    for (const f of formJobs) push(f.jobType);
    for (const p of pricingItems) push(p.serviceItem);

    return options;
  }

  private computeStillRequired(wo: {
    crewAssignedAt?: Date | null;
    equipmentAssignedAt?: Date | null;
    formsCompletedAt?: Date | null;
    eligibilityVerifiedAt?: Date | null;
  }): string[] {
    const required: string[] = [];
    if (!wo.crewAssignedAt) required.push('Crew');
    if (!wo.equipmentAssignedAt) required.push('Equipment');
    if (!wo.formsCompletedAt) required.push('Required forms');
    if (!wo.eligibilityVerifiedAt) required.push('Eligibility check');
    return required;
  }

  private summarizeLineItems(
    snapshot: unknown,
    amount: number | null,
  ): string {
    const lines = Array.isArray(snapshot)
      ? (snapshot as LineSnapshot[])
      : [];
    const names = lines
      .map((l) => (typeof l?.item === 'string' ? l.item.trim() : ''))
      .filter(Boolean);
    const total =
      amount != null && Number.isFinite(amount)
        ? amount
        : lines.reduce(
            (sum, l) => sum + (Number.isFinite(Number(l.amount)) ? Number(l.amount) : 0),
            0,
          );
    const money = `$${Math.round(total).toLocaleString('en-US')}`;
    return names.length ? `${names.join(', ')} · ${money}` : money;
  }

  private async buildEligibilityChecks(
    quote: {
      status: CrmRecordStatus;
      approvalStatus?: string | null;
      customer: {
        name: string;
        status: CrmRecordStatus;
        msaOnFile: boolean;
        msaExpiry: Date | null;
        archivedAt: Date | null;
      };
      customerId: string;
      lineItems: { item: string }[];
    },
    jobType?: string,
  ): Promise<ConvertEligibilityCheck[]> {
    const today = yardDayAt(0);
    const msaExpiry = quote.customer.msaExpiry;
    let msaOk = true;
    let msaDetail = 'On file';
    if (msaExpiry && msaExpiry.getTime() < today.getTime()) {
      msaOk = false;
      msaDetail = `Expired ${fmtMsaDate(msaExpiry)}`;
    } else if (!quote.customer.msaOnFile && !msaExpiry) {
      msaOk = false;
      msaDetail = 'Not on file';
    } else if (msaExpiry) {
      msaDetail = `Valid through ${fmtMsaDate(msaExpiry)}`;
    } else if (quote.customer.msaOnFile) {
      msaDetail = 'On file';
    }

    const customerActive =
      quote.customer.status === CrmRecordStatus.ACTIVE &&
      !quote.customer.archivedAt;

    const pricingRules = await this.prisma.pricingRule.findMany({
      where: {
        customerId: quote.customerId,
        status: CrmRecordStatus.ACTIVE,
        archivedAt: null,
      },
      select: {
        serviceItem: true,
        approvalStatus: true,
        effectiveFrom: true,
        effectiveTo: true,
      },
    });
    const activeRules = pricingRules.filter((r) => {
      const ap = (r.approvalStatus ?? '').toUpperCase();
      if (ap === 'PENDING' || ap === 'REJECTED') return false;
      if (r.effectiveFrom && r.effectiveFrom.getTime() > today.getTime()) {
        return false;
      }
      if (r.effectiveTo && r.effectiveTo.getTime() < today.getTime()) {
        return false;
      }
      return true;
    });
    const ruleItems = activeRules.map((r) => normalizeItem(r.serviceItem));
    let pricingOk = true;
    let pricingDetail = 'Found for quoted services';
    if (ruleItems.length === 0) {
      pricingOk = false;
      pricingDetail = 'No active approved pricing rules for this customer';
    } else if (quote.lineItems.length > 0) {
      const missing = quote.lineItems.filter((li) => {
        const item = normalizeItem(li.item);
        if (!item) return false;
        return !ruleItems.some((si) => si === item);
      });
      if (missing.length > 0) {
        pricingOk = false;
        pricingDetail = `Missing rules for: ${missing
          .map((m) => m.item)
          .slice(0, 3)
          .join(', ')}`;
      }
    }

    const formWhere: Prisma.FormRuleWhereInput = {
      customerId: quote.customerId,
      status: CrmRecordStatus.ACTIVE,
      archivedAt: null,
    };
    const formRuleCount = await this.prisma.formRule.count({
      where: formWhere,
    });
    let formOk = formRuleCount > 0;
    let formDetail = formOk
      ? 'Configured for this customer'
      : 'No required-form rules configured';

    if (formOk && jobType?.trim()) {
      const jt = normalizeItem(jobType);
      const matching = await this.prisma.formRule.count({
        where: {
          ...formWhere,
          OR: [
            { jobType: null },
            { jobType: { equals: jobType, mode: 'insensitive' } },
            { jobType: { equals: 'All Jobs', mode: 'insensitive' } },
            { jobType: { contains: jt, mode: 'insensitive' } },
          ],
        },
      });
      if (matching === 0) {
        formOk = false;
        formDetail = `No required-form rules for job type ${jobType}`;
      } else {
        formDetail = `Configured for ${jobType}`;
      }
    }

    return [
      {
        key: 'msa',
        label: 'MSA Status',
        ok: msaOk,
        detail: msaDetail,
      },
      {
        key: 'customer',
        label: 'Customer Status',
        ok: customerActive,
        detail: customerActive
          ? 'Active'
          : quote.customer.archivedAt
            ? 'Archived'
            : String(quote.customer.status),
      },
      {
        key: 'pricing',
        label: 'Pricing Rules',
        ok: pricingOk,
        detail: pricingDetail,
      },
      {
        key: 'formRules',
        label: 'Required-Form Rules',
        ok: formOk,
        detail: formDetail,
      },
    ];
  }

  private mapOpsListRow(row: {
    id: string;
    code: string;
    title: string | null;
    category: string | null;
    jobType: string | null;
    submissionNumber: string | null;
    status: CrmRecordStatus;
    serviceDate: Date | null;
    scheduledStart: string | null;
    scheduledEnd: string | null;
    formsCompletedAt: Date | null;
    customer: { id: string; name: string; code: string };
    location: {
      id: string;
      name: string;
      code: string;
      city: string | null;
      state: string | null;
    } | null;
    assignedRep: {
      id: string;
      firstName: string | null;
      lastName: string | null;
      email: string | null;
    } | null;
    dispatchAssignments: Array<{
      scheduledDate: Date;
      status: DispatchAssignmentStatus;
      employee: {
        id: string;
        firstName: string;
        lastName: string;
        crew: string | null;
      } | null;
    }>;
    salesTickets: Array<{
      id: string;
      code: string;
      status: SalesTicketStatus;
      submittedHours: Prisma.Decimal;
      submittedValue: Prisma.Decimal;
      adjustedValue: Prisma.Decimal | null;
      submissionNumber?: string | null;
    }>;
    closeoutReviews: Array<{
      id: string;
      status: CloseoutStatus;
      submittedAt: Date;
      forms: unknown;
      flagCount: number;
    }>;
  }, ctx: {
    filed: number;
    range: ReturnType<typeof jobRange>;
    crossesCycle: boolean;
    clientLocation: string | null;
    clientTech: string | null;
  }) {
    const now = new Date();
    const filedCount = ctx.filed;
    const techs = row.dispatchAssignments
      .map((d) => shortEmployeeName(d.employee))
      .filter((n) => n !== '—');
    const uniqueTechs = [...new Set(techs)];
    // A sales rep is not a technician: no dispatch means no tech, except the client's own (unconfirmed) name text.
    const techUnconfirmed = !uniqueTechs.length && !!ctx.clientTech;
    const lead =
      uniqueTechs[0] ??
      (techUnconfirmed ? clientTechName(ctx.clientTech!) : '—');
    const extra = Math.max(0, uniqueTechs.length - 1);
    const latestDispatch = row.dispatchAssignments[row.dispatchAssignments.length - 1];
    // A completed job's crew is no longer on site, whatever its last dispatch said.
    const techStatus = techUnconfirmed
      ? 'NAME NOT CONFIRMED'
      : !uniqueTechs.length
        ? 'UNASSIGNED'
        : row.status === CrmRecordStatus.COMPLETE
        ? 'COMPLETED'
        : latestDispatch?.status === DispatchAssignmentStatus.ACCEPTED
          ? 'ON SITE'
          : latestDispatch?.status === DispatchAssignmentStatus.POSTED
            ? 'TRAVELING'
            : latestDispatch?.status?.replace(/_/g, ' ') ?? 'UNASSIGNED';

    const start = ctx.range?.start ?? null;
    const daySpan = ctx.range && ctx.range.span > 1 ? ctx.range.span : null;
    const end = daySpan ? ctx.range!.end : null;
    const jobDateLabel = start
      ? end
        ? `${fmtShortDate(start)} - ${fmtShortDate(end)}`
        : row.status === CrmRecordStatus.IN_PROGRESS ||
            row.status === CrmRecordStatus.OPEN
          ? `${fmtShortDate(start)} - OPEN`
          : fmtShortDate(start)
      : '—';

    const closeout = row.closeoutReviews[0];
    let closeoutAge = '—';
    let closeoutTone: 'muted' | 'warn' | 'ok' = 'muted';
    if (closeout?.status === CloseoutStatus.ACCEPTED) {
      closeoutAge = 'SUBMITTED';
      closeoutTone = 'ok';
    } else if (closeout) {
      closeoutAge = ageLabel(closeout.submittedAt, now);
      closeoutTone = 'warn';
    } else if (row.status !== CrmRecordStatus.COMPLETE) {
      closeoutAge = row.serviceDate ? ageLabel(row.serviceDate, now) : '—';
      closeoutTone = 'warn';
    }

    const forms = Array.isArray(closeout?.forms)
      ? (closeout.forms as Array<{ status?: string }>)
      : [];
    let docsMissing = false;
    let docsLabel: string;
    let docsTone: 'pos' | 'neg' | 'muted';
    if (forms.length) {
      // The close-out's own form checklist.
      const done = forms.filter((f) => String(f.status ?? '').toUpperCase().includes('SUBMIT')).length;
      docsMissing = done < forms.length;
      docsLabel = `${done}/${forms.length} ${docsMissing ? 'MISSING' : 'COMPLETE'}`;
      docsTone = docsMissing ? 'neg' : 'pos';
    } else if (filedCount) {
      [docsLabel, docsTone] = [`${filedCount} FILED`, 'pos'];
    } else if (row.formsCompletedAt) {
      [docsLabel, docsTone] = ['COMPLETE', 'pos'];
    } else if (row.status === CrmRecordStatus.COMPLETE) {
      // Closed jobs (all handoff history) never went through close-out: nothing left to chase, so no warning.
      [docsLabel, docsTone] = [row.code.startsWith('SUB-') ? 'NO FORMS' : 'NONE FILED', 'muted'];
    } else {
      docsMissing = true;
      [docsLabel, docsTone] = ['NONE FILED', 'neg'];
    }

    const ticket = row.salesTickets[0];
    let billLabel = 'NOT BILL';
    let billTone: 'pos' | 'warn' | 'neg' = 'neg';
    if (ticket) {
      const hrs = Number(ticket.submittedHours ?? 0);
      const value = Number(ticket.adjustedValue ?? ticket.submittedValue ?? 0);
      if (
        ticket.status === SalesTicketStatus.APPROVED ||
        ticket.status === SalesTicketStatus.ADJUSTED
      ) {
        // Flat-fee, rental and training tickets have no hourly line: show what was billed, not "0 HRS".
        billLabel = hrs > 0
          ? `BILLED - ${Number(hrs.toFixed(1))} HRS`
          : `BILLED - $${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
        billTone = 'pos';
      } else if (ticket.status === SalesTicketStatus.UNDER_REVIEW) {
        billLabel = 'UNDER BILLED';
        billTone = 'warn';
      } else {
        billLabel = 'NOT BILL';
        billTone = 'neg';
      }
    }

    // Real pay-cycle boundaries, not a 7-day guess.
    const crossesCycle = ctx.crossesCycle;

    return {
      id: row.id,
      code: row.code,
      title: row.title,
      status: row.status,
      category: row.category,
      customerId: row.customer.id,
      customerName: row.customer.name,
      // Unlinked jobs show the client's own location text (not in the location list).
      locationName: row.location?.name ?? ctx.clientLocation?.toUpperCase() ?? '—',
      locationShort: row.location?.name ?? ctx.clientLocation?.toUpperCase() ?? '—',
      locationLinked: !!row.location,
      jobType: woJobType(row),
      jobDateLabel,
      jobDateMeta: daySpan ? `${daySpan} DAYS` : null,
      assignedTech: extra > 0 ? `${lead} +${extra}` : lead,
      // Everyone on the job; no id for the client's own name text that matched no employee.
      technicians: techUnconfirmed
        ? [{ id: null, name: lead }]
        : [...new Map(row.dispatchAssignments.flatMap((d) => (d.employee ? [[d.employee.id, shortEmployeeName(d.employee)] as const] : [])))].map(
            ([id, name]) => ({ id, name }),
          ),
      techUnconfirmed,
      techStatus,
      closeoutAge,
      closeoutTone,
      salesTicketId: ticket?.id ?? null,
      salesTicketCode: ticket?.code ?? null,
      // The client's own ticket number(s), when the ticket came from the handoff.
      salesTicketNumber: ticket?.submissionNumber ?? null,
      docsLabel,
      docsTone,
      billLabel,
      billTone,
      crossesCycle,
      warning: crossesCycle || docsMissing || closeoutTone === 'warn',
      serviceDate: row.serviceDate?.toISOString() ?? null,
      scheduledStart: row.scheduledStart,
      scheduledEnd: row.scheduledEnd,
      customer: row.customer,
      location: row.location,
      assignedRep: row.assignedRep,
    };
  }

  async hold(id: string, dto: HoldCancelWorkOrderDto, user: AuthUser) {
    const reason = dto.reason?.trim();
    if (!reason) {
      throw new BadRequestException({
        code: 'REASON_REQUIRED',
        message: 'A reason is required to hold this work order',
      });
    }
    const existing = await this.ensureExists(id);
    assertWritable(existing, 'put on hold');
    if (existing.status === CrmRecordStatus.ON_HOLD) {
      throw new ConflictException({ code: 'ALREADY_ON_HOLD', message: `${existing.code} is already on hold.` });
    }

    const noteParts = [
      `[HOLD ${new Date().toISOString().slice(0, 10)}] ${reason}`,
    ];
    if (dto.note?.trim()) {
      noteParts.push(`[HOLD NOTE] ${dto.note.trim()}`);
    }
    const note = noteParts.join('\n');
    const updated = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.workOrder.update({
        where: { id },
        data: {
          status: CrmRecordStatus.ON_HOLD,
          notes: existing.notes ? `${existing.notes}\n${note}` : note,
        },
      });
      await this.events.record(tx, {
        type: 'WORK_ORDER',
        id,
        action: 'HOLD',
        old: { status: existing.status },
        new: { status: saved.status },
        reason,
        user,
      });
      return saved;
    });
    return {
      data: {
        ok: true as const,
        id: updated.id,
        code: updated.code,
        reason,
        note: dto.note?.trim() || null,
        status: updated.status,
        message: `${updated.code} MOVED TO HOLD. REASON: ${reason}.`,
        banner: 'HOLD REASON SAVED · LOGGED TIME PRESERVED',
      },
    };
  }

  async cancel(id: string, dto: CancelWorkOrderDto, user: AuthUser) {
    const reason = dto.reason?.trim();
    if (!reason) {
      throw new BadRequestException({
        code: 'REASON_REQUIRED',
        message: 'A reason is required to cancel this work order',
      });
    }

    assertWritable(await this.ensureExists(id), 'cancelled');
    const preview = await this.cancelPreview(id);
    if (preview.data.blocked) {
      return {
        data: {
          ok: false as const,
          blocked: true as const,
          id: preview.data.id,
          code: preview.data.code,
          salesTicketId: preview.data.salesTicketId,
          salesTicketCode: preview.data.salesTicketCode,
          message: preview.data.blockedMessage,
          banner: preview.data.blockedBanner,
        },
      };
    }

    const existing = await this.ensureExists(id);
    const timeHandling = dto.timeHandling ?? 'KEEP_BILLABLE';
    // There is no notice service: the choice unassigns the dispatched technicians; nobody is messaged.
    const notify = dto.notifyTechnicians !== false;
    const techCount = preview.data.technicianCount;
    const hoursLabel = preview.data.hoursLabel;
    const pos = preview.data.purchaseOrders;

    const noteParts = [
      `[CANCEL ${new Date().toISOString().slice(0, 10)}] ${reason}`,
      `[CANCEL TIME] ${timeHandling}`,
      `[CANCEL PO] ${JSON.stringify(dto.poActions ?? {})}`,
      `[CANCEL UNASSIGN] ${notify ? 'YES' : 'NO'}`,
    ];
    if (dto.note?.trim()) {
      noteParts.push(`[CANCEL NOTE] ${dto.note.trim()}`);
    }
    const note = noteParts.join('\n');
    const updated = await this.prisma.$transaction(async (tx) => {
      if (notify && techCount > 0) {
        await tx.dispatchAssignment.updateMany({
          where: {
            workOrderId: id,
            status: { not: DispatchAssignmentStatus.CANCELLED },
          },
          data: { status: DispatchAssignmentStatus.CANCELLED },
        });
      }
      const saved = await tx.workOrder.update({
        where: { id },
        data: {
          status: CrmRecordStatus.ARCHIVED,
          archivedAt: new Date(),
          notes: existing.notes ? `${existing.notes}\n${note}` : note,
        },
      });
      await this.events.record(tx, {
        type: 'WORK_ORDER',
        id,
        action: 'CANCEL',
        old: { status: existing.status },
        new: { status: saved.status, ...(notify && techCount > 0 ? { techniciansUnassigned: techCount } : {}) },
        reason,
        user,
      });
      return saved;
    });

    // Cancelling changes no timesheet or PO: the choices are recorded on the work order for whoever settles them.
    const timeChoice = timeHandling === 'VOID' ? 'VOID' : timeHandling === 'KEEP_NON_BILLABLE' ? 'KEEP NON-BILLABLE' : 'KEEP BILLABLE';

    return {
      data: {
        ok: true as const,
        blocked: false as const,
        id: updated.id,
        code: updated.code,
        reason,
        cancelled: true,
        technicianCount: techCount,
        message:
          notify && techCount > 0
            ? `${updated.code} CANCELLED. ${technicians(techCount)} UNASSIGNED (NO MESSAGE SENT).`
            : `${updated.code} CANCELLED.`,
        banner: `${hoursLabel} LOGGED · TIME: ${timeChoice} NOTED${pos.length ? ` · ${pos.length} PO CHOICE${pos.length === 1 ? '' : 'S'} NOTED` : ''}`,
      },
    };
  }

  async cancelPreview(id: string) {
    const wo = await this.prisma.workOrder.findUnique({
      where: { id },
      include: {
        customer: { select: { name: true } },
        salesTickets: {
          where: { archivedAt: null },
          orderBy: { updatedAt: 'desc' },
          take: 5,
          select: { id: true, code: true, status: true },
        },
        dispatchAssignments: {
          where: { status: { not: DispatchAssignmentStatus.CANCELLED } },
          select: { id: true, employeeId: true },
        },
      },
    });
    if (!wo) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Work order not found',
      });
    }

    const blockingStatuses: SalesTicketStatus[] = [
      SalesTicketStatus.SUBMITTED,
      SalesTicketStatus.UNDER_REVIEW,
      SalesTicketStatus.ADJUSTED,
      SalesTicketStatus.APPROVED,
    ];
    const blockingTicket = wo.salesTickets.find((t) =>
      blockingStatuses.includes(t.status),
    );

    const techIds = new Set(
      wo.dispatchAssignments.map((a) => a.employeeId).filter(Boolean),
    );
    const technicianCount = Math.max(techIds.size, wo.dispatchAssignments.length);

    const closeout = await this.prisma.closeoutReview.findFirst({
      where: { workOrderId: id },
      orderBy: { submittedAt: 'desc' },
    });
    // Same source as the job packet: the closeout's time rows, else the timesheet entries for this job.
    const timeRows: Array<{ clocked?: number; billable?: number }> = Array.isArray(closeout?.timeRows)
      ? (closeout.timeRows as Array<{ clocked?: number; billable?: number }>)
      : timesheetRows(await this.timeEntries(wo.code));
    const hoursValue = Math.round(timeRows.reduce((s, r) => s + Number(r.clocked ?? r.billable ?? 0), 0) * 10) / 10;
    const hoursLabel = `${hoursValue.toFixed(1)} H`;
    const loggedBy = timeRows.filter((r) => Number(r.clocked ?? r.billable ?? 0) > 0).length;

    const poMeta = this.parsePoMeta(wo.notes);
    // Real POs on this work order; else the PO number noted on it, with nothing invented for vendor or amount.
    const vendorPos = await this.vendorPos(id);
    const money = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const purchaseOrders = vendorPos.length
      ? vendorPos.map((po) => ({ code: po.code, vendor: po.vendor ?? '—', amountLabel: po.total == null ? '—' : money(po.total) }))
      : poMeta.poNumber
        ? [{ code: poMeta.poNumber, vendor: '—', amountLabel: '—' }]
        : [];

    // Completed / cancelled jobs (all client history) are read-only; else a submitted or approved ticket blocks it.
    const readOnly = wo.status === CrmRecordStatus.COMPLETE || wo.status === CrmRecordStatus.ARCHIVED;
    const blocked = readOnly || Boolean(blockingTicket);
    const stateLabel = wo.status === CrmRecordStatus.COMPLETE ? 'COMPLETE' : wo.status === CrmRecordStatus.ARCHIVED ? 'CANCELLED' : wo.status.replace(/_/g, ' ');

    return {
      data: {
        id: wo.id,
        code: wo.code,
        customerName: wo.customer.name.toUpperCase(),
        subtitle: `${wo.code} · ${wo.customer.name.toUpperCase()}`,
        blocked,
        salesTicketId: blockingTicket?.id ?? null,
        salesTicketCode: blockingTicket?.code ?? null,
        blockedMessage: readOnly
          ? `${wo.code} IS ${stateLabel}. COMPLETED AND CANCELLED WORK ORDERS ARE READ-ONLY.`
          : blockingTicket
            ? `${blockingTicket.code} IS ${blockingTicket.status.replace(/_/g, ' ')}. CANCELLATION IS BLOCKED.`
            : null,
        blockedBanner: `WORK ORDER STAYS ${stateLabel} · LOGGED TIME IS UNCHANGED`,
        reasonOptions: [
          'CUSTOMER CANCELLED',
          'WEATHER / ACCESS',
          'CREW UNAVAILABLE',
          'SCOPE CHANGED',
          'DUPLICATE WORK ORDER',
          'OTHER',
        ],
        hoursLogged: hoursValue,
        hoursLabel,
        hoursRowLabel: `TIME ENTRIES · ${hoursLabel} LOGGED`,
        formsLabel: 'KEPT ON THE WORK ORDER',
        purchaseOrders,
        technicianCount,
        // No push / SMS service yet: unassigning sends no message.
        notifyLabel: technicianCount
          ? `UNASSIGN ${technicianCount} DISPATCHED ${technicianCount === 1 ? 'TECHNICIAN' : 'TECHNICIANS'} (NO MESSAGE IS SENT)`
          : 'NO DISPATCHED TECHNICIANS',
        // No warning when nothing is logged.
        warningLabel: hoursValue
          ? `${technicians(loggedBy)} ${loggedBy === 1 ? 'HAS' : 'HAVE'} LOGGED ${hoursLabel} AGAINST THIS WORK ORDER.`
          : null,
        ruleLabel:
          'CANCELLATION IS BLOCKED AFTER A SALES TICKET IS SUBMITTED.',
      },
    };
  }

  /**
   * Vendor POs of a job. One PO is several item rows (same key as the Purchase Orders screen); its money comes from
   * poTotal, which counts a total repeated on every row once.
   */
  private async vendorPos(workOrderId: string) {
    const rows = await this.prisma.purchaseOrder.findMany({
      where: { workOrderId },
      orderBy: { code: 'asc' },
      select: { code: true, poNumber: true, submissionNumber: true, vendorName: true, billedBackToCustomer: true, quantity: true, unitPrice: true, lineTotal: true },
    });
    const byPo = new Map<string, typeof rows>();
    for (const row of rows) {
      const code = row.poNumber?.trim() || row.submissionNumber?.trim() || row.code;
      byPo.set(code, [...(byPo.get(code) ?? []), row]);
    }
    return [...byPo].map(([code, lines]) => {
      const priced = lines.some((l) => l.lineTotal != null || (l.quantity != null && l.unitPrice != null));
      return {
        code,
        vendor: lines.map((l) => l.vendorName?.trim()).find(Boolean) ?? null,
        total: priced ? poTotal(lines) : null,
        billedBack: lines.map((l) => l.billedBackToCustomer?.trim().toUpperCase()).find(Boolean) ?? null,
      };
    });
  }

  /** The customer PO rule: required when the customer is flagged or the client's form said so; nothing is assumed otherwise. */
  private poState(
    wo: { notes: string | null; poNumber: string | null; customer: { requiresPo: boolean }; quote: { hasPo: boolean; poNumber: string | null } | null },
    extras: { po: string | null; required: string | null } | undefined,
  ) {
    const meta = this.parsePoMeta(wo.notes);
    const clientPo = extras ? pickTicketPo([extras]) : null;
    const clientAnswer = (extras?.required ?? '').trim().toUpperCase();
    const poNumber =
      wo.poNumber?.trim() ||
      meta.poNumber ||
      (wo.quote?.hasPo ? wo.quote.poNumber?.trim() : null) ||
      (clientPo && clientPo !== 'NOT REQUIRED' ? clientPo : null) ||
      null;
    const required = wo.customer.requiresPo || clientAnswer === 'YES';
    return { meta, clientAnswer, poNumber, required, missing: required && !poNumber && !meta.received };
  }

  private parsePoMeta(notes: string | null | undefined) {
    const text = notes ?? '';
    const statusMatch = text.match(/\[PO_STATUS\]\s*([A-Z_]+)/i);
    const numberMatch = text.match(/\[PO_NUMBER\]\s*([^\n]+)/i);
    const requestedMatch = text.match(/\[PO_REQUESTED\]\s*([^\n]+)/i);
    const reminderMatch = text.match(/\[PO_REMINDER\]\s*([^\n]+)/i);
    const status = (statusMatch?.[1] ?? 'MISSING').toUpperCase();
    return {
      status,
      poNumber: numberMatch?.[1]?.trim() || null,
      requestedLabel: requestedMatch?.[1]?.trim() || null,
      reminderLabel: reminderMatch?.[1]?.trim() || null,
      received: status === 'RECEIVED' || status === 'ATTACHED',
      requested: status === 'REQUESTED' || status === 'RECEIVED' || status === 'ATTACHED',
    };
  }

  private writePoMeta(
    notes: string | null | undefined,
    patch: {
      status: string;
      poNumber?: string | null;
      requestedLabel?: string | null;
      reminderLabel?: string | null;
    },
  ) {
    let next = notes ?? '';
    const upsert = (key: string, value: string) => {
      const re = new RegExp(`\\[${key}\\][^\\n]*`, 'i');
      const line = `[${key}] ${value}`;
      if (re.test(next)) next = next.replace(re, line);
      else next = next ? `${next}\n${line}` : line;
    };
    upsert('PO_STATUS', patch.status);
    if (patch.poNumber) upsert('PO_NUMBER', patch.poNumber);
    if (patch.requestedLabel) upsert('PO_REQUESTED', patch.requestedLabel);
    if (patch.reminderLabel) upsert('PO_REMINDER', patch.reminderLabel);
    return next;
  }

  async poStatus(id: string) {
    const wo = await this.prisma.workOrder.findUnique({
      where: { id },
      include: {
        customer: {
          select: {
            id: true,
            name: true,
            requiresPo: true,
            assignedRep: {
              select: { firstName: true, lastName: true, email: true },
            },
            contacts: {
              where: { archivedAt: null },
              orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
              take: 1,
              select: {
                fullName: true,
                email: true,
              },
            },
          },
        },
        quote: { select: { amount: true, hasPo: true, poNumber: true } },
      },
    });
    if (!wo) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Work order not found',
      });
    }

    // The client's own work order form: "IS THERE A PO, AFE OR COST CODE REQUIRED?" and the PO / AFE it gave.
    const [extras] = wo.submissionNumber
      ? await this.prisma.$queryRaw<Array<{ po: string | null; required: string | null }>>`
          SELECT payload->'fields'->>'PO / AFE / COST CODE' po, payload->'fields'->>'IS THERE A PO, AFE OR COST CODE REQUIRED?' required
          FROM "HandoffRecord" WHERE dataset = 'supp_work_order_extras' AND payload->>'submission_number' = ${wo.submissionNumber}
          LIMIT 1`
      : [];
    const { meta, clientAnswer, poNumber, required, missing } = this.poState(wo, extras);
    const status = poNumber
      ? 'ATTACHED'
      : meta.received
        ? 'RECEIVED'
        : meta.status === 'REQUESTED'
          ? 'REQUESTED'
          : missing
            ? 'MISSING'
            : clientAnswer === 'NO'
              ? 'NOT_REQUIRED'
              : 'NOT_SET';
    const statusLabel = missing
      ? `PO: REQUIRED — ${status === 'REQUESTED' ? 'REQUESTED' : 'MISSING'}`
      : poNumber
        ? `PO: ${poNumber}`
        : `PO: ${status === 'NOT_SET' ? 'Not set' : status.replace(/_/g, ' ')}`;
    const amountRaw = wo.amount ?? wo.quote?.amount ?? null;
    const amount = amountRaw == null ? null : Number(amountRaw);
    const amountLabel =
      amount == null ? '—' : `$${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

    // The customer's primary contact, if it has an email; nothing is made up when it has none.
    const contact = wo.customer.contacts[0];
    const rep = wo.customer.assignedRep;
    const subject = `PO needed: ${wo.code}${amount == null ? '' : ` · ${amountLabel}`}`;
    const message = `${contact?.fullName ? `Hi ${contact.fullName},` : 'Hello,'}\n\nPlease send the purchase order for work order ${wo.code}${amount == null ? '' : ` (${amountLabel})`} so we can complete invoicing.\n\nThank you,\nDark Horse Safety`;

    return {
      data: {
        id: wo.id,
        code: wo.code,
        customerName: wo.customer.name.toUpperCase(),
        required,
        missing,
        status,
        statusLabel,
        summaryLine: `${wo.code} · ${wo.customer.name.toUpperCase()} · ${statusLabel}`,
        poNumber: poNumber ?? null,
        amount,
        amountLabel,
        compose: {
          to: contact?.email?.trim() ?? '',
          cc: rep?.email?.trim() ?? '',
          subject,
          message,
          neededBy: '',
        },
        requestedLabel: meta.requestedLabel,
        reminderLabel: meta.reminderLabel,
      },
    };
  }

  async requestPurchaseOrder(id: string, dto: RequestPurchaseOrderDto) {
    const wo = await this.ensureExists(id);
    const to = dto.to.trim();
    const cc = dto.cc?.trim() || null;
    const isEmail = (v: string) => /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(v);
    if (!isEmail(to) || (cc && !isEmail(cc))) {
      throw new BadRequestException({
        code: 'RECIPIENT_REQUIRED',
        message: 'Enter one email address in To (and Cc)',
      });
    }
    // A real email through the app's mail service (logged only when no provider is set up, as for quotes).
    const esc = (v: string) => v.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
    const body = esc(dto.message?.trim() || `Please send the purchase order for work order ${wo.code}.`).replace(/\n/g, '<br>');
    const neededBy = dto.neededBy?.trim() ? `<p style="margin:16px 0 0;color:#9ca3af">Needed by: ${esc(dto.neededBy.trim())}</p>` : '';
    for (const recipient of [to, ...(cc ? [cc] : [])]) {
      await this.mail.sendCrmEmail({
        to: recipient,
        subject: dto.subject.trim(),
        title: `Purchase order for ${wo.code}`,
        bodyHtml: `<p style="margin:0;color:#d1d5db">${body}</p>${neededBy}`,
        kind: 'crm-po-request',
      });
    }
    // Yard day; no chase reminder is scheduled (there is no reminder service), so none is promised.
    const requestedLabel = new Date()
      .toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/Chicago' })
      .toUpperCase();
    const reminderLabel = null;

    const notes = this.writePoMeta(wo.notes, {
      status: 'REQUESTED',
      requestedLabel,
    });
    const audit = `[PO REQUEST ${yardTodayYmd()}] TO ${to}${cc ? ` CC ${cc}` : ''}`;
    await this.prisma.workOrder.update({
      where: { id },
      data: { notes: notes ? `${notes}\n${audit}` : audit },
    });

    return {
      data: {
        ok: true,
        id: wo.id,
        code: wo.code,
        to,
        cc,
        subject: dto.subject.trim(),
        neededBy: dto.neededBy?.trim() || null,
        requestedLabel,
        reminderLabel,
        banner: `${wo.code} · PO REQUESTED ${requestedLabel}`,
        message: `EMAILED TO ${to}${cc ? ` (CC ${cc})` : ''}.`,
      },
    };
  }

  async markPoReceived(id: string) {
    const wo = await this.ensureExists(id);
    assertWritable(wo, 'changed');
    const notes = this.writePoMeta(wo.notes, { status: 'RECEIVED' });
    await this.prisma.workOrder.update({
      where: { id },
      data: { notes },
    });
    return this.poStatus(id);
  }

  async attachPurchaseOrder(id: string, dto: AttachPurchaseOrderDto) {
    const wo = await this.ensureExists(id);
    assertWritable(wo, 'changed');
    // The PO number is the customer's: never made up.
    const poNumber = dto.poNumber?.trim();
    if (!poNumber) {
      throw new BadRequestException({ code: 'PO_NUMBER_REQUIRED', message: 'Enter the PO number' });
    }
    const fileName = dto.fileName?.trim() || null;
    const notes = this.writePoMeta(wo.notes, {
      status: 'ATTACHED',
      poNumber,
    });
    const audit = `[PO ATTACH ${yardTodayYmd()}] ${poNumber}${fileName ? ` · ${fileName}` : ''}`;
    await this.prisma.workOrder.update({
      where: { id },
      data: { poNumber, notes: notes ? `${notes}\n${audit}` : audit },
    });
    const status = await this.poStatus(id);
    return {
      data: {
        ...status.data,
        attached: true,
        fileName,
        message: `PO ${poNumber} attached`,
      },
    };
  }

  /**
   * `reveal` (admins only, set by the controller) shows the contact phone and gross pay; otherwise the phone shows
   * its last 4 and gross pay is hidden, for every role.
   */
  async jobPacket(id: string, opts: { canReveal?: boolean; reveal?: boolean; actor?: AuthUser } = {}) {
    const reveal = Boolean(opts.reveal && opts.canReveal);
    const wo = await this.prisma.workOrder.findUnique({
      where: { id },
      include: {
        customer: {
          select: {
            id: true,
            name: true,
            code: true,
            phone: true,
            requiresPo: true,
          },
        },
        location: {
          select: {
            id: true,
            name: true,
            code: true,
            city: true,
            state: true,
            county: true,
          },
        },
        quote: {
          select: { id: true, quoteNumber: true, amount: true, status: true, hasPo: true, poNumber: true },
        },
        assignedRep: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
        dispatchAssignments: {
          where: { status: { not: DispatchAssignmentStatus.CANCELLED } },
          orderBy: { scheduledDate: 'asc' },
          include: {
            employee: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                roleTitle: true,
                crew: true,
              },
            },
          },
        },
        salesTickets: {
          where: { archivedAt: null },
          orderBy: { createdAt: 'desc' },
          include: {
            employee: { select: { firstName: true, lastName: true } },
          },
        },
        closeoutReviews: {
          orderBy: { submittedAt: 'desc' },
          take: 1,
        },
      },
    });
    if (!wo) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Work order not found',
      });
    }

    const closeout = wo.closeoutReviews[0] ?? null;
    const [filedForms, linkedPhotos, entries, handoffRows, assetLinks, extrasRows, gpsRows, hoursByCycle, vendorPos, labels] = await Promise.all([
      this.filedDocuments(wo.id, wo.code),
      linkedWorkOrderPhotos(this.prisma, wo.code),
      this.timeEntries(wo.code),
      // The client's own row: its record key is the work order's submission number (unique index).
      wo.submissionNumber
        ? this.prisma.$queryRaw<
            Array<{
              name: string | null; phone: string | null; otherRevenue: unknown; payroll: unknown; corrections: unknown;
              jobDate: string | null; woDate: string | null; netsuite: string | null; derived: string | null; approvedBy: string | null;
              tech: string | null; site: string | null; rig: string | null; services: unknown;
              ticketNumbers: unknown; ticketTotals: unknown; lines: unknown; otherLines: unknown;
            }>
          >`
            SELECT payload->>'contact_name' AS name, payload->>'contact_phone' AS phone, payload->>'approved_by' AS "approvedBy",
                   NULLIF(trim(payload->>'tech_name'), '') AS tech, NULLIF(trim(payload->>'location_name'), '') AS site,
                   NULLIF(trim(payload->>'rig_number'), '') AS rig, payload->'customer_equipment_services' AS services,
                   payload->'sales_ticket_numbers' AS "ticketNumbers", payload->'sales_ticket_totals' AS "ticketTotals",
                   payload->'sales_line_items' AS lines, payload->'other_revenue_line_items' AS "otherLines",
                   payload->'other_revenue_documents' AS "otherRevenue",
                   payload->'payroll_summary' AS payroll, payload->'time_corrections' AS corrections,
                   payload->>'job_date' AS "jobDate", payload->>'wo_date' AS "woDate",
                   payload->>'netsuite_status_derived' AS netsuite, payload->>'status_derived' AS derived
            FROM "HandoffRecord"
            WHERE dataset = 'work_order' AND "recordKey" = ${wo.submissionNumber}`
        : [],
      this.prisma.workOrderAsset.findMany({ where: { workOrderId: wo.id }, select: { assetCode: true }, orderBy: { assetCode: 'asc' } }),
      // The client's work order form: schedule, PO / AFE and subcategory (supplement work_order_extras).
      wo.submissionNumber
        ? this.prisma.$queryRaw<Array<{ f: Record<string, string | null> }>>`
            SELECT payload->'fields' f FROM "HandoffRecord"
            WHERE dataset = 'supp_work_order_extras' AND payload->>'submission_number' = ${wo.submissionNumber}
            LIMIT 1`
        : [],
      // Where the work order form was filled in (supplement v7.11 form GPS).
      wo.submissionNumber
        ? this.prisma.$queryRaw<Array<{ lat: string; lng: string; date: string; time: string }>>`
            SELECT payload->>'latitude' lat, payload->>'longitude' lng, payload->>'submission_date' date, payload->>'submission_time' "time"
            FROM "HandoffRecord"
            WHERE dataset = 'supp_form_gps' AND payload->>'form_name' = 'WORK ORDER'
              AND payload->>'submission_number' = ${wo.submissionNumber} AND payload->>'parsed' = 'true'
            LIMIT 1`
        : [],
      this.hoursByPayCycle(id),
      this.vendorPos(wo.id),
      jobLabels(this.prisma, [id]),
    ]);
    const handoff = handoffRows[0];
    const [gps] = gpsRows;
    const ticketNumbers = Array.isArray(handoff?.ticketNumbers) ? handoff.ticketNumbers.filter((n): n is string => typeof n === 'string') : [];
    const [contactId, invoiced] = await Promise.all([
      this.contactIdOf(wo.customer.id, handoff?.name),
      // The client's own invoiced figure per ticket (R3).
      invoicedTotals(this.prisma, ticketNumbers),
    ]);
    const charges = jobCharges({
      client: handoff
        ? {
            ticketNumbers: handoff.ticketNumbers,
            ticketTotals: handoff.ticketTotals,
            lines: handoff.lines,
            otherDocuments: handoff.otherRevenue,
            otherLines: handoff.otherLines,
          }
        : null,
      invoiced,
      tickets: wo.salesTickets,
      quoteAmount: wo.quote ? Number(wo.quote.amount) : null,
      loadedAmount: wo.amount == null ? null : Number(wo.amount),
    });
    // The kinds the approval rule counts, in the order the packet has always listed them.
    const filed = filedForms
      .filter((f) => ['JSA', 'PERMIT', 'OTHER', 'AIR', 'SITE'].includes(f.kind))
      .map((f) => ({
        name: `${FORM_KIND_LABEL[f.kind] ?? f.name} · ${f.date ? fmtShortDate(new Date(f.date)) : '—'}`,
        status: f.draft ? 'DRAFT' : 'SUBMITTED',
        href: f.href,
      }));
    const formsFiled = Boolean(wo.formsCompletedAt) || formsDone(filed.filter((f) => f.status !== 'DRAFT').length, closeout?.forms);
    const forms = filed.length
      ? filed
      : Array.isArray(closeout?.forms)
      ? (closeout.forms as Array<{
          name?: string;
          status?: string;
        }>)
      : // No filed forms and no closeout: show none rather than a made-up checklist.
        [];

    // The closeout's own list, while nothing is filed (as complianceForms below).
    const missingForms = filed.length ? [] : forms.filter((f) => !String(f.status ?? '').toUpperCase().includes('SUBMIT'));

    const closeoutPhotos = Array.isArray(closeout?.photos)
      ? (closeout.photos as Array<{ label?: string; url?: string }>)
      : [];
    const allPhotos = [
      ...linkedPhotos,
      ...closeoutPhotos.flatMap((photo) => {
        const url = typeof photo.url === 'string' ? photo.url : '';
        if (!url.startsWith('https://')) return [];
        return [{ url, kind: null, formName: photo.label ?? null, columnName: null }];
      }),
    ];
    // Signatures are the signers' sign-offs, not pictures of the job.
    const photos = allPhotos.filter((photo) => notSignature(photo) && !/signature/i.test(photo.formName ?? ''));
    const timeRows = Array.isArray(closeout?.timeRows)
      ? (closeout.timeRows as Array<{
          technician?: string;
          clocked?: number;
          billable?: number;
          nonBillable?: number;
        }>)
      : timesheetRows(entries);
    const extras = extrasRows[0]?.f ?? {};
    const field = (key: string) => (extras[key] ?? '').replace(/\s*\r?\n\s*/g, ' · ').trim() || null;
    const jobDay = handoff?.jobDate?.slice(0, 10) ?? wo.serviceDate?.toISOString().slice(0, 10) ?? null;
    // ESTIMATED END DATE is M/D/YYYY (parsed into serviceEndDate by the loader when it is after the job day).
    const endDay = wo.serviceEndDate?.toISOString().slice(0, 10) ?? field('ESTIMATED END DATE')?.replace(/^(\d{2})\/(\d{2})\/(\d{4})$/, '$3-$1-$2') ?? null;
    const scheduleStart = fmtSchedule(wo.scheduledStart ?? ([jobDay, field('BE ON LOCATION BY')].filter(Boolean).join(' ') || null));
    const scheduleEnd = fmtSchedule(wo.scheduledEnd ?? ([endDay, field('ESTIMATED END TIME')].filter(Boolean).join(' ') || null));
    const po = this.poState(wo, { po: field('PO / AFE / COST CODE'), required: field('IS THERE A PO, AFE OR COST CODE REQUIRED?') });
    // A PO typed in the app first, then the client's work order form.
    const poAfe = wo.poNumber?.trim() || pickTicketPo([
      { po: field('PO / AFE / COST CODE'), required: field('IS THERE A PO, AFE OR COST CODE REQUIRED?') },
    ]);
    const fleetAssets = assetLinks.map((link) => link.assetCode);
    const payrollRaw = (handoff?.payroll ?? null) as Record<string, unknown> | null;
    const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
    // Gross pay is sealed (scripts/seal-pay.cjs) and read only on reveal; the plain key is there until that step has run.
    const grossPay =
      reveal && payrollRaw?.matched && wo.submissionNumber
        ? await revealedAmount(this.prisma, 'work_order', wo.submissionNumber, 'gross_pay', payrollRaw.gross_pay)
        : undefined;
    // The handoff warns these totals are not additive: one paycheck can fall inside several jobs' date windows.
    const payrollSummary = payrollRaw?.matched
      ? {
          checks: num(payrollRaw.checks_matched),
          regularHours: num(payrollRaw.regular_hours),
          overtimeHours: num(payrollRaw.overtime_hours),
          ptoHours: num(payrollRaw.pto_hours),
          otherHours: num(payrollRaw.other_hours),
          // Check hours the payroll file does not split into regular / OT / PTO.
          unclassifiedHours: num(payrollRaw.unclassified_hours),
          // This job's own timesheet hours by time type (REGULAR, NON BILLABLE, ON JOB TRAINING).
          jobHours: [...entries.reduce((sums, e) => sums.set(e.category, (sums.get(e.category) ?? 0) + Number(e.hours)), new Map<string, number>())]
            .map(([type, hours]) => ({ type: type.replace(/_/g, ' '), hours: Math.round(hours * 10) / 10 }))
            .filter((g) => g.hours > 0),
          // Restricted pay: hidden unless an admin reveals it.
          grossPay: grossPay ?? null,
          // Revealed, but this server cannot read it (sealed, and the key is not set): not available, never $0.
          grossPayUnavailable: reveal && grossPay === undefined,
          viaAlias: Boolean(payrollRaw.matched_via_alias),
        }
      : null;
    const timeCorrections = Array.isArray(handoff?.corrections)
      ? (handoff.corrections as Array<Record<string, unknown>>).map((row) => ({
          submission: typeof row.submission_number === 'string' ? row.submission_number : null,
          date: typeof row.date === 'string' ? row.date.slice(0, 10) : null,
          clockIn: typeof row.requested_clock_in === 'string' ? row.requested_clock_in : null,
          clockOut: typeof row.requested_clock_out === 'string' ? row.requested_clock_out : null,
          reason: typeof row.reason === 'string' ? row.reason : null,
        }))
      : [];
    const otherRevenue = Array.isArray(handoff?.otherRevenue)
      ? (handoff.otherRevenue as Array<Record<string, unknown>>).map((doc) => ({
          submission: typeof doc.submission_number === 'string' ? doc.submission_number : null,
          form: typeof doc.form === 'string' ? doc.form : null,
          date: typeof doc.date === 'string' ? doc.date.slice(0, 10) : null,
          amount: typeof doc.amount === 'number' ? doc.amount : null,
        }))
      : [];

    const techs = wo.dispatchAssignments
      .filter((d) => d.employee)
      .map((d) => ({
        id: d.employee!.id,
        name: shortEmployeeName(d.employee),
        role: d.employee!.roleTitle ?? 'Technician',
        status: d.status,
        crew: d.employee!.crew,
      }));

    const uniqueTechs: Array<{
      id: string;
      name: string;
      role: string;
      status: string;
      crew: string | null;
    }> = [...new Map(techs.map((t) => [t.id, t])).values()];
    // No dispatch: the client's own tech name text, as the list shows it (not matched to an employee).
    if (!uniqueTechs.length && handoff?.tech) {
      uniqueTechs.push({
        id: 'client-tech',
        name: clientTechName(handoff.tech),
        role: 'Name not confirmed',
        status: 'NAME_NOT_CONFIRMED',
        crew: null,
      });
    }

    // Everyone on the job: dispatched, or with time on it. Hours only for people who have entries.
    const crew = new Map<
      string,
      { id: string | null; name: string; dispatches: Array<{ date: string; start: string | null; end: string | null; status: string }>; hours: number | null }
    >();
    const member = (e: { id: string; firstName: string; lastName: string }) => {
      const row = crew.get(e.id) ?? { id: e.id, name: shortEmployeeName(e), dispatches: [], hours: null };
      crew.set(e.id, row);
      return row;
    };
    for (const d of wo.dispatchAssignments) {
      if (d.employee) member(d.employee).dispatches.push({ date: d.scheduledDate.toISOString(), start: d.startTime, end: d.endTime, status: d.status });
    }
    for (const e of entries) {
      const row = member(e.employee);
      row.hours = (row.hours ?? 0) + Number(e.hours);
    }
    // The client's own tech name, when it matched no employee.
    if (!wo.dispatchAssignments.some((d) => d.employee) && handoff?.tech) {
      crew.set('client-tech', { id: null, name: clientTechName(handoff.tech), dispatches: [], hours: null });
    }

    const totalHours = timeRows.reduce(
      (s, r) => s + Number(r.clocked ?? 0),
      0,
    );
    const billable = timeRows.reduce(
      (s, r) => s + Number(r.billable ?? 0),
      0,
    );
    const nonBillable = timeRows.reduce(
      (s, r) => s + Number(r.nonBillable ?? 0),
      0,
    );

    const ticket = wo.salesTickets[0];
    const lifecycle = [
      'DRAFT',
      'SCHEDULED',
      'DISPATCHED',
      'ACCEPTED',
      'ON_ROUTE',
      'ARRIVED',
      'WORKING',
      'FINISHED',
    ];
    let lifecycleIndex = 0;
    // Steps with evidence on this job; a finished legacy job with no dispatch never went through them.
    const hasDispatch = wo.dispatchAssignments.length > 0;
    const lifecycleReached =
      wo.status === CrmRecordStatus.COMPLETE
        ? [true, Boolean(wo.serviceDate), hasDispatch, wo.dispatchAssignments.some((d) => d.acceptedAt), false, Boolean(wo.eligibilityVerifiedAt), timeRows.length > 0, true]
        : null;
    if (wo.status === CrmRecordStatus.COMPLETE) lifecycleIndex = 7;
    else if (wo.status === CrmRecordStatus.IN_PROGRESS) lifecycleIndex = 6;
    else if (
      wo.dispatchAssignments.some(
        (d) => d.status === DispatchAssignmentStatus.ACCEPTED,
      )
    )
      lifecycleIndex = 3;
    else if (
      wo.dispatchAssignments.some(
        (d) => d.status === DispatchAssignmentStatus.POSTED,
      )
    )
      lifecycleIndex = 2;
    else if (wo.serviceDate) lifecycleIndex = 1;

    // Pay reveals are logged, as on the HR screens (what and where, never the value).
    if (reveal && payrollSummary && opts.actor) await auditPay(this.prisma, opts.actor, 'REVEAL', `Work order ${wo.code} gross pay`);

    const audit: Array<{
      id: string;
      at: string;
      label: string;
    }> = [
      {
        id: 'created',
        // Imported jobs: when the work order form was filled in, not when it was imported.
        // wo_date is the yard's wall-clock time ("2024-09-25T13:57:06").
        at: handoff?.woDate && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(handoff.woDate)
          ? new Date(
              yardDayStart(handoff.woDate.slice(0, 10)).getTime() +
                (Number(handoff.woDate.slice(11, 13)) * 3600 + Number(handoff.woDate.slice(14, 16)) * 60 + (Number(handoff.woDate.slice(17, 19)) || 0)) * 1000,
            ).toISOString()
          : wo.createdAt.toISOString(),
        label: handoff?.woDate ? `Work order ${wo.code} form submitted` : `Work order ${wo.code} created`,
      },
    ];
    if (wo.crewAssignedAt) {
      audit.push({
        id: 'crew',
        at: wo.crewAssignedAt.toISOString(),
        label: 'Crew assigned',
      });
    }
    if (wo.formsCompletedAt) {
      audit.push({
        id: 'forms',
        at: wo.formsCompletedAt.toISOString(),
        label: 'Required forms completed',
      });
    }
    for (const st of wo.salesTickets.slice(0, 3)) {
      // Imported tickets: the ticket's job date (or the WO service date), not when it was imported.
      const jobDate = /^\d{4}-\d{2}-\d{2}/.test(st.jobDateLabel ?? '') ? `${st.jobDateLabel!.slice(0, 10)}T00:00:00.000Z` : null;
      audit.push({
        id: `st-${st.id}`,
        at: jobDate ?? (handoff && wo.serviceDate ? wo.serviceDate.toISOString() : st.createdAt.toISOString()),
        label: `Sales ticket ${st.code} · ${st.status}`,
      });
    }
    audit.sort(
      (a, b) => new Date(b.at).getTime() - new Date(a.at).getTime(),
    );

    return {
      data: {
        id: wo.id,
        code: wo.code,
        // From the client's handoff (recordKind is set only by the loader), not made in the app.
        imported: wo.recordKind != null,
        /** First to last day of the job, as on the work order list. */
        jobDays: jobRange([wo.serviceDate, wo.serviceEndDate, ...wo.dispatchAssignments.map((d) => d.scheduledDate), ...entries.map((e) => e.workDate)]),
        rigNumber: handoff?.rig ?? null,
        // The client's site text, for a job that matched no site in the list.
        siteText: wo.location ? null : (handoff?.site ?? null),
        contactId,
        po: { number: po.poNumber, required: po.required, notRequired: po.clientAnswer === 'NO', missing: po.missing },
        formLocation: gps ? { lat: Number(gps.lat), lng: Number(gps.lng) } : null,
        crew: [...crew.values()].map((c) => ({ ...c, hours: c.hours == null ? null : Math.round(c.hours * 100) / 100 })),
        timeEntries: entries.map((e) => ({
          id: e.id,
          employeeId: e.employee.id,
          name: shortEmployeeName(e.employee),
          date: e.workDate.toISOString(),
          clockIn: e.clockIn,
          clockOut: e.clockOut,
          hours: Number(e.hours),
          billable: e.billable,
        })),
        // Newest first; calibration reports sit on the client's own row.
        forms: uniqueForms([...calibrationForms(handoff?.services), ...filedForms]).sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '')),
        charges,
        vendorPos,
        canApprove: formsFiled,
        openItems: openItems({
          status: wo.status,
          crew: wo.dispatchAssignments.length,
          formsDone: formsFiled,
          missingForms: missingForms.map((f) => f.name ?? 'Form'),
          closeout,
          tickets: wo.salesTickets,
          poMissing: po.missing,
        }),
        missingForms: missingForms.map((f) => f.name ?? 'Form'),
        title: wo.title,
        status: wo.status,
        jobLabel: labels.get(id) ?? null,
        category: wo.category,
        serviceDate: wo.serviceDate?.toISOString() ?? null,
        scheduledStart: scheduleStart,
        scheduledEnd: scheduleEnd,
        notes: wo.notes,
        amount: wo.amount != null ? Number(wo.amount) : null,
        // Restricted: the phone is masked here too, as in jobInfo.
        customer: { ...wo.customer, phone: reveal ? wo.customer.phone : maskLast4(wo.customer.phone) },
        location: wo.location,
        locationLabel: wo.location ? locationLabelOf(wo.location) : null,
        quote: wo.quote,
        assignedRep: wo.assignedRep
          ? {
              ...wo.assignedRep,
              name: shortPersonName(wo.assignedRep),
            }
          : null,
        lifecycle,
        lifecycleIndex,
        lifecycleReached,
        lifecycleCurrent: lifecycle[lifecycleIndex],
        canReveal: Boolean(opts.canReveal),
        revealed: reveal,
        tags: [
          ...(wo.status === CrmRecordStatus.NEEDS_REVIEW
            ? ['HOURS REVIEW']
            : []),
          // Finished jobs have nothing pending.
          ...(wo.status !== CrmRecordStatus.COMPLETE && !wo.formsCompletedAt && !filed.length ? ['LOGS PENDING'] : []),
          ...(handoff?.derived === 'LEGACY_IMPORTED' ? ['LEGACY IMPORT'] : []),
        ],
        jobInfo: {
          jobType: woJobType(wo),
          // Handoff rows with no title carry the submission number there.
          // The client's subcategory; app-made jobs keep it in the title (when it is not just the job type).
          subcategory:
            field('FIELD SERVICE SUBCATEGORY') ??
            ((!wo.submissionNumber && wo.title && wo.title.trim().toUpperCase() !== woJobType(wo) && wo.title) || '—'),
          start: wo.serviceDate?.toISOString() ?? null,
          end: scheduleEnd,
          poAfe,
          contact: handoff?.name?.trim() || '—',
          // Restricted: last 4 unless an admin reveals it.
          phone: reveal ? handoff?.phone?.trim() || wo.customer.phone || null : maskLast4(handoff?.phone || wo.customer.phone),
          phoneMasked: !reveal && Boolean((handoff?.phone || wo.customer.phone)?.trim()),
        },
        complianceForms: forms.map((f, i) => ({
          id: `form-${i}`,
          name: (f.name ?? `Form ${i + 1}`).toUpperCase(),
          status: (f.status ?? 'PENDING').toUpperCase(),
          href: 'href' in f && typeof f.href === 'string' ? f.href : null,
        })),
        revenueSource: wo.revenueSource?.trim() || null,
        submissionNumber: wo.submissionNumber,
        fleetAssets,
        payrollSummary,
        timeCorrections,
        otherRevenue,
        photos: {
          count: photos.length,
          label: photos.length
            ? `${photos.length} photo${photos.length === 1 ? '' : 's'} linked from the job file`
            : 'No photos yet',
          items: photos,
        },
        signatures: {
          technician: uniqueTechs[0]?.name ?? '—',
          customer: wo.customer.name,
          captured: Boolean(wo.formsCompletedAt) || allPhotos.some((photo) => photo.kind === 'signature'),
        },
        gpsTrail: {
          entered: gps ? `Work order form at ${gps.lat}, ${gps.lng} (${gps.date} ${gps.time})` : 'No GPS on the work order form',
          arrived: wo.eligibilityVerifiedAt
            ? fmtShortDate(wo.eligibilityVerifiedAt)
            : '—',
          departed: '—',
        },
        // Clocked time only; what was billed is on the ticket (billing.billedHours), never shown as clocked.
        timeSummary: {
          total: totalHours,
          billable,
          nonBillable,
          technicians: uniqueTechs.map((t) => t.name).join(', ') || '—',
          rows: timeRows,
        },
        salesTickets: wo.salesTickets.map((st) => ({
          id: st.id,
          code: st.code,
          status: st.status,
          serviceItem: st.serviceItem,
          hours: Number(st.submittedHours),
          value: Number(st.adjustedValue ?? st.submittedValue),
          employee: shortEmployeeName(st.employee),
        })),
        technicians: uniqueTechs,
        billing: {
          totalHours,
          billedHours: Number(ticket?.submittedHours ?? 0),
          exception:
            ticket &&
            ticket.status !== SalesTicketStatus.APPROVED &&
            ticket.status !== SalesTicketStatus.ADJUSTED
              ? 'OPEN BILLING EXCEPTION'
              : null,
        },
        hoursByPayCycle: hoursByCycle.data,
        audit,
        // The handoff's own NetSuite status (PRE_PLATFORM = before the platform) wins over the app's rule.
        netsuiteStatus: handoff?.netsuite
          ? handoff.netsuite.replace(/_/g, ' ')
          : wo.formsCompletedAt
          ? 'READY TO SYNC'
          : 'PENDING HOURS REVIEW',
        closeRule:
          'This WO advances to closed on sales ticket approval / submission. Manual cancel or hold requires a reason.',
        stillRequiredBeforeDispatch: this.computeStillRequired(wo),
        // The client's approver on handoff jobs; the app records none yet.
        approvedBy: handoff?.approvedBy?.trim() || '—',
        generatedAt: new Date().toISOString(),
      },
    };
  }

  async hoursByPayCycle(id: string) {
    const wo = await this.ensureExists(id);
    const entries = await this.prisma.timeEntry.findMany({
      where: { workOrderCode: wo.code, archivedAt: null, duplicateOfId: null },
      select: { workDate: true, hours: true },
      orderBy: { workDate: 'asc' },
    });
    const cycles = entries.length
      ? await this.prisma.payCycle.findMany({
          where: {
            startDate: { lte: entries[entries.length - 1].workDate },
            endDate: { gte: entries[0].workDate },
          },
          orderBy: { startDate: 'desc' },
        })
      : [];
    // Hours land in the pay cycle that holds the work date; older handoff dates fall back to their pay week.
    const buckets = new Map<string, { id: string; label: string; code: string; days: Map<string, number> }>();
    for (const entry of entries) {
      const cycle = cycles.find((c) => entry.workDate >= c.startDate && entry.workDate <= c.endDate);
      const weekStart = new Date(entry.workDate.getTime() - entry.workDate.getUTCDay() * 86_400_000);
      const start = cycle?.startDate ?? weekStart;
      const end = cycle?.endDate ?? new Date(weekStart.getTime() + 6 * 86_400_000);
      const key = cycle?.id ?? `week-${weekStart.toISOString().slice(0, 10)}`;
      const bucket = buckets.get(key) ?? {
        id: key,
        label: `${fmtShortDate(start)}-${fmtShortDate(end)} ${cycle ? 'PAY CYCLE' : 'PAY WEEK'}`,
        code: cycle?.code ?? key,
        days: new Map<string, number>(),
      };
      const date = fmtShortDate(entry.workDate);
      bucket.days.set(date, (bucket.days.get(date) ?? 0) + Number(entry.hours));
      buckets.set(key, bucket);
    }

    return {
      data: {
        workOrderId: id,
        cycles: [...buckets.values()].reverse().map((b) => {
          const days = [...b.days].map(([date, hours]) => ({ date, hours: Math.round(hours * 100) / 100 }));
          return {
            id: b.id,
            label: b.label,
            code: b.code,
            // exact hours summed, rounded once (summing rounded days drifts from the work order's total)
            totalHours: Math.round([...b.days.values()].reduce((s, h) => s + h, 0) * 100) / 100,
            days,
          };
        }),
        boundaryLabel: 'BOUNDARY',
      },
    };
  }

  /** JSAs, permits, mobile forms and site records filed per work order: the list's Docs column and the approval rule. */
  private async filedCounts(rows: Array<{ id: string; code: string }>) {
    const counts = new Map<string, number>();
    if (!rows.length) return counts;
    const codeById = new Map(rows.map((r) => [r.id, r.code]));
    const [submissions, siteRecords] = await Promise.all([
      this.prisma.safetyFormSubmission.groupBy({
        by: ['workOrderId'],
        where: { workOrderId: { in: [...codeById.keys()] }, NOT: { status: 'DRAFT' } },
        _count: { _all: true },
      }),
      this.prisma.$queryRaw<Array<{ code: string; n: number }>>`
        SELECT payload->>'wo_number' AS code, count(*)::int AS n
        FROM "HandoffRecord"
        WHERE dataset IN ('air_report', 'equipment_inspection') AND payload->>'wo_number' = ANY(${[...codeById.values()]})
        GROUP BY 1`,
    ]);
    for (const s of submissions) {
      const code = s.workOrderId ? codeById.get(s.workOrderId) : undefined;
      if (code) counts.set(code, (counts.get(code) ?? 0) + s._count._all);
    }
    for (const r of siteRecords) counts.set(r.code, (counts.get(r.code) ?? 0) + r.n);
    return counts;
  }

  /**
   * Every form filed on a job that the app has linked to it: JSAs, permits and mobile forms, air reports, site
   * equipment inspections, asset inspections, documentation submittals and audits. Calibration reports are on the
   * client's own row (calibrationForms).
   */
  private async filedDocuments(workOrderId: string, code: string): Promise<FiledForm[]> {
    const [submissions, siteRecords, inspections] = await Promise.all([
      this.prisma.safetyFormSubmission.findMany({
        where: { workOrderId },
        orderBy: { submittedAt: 'asc' },
        select: { id: true, code: true, status: true, submittedAt: true, submittedByName: true, meta: true, values: true, form: { select: { title: true, code: true } } },
      }),
      // A submittal is opened by its number, "-2", "-3" ... for the later rows of one paper form (safety-live.sync mapSubmittal).
      this.prisma.$queryRaw<Array<{ dataset: string; at: string | null; ref: string | null; type: string | null; by: string | null }>>`
        SELECT dataset, payload->>'date' AS at,
               COALESCE(payload->>'report_id', payload->>'inspection_id', payload->>'audit_id', payload->>'id') AS ref,
               COALESCE(payload->>'monitoring_type', payload->>'inspection_category', payload->>'source_form') AS type,
               COALESCE(payload->>'technician', payload->>'auditor') AS by
        FROM "HandoffRecord"
        WHERE dataset IN ('air_report', 'equipment_inspection', 'audit') AND payload->>'wo_number' = ${code}
        UNION ALL
        SELECT 'submittal', at, CASE WHEN paper THEN 'PDS ' ELSE '' END || number || CASE WHEN n > 1 THEN '-' || n ELSE '' END, type, by
        FROM (
          SELECT payload->>'wo_number' AS wo, payload->>'submission_date' AS at, trim(payload->>'submission_number') AS number,
                 payload->>'form_name' ILIKE 'PAPER%' AS paper, NULLIF(trim(payload->'fields'->>'DOCUMENTATION TYPE'), '') AS type, payload->>'employee_name' AS by,
                 row_number() OVER (PARTITION BY payload->>'form_name' ILIKE 'PAPER%', trim(payload->>'submission_number')
                   ORDER BY payload->>'submission_date' DESC, payload->>'form_name', (payload->>'source_row')::int) AS n
          FROM "HandoffRecord" WHERE dataset = 'supp_document_submittals'
        ) s WHERE wo = ${code}
        UNION ALL
        -- Equipment forms (rentals, assets not in our list) and calibration reports: a row per item, one form per number.
        SELECT dataset, min(payload->>'submission_date'), payload->>'submission_number', min(payload->>'form_name'), min(payload->>'employee_name')
        FROM "HandoffRecord"
        WHERE dataset IN ('supp_fleet_inspection_details', 'supp_calibration_gas_readings') AND payload->>'wo_number' = ${code}
        GROUP BY dataset, payload->>'submission_number'`,
      this.prisma.fleetInspection.findMany({
        where: { workOrderId, archivedAt: null },
        orderBy: { assetCode: 'asc' },
        select: { id: true, assetCode: true, result: true, formName: true, type: true, submissionNumber: true, inspectorName: true, inspectedAt: true },
      }),
    ]);
    const by = (name: string | null) => (name?.trim() ? clientTechName(name) : null);
    const forms = submissions.map((s): FiledForm => {
      const meta = (s.meta ?? {}) as { kind?: string; permitType?: string | null };
      // The client's forms are known by their GoCanvas number, the app's by code.
      const handoffNumber = (s.values as { submission_number?: unknown } | null)?.submission_number;
      const isPermit = /JSA|PERMIT|PTW/i.test(`${s.form.title} ${s.form.code}`) || meta.kind === 'JSA' || meta.kind === 'PERMIT';
      const permitId = typeof handoffNumber === 'string' && handoffNumber ? handoffNumber : isPermit && s.status !== 'DRAFT' ? s.code : null;
      return {
        kind: meta.kind === 'JSA' || meta.kind === 'PERMIT' ? meta.kind : 'OTHER',
        name:
          meta.kind === 'JSA'
            ? 'Job Safety Analysis'
            : meta.kind === 'PERMIT'
              ? `Permit · ${(meta.permitType ?? 'Work permit').replace(/_/g, ' ')}`
              : s.form.title,
        id: s.status === 'DRAFT' ? null : s.id,
        number: permitId ?? s.code,
        date: s.submittedAt?.toISOString() ?? null,
        by: by(s.submittedByName),
        draft: s.status === 'DRAFT',
        href: permitId ? `/forms/${s.id}` : null,
      };
    });
    const kinds: Record<string, { kind: FiledForm['kind']; record: RecordKind; page: string }> = {
      air_report: { kind: 'AIR', record: 'air', page: '/safety/compliance-documents' },
      equipment_inspection: { kind: 'SITE', record: 'site', page: '/safety/compliance-documents' },
      submittal: { kind: 'SUBMITTAL', record: 'submittal', page: '/safety/compliance-documents' },
      audit: { kind: 'AUDIT', record: 'audit', page: '/safety/audits' },
      supp_fleet_inspection_details: { kind: 'ASSET', record: 'asset', page: '' },
      supp_calibration_gas_readings: { kind: 'CALIBRATION', record: 'calibration', page: '' },
    };
    // Numbers already listed: by asset below, or as the site inspection a calibration was part of.
    const listed = new Set([...inspections.map((i) => i.submissionNumber), ...siteRecords.filter((r) => kinds[r.dataset].page).map((r) => r.ref)]);
    for (const r of siteRecords) {
      const { kind, record, page } = kinds[r.dataset];
      if (!page && listed.has(r.ref)) continue;
      forms.push({
        kind,
        id: r.ref ? recordFormId(record, r.ref) : null,
        name: r.type?.replace(/_/g, ' ') ?? FORM_KIND_LABEL[kind] ?? (kind === 'CALIBRATION' ? 'Calibration report' : 'Document'),
        number: r.ref,
        date: r.at && !Number.isNaN(Date.parse(r.at)) ? r.at : null,
        by: by(r.by),
        draft: false,
        href: r.ref && page ? `${page}/${encodeURIComponent(r.ref)}` : null,
      });
    }
    return [...forms, ...assetForms(inspections.map((i) => ({ ...i, inspectorName: clientTechName(i.inspectorName) })))];
  }

  /**
   * The contact page of the name on the client's work order. Several contacts of one customer can share a name: the
   * primary one wins, then the lowest id, the same one whose page lists this job (contacts.service ownedCustomerIds).
   */
  private async contactIdOf(customerId: string, name: string | null | undefined) {
    if (!name?.trim()) return null;
    const matches = await this.prisma.contact.findMany({
      where: {
        archivedAt: null,
        fullName: { equals: name.trim(), mode: 'insensitive' },
        OR: [{ primaryCustomerId: customerId }, { customers: { some: { customerId } } }],
      },
      orderBy: { id: 'asc' },
      select: { id: true, isPrimary: true, primaryCustomerId: true },
    });
    return (matches.find((c) => c.isPrimary && c.primaryCustomerId === customerId) ?? matches[0])?.id ?? null;
  }

  /** The time on this work order, oldest first. */
  private timeEntries(code: string) {
    return this.prisma.timeEntry.findMany({
      where: { workOrderCode: code, archivedAt: null, duplicateOfId: null },
      orderBy: [{ workDate: 'asc' }, { clockIn: 'asc' }, { id: 'asc' }],
      select: {
        id: true, workDate: true, clockIn: true, clockOut: true, hours: true, billable: true, category: true,
        employee: { select: { id: true, firstName: true, lastName: true } },
      },
    });
  }

  async exportPacket(id: string, dto: ExportJobPacketDto) {
    const packet = await this.jobPacket(id);
    const include = new Set(
      (dto.include?.length
        ? dto.include
        : [
            'JOB_DETAILS',
            'COMPLIANCE_FORMS',
            'SIGNATURES',
            'SALES_TICKET',
            'CORRECTIONS',
            'TIME_SUMMARY',
            'PHOTOS',
            'GPS_TRAIL',
          ]
      ).map((s) => s.toUpperCase()),
    );
    const watermark = dto.watermark ?? 'DRAFT';
    const p = packet.data;

    const sections: Array<{ key: string; title: string; body: string }> = [];
    if (include.has('JOB_DETAILS')) {
      sections.push({
        key: 'JOB_DETAILS',
        title: 'Job Details',
        body: `${p.jobInfo.jobType} · ${p.scheduledStart ?? '—'} - ${p.scheduledEnd ?? '—'} · ${p.jobInfo.contact}${p.jobInfo.phone ? `, ${p.jobInfo.phone}` : ''}`,
      });
    }
    if (include.has('TIME_SUMMARY')) {
      sections.push({
        key: 'TIME_SUMMARY',
        title: 'Time Summary',
        body: `Total ${p.timeSummary.total.toFixed(1)} h · Billable ${p.timeSummary.billable.toFixed(1)} h · Non-billable ${p.timeSummary.nonBillable.toFixed(1)} h · ${p.timeSummary.technicians}`,
      });
    }
    if (include.has('COMPLIANCE_FORMS')) {
      sections.push({
        key: 'COMPLIANCE_FORMS',
        title: `Compliance Forms (${p.complianceForms.length})`,
        body: p.complianceForms.map((f) => f.name).join(', ') || 'No forms filed',
      });
    }
    if (include.has('PHOTOS')) {
      sections.push({
        key: 'PHOTOS',
        title: `Photos (${p.photos.count})`,
        body: p.photos.label,
      });
    }
    if (include.has('SIGNATURES')) {
      sections.push({
        key: 'SIGNATURES',
        title: 'Signatures',
        body: `Technician - ${p.signatures.technician} · Customer rep - ${p.signatures.customer}${p.signatures.captured ? ' · both captured' : ''}`,
      });
    }
    if (include.has('GPS_TRAIL')) {
      sections.push({
        key: 'GPS_TRAIL',
        title: 'GPS Trail',
        body: `${p.gpsTrail.entered} · Arrived ${p.gpsTrail.arrived} · Departed ${p.gpsTrail.departed}`,
      });
    }
    if (include.has('SALES_TICKET') && p.salesTickets[0]) {
      const st = p.salesTickets[0];
      sections.push({
        key: 'SALES_TICKET',
        title: 'Sales Ticket',
        body: `${st.code} · ${st.hours.toFixed(1)}h ${st.serviceItem} · $${st.value.toLocaleString()}`,
      });
    }
    if (include.has('CORRECTIONS') || include.has('CORRECTIONS_AND_ADDENDA')) {
      sections.push({
        key: 'CORRECTIONS',
        title: 'Corrections and Addenda',
        body: p.timeCorrections.length
          ? p.timeCorrections.map((c) => `${c.date ?? '—'} ${c.clockIn ?? '—'}-${c.clockOut ?? '—'}${c.reason ? ` (${c.reason})` : ''}`).join(' · ')
          : 'No time corrections on file',
      });
    }
    if (include.has('PURCHASE_ORDERS')) {
      sections.push({
        key: 'PURCHASE_ORDERS',
        title: 'Purchase Orders',
        body: p.jobInfo.poAfe ? `PO / AFE ${p.jobInfo.poAfe}` : 'No PO / AFE on file',
      });
    }
    if (include.has('INTERNAL_NOTES')) {
      sections.push({
        key: 'INTERNAL_NOTES',
        title: 'Internal Notes',
        body: p.notes ?? '—',
      });
    }

    const counts = {
      complianceForms: p.complianceForms.length,
      photos: p.photos.count,
    };

    return {
      data: {
        workOrderId: id,
        code: p.code,
        watermark,
        include: [...include],
        counts,
        preview: {
          brand: 'DARK HORSE SAFETY',
          title: 'Job Packet',
          subtitle:
            'Compiled export for customer delivery — includes selected sections below.',
          workOrderLabel: 'Work Order',
          workOrderCode: p.code,
          locationLine: `${p.customer.name}${p.locationLabel ? ` · ${p.locationLabel}` : ''}`,
          sections,
          footerLeft: [
            `Submitted ${p.complianceForms
              .filter((f) => f.status.includes('SUBMIT'))
              .map((f) => f.name)
              .slice(0, 2)
              .join(' · ') || '—'} · Sales ticket ${p.salesTickets[0]?.code ?? '—'}`,
            'All media and forms locked to submission · Report',
            `Generated ${new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/Chicago' }).toUpperCase()}`,
          ],
          approvedBy: p.approvedBy,
        },
      },
    };
  }

  async requestDocument(id: string, dto: RequestDocumentDto) {
    const wo = await this.ensureExists(id);
    const name = dto.documentName.trim();
    if (!name) {
      throw new BadRequestException({
        code: 'DOCUMENT_REQUIRED',
        message: 'Document name is required',
      });
    }
    const description = (dto.description ?? '').trim();
    const note = `[DOC REQUEST ${yardTodayYmd()}] ${name}${description ? ` — ${description}` : ''}`;
    const updated = await this.prisma.workOrder.update({
      where: { id },
      data: {
        notes: wo.notes ? `${wo.notes}\n${note}` : note,
      },
    });
    return {
      data: {
        id: updated.id,
        documentName: name,
        description,
        status: 'REQUESTED',
        // Recorded on the work order only: nobody is messaged.
        message: `Request for ${name} noted on ${updated.code}`,
      },
    };
  }

  /**
   * Create form pickers, searched on the server (customers, locations, quotes, technicians): up to 25 matches for
   * `q`, or the one record `id` (a link's ?customerId= / ?locationId=). Technicians are current staff only
   * (no EXT- / TRN- training contacts), as on the HR screens.
   */
  async formSearch(params: { kind?: string; q?: string; id?: string; customerId?: string }) {
    const q = params.q?.trim() || undefined;
    const id = params.id?.trim() || undefined;
    const take = id ? 1 : 25;
    if (params.kind === 'customer') {
      const rows = await this.prisma.customer.findMany({
        where: { archivedAt: null, ...(id ? { id } : q ? { OR: [{ name: containsCi(q) }, { code: containsCi(q) }] } : {}) },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        take,
        select: { id: true, name: true },
      });
      return { data: rows.map((c) => ({ value: c.id, label: c.name.toUpperCase() })) };
    }
    if (params.kind === 'location') {
      const rows = await this.prisma.location.findMany({
        where: {
          archivedAt: null,
          ...(params.customerId ? { customerId: params.customerId } : {}),
          ...(id ? { id } : q ? { OR: [{ name: containsCi(q) }, { county: containsCi(q) }, { city: containsCi(q) }] } : {}),
        },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        take,
        select: { id: true, name: true, customerId: true, state: true, county: true },
      });
      return {
        data: rows.map((l) => ({ value: l.id, label: l.name.toUpperCase(), customerId: l.customerId, meta: [l.county, l.state].filter(Boolean).join(', ') })),
      };
    }
    if (params.kind === 'quote') {
      if (!params.customerId && !id) return { data: [] };
      const rows = await this.prisma.quote.findMany({
        where: {
          archivedAt: null,
          status: { in: CONVERTIBLE_QUOTE_STATUSES },
          ...(params.customerId ? { customerId: params.customerId } : {}),
          ...(id ? { id } : q ? { quoteNumber: containsCi(q) } : {}),
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        take,
        select: { id: true, quoteNumber: true, status: true, customerId: true, amount: true },
      });
      return {
        data: rows.map((r) => ({ value: r.id, label: r.quoteNumber, customerId: r.customerId, status: r.status, amount: r.amount != null ? Number(r.amount) : null })),
      };
    }
    if (params.kind === 'technician') {
      const staff = await currentStaffWhere(this.prisma);
      const rows = await this.prisma.employee.findMany({
        where: {
          AND: [
            staff,
            id ? { id } : q ? { OR: [{ firstName: containsCi(q) }, { lastName: containsCi(q) }, { displayName: containsCi(q) }] } : {},
          ],
        },
        orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }, { id: 'asc' }],
        take,
        select: { id: true, firstName: true, lastName: true, roleTitle: true },
      });
      return { data: rows.map((e) => ({ value: e.id, label: shortEmployeeName(e), role: e.roleTitle })) };
    }
    throw new BadRequestException({ code: 'BAD_KIND', message: 'kind must be customer, location, quote or technician' });
  }

  async formOptions() {
    const [trucks, jobTypeRows, appJobTypeRows, pricingRules] = await Promise.all([
      this.prisma.employee.findMany({
        where: { archivedAt: null, assignedTruck: { not: null } },
        distinct: ['assignedTruck'],
        select: { assignedTruck: true },
        take: 50,
      }),
      this.prisma.workOrder.findMany({
        where: { archivedAt: null, jobType: { not: null } },
        distinct: ['jobType'],
        select: { jobType: true },
      }),
      // App-made orders keep the job type in category.
      this.prisma.workOrder.findMany({
        where: { archivedAt: null, submissionNumber: null, category: { not: null } },
        distinct: ['category'],
        select: { category: true },
      }),
      this.prisma.pricingRule.findMany({
        where: { archivedAt: null, status: CrmRecordStatus.ACTIVE },
        orderBy: [{ serviceItem: 'asc' }],
        select: { id: true, serviceItem: true, rate: true, unit: true, customerId: true },
      }),
    ]);

    const truckLabels = trucks
      .map((t) => t.assignedTruck)
      .filter(Boolean)
      .map((t) => String(t));
    const jobTypes = [
      ...new Set(
        [...jobTypeRows.map((r) => r.jobType), ...appJobTypeRows.map((r) => r.category)]
          .map((v) => v?.trim().toUpperCase())
          .filter((v): v is string => !!v),
      ),
    ].sort();

    // Customers, locations, quotes and technicians are searched on the server (formSearch), not capped lists.
    return {
      data: {
        // The form's select adds its own "Select…" placeholder.
        trucks: truckLabels.map((t) => ({ value: t, label: t.toUpperCase() })),
        jobTypes: jobTypes.map((v) => ({ value: v, label: v })),
        // No subcategory or asset-package catalogue exists in the data yet.
        subcategories: [] as { value: string; label: string }[],
        assetPackages: [] as { value: string; label: string }[],
        assetItems: [] as { packageId: string; name: string; status: string; tone: string }[],
        pricingRules: pricingRules.map((p) => {
          const label = `${p.serviceItem} - $${Number(p.rate).toLocaleString('en-US')}${p.unit ? ` / ${p.unit}` : ''}`.toUpperCase();
          return { value: label, label, customerId: p.customerId };
        }),
        // Fixed catalogue: the app's three required-form types and their gates; none is ticked for the user.
        requiredForms: [
          {
            id: 'jsa',
            label: 'JSA',
            gate: 'HARD GATE · BEFORE CLOCK-IN',
            defaultChecked: false,
          },
          {
            id: 'ptw',
            label: 'PERMIT TO WORK',
            gate: 'HARD GATE · BEFORE CLOCK-IN',
            defaultChecked: false,
          },
          {
            id: 'aqt',
            label: 'AIR QUALITY TESTING',
            gate: 'REQUIRED · BEFORE CLOSEOUT',
            defaultChecked: false,
          },
        ],
      },
    };
  }
}
