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
import { assertNotClientRecord, isClientRecord } from '../../common/client-record';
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
import { billedByJob, invoicedTotals, ticketTotals } from '../common/job-billing';
import { allowCustomer, CUSTOMER_FACTS, customerChecks, customerNotes, customerWords, notePassedCustomer, type CustomerCheck } from '../common/customer-check';
import { isJobLabel, jobLabels } from '../common/job-label';
import { REAL_WORK_ORDER } from '../common/open-jobs.util';
import { accountOwnerWhere } from '../common/rep.util';
import { countJobs, formsOf, jobFacts, jobTypeWhere, NOBODY, paperwork } from './job-list';
import { answerStatus, declinedJobs, unansweredJobs } from '../../operations/dispatch/response-window';
import { MOVE_TO, SHOWN_ONLY, assignHref, dispatchRefusal, judgeMove, nextStep, shownStatus, shownStatusWhere, type JobOnCalendar } from './job-flow';
import { appPosOf, BLOCKING_TICKETS, cancelPos, markTime, openTime, refuseTicket, reopenQuote } from './job-cancel';
import { JobEditService } from './job-edit.service';
import { JobFlowService } from './job-flow.service';
import { jobTrucks, noteTruck, truckJobWhere } from './job-trucks';
import { chosenTrucks } from '../../fleet/trucks/trucks.snapshot';
import { formNames, jobsMissingPo, poDay, poDayLabel, poState, poStatusLabel } from './job-po';
import { ReadinessService } from '../../fleet/readiness/readiness.service';
import { MobileSettingsLink, START_ALLOWED } from '../../mobile/mobile-settings-link.service';
import { filedFormCounts, recordFormCounts, returnedForm } from '../../operations/common/filed-forms';
import type { Check } from '../../operations/dispatch/checks';
import { DispatchChecks, JOB_FACTS, type Asked } from '../../operations/dispatch/checks.service';
import { clockTime } from '../../operations/dispatch/job-hours';
import { poTotal } from '../../operations/common/po-total';
import { OFFICE_LINES, ticketValue } from '../../operations/common/ticket-packet';
import { MailService } from '../../auth/mail.service';
import { yardDayRangeWhere, yardDayStart, yardTodayYmd, yardYmd } from '../../common/utils/yard-time.util';
import { periodCalendar, periodInfo, resolvePeriod } from '../../common/utils/period.util';
import { actorName, sealedAmount } from '../../hr/payroll-review/cycle-checks';
import { currentStaffWhere } from '../../hr/employees/staff';
import type { ConvertQuoteToWorkOrderDto } from '../quotes/dto/quote.dto';
import { recordFormId, type RecordKind } from '../../forms/form-records';
import { jobTypeNames, ruleAsks } from '../../forms/required-forms';
import { assetForms, calibrationForms, jobCharges, openItems, uniqueForms, type FiledForm } from './work-order-detail';
import { jobOverview } from './job-overview';
import {
  AttachPurchaseOrderDto,
  CancelWorkOrderDto,
  CreateWorkOrderDto,
  ExportJobPacketDto,
  AllowStartDto,
  HoldCancelWorkOrderDto,
  ReleaseWorkOrderDto,
  RequestDocumentDto,
  RequestPurchaseOrderDto,
  TechnicianTruckDto,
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

export type ConvertEligibilityCheck = Omit<CustomerCheck, 'key'> & { key: CustomerCheck['key'] | 'pricing' | 'formRules' | 'quoteStatus' };

const quoteUsed = () => new ConflictException({ code: 'ALREADY_CONVERTED', message: 'This quote has already been converted to a work order' });

/** What the quote says the job costs, kept on the job as it was. */
const pricesOf = (quote: { amount: Prisma.Decimal; lineItems: Array<{ item: string; quantity: Prisma.Decimal | number; rate: Prisma.Decimal; amount: Prisma.Decimal }> }) => ({
  amount: Number(quote.amount),
  lineItemsSnapshot: quote.lineItems.map((li): LineSnapshot => ({ item: li.item, quantity: Number(li.quantity), rate: Number(li.rate), amount: Number(li.amount) })),
});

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

/** Job range in days from its date-only start and end ("YYYY-MM-DD" compare as text). */
export function jobRange(days: Array<Date | null | undefined>) {
  const ymds = days.filter((d): d is Date => d instanceof Date).map((d) => d.toISOString().slice(0, 10)).sort();
  if (!ymds.length) return null;
  const start = ymds[0];
  const end = ymds[ymds.length - 1];
  const span = Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000) + 1;
  return { start: new Date(`${start}T00:00:00.000Z`), end: new Date(`${end}T00:00:00.000Z`), span };
}

/** Client records, and completed and cancelled work orders, are read-only. */
function assertWritable(wo: { code: string; status: CrmRecordStatus; recordKind: string | null }, action: string) {
  assertNotClientRecord('JOB', wo);
  if (wo.status === CrmRecordStatus.COMPLETE || wo.status === CrmRecordStatus.ARCHIVED) {
    throw new ConflictException({
      code: 'WORK_ORDER_READ_ONLY',
      message: `${wo.code} is ${wo.status === CrmRecordStatus.COMPLETE ? 'complete' : 'cancelled'}, so it can't be ${action}.`,
    });
  }
}

