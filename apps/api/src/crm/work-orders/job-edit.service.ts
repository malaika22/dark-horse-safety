import { BadRequestException, ConflictException, ForbiddenException, Injectable, Module, NotFoundException } from '@nestjs/common';
import { CrmRecordStatus, Prisma } from '@prisma/client';
import { assertNotClientRecord } from '../../common/client-record';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { RecordEventsModule } from '../../common/record-events.module';
import { RecordEventsService } from '../../common/services/record-events.service';
import { actorName } from '../../hr/payroll-review/cycle-checks';
import { jobChanged } from '../../mobile/notices';
import type { Check } from '../../operations/dispatch/checks';
import { DispatchChecks, DispatchChecksModule } from '../../operations/dispatch/checks.service';
import { daysBetween, jobDays, shiftJob, type JobTimes } from '../../operations/dispatch/job-date';
import { dateRefusal, JobDateModule, JobDateService, type JobMovePlan } from '../../operations/dispatch/job-date.service';
import { clockTime } from '../../operations/dispatch/job-hours';
import { PrismaService } from '../../prisma/prisma.service';
import { agreedPrices } from '../common/agreed-prices';
import { allowCustomer, CUSTOMER_FACTS, customerNotes, notePassedCustomer, type PassedCustomer } from '../common/customer-check';
import type { UpdateWorkOrderDto } from './dto/work-order.dto';
import { JobFlowModule, JobFlowService } from './job-flow.service';
import { poDay } from './job-po';

const FACTS = {
  id: true, code: true, status: true, recordKind: true, updatedAt: true, title: true, category: true, scope: true,
  customerId: true, locationId: true, contactId: true, quoteId: true, poNumber: true, poRequired: true, poDate: true, highPriority: true, quoteLinkSource: true, series: { select: { code: true } },
  serviceDate: true, serviceEndDate: true, scheduledStart: true, scheduledEnd: true,
  customer: { select: { name: true, requiresPo: true } },
  location: { select: { name: true } },
  contact: { select: { fullName: true } },
  requiredForms: { select: { formName: true, formId: true }, orderBy: { formName: 'asc' } },
  quote: { select: { quoteNumber: true } },
} satisfies Prisma.WorkOrderSelect;
type Job = Prisma.WorkOrderGetPayload<{ select: typeof FACTS }>;
type Form = { formName: string; formId?: string | null };
type Tx = Prisma.TransactionClient;

/** The fields of the PATCH that are an edit of the job. A move of its status and its people are not. */
const EDITED = [
  'customerId', 'locationId', 'contactId', 'serviceDate', 'serviceEndDate', 'scheduledStart', 'scheduledEnd', 'title', 'category', 'scope',
  'poNumber', 'poRequired', 'poDate', 'requiredForms',
] as const satisfies ReadonlyArray<keyof UpdateWorkOrderDto>;

/** An edit that was checked and not saved yet. */
export type JobEdit = {
  job: Job;
  data: Prisma.WorkOrderUncheckedUpdateInput;
  /** Null: the forms stay. */
  forms: Form[] | null;
  /** `answers`: everything the checks said about each of `plan.checked`; `blocks`: what a reason let past. */
  dates: { plan: JobMovePlan; answers: Check[][]; blocks: Check[][] } | null;
  passed: PassedCustomer | null;
  customerId: string;
  old: Record<string, unknown>;
  new: Record<string, unknown>;
  /** Told to the technicians. */
  told: string | null;
  overrideReason?: string;
};

/** Client records, and completed and cancelled work orders, are read-only. */
export function assertWritable(wo: { code: string; status: CrmRecordStatus; recordKind: string | null }, action: string) {
  assertNotClientRecord('JOB', wo);
  if (wo.status === CrmRecordStatus.COMPLETE || wo.status === CrmRecordStatus.ARCHIVED) {
    throw new ConflictException({
      code: 'WORK_ORDER_READ_ONLY',
      message: `${wo.code} is ${wo.status === CrmRecordStatus.COMPLETE ? 'complete' : 'cancelled'}, so it can't be ${action}.`,
    });
  }
}

