import type { PrismaService } from '../../prisma/prisma.service';
import { jobLabels, type JobLabel } from '../common/job-label';
import { shownStatus } from './job-flow';

export type Shown = { shownStatus: string; jobLabel: JobLabel | null };

/**
 * The status people see for each of these jobs, by id: the one answer for every list, page and export that shows a
 * job's status. Only an open or running job is asked about its assignments and closeout; only a finished one about
 * the client's labels.
 */
export async function shownStatuses(prisma: PrismaService, jobs: Array<{ id: string; status: string }>): Promise<Map<string, Shown>> {
  const moving = jobs.filter((job) => job.status === 'OPEN' || job.status === 'IN_PROGRESS').map((job) => job.id);
  const done = jobs.filter((job) => job.status === 'COMPLETE').map((job) => job.id);
  const [labels, assignments, closeouts] = await Promise.all([
    jobLabels(prisma, done),
    moving.length
      ? prisma.dispatchAssignment.findMany({ where: { workOrderId: { in: moving }, status: { not: 'CANCELLED' } }, select: { workOrderId: true, status: true } })
      : Promise.resolve([] as Array<{ workOrderId: string; status: string }>),
    moving.length
      ? prisma.closeoutReview.findMany({ where: { workOrderId: { in: moving } }, select: { workOrderId: true, status: true } })
      : Promise.resolve([] as Array<{ workOrderId: string; status: string }>),
  ]);
  const closeoutOf = new Map(closeouts.map((row) => [row.workOrderId, row.status]));
  return new Map(
    jobs.map((job) => {
      const jobLabel = labels.get(job.id) ?? null;
      const shown = shownStatus({
        status: job.status,
        jobLabel,
        assignments: assignments.filter((row) => row.workOrderId === job.id).map((row) => row.status),
        closeout: closeoutOf.get(job.id) ?? null,
      });
      return [job.id, { shownStatus: shown, jobLabel }];
    }),
  );
}

/** The same rows with `shownStatus` and `jobLabel` on each. */
export async function withShownStatus<T extends { id: string; status: string }>(prisma: PrismaService, jobs: T[]): Promise<Array<T & Shown>> {
  const shown = await shownStatuses(prisma, jobs);
  return jobs.map((job) => ({ ...job, ...shown.get(job.id)! }));
}