/** A customer PO can still come in after the job is complete: billing waits for it. Never on a client or cancelled job. */
function assertPoWritable(wo: { code: string; status: CrmRecordStatus; recordKind: string | null }) {
  assertNotClientRecord('JOB', wo);
  if (wo.status === CrmRecordStatus.ARCHIVED) {
    throw new ConflictException({ code: 'WORK_ORDER_READ_ONLY', message: `${wo.code} is cancelled, so its PO can't be changed.` });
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
 * The client's list spells STANDBY without its D; shown right.
 */
export function woJobType(wo: { jobType: string | null; category: string | null; submissionNumber: string | null }) {
  return (wo.jobType || (wo.submissionNumber && wo.category !== 'RIG' ? null : wo.category) || '—').toUpperCase().replace('STANBY', 'STANDBY');
}

/** A safety or site form is filed, or nothing on the closeout's list is left to send. The job's own needed forms are asked separately. */
function formsDone(filed: number, closeoutForms: unknown) {
  const forms = Array.isArray(closeoutForms) ? (closeoutForms as Array<{ status?: string }>) : [];
  return filed > 0 || forms.every((f) => String(f.status ?? '').toUpperCase().includes('SUBMIT'));
}

/** Work on the job has begun. Without that, or a form on file, there is nothing to approve. */
const workBegan = (status: CrmRecordStatus) => status === CrmRecordStatus.IN_PROGRESS || status === CrmRecordStatus.NEEDS_REVIEW;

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

/**
 * A job's hours by technician: always its timesheet, so nothing stored on the closeout hides them. The closeout's own
 * rows count only on a client job, or when it was accepted and there is no time entry left to read.
 */
function jobTimeRows(
  wo: { recordKind: string | null },
  closeout: { status: CloseoutStatus; timeRows: Prisma.JsonValue } | null,
  entries: Parameters<typeof timesheetRows>[0],
) {
  const stored = isClientRecord('JOB', wo) || (closeout?.status === CloseoutStatus.ACCEPTED && !entries.length);
  return stored && Array.isArray(closeout?.timeRows)
    ? (closeout.timeRows as Array<{ technician?: string; clocked?: number; billable?: number; nonBillable?: number }>)
    : timesheetRows(entries);
}

@Injectable()
export class WorkOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly codes: CodeGeneratorService,
    private readonly mail: MailService,
    private readonly events: RecordEventsService,
    private readonly flow: JobFlowService,
    private readonly checks: DispatchChecks,
    private readonly edits: JobEditService,
    private readonly readiness: ReadinessService,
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

  private async where(query: WorkOrderListQueryDto, withCancelled = false): Promise<Prisma.WorkOrderWhereInput> {
    const wanted = (query.status ?? '').split(',').map((value) => value.trim());
    // Not stored statuses: client jobs that are COMPLETE in name only (common/job-label).
    const labels = wanted.filter(isJobLabel);
    // Worked out from the job's assignments and closeout (job-flow); "Scheduled" is also a label of client jobs.
    const shownOnly = wanted.filter((value) => (SHOWN_ONLY as readonly string[]).includes(value));
    const statuses = wanted
      .filter((value) => !isJobLabel(value) && !shownOnly.includes(value))
      .map((value) => parseCrmRecordStatus(value))
      .filter((value): value is CrmRecordStatus => Boolean(value));
    // Cancelling archives the row, so the Cancelled filter has to look past archivedAt.
    const and: Prisma.WorkOrderWhereInput[] = [
      withCancelled || statuses.includes(CrmRecordStatus.ARCHIVED)
        ? { OR: [{ archivedAt: null }, { status: CrmRecordStatus.ARCHIVED }] }
        : { archivedAt: null },
      REAL_WORK_ORDER,
    ];
    if (query.customerId) and.push({ customerId: query.customerId });
    if (query.locationId) and.push({ locationId: query.locationId });
    if (query.quoteId) and.push({ quoteId: query.quoteId });
    if (query.rep) and.push({ customer: accountOwnerWhere(query.rep) });
    const { from, to } = query.period ? resolvePeriod(query, await this.jobCalendar()) : query;
    if (from || to) and.push(yardDayRangeWhere('serviceDate', from?.slice(0, 10) || '1900-01-01', to?.slice(0, 10) || '2999-12-31'));
    if (query.jobType) and.push(jobTypeWhere(query.jobType));
    if (query.tech) {
      const live = { status: { not: DispatchAssignmentStatus.CANCELLED } };
      and.push({ dispatchAssignments: query.tech === NOBODY ? { none: live } : { some: { ...live, employeeId: query.tech } } });
    }
    if (query.truck) and.push(truckJobWhere(query.truck));
    if (query.billing || query.forms) {
      // shortcut: worked out for every job and passed as an IN list, like the job labels; move to a SQL view past ~30k jobs.
      const jobs = await this.prisma.workOrder.findMany({ where: { archivedAt: null, AND: [REAL_WORK_ORDER] }, select: { id: true, code: true, status: true } });
      const papers = await paperwork(this.prisma, jobs);
      and.push({ id: { in: jobs.filter(({ id }) => {
        const job = papers.get(id)!;
        return (!query.billing || job.billing === query.billing) && (!query.forms || formsOf(job) === query.forms);
      }).map(({ id }) => id) } });
    }
    // An open or running job is filtered by the status people see, not the stored one.
    const flowing = [...statuses.filter((status) => status !== CrmRecordStatus.COMPLETE), ...shownOnly].map(shownStatusWhere);
    if (labels.length || statuses.includes(CrmRecordStatus.COMPLETE)) {
      const labelled = await jobLabels(this.prisma);
      const chosen = [...labelled].filter(([, label]) => labels.includes(label)).map(([jobId]) => jobId);
      and.push({
        OR: [
          ...flowing,
          ...(statuses.includes(CrmRecordStatus.COMPLETE) ? [{ status: CrmRecordStatus.COMPLETE, id: { notIn: [...labelled.keys()] } }] : []),
          { id: { in: chosen } },
        ],
      });
    } else if (flowing.length) and.push({ OR: flowing });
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
        // Matches the Docs column: closed handoff jobs count filed forms (filedFormCounts), the rest use formsCompletedAt.
        // shortcut: ids of closed jobs with nothing filed go in an IN list; move to a SQL view if it gets slow.
        const withRecords = [...(await recordFormCounts(this.prisma)).keys()];
        const noneFiled = await this.prisma.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM "WorkOrder"
          WHERE "archivedAt" IS NULL AND status = 'COMPLETE' AND "formsCompletedAt" IS NULL
            AND id NOT IN (SELECT "workOrderId" FROM "SafetyFormSubmission" WHERE status <> 'DRAFT' AND "workOrderId" IS NOT NULL)
            AND code <> ALL(${withRecords})`;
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
      if (exceptions.includes('DECLINED')) exceptionOr.push(declinedJobs());
      if (exceptions.includes('NOT ANSWERED IN TIME')) exceptionOr.push(unansweredJobs());
      if (exceptions.includes('NO ANSWER'))
        exceptionOr.push({ dispatchAssignments: { some: { status: { in: [DispatchAssignmentStatus.POSTED, DispatchAssignmentStatus.NO_RESPONSE] } } } });
      if (exceptions.includes('MISSING PO')) exceptionOr.push({ id: { in: [...(await jobsMissingPo(this.prisma, REAL_WORK_ORDER))] } });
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
          { poNumber: containsCi(q) },
          // Someone on the job, by first name, last name or both.
          {
            dispatchAssignments: {
              some: {
                status: { not: DispatchAssignmentStatus.CANCELLED },
                employee: { AND: q.split(/[\s,]+/).filter(Boolean).map((word) => ({ OR: [{ firstName: containsCi(word) }, { lastName: containsCi(word) }] })) },
              },
            },
          },
          // the app's ticket code (ST-...) and the client's own ticket number
          { salesTickets: { some: { archivedAt: null, OR: [{ code: containsCi(q) }, { submissionNumber: containsCi(q) }] } } },
        ],
      });
    }
    return { AND: and };
  }

  /** How many rows the list shows with these filters: for numbers elsewhere that open it. */
  async count(query: WorkOrderListQueryDto) {
    return this.prisma.workOrder.count({ where: await this.where(query) });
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

  /** The days with jobs, for the list's period choices. */
  private async jobCalendar() {
    const days = await this.prisma.workOrder.groupBy({
      by: ['serviceDate'],
      where: { archivedAt: null, AND: [REAL_WORK_ORDER], serviceDate: { not: null } },
      _count: { _all: true },
    });
    const byDay = new Map<string, number>();
    for (const row of days) byDay.set(yardYmd(row.serviceDate!), (byDay.get(yardYmd(row.serviceDate!)) ?? 0) + row._count._all);
    return periodCalendar([...byDay].map(([day, n]) => ({ day, n })), yardTodayYmd());
  }

  /** The figures and the filter choices of the list. Every number is the number of rows that choice gives. */
  async filters(query: WorkOrderListQueryDto) {
    const { customerId, locationId, jobType, tech, truck, billing, forms, status, dates, ...rest } = query;
    // Of the date choices only "several days" is on the page; the others still work in a link.
    const several = dates === 'MULTI-DAY';
    const [where, calendar, multi] = await Promise.all([
      this.where({ ...rest, ...(several ? {} : { dates }) }, true),
      this.jobCalendar(),
      this.multiDayRanges(),
    ]);
    const jobs = await jobFacts(this.prisma, where, new Set(multi.map((row) => row.id)));
    const { choices, ...figures } = countJobs(jobs, { customerId, locationId, jobType, tech, truck, billing, forms, status, days: several ? dates : undefined });
    const picked = Boolean(query.period || query.from || query.to);
    const period = periodInfo(picked ? resolvePeriod(query, calendar) : { id: 'all', label: 'All dates', from: calendar.firstDay ?? calendar.today, to: calendar.months.length ? calendar.anchor : calendar.today }, calendar);
    return {
      data: {
        ...figures,
        // Sites only make a list of choices for one customer.
        choices: { ...choices, locationId: customerId || locationId ? choices.locationId : [] },
        period,
      },
    };
  }

  /** One page of the jobs in the order of what was billed; jobs without an amount come last. */
  private async idsByBilled(where: Prisma.WorkOrderWhereInput, direction: 'asc' | 'desc' | undefined, skip: number, take: number) {
    const ids = (await this.prisma.workOrder.findMany({ where, select: { id: true }, orderBy: [{ serviceDate: 'desc' }, { id: 'asc' }] })).map((row) => row.id);
    const billed = await billedByJob(this.prisma, ids);
    const none = direction === 'asc' ? Infinity : -Infinity;
    const amount = (id: string) => billed.get(id) ?? none;
    // Two jobs without an amount are equal (Infinity minus Infinity is not a number).
    return ids.sort((a, b) => (amount(a) === amount(b) ? 0 : direction === 'asc' ? amount(a) - amount(b) : amount(b) - amount(a))).slice(skip, skip + take);
  }

  async list(query: WorkOrderListQueryDto) {
    const { page, pageSize, skip, take } = parsePage(query.page, query.pageSize);
    const where = await this.where(query);
    const byBilled = query.sort === 'billed' ? await this.idsByBilled(where, query.direction, skip, take) : null;
    const [total, found] = await this.prisma.$transaction([
      this.prisma.workOrder.count({ where }),
      this.prisma.workOrder.findMany({
        where: byBilled ? { id: { in: byBilled } } : where,
        ...(byBilled ? {} : { skip, take }),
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

    const items = byBilled ? byBilled.flatMap((id) => found.filter((row) => row.id === id)) : found;
    const submissions = items.map((row) => row.submissionNumber).filter((v): v is string => !!v);
    const [trucks, filed, papers, worked, clientRows] = await Promise.all([
      jobTrucks(this.prisma, items.map((row) => row.id)),
      filedFormCounts(this.prisma, items),
      paperwork(this.prisma, items),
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
      const paper = papers.get(row.id)!;
      const client = row.submissionNumber ? clientBySubmission.get(row.submissionNumber) : undefined;
      return {
        ...this.mapOpsListRow(row, {
          range,
          crossesCycle: !!range && range.span > 1 && cycles.filter((c) => c.startDate <= range.end && c.endDate >= range.start).length > 1,
          clientLocation: client?.location ?? null,
          clientTech: client?.tech ?? null,
        }),
        trucks: trucks.get(row.id) ?? [],
        jobLabel: isJobLabel(paper.state) ? paper.state : null,
        /** The status in words people use: Scheduled and Waiting for review are worked out (job-flow). */
        shownStatus: paper.state,
        // The same total as the job's Billing tab; null when it was not billed.
        billed: paper.billed,
        billing: paper.billing,
        formsFiled: filed.get(row.id) ?? 0,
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
        contact: { select: { id: true, fullName: true } },
        requiredForms: { select: { formName: true }, orderBy: { formName: 'asc' } },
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

  async create(dto: CreateWorkOrderDto, user: AuthUser) {
    // Job days are date-only: stored at UTC midnight of the yard day the form sent.
    const dayOf = (value?: string) => (value ? new Date(`${value.slice(0, 10)}T00:00:00.000Z`) : undefined);
    const serviceDate = dayOf(dto.serviceDate);
    const endDay = dayOf(dto.serviceEndDate);
    if (endDay && serviceDate && endDay < serviceDate) {
      throw new BadRequestException({ code: 'END_BEFORE_START', message: 'The estimated end is before the job start.' });
    }
    const customer = await this.prisma.customer.findUnique({ where: { id: dto.customerId }, select: { ...CUSTOMER_FACTS, requiresPo: true } });
    if (!customer) throw new BadRequestException({ code: 'CUSTOMER_NOT_FOUND', message: 'The customer was not found.' });
    await this.checkOwnership(dto.customerId, dto.locationId, dto.contactId);
    const overrideReason = dto.overrideReason?.trim() || undefined;
    const quote = dto.quoteId ? await this.quoteToConvert(dto.quoteId, dto.category, overrideReason, user) : null;
    // With a quote the same check was made there.
    const passed = quote ? null : allowCustomer(customer, overrideReason, user);
    if (quote && quote.customerId !== dto.customerId) {
      throw new BadRequestException({ code: 'QUOTE_OF_OTHER_CUSTOMER', message: "Pick one of this customer's quotes." });
    }
    const poDate = poDay(dto.poDate);
    const techIds = await this.checkTechnicians(dto.technicianIds, serviceDate);
    const truckOf = await this.checkTrucks(techIds, dto.trucks);
    const crew = await this.checkCrew(
      {
        id: null,
        recordKind: null,
        poRequired: dto.poRequired ?? null,
        poNumber: dto.poNumber ?? null,
        poRequestedAt: null,
        poReceivedAt: null,
        customer,
        quote: null,
        serviceDate,
        serviceEndDate: endDay,
        scheduledStart: dto.scheduledStart,
        scheduledEnd: dto.scheduledEnd,
      },
      { serviceDate: serviceDate ?? null, scheduledStart: dto.scheduledStart ?? null, scheduledEnd: dto.scheduledEnd ?? null },
      techIds,
      truckOf,
      dto.overrideReason,
    );
    const extraForms = await this.extraForms(dto.requiredForms);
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
          // The customer's setting is only the default: the job keeps its own answer.
          poRequired: dto.poRequired ?? customer.requiresPo,
          poDate,
          scheduledStart: dto.scheduledStart,
          scheduledEnd: dto.scheduledEnd,
          notes: dto.notes,
          scope: dto.scope?.trim() || undefined,
          highPriority: dto.highPriority,
          locationId: dto.locationId,
          contactId: dto.contactId,
          quoteId: quote?.id,
          ...(quote ? pricesOf(quote) : {}),
          assignedRepId: dto.assignedRepId ?? quote?.ownerId,
          requiredForms: { create: extraForms },
        },
        include: {
          customer: { select: { id: true, name: true, code: true } },
          location: { select: { id: true, name: true, code: true } },
        },
      });
      if (!quote) {
        await this.events.record(tx, { type: 'WORK_ORDER', id: wo.id, action: 'CREATED', user });
        await notePassedCustomer(this.events, tx, { workOrderId: wo.id, customerId: dto.customerId, passed, user });
      } else {
        // Its own first line says "Made from quote ...".
        await this.closeQuote(tx, quote, { id: wo.id, code, jobType: dto.category, site: wo.location?.name, day: dto.serviceDate?.slice(0, 10), user, at: new Date() });
      }
      await this.addCrew(tx, wo, techIds, truckOf, crew, user);
      return wo;
    });
    return { data: workOrder };
  }

  /** The site and the contact of a job are the customer's own. */
  private async checkOwnership(customerId: string, locationId?: string | null, contactId?: string | null) {
    const [site, contact] = await Promise.all([
      locationId ? this.prisma.location.count({ where: { id: locationId, customerId } }) : 1,
      contactId
        ? this.prisma.contact.count({ where: { id: contactId, archivedAt: null, OR: [{ primaryCustomerId: customerId }, { customers: { some: { customerId } } }] } })
        : 1,
    ]);
    if (!site) throw new BadRequestException({ code: 'SITE_OF_OTHER_CUSTOMER', message: "Pick one of this customer's sites." });
    if (!contact) throw new BadRequestException({ code: 'CONTACT_OF_OTHER_CUSTOMER', message: "Pick one of this customer's contacts." });
  }

  /** The required forms nobody sent yet, by name, as the phone and job-flow count them. One that was returned is said apart. */
  private async formsNotFiled(workOrderId: string) {
    const forms = await new MobileSettingsLink(this.prisma).requiredForms(workOrderId);
    return forms.filter((form) => form.state === 'NOT_FILED').map((form) => form.name);
  }

  /** The extra forms picked for one job, tied to the live form of that id, title or code. A name no form has is kept as text. */
  private async extraForms(picked: string[] | undefined) {
    const wanted = (picked ?? []).map((text) => text.trim()).filter(Boolean);
    if (!wanted.length) return [];
    const live = await this.prisma.safetyForm.findMany({ where: { status: 'ACTIVE' }, orderBy: { id: 'asc' }, select: { id: true, title: true, code: true } });
    const forms = wanted.map((text) => {
      const [name] = formNames([text]);
      const form = live.find((item) => item.id === text) ?? live.find((item) => formNames([item.title, item.code]).includes(name));
      return { formName: form ? formNames([form.title])[0] : name, formId: form?.id };
    });
    return [...new Map(forms.map((form) => [form.formName, form])).values()];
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

  /** The truck of each technician, by technician. Only for people put on the board in the same call. */
  private async checkTrucks(techIds: string[], trucks: TechnicianTruckDto[] = []) {
    if (trucks.some(({ technicianId }) => !techIds.includes(technicianId))) {
      throw new BadRequestException({ code: 'TRUCK_WITHOUT_TECHNICIAN', message: 'A truck goes with a technician. Pick who takes it.' });
    }
    const names = await chosenTrucks(this.prisma, trucks.map(({ truck }) => truck));
    return new Map(trucks.map(({ technicianId }, index) => [technicianId, names[index]] as const));
  }

  /** The dispatch checks of the people who are put on the job here; refused (409 DISPATCH_BLOCKED) when one blocks and no reason is given. */
  private async checkCrew(
    job: Asked['job'],
    when: { serviceDate: Date | null; scheduledStart: string | null; scheduledEnd: string | null },
    techIds: string[],
    truckOf: Map<string, string | null>,
    overrideReason: string | undefined,
  ) {
    const asked: Asked[] = techIds.map((employeeId) => ({
      job,
      employeeId,
      day: when.serviceDate && when.serviceDate.toISOString().slice(0, 10),
      startTime: clockTime(when.scheduledStart),
      endTime: clockTime(when.scheduledEnd),
      truck: truckOf.get(employeeId) ?? null,
    }));
    const blocks = await this.checks.allow(asked, overrideReason);
    return { asked, overridden: new Map(techIds.map((id, index) => [id, blocks[index]] as const)), reason: overrideReason };
  }

  /**
   * Chosen technicians go on the dispatch board as "to dispatch" (posting, and any notice, happens there), each with
   * their truck. Ones already on the job are skipped.
   */
  private async addCrew(
    tx: Prisma.TransactionClient,
    wo: { id: string; serviceDate: Date | null; scheduledStart: string | null; scheduledEnd: string | null },
    techIds: string[],
    truckOf: Map<string, string | null>,
    crew: { asked: Asked[]; overridden: Map<string, Check[]>; reason: string | undefined },
    user: AuthUser,
  ) {
    if (techIds.length && wo.serviceDate) {
      await this.checks.lockPeople(tx, crew.asked, [...crew.overridden.values()]);
      const have = new Set(
        (await tx.dispatchAssignment.findMany({ where: { workOrderId: wo.id, employeeId: { in: techIds } }, select: { employeeId: true } })).map((d) => d.employeeId),
      );
      const blocksOf = (id: string) => crew.overridden.get(id) ?? [];
      const by = techIds.some((id) => blocksOf(id).length) ? await actorName(this.prisma, user) : '';
      const data = techIds.filter((id) => !have.has(id)).map((employeeId) => ({
        workOrderId: wo.id,
        employeeId,
        scheduledDate: wo.serviceDate!,
        startTime: clockTime(wo.scheduledStart),
        endTime: clockTime(wo.scheduledEnd),
        truckName: truckOf.get(employeeId) ?? null,
        ...this.checks.overrideColumns(blocksOf(employeeId), crew.reason, by),
      }));
      const added = data.length
        ? await tx.dispatchAssignment.createManyAndReturn({ data, select: { id: true, workOrderId: true, employeeId: true, status: true, scheduledDate: true, truckName: true, employee: { select: { firstName: true, lastName: true } } } })
        : [];
      for (const row of added) {
        const technician = shortEmployeeName(row.employee);
        await noteTruck(this.events, tx, user, { workOrderId: wo.id, assignmentId: row.id, technician, from: null, to: row.truckName });
        await this.checks.noteOverride(tx, user, { ...row, technician }, blocksOf(row.employeeId!), crew.reason);
      }
    }
  }

  /** Work began, or a form is filed against the job (JSA / permits / site records); and the closeout's list is all sent. */
  private async canBeApproved(wo: { id: string; code: string; status: CrmRecordStatus }) {
    const [filed, closeout] = await Promise.all([
      filedFormCounts(this.prisma, [wo]),
      this.prisma.closeoutReview.findFirst({ where: { workOrderId: wo.id }, orderBy: { submittedAt: 'desc' }, select: { forms: true } }),
    ]);
    const count = filed.get(wo.id) ?? 0;
    return (count > 0 || workBegan(wo.status)) && formsDone(count, closeout?.forms);
  }

  private async refuseReturnedForms(db: Prisma.TransactionClient, wo: { id: string; code: string }) {
    if (!(await db.safetyFormSubmission.count({ where: { workOrderId: wo.id, ...returnedForm } }))) return;
    throw new ConflictException({
      code: 'FORMS_RETURNED',
      message: `A form of ${wo.code} was returned to the technician. It has to be sent again, or approved, first.`,
    });
  }

  async update(id: string, dto: UpdateWorkOrderDto, user: AuthUser) {
    const existing = await this.ensureExists(id);
    assertWritable(existing, 'changed');
    // A status in the body is a move of the job; job-flow says which, and refuses the others.
    const moving = dto.status !== undefined && dto.status !== existing.status;
    const move = moving ? MOVE_TO[dto.status!] : undefined;
    if (moving && !move) {
      throw new ConflictException({ code: 'INVALID_MOVE', message: `${existing.code} can't go back to a draft.` });
    }
    // Said here first, so the reason is the job's step and not a missing form; job-flow decides again under its lock.
    const verdict = move ? judgeMove(existing.code, existing.status, move) : null;
    if (verdict && !verdict.ok) throw new ConflictException({ code: 'INVALID_MOVE', message: verdict.message });
    const now = new Date();
    // Approving (completing) checks the job really has its forms, crew and equipment; it never just stamps them.
    const completing = dto.status === 'COMPLETE';
    if ((completing || dto.formsCompleted === true) && !existing.formsCompletedAt && !(await this.canBeApproved(existing))) {
      await this.refuseReturnedForms(this.prisma, existing);
      throw new ConflictException({
        code: 'FORMS_NOT_FILED',
        message: workBegan(existing.status)
          ? `The closeout of ${existing.code} lists a form that is not sent yet, so it can't be approved.`
          : `Nobody has started ${existing.code} and no form is filed for it, so it can't be approved.`,
      });
    }
    const stillMissing = completing || dto.formsCompleted === true ? await this.formsNotFiled(id) : [];
    if (stillMissing.length) {
      throw new ConflictException({
        code: 'FORMS_NOT_FILED',
        message: `${existing.code} still needs ${new Intl.ListFormat('en').format(stillMissing)}, so it can't be approved.`,
      });
    }
    if (dto.customerId && dto.customerId !== existing.customerId) {
      // Everything that stays on the job has to be the new customer's too.
      await this.checkOwnership(dto.customerId, dto.locationId === undefined ? existing.locationId : dto.locationId, dto.contactId === undefined ? existing.contactId : dto.contactId);
    } else {
      await this.checkOwnership(existing.customerId, dto.locationId !== existing.locationId ? dto.locationId : null, dto.contactId !== existing.contactId ? dto.contactId : null);
    }
    const edit = await this.edits.plan(id, dto, user, await this.extraForms(dto.requiredForms));
    /** The job's dates as this save leaves them, for the people it puts on. */
    const times = { serviceDate: existing.serviceDate, serviceEndDate: existing.serviceEndDate, scheduledStart: existing.scheduledStart, scheduledEnd: existing.scheduledEnd, ...edit?.dates?.plan.dates };
    const [crew, assets, trucks] = await Promise.all([
      this.prisma.dispatchAssignment.count({ where: { workOrderId: id, status: { not: DispatchAssignmentStatus.CANCELLED } } }),
      this.prisma.workOrderAsset.count({ where: { workOrderId: id } }),
      this.prisma.dispatchAssignment.count({ where: { workOrderId: id, status: { notIn: ['CANCELLED', 'REASSIGNED'] }, truckName: { not: null } } }),
    ]);
    const equipment = assets + trucks;
    if (dto.crewAssigned === true && !crew) {
      throw new ConflictException({ code: 'NO_CREW', message: `No technicians are dispatched on ${existing.code}.` });
    }
    if (dto.equipmentAssigned === true && !equipment) {
      throw new ConflictException({ code: 'NO_EQUIPMENT', message: `No fleet assets are on ${existing.code}.` });
    }
    const techIds = await this.checkTechnicians(dto.technicianIds, times.serviceDate);
    const truckOf = await this.checkTrucks(techIds, dto.trucks);
    // Ones already on the job are not put on it again, so nothing is asked about them.
    const onJob = techIds.length ? await this.prisma.dispatchAssignment.findMany({ where: { workOrderId: id, employeeId: { in: techIds } }, select: { employeeId: true } }) : [];
    const joining = techIds.filter((tech) => !onJob.some((row) => row.employeeId === tech));
    const refusal = joining.length ? dispatchRefusal(existing) : null;
    if (refusal) throw new ConflictException({ code: 'JOB_NOT_OPEN', message: refusal });
    const joined = joining.length
      ? await this.checkCrew({ ...(await this.prisma.workOrder.findUniqueOrThrow({ where: { id }, select: JOB_FACTS })), ...times }, times, joining, truckOf, dto.overrideReason)
      : null;
    const data = {
      ...(dto.highPriority !== undefined ? { highPriority: dto.highPriority } : {}),
      ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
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
      if (completing || dto.formsCompleted === true) {
        // Under the job's lock, so a form can't be returned while the job is approved.
        await this.flow.lock(tx, id);
        await this.refuseReturnedForms(tx, existing);
      }
      if (edit) await this.edits.save(tx, edit, user);
      if (joined) await this.addCrew(tx, { id, ...times }, joining, truckOf, joined, user);
      if (move) {
        const old = Object.fromEntries(Object.keys(data).map((key) => [key, existing[key as keyof typeof existing]]));
        await this.flow.move(tx, id, move, { by: 'MANAGER', user, expectedStatus: dto.expectedStatus, old, new: data });
      }
      if (user && dto.highPriority !== undefined && dto.highPriority !== existing.highPriority) {
        await this.flow.note(tx, id, dto.highPriority ? 'PRIORITY_HIGH' : 'PRIORITY_NORMAL', user);
      }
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
    const eligibilityOk = !checks.some((c) => c.stops) && statusOk;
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
      : checks.find((c) => c.stops);
    const customerName = quote.customer.name;
    let blockerMessage: string | null = null;
    if (!statusOk) {
      blockerMessage = `Quote status is ${quote.status}. Accept or approve the quote before converting, or override with a reason.`;
    } else if (failed?.key === 'msa') {
      blockerMessage = `${customerName}'s MSA ${
        failed.detail.toLowerCase().startsWith('expired')
          ? `e${failed.detail.slice(1)}`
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

    const quote = await this.quoteToConvert(quoteId, jobType, overrideReason, user);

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

    const { amount, lineItemsSnapshot } = pricesOf(quote);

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
      await this.closeQuote(tx, quote, { id: created.id, code, jobType, site: location.name, day: serviceDateRaw, user, at: convertedAt });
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
        overridden: Boolean(quote.overrideReason),
        conversionOverrideReason: quote.overrideReason ?? null,
      },
    };
  }

  /** The quote a job is made from; refused when it is used up, or when something stops it and no manager gives a reason. */
  private async quoteToConvert(quoteId: string, jobType: string | undefined, overrideReason: string | undefined, user?: AuthUser) {
    const quote = await this.loadQuoteForConvert(quoteId);
    if (quote.archivedAt) {
      throw new ConflictException({ code: 'QUOTE_ARCHIVED', message: 'Archived quotes cannot be converted' });
    }
    if (quote.status === CrmRecordStatus.CONVERTED || quote.convertedAt) throw quoteUsed();
    const stops = (await this.buildEligibilityChecks(quote, jobType)).filter((check) => check.stops);
    const stop = stops.at(0);
    const statusOk = CONVERTIBLE_QUOTE_STATUSES.includes(quote.status) || quote.approvalStatus === 'APPROVED';
    if (statusOk && !stop) return { ...quote, overrideReason: undefined, passed: undefined };
    if (!overrideReason) {
      throw new ForbiddenException({
        code: 'CONVERT_BLOCKED',
        message: !statusOk
          ? `Quote status is ${quote.status}. Accept or approve before converting.`
          : stop!.key === 'msa'
            ? `${quote.customer.name}'s MSA requires resolution before converting.`
            : `Cannot convert: ${stop!.label}`,
      });
    }
    if (user?.role !== 'ADMIN' && user?.role !== 'SUPERVISOR') {
      throw new ForbiddenException({ code: 'OVERRIDE_FORBIDDEN', message: 'Override is shown only to permitted roles' });
    }
    // For the Override Log: everything the reason let past, not only the first.
    const passed = [
      ...(statusOk ? [] : [`The quote was not accepted or approved (${quote.status.toLowerCase().replace(/_/g, ' ')}).`]),
      ...stops.map(({ key, label, detail }) => (key === 'msa' || key === 'customer' ? customerWords({ key, detail }) : `${label}: ${detail}.`)),
    ].join(' ');
    return { ...quote, overrideReason, passed };
  }

  /** The quote became a job: saved with that job, and only once when two people do it at the same moment. */
  private async closeQuote(
    tx: Prisma.TransactionClient,
    quote: { id: string; quoteNumber: string; status: CrmRecordStatus; customerId: string; overrideReason?: string; passed?: string },
    job: { id: string; code: string; jobType?: string; site?: string; day?: string; user?: AuthUser; at: Date },
  ) {
    const { count } = await tx.quote.updateMany({
      where: { id: quote.id, convertedAt: null, status: { not: CrmRecordStatus.CONVERTED } },
      data: {
        status: CrmRecordStatus.CONVERTED,
        convertedAt: job.at,
        convertedById: job.user?.id ?? null,
        conversionOverrideReason: quote.overrideReason || null,
      },
    });
    if (!count) throw quoteUsed();
    await tx.customer.update({ where: { id: quote.customerId }, data: { openJobs: { increment: 1 } } });
    const details = [job.jobType && `Job type: ${job.jobType}.`, job.site && `Site: ${job.site}.`, job.day && `Service date: ${job.day}.`].filter(Boolean).join(' ');
    await tx.salesActivity.create({
      data: {
        activityCode: await this.codes.next('salesActivity'),
        automatic: true,
        type: SalesActivityType.OTHER,
        subject: quote.overrideReason ? `Conversion override · ${quote.quoteNumber}` : `Converted ${quote.quoteNumber} to ${job.code}`,
        outcome: quote.overrideReason ? 'OVERRIDE' : 'WON',
        notes: quote.overrideReason || details || null,
        status: CrmRecordStatus.COMPLETE,
        activityAt: job.at,
        customerId: quote.customerId,
        repId: job.user?.id ?? null,
        linkedQuoteId: quote.id,
      },
    });
    if (job.user) {
      // The quote goes back to this status if the job is cancelled (job-cancel).
      await this.events.record(tx, { type: 'WORK_ORDER', id: job.id, action: 'MADE_FROM_QUOTE', old: { quoteStatus: quote.status, ...(quote.passed ? { conflict: quote.passed } : {}) }, new: { quote: quote.quoteNumber }, reason: quote.overrideReason, user: job.user });
    }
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
          OR: [{ customerId }, { customerId: null }],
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

    // What the rules will ask of this job. None is fine: no rule, nothing required.
    const formRules = await this.prisma.formRule.findMany({
      where: {
        OR: [{ customerId: quote.customerId }, { customerId: null }],
        status: CrmRecordStatus.ACTIVE,
        archivedAt: null,
      },
      select: { customerId: true, jobType: true, form: { select: { title: true } } },
    });
    const job = { customerId: quote.customerId, jobType: jobType?.trim() || null, category: null };
    const formsAsked = [...new Set(formRules.flatMap((rule) => (rule.form && ruleAsks(rule, job) ? [rule.form.title] : [])))].sort();

    return [
      ...customerChecks(quote.customer),
      {
        key: 'pricing',
        label: 'Pricing Rules',
        ok: pricingOk,
        // The job takes the quote's own prices.
        stops: false,
        detail: pricingDetail,
      },
      {
        key: 'formRules',
        label: 'Required-Form Rules',
        ok: true,
        stops: false,
        detail: formsAsked.length ? formsAsked.join(', ') : 'No form is required for this job',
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
    recordKind: string | null;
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
    range: ReturnType<typeof jobRange>;
    crossesCycle: boolean;
    clientLocation: string | null;
    clientTech: string | null;
  }) {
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

    // The close-out's own checklist, on a client job. Elsewhere it is what was there on the day it was accepted, so the filed forms are counted.
    const closeoutForms = isClientRecord('JOB', row) ? row.closeoutReviews[0]?.forms : null;
    const checklist = Array.isArray(closeoutForms) ? (closeoutForms as Array<{ status?: string }>) : [];
    const ticket = row.salesTickets[0];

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
      salesTicketId: ticket?.id ?? null,
      salesTicketCode: ticket?.code ?? null,
      // The client's own ticket number(s), when the ticket came from the handoff.
      salesTicketNumber: ticket?.submissionNumber ?? null,
      /** What the ticket asks for while the office has not approved it. */
      ticketValue: ticket ? ticketValue(ticket) : null,
      /** Forms the close-out asks for and how many are in; null when the job has no close-out. */
      closeoutForms: checklist.length
        ? { done: checklist.filter((form) => String(form.status ?? '').toUpperCase().includes('SUBMIT')).length, total: checklist.length }
        : null,
      crossesCycle: ctx.crossesCycle,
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

    const noteParts = [
      `[HOLD ${new Date().toISOString().slice(0, 10)}] ${reason}`,
    ];
    if (dto.note?.trim()) {
      noteParts.push(`[HOLD NOTE] ${dto.note.trim()}`);
    }
    const note = noteParts.join('\n');
    const updated = await this.flow.run((tx) =>
      this.flow.move(tx, id, 'HOLD', {
        by: 'MANAGER',
        user,
        reason,
        expectedStatus: dto.expectedStatus,
        data: { notes: existing.notes ? `${existing.notes}\n${note}` : note },
      }),
    );
    return {
      data: {
        ok: true as const,
        id: updated.id,
        code: updated.code,
        reason,
        note: dto.note?.trim() || null,
        status: updated.to,
        message: `${updated.code} MOVED TO HOLD. REASON: ${reason}.`,
        banner: 'HOLD REASON SAVED · LOGGED TIME PRESERVED',
      },
    };
  }

  /** This one job may start without its before-work forms, while the setting refuses that (mobile-settings-link). */
  async allowStart(id: string, dto: AllowStartDto, user: AuthUser) {
    const reason = dto.reason?.trim();
    if (!reason) throw new BadRequestException({ code: 'REASON_REQUIRED', message: 'Write down a reason.' });
    const job = await this.ensureExists(id);
    assertWritable(job, 'allowed to start');
    const missing = await new MobileSettingsLink(this.prisma).missingBeforeWork(id);
    if (!missing.length) throw new ConflictException({ code: 'NOTHING_MISSING', message: `No form is missing before the work on ${job.code}, so it can start.` });
    const forms = missing.map((form) => form.name).join(', ');
    await this.flow.run((tx) => this.flow.note(tx, id, START_ALLOWED, user, { reason, new: { forms } }));
    return { data: { ok: true as const, id, code: job.code, forms: missing } };
  }

  /** One fleet item more on the job. One that can't go out (missing, out of service, a failed check) is refused in the fleet's words. */
  async addEquipment(id: string, code: string, user: AuthUser) {
    const job = await this.ensureExists(id);
    assertWritable(job, 'changed');
    const item = await this.readiness.asset(code);
    if (!item) throw new NotFoundException({ code: 'ASSET_UNKNOWN', message: `${code.trim()} is not in the fleet.` });
    const block = item.checks.find((check) => check.outcome === 'BLOCK');
    if (block) throw new ConflictException({ code: 'ASSET_BLOCKED', message: `${block.text} It can't go on ${job.code}.` });
    await this.flow.run(async (tx) => {
      await this.flow.lock(tx, id);
      const { count } = await tx.workOrderAsset.createMany({ data: [{ workOrderId: id, assetCode: item.name }], skipDuplicates: true });
      if (!count) throw new ConflictException({ code: 'ALREADY_ON_JOB', message: `${item.name} is already on ${job.code}.` });
      await this.flow.note(tx, id, 'EQUIPMENT_ADDED', user, { new: { equipment: item.name } });
    });
    return { data: { ok: true as const, assetCode: item.name, warnings: item.checks.filter((check) => check.outcome === 'WARNING').map((check) => check.text) } };
  }

  async removeEquipment(id: string, code: string, user: AuthUser) {
    const job = await this.ensureExists(id);
    assertWritable(job, 'changed');
    await this.flow.run(async (tx) => {
      await this.flow.lock(tx, id);
      const { count } = await tx.workOrderAsset.deleteMany({ where: { workOrderId: id, assetCode: code } });
      if (!count) throw new NotFoundException({ code: 'NOT_ON_JOB', message: `${code} is not on ${job.code}.` });
      await this.flow.note(tx, id, 'EQUIPMENT_REMOVED', user, { new: { equipment: code } });
    });
    return { data: { ok: true as const, assetCode: code } };
  }

  /**
   * Back to the step the job was at when it was held. Things change while a job waits, so the people still on it, today
   * or later, are checked again: a block refuses the release unless a reason to override is given.
   */
  async release(id: string, dto: ReleaseWorkOrderDto, user: AuthUser) {
    const job = await this.prisma.workOrder.findUnique({ where: { id }, select: JOB_FACTS });
    // Any other status, and a client job, is refused by the move below, in its own words.
    const held = job?.status === 'ON_HOLD' && !isClientRecord('JOB', job) && (!dto.expectedStatus || dto.expectedStatus === job.status);
    const rows = held
      ? await this.prisma.dispatchAssignment.findMany({
          where: { workOrderId: id, employeeId: { not: null }, status: { in: ['TO_DISPATCH', 'POSTED', 'ACCEPTED'] }, scheduledDate: { gte: yardDayAt() } },
          include: { employee: { select: { firstName: true, lastName: true } } },
        })
      : [];
    const asked = rows.map((row) => ({
      job: job!,
      assignmentId: row.id,
      employeeId: row.employeeId,
      day: row.scheduledDate.toISOString().slice(0, 10),
      startTime: row.startTime,
      endTime: row.endTime,
      truck: row.truckName,
    }));
    const blocks = asked.length ? this.checks.refuse(await this.checks.standing(asked), dto.overrideReason) : [];
    const by = blocks.some((list) => list.length) ? await actorName(this.prisma, user) : '';
    const moved = await this.flow.run(async (tx) => {
      const released = await this.flow.move(tx, id, 'RELEASE', { by: 'MANAGER', user, reason: dto.note, expectedStatus: dto.expectedStatus });
      await this.checks.lockPeople(tx, asked, blocks);
      for (const [index, row] of rows.entries()) {
        if (!blocks[index].length) continue;
        await tx.dispatchAssignment.update({ where: { id: row.id }, data: this.checks.overrideColumns(blocks[index], dto.overrideReason, by) });
        await this.checks.noteOverride(tx, user, { ...row, technician: shortEmployeeName(row.employee) }, blocks[index], dto.overrideReason);
      }
      // Everything may have come in while it was held: then it completes now.
      return (await this.flow.completeIfDone(tx, id, 'RELEASED', user)) ?? released;
    });
    return { data: { ok: true as const, id: moved.id, code: moved.code, status: moved.to } };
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
    const billable = dto.timeHandling !== 'KEEP_NON_BILLABLE';
    const cancelledPos = Object.entries(dto.poActions ?? {}).flatMap(([code, action]) => (action === 'CANCEL' ? [code] : []));
    // The choice only unassigns the dispatched technicians. Either way the job's move tells them in the app.
    const notify = dto.notifyTechnicians !== false;
    const techCount = preview.data.technicianCount;

    const noteParts = [`[CANCEL ${new Date().toISOString().slice(0, 10)}] ${reason}`];
    if (dto.note?.trim()) {
      noteParts.push(`[CANCEL NOTE] ${dto.note.trim()}`);
    }
    const note = noteParts.join('\n');
    const actor = await actorName(this.prisma, user);
    const done = await this.flow.run(async (tx) => {
      // The job first, as every step of it does; then what hangs on it, so its history line can say what was done.
      await this.flow.lock(tx, id);
      await refuseTicket(tx, existing);
      const hours = await markTime(tx, existing.code, billable, actor);
      await cancelPos(tx, id, cancelledPos);
      const quote = await reopenQuote(tx, existing);
      // The move comes before the unassigning: it tells whoever is still on the job.
      const moved = await this.flow.move(tx, id, 'CANCEL', {
        by: 'MANAGER',
        user,
        reason,
        expectedStatus: dto.expectedStatus,
        data: { archivedAt: new Date(), notes: existing.notes ? `${existing.notes}\n${note}` : note },
        new: {
          ...(notify && techCount > 0 ? { techniciansUnassigned: techCount } : {}),
          ...(hours ? { hours, hoursMarked: billable ? 'billable' : 'not billable' } : {}),
          ...(cancelledPos.length ? { posCancelled: cancelledPos.join(', ') } : {}),
          ...(quote ? { quoteOpen: quote } : {}),
        },
      });
      if (notify && techCount > 0) {
        await tx.dispatchAssignment.updateMany({
          where: {
            workOrderId: id,
            status: { not: DispatchAssignmentStatus.CANCELLED },
          },
          data: { status: DispatchAssignmentStatus.CANCELLED },
        });
      }
      return { ...moved, hours, quote };
    });

    const people = `${techCount} ${techCount === 1 ? 'technician' : 'technicians'}`;
    const left = preview.data.hoursFixed;
    return {
      data: {
        ok: true as const,
        blocked: false as const,
        id: done.id,
        code: done.code,
        reason,
        cancelled: true,
        technicianCount: techCount,
        message: notify && techCount > 0 ? `${done.code} is cancelled. ${people} taken off the job; they see it in the phone app, no text is sent.` : `${done.code} is cancelled.`,
        banner:
          [
            done.hours ? `${done.hours} h marked ${billable ? 'billable' : 'not billable'}.` : null,
            left ? `${left} h left as they were.` : null,
            cancelledPos.length ? `Cancelled: PO ${cancelledPos.join(', ')}.` : null,
            done.quote ? `Quote ${done.quote} can be turned into a work order again.` : null,
          ]
            .filter(Boolean)
            .join(' ') || 'No time or PO was on it.',
      },
    };
  }

  async cancelPreview(id: string) {
    const wo = await this.prisma.workOrder.findUnique({
      where: { id },
      include: {
        customer: { select: { name: true } },
        quote: { select: { quoteNumber: true, status: true, workOrders: { where: { id: { not: id }, archivedAt: null }, select: { id: true }, take: 1 } } },
        salesTickets: {
          where: { archivedAt: null },
          orderBy: { updatedAt: 'desc' },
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

    const blockingTicket = wo.salesTickets.find((t) =>
      BLOCKING_TICKETS.includes(t.status),
    );

    const techIds = new Set(
      wo.dispatchAssignments.map((a) => a.employeeId).filter(Boolean),
    );
    const technicianCount = Math.max(techIds.size, wo.dispatchAssignments.length);

    const closeout = await this.prisma.closeoutReview.findFirst({
      where: { workOrderId: id },
      orderBy: { submittedAt: 'desc' },
    });
    // Same source as the job packet.
    const entries = await this.timeEntries(wo.code);
    const timeRows = jobTimeRows(wo, closeout, entries);
    // What the cancel can mark, and what it leaves alone: approved, locked, clocked as non-billable or in a closed cycle.
    const open = await openTime(this.prisma, wo.code);
    const sum = (rows: Array<{ hours: Prisma.Decimal }>) => Math.round(rows.reduce((total, row) => total + Number(row.hours), 0) * 100) / 100;
    const hoursOpen = sum(open);
    const hoursFixed = Math.round((sum(entries) - hoursOpen) * 100) / 100;
    const hoursValue = Math.round(timeRows.reduce((s, r) => s + Number(r.clocked ?? r.billable ?? 0), 0) * 10) / 10;
    const hoursLabel = `${hoursValue.toFixed(1)} H`;
    const loggedBy = timeRows.filter((r) => Number(r.clocked ?? r.billable ?? 0) > 0).length;

    const customerPo = wo.poNumber?.trim();
    // Real POs on this work order; else the PO number noted on it, with nothing invented for vendor or amount.
    const vendorPos = await this.vendorPos(id);
    const money = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const appPos = (await appPosOf(this.prisma, id)).filter((po) => po.status !== 'CANCELLED');
    const purchaseOrders = [
      ...appPos.map((po) => ({ code: po.code, vendor: po.vendor || '—', amountLabel: po.amount == null ? '—' : money(po.amount), canCancel: true })),
      ...vendorPos.map((po) => ({ code: po.code, vendor: po.vendor ?? '—', amountLabel: po.total == null ? '—' : money(po.total), canCancel: false })),
    ];
    if (!purchaseOrders.length && customerPo) purchaseOrders.push({ code: customerPo, vendor: "The customer's PO", amountLabel: '—', canCancel: false });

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
        /** Entries the choice marks, their hours, and the hours it leaves as they are. */
        entriesOpen: open.length,
        hoursOpen,
        hoursFixed,
        hoursLabel,
        purchaseOrders,
        technicianCount,
        /** The quote that can become a job again once this one is cancelled. */
        quoteNumber: wo.quote?.status === CrmRecordStatus.CONVERTED && !wo.quote.workOrders.length ? wo.quote.quoteNumber : null,
        // No warning when nothing is logged.
        warningLabel: hoursValue
          ? `${technicians(loggedBy)} ${loggedBy === 1 ? 'HAS' : 'HAVE'} LOGGED ${hoursLabel} AGAINST THIS WORK ORDER.`
          : null,
        ruleLabel:
          'CANCELLATION IS BLOCKED AFTER A SALES TICKET IS SUBMITTED.',
      },
    };
  }

  /** Who took the job's photos with the phone app, by photo. */
  private async photographers(workOrderId: string) {
    const taken = await this.prisma.workOrderPhoto.findMany({ where: { workOrderId, takenById: { not: null } }, select: { id: true, takenById: true } });
    const ids = [...new Set(taken.map((photo) => photo.takenById!))];
    const people = ids.length ? await this.prisma.employee.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true, displayName: true } }) : [];
    const names = new Map(people.map((person) => [person.id, person.displayName ?? `${person.firstName} ${person.lastName}`]));
    return new Map(taken.map((photo) => [photo.id, names.get(photo.takenById!) ?? null]));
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

  /** The customer PO of a job, from its own fields (job-po). The address and the answer are as they have always been. */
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
        // The job's own contact is asked first; else the customer's primary one.
        contact: { select: { fullName: true, email: true } },
        quote: { select: { amount: true, hasPo: true, poNumber: true } },
      },
    });
    if (!wo) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Work order not found',
      });
    }

    const po = poState(wo);
    const statusLabel = poStatusLabel(po);
    const amountRaw = wo.amount ?? wo.quote?.amount ?? null;
    const amount = amountRaw == null ? null : Number(amountRaw);
    const amountLabel =
      amount == null ? '—' : `$${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

    // Nothing is made up when the contact has no email.
    const contact = wo.contact?.email?.trim() ? wo.contact : wo.customer.contacts[0];
    const rep = wo.customer.assignedRep;
    const subject = `PO needed: ${wo.code}${amount == null ? '' : ` · ${amountLabel}`}`;
    const message = `${contact?.fullName ? `Hi ${contact.fullName},` : 'Hello,'}\n\nPlease send the purchase order for work order ${wo.code}${amount == null ? '' : ` (${amountLabel})`} so we can complete invoicing.\n\nThank you,\nDark Horse Safety`;

    return {
      data: {
        id: wo.id,
        code: wo.code,
        customerName: wo.customer.name.toUpperCase(),
        required: po.required,
        missing: po.missing,
        status: po.status,
        statusLabel,
        summaryLine: `${wo.code} · ${wo.customer.name.toUpperCase()} · ${statusLabel}`,
        poNumber: po.number,
        amount,
        amountLabel,
        compose: {
          to: contact?.email?.trim() ?? '',
          cc: rep?.email?.trim() ?? '',
          subject,
          message,
          neededBy: '',
        },
        requestedLabel: poDayLabel(wo.poRequestedAt),
        // No reminder service exists, so none is promised.
        reminderLabel: null,
        // New with the PO fields; the ones above are unchanged.
        poDate: wo.poDate?.toISOString().slice(0, 10) ?? null,
        fileName: wo.poFileName,
        fileUrl: wo.poFileUrl,
        receivedAt: wo.poReceivedAt?.toISOString() ?? null,
      },
    };
  }

  async requestPurchaseOrder(id: string, dto: RequestPurchaseOrderDto, user: AuthUser) {
    const wo = await this.ensureExists(id);
    assertPoWritable(wo);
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
    const requestedAt = new Date();
    await this.flow.run(async (tx) => {
      await tx.workOrder.update({ where: { id }, data: { poRequestedAt: requestedAt } });
      await this.flow.note(tx, id, 'PO_REQUESTED', user, { new: { to, ...(cc ? { cc } : {}) } });
    });
    const requestedLabel = poDayLabel(requestedAt)!;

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
        reminderLabel: null,
        banner: `${wo.code} · PO REQUESTED ${requestedLabel}`,
        message: `EMAILED TO ${to}${cc ? ` (CC ${cc})` : ''}.`,
      },
    };
  }

  async markPoReceived(id: string, user: AuthUser) {
    const wo = await this.ensureExists(id);
    assertPoWritable(wo);
    if (!wo.poReceivedAt) {
      await this.flow.run(async (tx) => {
        await tx.workOrder.update({ where: { id }, data: { poReceivedAt: new Date() } });
        await this.flow.note(tx, id, 'PO_RECEIVED', user);
      });
    }
    return this.poStatus(id);
  }

  /** "Add PO": the number, and the date and the file when the office has them. */
  async attachPurchaseOrder(id: string, dto: AttachPurchaseOrderDto, user: AuthUser) {
    const wo = await this.ensureExists(id);
    assertPoWritable(wo);
    // The PO number is the customer's: never made up.
    const poNumber = dto.poNumber?.trim();
    if (!poNumber) {
      throw new BadRequestException({ code: 'PO_NUMBER_REQUIRED', message: 'Enter the PO number' });
    }
    const fileName = dto.fileName?.trim() || null;
    const fileUrl = dto.fileUrl?.trim() || null;
    const poDate = poDay(dto.poDate);
    await this.flow.run(async (tx) => {
      await tx.workOrder.update({
        where: { id },
        data: {
          poNumber,
          poReceivedAt: wo.poReceivedAt ?? new Date(),
          ...(poDate ? { poDate } : {}),
          // A new file replaces the old one; a call without one keeps it.
          ...(fileName || fileUrl ? { poFileName: fileName, poFileUrl: fileUrl } : {}),
        },
      });
      await this.flow.note(tx, id, 'PO_ATTACHED', user, { new: { poNumber, ...(fileName ? { fileName } : {}) } });
    });
    const status = await this.poStatus(id);
    return {
      data: {
        ...status.data,
        attached: true,
        fileName: fileName ?? status.data.fileName,
        message: `PO ${poNumber} attached`,
      },
    };
  }

  /**
   * `admin` (set by the controller) adds the pay summary: pay is for admins only.
   */
  async jobPacket(id: string, admin = false) {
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
        contact: { select: { fullName: true, mobile: true, officePhone: true } },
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
            officeLines: OFFICE_LINES,
          },
        },
        closeoutReviews: {
          orderBy: { submittedAt: 'desc' },
          take: 1,
        },
        requiredForms: { select: { formName: true }, orderBy: { formName: 'asc' } },
      },
    });
    if (!wo) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Work order not found',
      });
    }

    const closeout = wo.closeoutReviews[0] ?? null;
    const calendar: JobOnCalendar = {
      id: wo.id,
      code: wo.code,
      day: wo.serviceDate ? yardYmd(wo.serviceDate) : null,
      assignments: wo.dispatchAssignments.map((d) => ({ status: answerStatus(d), day: d.scheduledDate.toISOString().slice(0, 10) })),
    };
    const flowFacts = { status: wo.status, assignments: wo.dispatchAssignments.map(answerStatus), closeout: closeout?.status ?? null };
    const [filedForms, linkedPhotos, entries, handoffRows, assetLinks, extrasRows, gpsRows, hoursByCycle, vendorPos, labels, trucks] = await Promise.all([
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
      jobTrucks(this.prisma, [id]),
    ]);
    const handoff = handoffRows[0];
    const [gps] = gpsRows;
    const ticketNumbers = Array.isArray(handoff?.ticketNumbers) ? handoff.ticketNumbers.filter((n): n is string => typeof n === 'string') : [];
    const link = new MobileSettingsLink(this.prisma);
    const [formsNeeded, startRefused, invoiced, totals] = await Promise.all([
      link.requiredForms(wo.id),
      wo.status === CrmRecordStatus.COMPLETE || wo.status === CrmRecordStatus.ARCHIVED || isClientRecord('JOB', wo) ? false : link.startRefused(wo.id),
      // The client's own invoiced figure per ticket (R3).
      invoicedTotals(this.prisma, ticketNumbers),
      ticketTotals(this.prisma, wo.salesTickets.map((ticket) => ticket.id)),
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
        status: f.draft ? 'DRAFT' : f.returned ? 'RETURNED' : 'SUBMITTED',
        href: f.href,
      }));
    const returnedForms = filedForms.filter((f) => f.returned).map((f) => f.name);
    const notFiled = formsNeeded.filter((form) => form.state === 'NOT_FILED').map((form) => form.name);
    const formsFiled = !notFiled.length && !returnedForms.length && (Boolean(wo.formsCompletedAt) || formsDone(filed.filter((f) => f.status !== 'DRAFT').length, closeout?.forms));
    const forms = filed.length
      ? filed
      : Array.isArray(closeout?.forms)
      ? (closeout.forms as Array<{
          name?: string;
          status?: string;
        }>)
      : // No filed forms and no closeout: show none rather than a made-up checklist.
        [];

    // The required forms, then what else the closeout's own list names while nothing is filed (as complianceForms below).
    const missingForms: Array<{ name?: string }> = notFiled.map((name) => ({ name }));
    if (!filed.length) {
      const named = new Set(formsNeeded.map((form) => form.name.toUpperCase()));
      missingForms.push(...forms.filter((f) => !String(f.status ?? '').toUpperCase().includes('SUBMIT') && !named.has((f.name ?? '').toUpperCase())));
    }

    const closeoutPhotos = Array.isArray(closeout?.photos)
      ? (closeout.photos as Array<{ label?: string; url?: string }>)
      : [];
    const allPhotos = [
      ...linkedPhotos,
      ...closeoutPhotos.flatMap((photo) => {
        const url = typeof photo.url === 'string' ? photo.url : '';
        // An accepted closeout keeps the job's pictures too: each is listed once.
        if (!url.startsWith('https://') || linkedPhotos.some((linked) => linked.url === url)) return [];
        return [{ url, kind: null, formName: photo.label ?? null, columnName: null }];
      }),
    ];
    const takenBy = await this.photographers(wo.id);
    // Signatures are the signers' sign-offs, not pictures of the job.
    const photos = allPhotos
      .filter((photo) => notSignature(photo) && !/signature/i.test(photo.formName ?? ''))
      .map((photo) => ({ ...photo, takenBy: ('id' in photo && photo.id && takenBy.get(photo.id)) || null }));
    const timeRows = jobTimeRows(wo, closeout, entries);
    const extras = extrasRows[0]?.f ?? {};
    const field = (key: string) => (extras[key] ?? '').replace(/\s*\r?\n\s*/g, ' · ').trim() || null;
    const jobDay = handoff?.jobDate?.slice(0, 10) ?? wo.serviceDate?.toISOString().slice(0, 10) ?? null;
    // ESTIMATED END DATE is M/D/YYYY (parsed into serviceEndDate by the loader when it is after the job day).
    const endDay = wo.serviceEndDate?.toISOString().slice(0, 10) ?? field('ESTIMATED END DATE')?.replace(/^(\d{2})\/(\d{2})\/(\d{4})$/, '$3-$1-$2') ?? null;
    const scheduleStart = fmtSchedule(wo.scheduledStart ?? ([jobDay, field('BE ON LOCATION BY')].filter(Boolean).join(' ') || null));
    const scheduleEnd = fmtSchedule(wo.scheduledEnd ?? ([endDay, field('ESTIMATED END TIME')].filter(Boolean).join(' ') || null));
    // The job's own PO fields; on a client job the data step job-po filled them from the client's work order form.
    const po = poState(wo);
    const poAfe = po.number ?? (po.notRequired ? 'NOT REQUIRED' : null);
    const fleetAssets = assetLinks.map((link) => link.assetCode);
    const payrollRaw = (admin ? (handoff?.payroll ?? null) : null) as Record<string, unknown> | null;
    const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
    // Gross pay is sealed (scripts/seal-pay.cjs); the plain key is there until that step has run.
    const grossPay =
      payrollRaw?.matched && wo.submissionNumber
        ? await sealedAmount(this.prisma, 'work_order', wo.submissionNumber, 'gross_pay', payrollRaw.gross_pay)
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
          // Null when it is not on file or this server cannot read it: shown as not available, never $0.
          grossPay: grossPay ?? null,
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
        status: answerStatus(d),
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
      { id: string | null; name: string; dispatches: Array<{ date: string; start: string | null; end: string | null; status: string; truck: string | null }>; hours: number | null }
    >();
    const member = (e: { id: string; firstName: string; lastName: string }) => {
      const row = crew.get(e.id) ?? { id: e.id, name: shortEmployeeName(e), dispatches: [], hours: null };
      crew.set(e.id, row);
      return row;
    };
    for (const d of wo.dispatchAssignments) {
      if (d.employee) member(d.employee).dispatches.push({ date: d.scheduledDate.toISOString(), start: d.startTime, end: d.endTime, status: answerStatus(d), truck: d.status === 'REASSIGNED' ? null : d.truckName });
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

    const audit: Array<{
      id: string;
      at: string;
      label: string;
    }> = [
      {
        id: 'created',
        // Imported jobs: when the office wrote the work order, not when it was imported.
        // wo_date is the yard's wall-clock time ("2024-09-25T13:57:06").
        at: handoff?.woDate && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(handoff.woDate)
          ? new Date(
              yardDayStart(handoff.woDate.slice(0, 10)).getTime() +
                (Number(handoff.woDate.slice(11, 13)) * 3600 + Number(handoff.woDate.slice(14, 16)) * 60 + (Number(handoff.woDate.slice(17, 19)) || 0)) * 1000,
            ).toISOString()
          : wo.createdAt.toISOString(),
        label: `Work order ${wo.code} created`,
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
        label: `Sales ticket ${st.code} · ${st.status.toLowerCase().replace(/_/g, ' ')}`,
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
        imported: isClientRecord('JOB', wo),
        /** First to last day of the job, as on the work order list. */
        jobDays: jobRange([wo.serviceDate, wo.serviceEndDate, ...wo.dispatchAssignments.map((d) => d.scheduledDate), ...entries.map((e) => e.workDate)]),
        rigNumber: handoff?.rig ?? null,
        // The client's site text, for a job that matched no site in the list.
        siteText: wo.location ? null : (handoff?.site ?? null),
        /** The job's contact: chosen on the create form, or linked by name for a client job (data step job-contacts). */
        contactId: wo.contactId,
        scope: wo.scope,
        highPriority: wo.highPriority,
        /** The forms this one job needs besides the rules' forms. */
        requiredForms: wo.requiredForms.map((form) => form.formName),
        /** The phone is refused to start this job until these forms are in; a manager can allow it (allowStart). */
        startRefused,
        /** Every form the job needs, by a rule or by itself, and where it stands. `submissionId` opens it. */
        formsNeeded: formsNeeded.map(({ formId, name, stage, state, submissionId }) => ({ formId, name, stage, state, submissionId })),
        po: {
          number: po.number,
          required: po.required,
          notRequired: po.notRequired,
          missing: po.missing,
          received: po.received,
          date: wo.poDate?.toISOString().slice(0, 10) ?? null,
          fileName: wo.poFileName,
          fileUrl: wo.poFileUrl,
          requestedAt: wo.poRequestedAt?.toISOString() ?? null,
        },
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
        canApprove: formsFiled && (workBegan(wo.status) || filed.length > 0 || Boolean(wo.formsCompletedAt)),
        openItems: openItems({
          status: wo.status,
          crew: wo.dispatchAssignments.length,
          formsDone: formsFiled,
          missingForms: missingForms.map((f) => f.name ?? 'Form'),
          returnedForms,
          closeout,
          tickets: wo.salesTickets,
          poMissing: po.missing,
        }),
        missingForms: missingForms.map((f) => f.name ?? 'Form'),
        title: wo.title,
        status: wo.status,
        jobLabel: labels.get(id) ?? null,
        /** The step in words (job-flow): Scheduled and Waiting for review are worked out, never stored. */
        shownStatus: shownStatus({ ...flowFacts, jobLabel: labels.get(id) }),
        /** Who does what next; null when the job is finished, cancelled or the client's. */
        nextStep: nextStep({
          ...flowFacts,
          clientRecord: isClientRecord('JOB', wo),
          closeoutId: closeout?.id ?? null,
          tickets: wo.salesTickets.filter((t) => t.status !== SalesTicketStatus.CANCELLED),
          formsDone: formsFiled,
          calendar,
        }),
        /** Where a technician is put on this job. */
        assignHref: assignHref(calendar),
        category: wo.category,
        serviceDate: wo.serviceDate?.toISOString() ?? null,
        scheduledStart: scheduleStart,
        scheduledEnd: scheduleEnd,
        notes: wo.notes,
        amount: wo.amount != null ? Number(wo.amount) : null,
        customer: wo.customer,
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
          contact: handoff?.name?.trim() || wo.contact?.fullName.trim() || '—',
          phone: handoff?.phone?.trim() || wo.contact?.mobile?.trim() || wo.contact?.officePhone?.trim() || wo.customer.phone || null,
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
        /** The job's trucks: the technicians' own, or the ones a client or older job names (`fleetAssets` has those too). */
        trucks: trucks.get(id) ?? [],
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
          value: totals.get(st.id) ?? ticketValue(st),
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
        select: { id: true, code: true, status: true, submittedAt: true, submittedByName: true, meta: true, values: true, form: { select: { title: true, code: true } }, reviews: { where: { decision: 'RETURNED', endedAt: null }, select: { id: true } } },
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
        returned: s.reviews.length > 0,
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

  /** What the job page's Overview shows besides the packet. */
  overview(id: string) {
    return jobOverview(this.prisma, id);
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
   * Create form pickers, searched on the server (customers, locations, contacts, quotes, technicians): up to 25 matches for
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
        select: { ...CUSTOMER_FACTS, id: true, requiresPo: true },
      });
      // `stop` needs a manager's reason when the job is saved without a quote; `warning` does not.
      return { data: rows.map((c) => ({ value: c.id, label: c.name.toUpperCase(), requiresPo: c.requiresPo, ...customerNotes(c) })) };
    }
    if (params.kind === 'contact') {
      // Only the chosen customer's own contacts: the job's contact must be one of them.
      if (!params.customerId && !id) return { data: [] };
      const rows = await this.prisma.contact.findMany({
        where: {
          archivedAt: null,
          ...(params.customerId ? { OR: [{ primaryCustomerId: params.customerId }, { customers: { some: { customerId: params.customerId } } }] } : {}),
          ...(id ? { id } : q ? { fullName: containsCi(q) } : {}),
        },
        orderBy: [{ isPrimary: 'desc' }, { fullName: 'asc' }, { id: 'asc' }],
        take,
        select: { id: true, fullName: true, roleTitle: true, primaryCustomerId: true },
      });
      return { data: rows.map((c) => ({ value: c.id, label: c.fullName, customerId: c.primaryCustomerId, role: c.roleTitle })) };
    }
    if (params.kind === 'location') {
      const customerId = id ? undefined : params.customerId;
      const found = await this.prisma.location.findMany({
        where: {
          archivedAt: null,
          ...(params.customerId ? { customerId: params.customerId } : {}),
          ...(id ? { id } : q ? { OR: [{ name: containsCi(q) }, { county: containsCi(q) }, { city: containsCi(q) }] } : {}),
        },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        // One customer's sites (952 at most today) are sorted by their last job below.
        take: customerId ? undefined : take,
        select: { id: true, name: true, customerId: true, state: true, county: true },
      });
      const jobs = customerId
        ? await this.prisma.workOrder.groupBy({ by: ['locationId'], where: { customerId, locationId: { not: null }, serviceDate: { not: null }, archivedAt: null }, _max: { serviceDate: true } })
        : [];
      const lastJob = new Map(jobs.map((job) => [job.locationId, job._max.serviceDate?.toISOString().slice(0, 10) ?? '']));
      // The sort keeps the order by name where the last job is the same day, or there was none.
      const rows = customerId ? found.sort((a, b) => (lastJob.get(b.id) ?? '').localeCompare(lastJob.get(a.id) ?? '')).slice(0, take) : found;
      return {
        data: rows.map((l) => ({
          value: l.id,
          label: l.name.toUpperCase(),
          customerId: l.customerId,
          meta: [l.county, l.state].filter(Boolean).join(', '),
          lastJob: lastJob.get(l.id) || null,
        })),
      };
    }
    if (params.kind === 'quote') {
      if (!params.customerId && !id) return { data: [] };
      const rows = await this.prisma.quote.findMany({
        where: {
          archivedAt: null,
          // One asked for by a link comes in any status: the form says why it can't be used as it is.
          ...(id ? {} : { status: { in: CONVERTIBLE_QUOTE_STATUSES } }),
          ...(params.customerId ? { customerId: params.customerId } : {}),
          ...(id ? { id } : q ? { quoteNumber: containsCi(q) } : {}),
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        take,
        select: { id: true, quoteNumber: true, status: true, customerId: true, amount: true, contactId: true, hasPo: true, poNumber: true },
      });
      return {
        data: rows.map((r) => ({
          value: r.id,
          label: r.quoteNumber,
          customerId: r.customerId,
          status: r.status,
          amount: r.amount != null ? Number(r.amount) : null,
          contactId: r.contactId,
          poNumber: r.hasPo ? r.poNumber : null,
        })),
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
    throw new BadRequestException({ code: 'BAD_KIND', message: 'kind must be customer, location, contact, quote or technician' });
  }

  async formOptions() {
    const [jobTypeRows, appJobTypeRows, forms] = await Promise.all([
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
      this.prisma.safetyForm.findMany({ where: { status: 'ACTIVE' }, orderBy: { title: 'asc' }, select: { id: true, title: true } }),
    ]);

    // One entry per type: a job of several types has them in one text, "CONFINED SPACE; HOT WORK".
    const jobTypes = [...new Set([...jobTypeRows.map((r) => r.jobType), ...appJobTypeRows.map((r) => r.category)].flatMap((text) => jobTypeNames(text)))].sort();

    // Customers, locations, quotes and technicians are searched on the server (formSearch), not capped lists.
    return {
      data: {
        // The form's select adds its own "Select…" placeholder. Its trucks come from GET /fleet/trucks/choices.
        jobTypes: jobTypes.map((v) => ({ value: v, label: v })),
        // The forms the phone can open: any other name could never be filed, so the job would never complete.
        requiredForms: forms.map((form) => ({ id: form.id, label: form.title })),
      },
    };
  }
}