const ymd = (date: Date | null | undefined) => date?.toISOString().slice(0, 10) ?? null;
const dayOf = (text: string) => new Date(`${text.slice(0, 10)}T00:00:00.000Z`);
const text = (value: string | null | undefined) => value?.trim() || null;
const changed = (code: string) => new ConflictException({ code: 'JOB_CHANGED', message: `${code} was changed by someone else while you had it open. Open it again before you change it.` });

/** The job's new dates and times, or null when they are the ones it has. A new first day alone moves the rest along. */
export function newTimes(job: JobTimes, dto: Pick<UpdateWorkOrderDto, 'serviceDate' | 'serviceEndDate' | 'scheduledStart' | 'scheduledEnd'>): JobTimes | null {
  const was = jobDays(job);
  const first = dto.serviceDate ? dto.serviceDate.slice(0, 10) : null;
  const base = first && was ? shiftJob(job, daysBetween(was.start, first)) : job;
  const next: JobTimes = {
    serviceDate: first && ymd(base.serviceDate) !== first ? dayOf(first) : base.serviceDate,
    serviceEndDate: dto.serviceEndDate === undefined ? base.serviceEndDate : dto.serviceEndDate ? dayOf(dto.serviceEndDate) : null,
    scheduledStart: dto.scheduledStart === undefined ? base.scheduledStart : text(dto.scheduledStart),
    scheduledEnd: dto.scheduledEnd === undefined ? base.scheduledEnd : text(dto.scheduledEnd),
  };
  const days = jobDays(next);
  // Only a later day makes it a job of several days, as when it is made.
  if (days && next.serviceEndDate && ymd(next.serviceEndDate)! === days.start) next.serviceEndDate = null;
  const same = (['serviceDate', 'serviceEndDate'] as const).every((key) => next[key]?.getTime() === job[key]?.getTime()) && next.scheduledStart === job.scheduledStart && next.scheduledEnd === job.scheduledEnd;
  if (same) return null;
  if (!days || (dto.serviceDate !== undefined && !first)) throw new BadRequestException({ code: 'START_REQUIRED', message: 'Say when the job starts.' });
  const startText = next.scheduledStart?.slice(0, 10);
  if (startText?.includes('-') && startText !== days.start) throw new BadRequestException({ code: 'START_ON_OTHER_DAY', message: 'The start time is on another day than the job.' });
  if ((next.serviceEndDate && ymd(next.serviceEndDate)! < days.start) || (next.scheduledStart && next.scheduledEnd && next.scheduledEnd < next.scheduledStart)) {
    throw new BadRequestException({ code: 'END_BEFORE_START', message: 'The end is before the job start.' });
  }
  return next;
}

/** The fields as the job's history says them: names, not ids. */
const words = (job: Pick<Job, 'title' | 'category' | 'scope' | 'poNumber' | 'poRequired' | 'poDate'>, names: { customer: string; site: string | null; contact: string | null }, forms: Form[]) => ({
  ...names,
  jobType: job.category,
  title: job.title,
  scope: job.scope,
  poRequired: job.poRequired === null ? null : job.poRequired ? 'Yes' : 'No',
  poNumber: job.poNumber,
  poDate: ymd(job.poDate),
  forms: forms.map((form) => form.formName).sort().join(', ') || null,
});

