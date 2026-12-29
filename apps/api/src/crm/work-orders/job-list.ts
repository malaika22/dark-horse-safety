import { CrmRecordStatus, Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import { workOrdersWithFiledForms } from '../../operations/common/filed-forms';
import { billedByJob } from '../common/job-billing';
import { jobLabels } from '../common/job-label';
import { shownStatus } from './job-flow';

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
 */
export const jobTypesOf = (job: { jobType: string | null; category: string | null }) =>
  job.jobType
    ? job.jobType.split(';').map((type) => type.trim().replace('STANBY', 'STANDBY')).filter(Boolean)
    : job.category === 'RIG'
      ? ['RIG']
      : [];

export function jobTypeWhere(type: string): Prisma.WorkOrderWhereInput {
  if (type === 'RIG') return { OR: [{ jobType: 'RIG' }, { jobType: null, category: 'RIG' }] };
  return {
    OR: [type, type.replace('STANDBY', 'STANBY')].flatMap((name) => [
      { jobType: name },
      { jobType: { startsWith: `${name};` } },
      { jobType: { endsWith: `; ${name}` } },
      { jobType: { contains: `; ${name};` } },
    ]),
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
  trucks: string[];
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
  truck: (job, value) => job.trucks.includes(value),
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
    if (counts('truck')) for (const truck of job.trucks) add('truck', truck);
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
  // Only a job that is open or running can be Scheduled or Waiting for review; no client job is.
  const moving = jobs.filter((job) => job.status === 'OPEN' || job.status === 'IN_PROGRESS').map((job) => job.id);
  const [labels, billed, filed, waiting, assignments, closeouts] = await Promise.all([
    jobLabels(prisma, ids),
    billedByJob(prisma, ids),
    workOrdersWithFiledForms(prisma, jobs),
    // An app ticket the office has not approved yet; the client's own tickets are all approved.
    prisma.salesTicket.findMany({
      where: { workOrderId: { in: ids }, archivedAt: null, status: { notIn: ['APPROVED', 'ADJUSTED', 'CANCELLED'] } },
      select: { workOrderId: true },
    }),
    prisma.dispatchAssignment.findMany({ where: { workOrderId: { in: moving }, status: { not: 'CANCELLED' } }, select: { workOrderId: true, status: true } }),
    prisma.closeoutReview.findMany({ where: { workOrderId: { in: moving } }, select: { workOrderId: true, status: true } }),
  ]);
  const closeoutOf = new Map(closeouts.map((row) => [row.workOrderId, row.status]));
  const waits = new Set(waiting.map((ticket) => ticket.workOrderId));
  return new Map(
    jobs.map((job) => {
      const state = shownStatus({
        status: job.status,
        jobLabel: labels.get(job.id),
        assignments: assignments.filter((row) => row.workOrderId === job.id).map((row) => row.status),
        closeout: closeoutOf.get(job.id) ?? null,
      });
      const amount = billed.get(job.id) ?? null;
      return [job.id, { state, billed: amount, billing: billingOf({ state, billed: amount, waiting: waits.has(job.id) }), forms: filed.has(job.id) }] as const;
    }),
  );
}

const VEHICLES = Prisma.sql`('TRUCK', 'TRUCKS & TRAILERS')`;

/** The trucks named on work orders. */
async function trucksOnJobs(prisma: PrismaService) {
  const rows = await prisma.$queryRaw<Array<{ id: string; truck: string }>>(Prisma.sql`
    SELECT a."workOrderId" AS id, a."assetCode" AS truck FROM "WorkOrderAsset" a
    WHERE a."assetCode" IN (SELECT upper(trim(payload->>'asset_number')) FROM "HandoffRecord" WHERE dataset = 'fleet_asset' AND upper(payload->>'asset_type') IN ${VEHICLES})
    ORDER BY 2`);
  const trucks = new Map<string, string[]>();
  for (const row of rows) trucks.set(row.id, [...(trucks.get(row.id) ?? []), row.truck]);
  return trucks;
}

/** The jobs of `where` with everything the filters look at. */
export async function jobFacts(prisma: PrismaService, where: Prisma.WorkOrderWhereInput, severalDays: Set<string>): Promise<JobFacts[]> {
  const [jobs, trucks] = await Promise.all([
    prisma.workOrder.findMany({
      where,
      select: {
        id: true, code: true, status: true, jobType: true, category: true,
        customer: { select: { id: true, name: true } },
        location: { select: { id: true, name: true } },
        dispatchAssignments: { where: { status: { not: 'CANCELLED' } }, select: { employee: { select: { id: true, firstName: true, lastName: true } } } },
      },
    }),
    trucksOnJobs(prisma),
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
