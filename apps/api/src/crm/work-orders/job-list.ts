import { CrmRecordStatus, Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import { workOrdersWithFiledForms } from '../../operations/common/filed-forms';
import { billedByJob } from '../common/job-billing';
import { REAL_WORK_ORDER } from '../common/open-jobs.util';
import { shownStatuses } from './job-shown';
import { jobTrucks, type JobTruck } from './job-trucks';

/**
 * Where a job stands with billing: an amount is on it, an app ticket waits for the office, or it is finished with
 * paperwork on file and nothing was billed. Null for a job that is still open, only scheduled, or has no paperwork.
 */
export type Billing = 'BILLED' | 'WAITING' | 'NOT_BILLED' | null;

export function billingOf(job: { billed: number | null; waiting: boolean; state: string }): Billing {
  if (job.billed !== null) return 'BILLED';
  if (job.waiting) return 'WAITING';
  return job.state === CrmRecordStatus.COMPLETE ? 'NOT_BILLED' : null;
}

/**
 * The work order form's job types come as one text, "MAINTENANCE; HOT WORK". Rig work orders have no such question.
 * The client writes "SITE SAFETY / STANBY" on most jobs and STANDBY on a few: one type here.
 * A job made in the app (no submission number) keeps its types in category, as woJobType reads them.
 */
export const jobTypesOf = (job: { jobType: string | null; category: string | null; submissionNumber: string | null }) =>
  job.jobType || (job.submissionNumber === null && job.category)
    ? (job.jobType || job.category!).split(';').map((type) => type.trim().replace('STANBY', 'STANDBY')).filter(Boolean)
    : job.category === 'RIG'
      ? ['RIG']
      : [];

export function jobTypeWhere(type: string): Prisma.WorkOrderWhereInput {
  if (type === 'RIG') return { OR: [{ jobType: 'RIG' }, { jobType: null, category: 'RIG' }] };
  const names = [type, type.replace('STANDBY', 'STANBY')].flatMap((name) => [
    name,
    { startsWith: `${name};` },
    { endsWith: `; ${name}` },
    { contains: `; ${name};` },
  ]);
  return {
    OR: [
      ...names.map((jobType) => ({ jobType })),
      ...names.map((category) => ({ jobType: null, submissionNumber: null, category })),
    ],
  };
}

/** What the filters of the work order list need to know about one job. */
export type JobFacts = {
  id: string;
  /** Its label (common/job-label) or the status people see (job-flow): the word on the row. */
  state: string;
  billing: Billing;
  billed: number | null;
  /** At least one form is on file. */
  forms: boolean;
  severalDays: boolean;
  customer: { id: string; name: string };
  site: { id: string; name: string } | null;
  types: string[];
  crew: Array<{ id: string; name: string }>;
  trucks: JobTruck[];
};

export type JobFilters = Partial<
  Record<'status' | 'billing' | 'forms' | 'days' | 'customerId' | 'locationId' | 'jobType' | 'tech' | 'truck', string>
>;
/** `tech=NONE`: nobody is on the job. */
export const NOBODY = 'NONE';

const list = (value: string) => value.split(',').map((part) => part.trim()).filter(Boolean);
/** "NONE": finished with paperwork on file, but no form. */
export const formsOf = (job: Pick<JobFacts, 'forms' | 'state'>) => (job.forms ? 'FILED' : job.state === CrmRecordStatus.COMPLETE ? 'NONE' : null);
const TESTS: Record<keyof JobFilters, (job: JobFacts, value: string) => boolean> = {
  status: (job, value) => list(value).includes(job.state),
  billing: (job, value) => job.billing === value,
  forms: (job, value) => formsOf(job) === value,
  days: (job) => job.severalDays,
  customerId: (job, value) => job.customer.id === value,
  locationId: (job, value) => job.site?.id === value,
  jobType: (job, value) => job.types.includes(value),
  tech: (job, value) => (value === NOBODY ? !job.crew.length : job.crew.some((person) => person.id === value)),
  truck: (job, value) => job.trucks.some((truck) => truck.name === value),
};
const DIMENSIONS = Object.keys(TESTS) as Array<keyof JobFilters>;
/** The figures on top of the list: pressing one changes only these. */
const FIGURES: Array<keyof JobFilters> = ['status', 'billing', 'forms', 'days'];

export type Choice = { value: string; label: string; n: number };

/**
 * How many jobs each filter would leave, with the other filters that are on. So the number next to a choice is the
 * number of rows it gives. Cancelled jobs count only as the "Cancelled" status, as in the list.
 */
export function countJobs(jobs: JobFacts[], filters: JobFilters) {
  const choices = Object.fromEntries(DIMENSIONS.map((key) => [key, new Map<string, Choice>()])) as Record<keyof JobFilters, Map<string, Choice>>;
  const add = (key: keyof JobFilters, value: string, label = value) => {
    const choice = choices[key].get(value) ?? { value, label, n: 0 };
    choice.n += 1;
    choices[key].set(value, choice);
  };
  let all = 0;
  let billed = 0;
  for (const job of jobs) {
    const cancelled = job.state === CrmRecordStatus.ARCHIVED;
    const failed = DIMENSIONS.filter((key) => (filters[key] ? !TESTS[key](job, filters[key]) : key === 'status' && cancelled));
    if (!cancelled && failed.every((key) => FIGURES.includes(key))) all += 1;
    // A choice counts a job that only its own filter leaves out.
    const counts = (key: keyof JobFilters) => failed.every((other) => other === key);
    if (counts('billing')) {
      billed += job.billed ?? 0;
      if (job.billing) add('billing', job.billing);
    }
    const forms = formsOf(job);
    if (counts('forms') && forms) add('forms', forms);
    if (counts('status')) add('status', job.state);
    if (counts('days') && job.severalDays) add('days', 'MULTI-DAY');
    if (counts('customerId')) add('customerId', job.customer.id, job.customer.name);
    if (counts('locationId') && job.site) add('locationId', job.site.id, job.site.name);
    if (counts('jobType')) for (const type of new Set(job.types)) add('jobType', type);
    if (counts('tech')) {
      for (const person of job.crew) add('tech', person.id, person.name);
      if (!job.crew.length) add('tech', NOBODY);
    }
    if (counts('truck')) for (const { name, old } of job.trucks) add('truck', name, old ? `${name} (not on the vehicle list)` : name);
  }
  const sorted = (key: keyof JobFilters) => [...choices[key].values()].sort((a, b) => a.label.localeCompare(b.label));
  return {
    all,
    /** The money on the jobs shown, whatever the billing filter says. */
    billed: Math.round(billed * 100) / 100,
    choices: Object.fromEntries(DIMENSIONS.map((key) => [key, sorted(key)])) as Record<keyof JobFilters, Choice[]>,
  };
}

type JobRow = { id: string; code: string; status: CrmRecordStatus };

/** Label, billing and forms of the given jobs, by the same rules as their own pages. */
export async function paperwork(prisma: PrismaService, jobs: JobRow[]) {
  const ids = jobs.map((job) => job.id);
  const [shown, billed, filed, waiting] = await Promise.all([
    shownStatuses(prisma, jobs),
    billedByJob(prisma, ids),
    workOrdersWithFiledForms(prisma, jobs),
    // An app ticket the office has not approved yet; the client's own tickets are all approved.
    prisma.salesTicket.findMany({
      where: { workOrderId: { in: ids }, archivedAt: null, status: { notIn: ['APPROVED', 'ADJUSTED', 'CANCELLED'] } },
      select: { workOrderId: true },
    }),
  ]);
  const waits = new Set(waiting.map((ticket) => ticket.workOrderId));
  return new Map(
    jobs.map((job) => {
      const state = shown.get(job.id)!.shownStatus;
      const amount = billed.get(job.id) ?? null;
      return [job.id, { state, billed: amount, billing: billingOf({ state, billed: amount, waiting: waits.has(job.id) }), forms: filed.has(job.id) }] as const;
    }),
  );
}

/**
 * Finished jobs with paperwork on file and nothing billed: the "Not billed" of the work order list and of the dashboards.
 * Only a finished job without a live ticket can be one, so the others are not looked at.
 */
export async function jobsNotBilled(prisma: PrismaService, where: Prisma.WorkOrderWhereInput = {}) {
  const jobs = await prisma.workOrder.findMany({
    where: {
      archivedAt: null,
      status: CrmRecordStatus.COMPLETE,
      salesTickets: { none: { archivedAt: null, status: { not: 'CANCELLED' } } },
      AND: [REAL_WORK_ORDER, where],
    },
    orderBy: [{ serviceDate: 'desc' }, { code: 'desc' }],
    select: { id: true, status: true },
  });
  const shown = await shownStatuses(prisma, jobs);
  return jobs.filter((job) => billingOf({ billed: null, waiting: false, state: shown.get(job.id)!.shownStatus }) === 'NOT_BILLED');
}

/** The jobs of `where` with everything the filters look at. */
export async function jobFacts(prisma: PrismaService, where: Prisma.WorkOrderWhereInput, severalDays: Set<string>): Promise<JobFacts[]> {
  const [jobs, trucks] = await Promise.all([
    prisma.workOrder.findMany({
      where,
      select: {
        id: true, code: true, status: true, jobType: true, category: true, submissionNumber: true,
        customer: { select: { id: true, name: true } },
        location: { select: { id: true, name: true } },
        dispatchAssignments: { where: { status: { not: 'CANCELLED' } }, select: { employee: { select: { id: true, firstName: true, lastName: true } } } },
      },
    }),
    jobTrucks(prisma),
  ]);
  const papers = await paperwork(prisma, jobs);
  return jobs.map((job) => {
    const crew = new Map(job.dispatchAssignments.flatMap(({ employee: p }) => (p ? [[p.id, { id: p.id, name: `${p.lastName}, ${p.firstName}` }] as const] : [])));
    return {
      id: job.id,
      ...papers.get(job.id)!,
      severalDays: severalDays.has(job.id),
      customer: job.customer,
      site: job.location,
      types: jobTypesOf(job),
      crew: [...crew.values()],
      trucks: trucks.get(job.id) ?? [],
    };
  });
}