/** "Edit work order": the details of a job made in the app, changed after it was made. People and trucks stay with Dispatch. */
@Injectable()
export class JobEditService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: RecordEventsService,
    private readonly checks: DispatchChecks,
    private readonly jobDate: JobDateService,
    private readonly flow: JobFlowService,
  ) {}

  /** What the form starts from, in one read, and what of it can't be changed any more. */
  async open(id: string) {
    const job = await this.prisma.workOrder.findUnique({ where: { id }, select: { ...FACTS, customer: { select: { ...CUSTOMER_FACTS, requiresPo: true } } } });
    if (!job) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Work order not found' });
    assertWritable(job, 'changed');
    const days = jobDays(job);
    const prices = await agreedPrices(this.prisma, [job.customerId]);
    return {
      data: {
        id, code: job.code, updatedAt: job.updatedAt.toISOString(),
        customer: { value: job.customerId, label: job.customer.name, requiresPo: job.customer.requiresPo, prices: prices.get(job.customerId) ?? 0, ...customerNotes(job.customer) },
        location: job.locationId ? { value: job.locationId, label: job.location!.name } : null,
        contact: job.contactId ? { value: job.contactId, label: job.contact!.fullName } : null,
        firstDay: days?.start ?? '', startTime: clockTime(job.scheduledStart) ?? '',
        lastDay: days && (job.serviceEndDate || job.scheduledEnd) ? days.end : '', endTime: clockTime(job.scheduledEnd) ?? '',
        title: job.title ?? '', category: job.category ?? '', scope: job.scope ?? '',
        poRequired: job.poRequired ?? job.customer.requiresPo, poNumber: job.poNumber ?? '', poDate: ymd(job.poDate) ?? '',
        forms: job.requiredForms,
        highPriority: job.highPriority,
        quoteNumber: job.quote?.quoteNumber ?? null,
        /** Why these can't be changed any more, or null. */
        customerFixed: await this.customerFixed(this.prisma, job),
        dateFixed: dateRefusal(job),
      },
    };
  }

  /** Checks an edit before the transaction. Null: nothing of the job itself is changed. The status was judged by the caller. */
  async plan(id: string, dto: UpdateWorkOrderDto, user: AuthUser, pickedForms: Form[]): Promise<JobEdit | null> {
    if (!EDITED.some((key) => dto[key] !== undefined)) return null;
    const job = await this.prisma.workOrder.findUniqueOrThrow({ where: { id }, select: FACTS });
    if (dto.expectedUpdatedAt && new Date(dto.expectedUpdatedAt).getTime() !== job.updatedAt.getTime()) throw changed(job.code);
    const next = {
      customerId: dto.customerId ?? job.customerId,
      locationId: dto.locationId === undefined ? job.locationId : dto.locationId,
      contactId: dto.contactId === undefined ? job.contactId : dto.contactId,
      title: dto.title === undefined ? job.title : text(dto.title),
      category: dto.category === undefined ? job.category : text(dto.category),
      scope: dto.scope === undefined ? job.scope : text(dto.scope),
      poNumber: dto.poNumber === undefined ? job.poNumber : text(dto.poNumber),
      poRequired: dto.poRequired ?? job.poRequired,
      poDate: dto.poDate === undefined ? job.poDate : (poDay(dto.poDate ?? undefined) ?? null),
    };
    const newCustomer = next.customerId !== job.customerId;
    const fixed = newCustomer && (await this.customerFixed(this.prisma, job));
    if (fixed) throw new ConflictException({ code: 'CUSTOMER_FIXED', message: fixed });
    // Only asked where something changed: an old job may have a contact who has left the customer since.
    const [customer, site, contact] = await Promise.all([
      newCustomer ? this.prisma.customer.findUnique({ where: { id: next.customerId }, select: { ...CUSTOMER_FACTS, requiresPo: true } }) : job.customer,
      next.locationId && (newCustomer || next.locationId !== job.locationId) ? this.prisma.location.findUnique({ where: { id: next.locationId }, select: { name: true } }) : next.locationId ? job.location : null,
      next.contactId && (newCustomer || next.contactId !== job.contactId) ? this.prisma.contact.findUnique({ where: { id: next.contactId }, select: { fullName: true } }) : next.contactId ? job.contact : null,
    ]);
    if (!customer) throw new BadRequestException({ code: 'CUSTOMER_NOT_FOUND', message: 'The customer was not found.' });
    const times = newTimes(job, dto);
    let dates: JobEdit['dates'] = null;
    if (times) {
      const plan = await this.jobDate.plan(id, times);
      // Checked as the job will be, not as it was.
      const asked = plan.asked.map((one) => ({ ...one, job: { ...one.job, poNumber: next.poNumber, poRequired: next.poRequired, customer: { requiresPo: customer.requiresPo } } }));
      const answers = await this.checks.check(asked);
      const stop = newCustomer && !dto.overrideReason?.trim() && 'msaExpiry' in customer ? customerNotes(customer).stop : null;
      const people = answers.flat().filter((check) => check.outcome === 'BLOCK');
      // One reason goes past both, so both are said before it is written.
      if (stop && people.length) throw new ForbiddenException({ code: 'CUSTOMER_BLOCKED', message: `${stop} ${[...new Set(people.map((check) => check.text))].join(' ')} Write down why the job goes ahead anyway.` });
      dates = { plan, answers, blocks: this.checks.refuse(answers, dto.overrideReason) };
    }
    const passed = 'msaExpiry' in customer ? allowCustomer(customer, dto.overrideReason, user) : null;
    const forms = dto.requiredForms === undefined ? null : pickedForms;
    const siteName = site?.name ?? null;
    return {
      job, data: next, forms, dates, passed, customerId: next.customerId, overrideReason: dto.overrideReason,
      old: words(job, { customer: job.customer.name, site: job.location?.name ?? null, contact: job.contact?.fullName ?? null }, job.requiredForms),
      new: words(next, { customer: customer.name, site: siteName, contact: contact?.fullName ?? null }, forms ?? job.requiredForms),
      told:
        [
          newCustomer ? `${job.code} is now for ${customer.name}.` : null,
          next.locationId === job.locationId ? null : siteName ? `The site of ${job.code} is now ${siteName}.` : `${job.code} has no site any more.`,
        ]
          .filter(Boolean)
          .join(' ') || null,
    };
  }

  /** Saves the edit in the caller's transaction, or refuses it when the job is no longer as it was planned from. */
  async save(tx: Tx, edit: JobEdit, user: AuthUser) {
    const { job, dates, forms, passed, told } = edit;
    await this.flow.lock(tx, job.id);
    const now = await tx.workOrder.findUniqueOrThrow({ where: { id: job.id }, select: { updatedAt: true } });
    if (now.updatedAt.getTime() !== job.updatedAt.getTime()) throw changed(job.code);
    // Accepting a job does not touch the job itself, so it is looked at again here.
    const fixed = edit.customerId !== job.customerId && (await this.customerFixed(tx, job));
    if (fixed) throw new ConflictException({ code: 'CUSTOMER_FIXED', message: fixed });
    if (dates) {
      await this.jobDate.save(tx, dates.plan, dates.blocks, { user, actor: await actorName(this.prisma, user), overrideReason: edit.overrideReason, also: told ?? undefined });
    } else if (told) {
      await jobChanged(tx, user.id, job.id, told);
    }
    if (forms) {
      await tx.workOrderRequiredForm.deleteMany({ where: { workOrderId: job.id, formName: { notIn: forms.map((form) => form.formName) } } });
      await tx.workOrderRequiredForm.createMany({ data: forms.map((form) => ({ workOrderId: job.id, ...form })), skipDuplicates: true });
    }
    await tx.workOrder.update({ where: { id: job.id }, data: edit.data });
    const said = Object.keys(edit.new).some((key) => edit.old[key] !== edit.new[key]);
    if (said) await this.events.record(tx, { type: 'WORK_ORDER', id: job.id, action: 'EDITED', old: edit.old, new: edit.new, user });
    await notePassedCustomer(this.events, tx, { workOrderId: job.id, customerId: edit.customerId, passed, user });
  }

  /** Why the job keeps its customer, or null. What was already sent, clocked or billed on it is that customer's. */
  private async customerFixed(db: Tx, job: Pick<Job, 'id' | 'code' | 'status' | 'quoteId' | 'quoteLinkSource' | 'series'>) {
    if (job.series) return `${job.code} is part of recurring series ${job.series.code}, so it keeps the customer of the series.`;
    if (job.quoteId) return `${job.code} ${job.quoteLinkSource ? 'is linked to' : 'was made from'} a quote, so it keeps the customer of the quote.`;
    if (!['DRAFT', 'PENDING', 'OPEN'].includes(job.status)) return `${job.code} is not open any more, so it keeps its customer.`;
    if (await db.dispatchAssignment.count({ where: { workOrderId: job.id, status: 'ACCEPTED' } })) return `A technician accepted ${job.code}, so it keeps its customer.`;
    const work = await Promise.all([
      db.salesTicket.count({ where: { workOrderId: job.id } }),
      db.safetyFormSubmission.count({ where: { workOrderId: job.id } }),
      db.timeEntry.count({ where: { workOrderCode: job.code } }),
    ]);
    return work.some(Boolean) ? `${job.code} already has a ticket, a form or time on it, so it keeps its customer.` : null;
  }
}

@Module({ imports: [RecordEventsModule, DispatchChecksModule, JobDateModule, JobFlowModule], providers: [JobEditService], exports: [JobEditService] })
export class JobEditModule {}
