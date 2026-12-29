import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import { yardDayRangeWhere, yardYmd } from '../../common/utils/yard-time.util';
import type { Range } from '../../crm/common/customer-book';
import { REAL_WORK_ORDER } from '../../crm/common/open-jobs.util';
import { SHORT } from '../../crm/dashboard/crm-summary';
import { formsOf, jobTypesOf, paperwork, type Billing } from '../../crm/work-orders/job-list';

/*
 * The work of one pay cycle, for the Main and the Operations dashboard. Both read their jobs, gaps and hours here, so a
 * number that is on both is the same number. A job's status, billing and forms are the work order list's own.
 */

export type CycleJob = {
  id: string;
  code: string;
  day: string;
  customerId: string;
  customer: string;
  types: string[];
  /** The status people see (job-flow). */
  state: string;
  billing: Billing;
  forms: 'FILED' | 'NONE' | null;
};

/** The jobs dated in these days, newest first: the rows of /operations/work-orders?from=&to=. */
export async function cycleJobs(prisma: PrismaService, { from, to }: Range): Promise<CycleJob[]> {
  const jobs = await prisma.workOrder.findMany({
    where: { archivedAt: null, AND: [REAL_WORK_ORDER, yardDayRangeWhere('serviceDate', from, to)] },
    orderBy: [{ serviceDate: 'desc' }, { code: 'desc' }],
    select: { id: true, code: true, status: true, serviceDate: true, jobType: true, category: true, customer: { select: { id: true, name: true } } },
  });
  const papers = await paperwork(prisma, jobs);
  return jobs.map((job) => {
    const paper = papers.get(job.id)!;
    return {
      id: job.id,
      code: job.code,
      day: yardYmd(job.serviceDate!),
      customerId: job.customer.id,
      customer: job.customer.name,
      types: jobTypesOf(job),
      state: paper.state,
      billing: paper.billing,
      forms: formsOf(paper),
    };
  });
}

/** A short list with names, and how many there are in all. */
const named = (jobs: CycleJob[]) => ({
  total: jobs.length,
  rows: jobs.slice(0, SHORT).map(({ id, code, day, customer }) => ({ id, code, day, customer })),
});

/** What is missing on the cycle's finished jobs. */
export const cycleGaps = (jobs: CycleJob[]) => ({
  notBilled: named(jobs.filter((job) => job.billing === 'NOT_BILLED')),
  noForms: named(jobs.filter((job) => job.forms === 'NONE')),
});
export const jobsNamed = named;

/** How often each value comes up, most first. */
export function tally(values: string[]) {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].map(([id, n]) => ({ id, n })).sort((a, b) => b.n - a.n || a.id.localeCompare(b.id));
}

export type CycleTime = { employeeId: string; workOrderCode: string | null; customerId: string | null; hours: number };

/** Timesheet hours of these days per person and job: the entries the Time entries page adds up (no repeated rows). */
export function cycleTime(prisma: PrismaService, { from, to }: Range) {
  return prisma.$queryRaw<CycleTime[]>(Prisma.sql`
    SELECT t."employeeId", t."workOrderCode", w."customerId", sum(t.hours)::float8 AS hours
    FROM "TimeEntry" t LEFT JOIN "WorkOrder" w ON w.code = t."workOrderCode"
    WHERE t."archivedAt" IS NULL AND t."duplicateOfId" IS NULL AND t."workDate" BETWEEN ${from}::date AND ${to}::date
    GROUP BY 1, 2, 3`);
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function timeTotals(time: CycleTime[]) {
  const people = new Map<string, { hours: number; jobs: Set<string> }>();
  const byCustomer = new Map<string, number>();
  let hours = 0;
  for (const row of time) {
    hours += row.hours;
    const person = people.get(row.employeeId) ?? { hours: 0, jobs: new Set<string>() };
    person.hours += row.hours;
    if (row.workOrderCode) person.jobs.add(row.workOrderCode);
    people.set(row.employeeId, person);
    if (row.customerId) byCustomer.set(row.customerId, (byCustomer.get(row.customerId) ?? 0) + row.hours);
  }
  return {
    hours: round2(hours),
    byCustomer: new Map([...byCustomer].map(([id, n]) => [id, round2(n)])),
    people: [...people]
      .map(([id, person]) => ({ id, hours: round2(person.hours), jobs: person.jobs.size }))
      .sort((a, b) => b.hours - a.hours || a.id.localeCompare(b.id)),
  };
}
