import { ConflictException, Injectable, Module, NotFoundException } from '@nestjs/common';
import { DispatchAssignmentStatus, Prisma } from '@prisma/client';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { RecordEventsModule } from '../../common/record-events.module';
import { RecordEventsService } from '../../common/services/record-events.service';
import { dispatchRefusal } from '../../crm/work-orders/job-flow';
import { PrismaService } from '../../prisma/prisma.service';
import { appendNote, CARD_INCLUDE, changeAssignment, INACTIVE, movedTo, shortName, type AssignmentRow } from './assignment-change';
import type { Check } from './checks';
import { DispatchChecks, DispatchChecksModule, JOB_FACTS, type Asked } from './checks.service';
import { addDaysYmd, jobDays, shiftJob } from './job-date';

type Job = Prisma.WorkOrderGetPayload<{ select: typeof JOB_FACTS }>;
type Mover = { row: AssignmentRow; day: string; employeeId: string | null };

/** The one card somebody is moving by hand: it goes to this day and person, the others move along with the job. */
export type MovedCard = { id: string; day: string; employeeId: string };

/** What a move of the whole job would do, before anything is saved. */
export type JobMovePlan = {
  job: Job;
  before: { start: string; end: string };
  after: { start: string; end: string };
  dates: ReturnType<typeof shiftJob>;
  movers: Mover[];
  /** Of the people who move, in the order of `checked`. */
  asked: Asked[];
  checked: Mover[];
};

/** Why the job's own date can't move, or null. Started work, finished and cancelled jobs and the client's keep theirs. */
export function dateRefusal(job: { code: string; status: string; recordKind: string | null }) {
  return job.status === 'IN_PROGRESS' ? `Work on ${job.code} has started, so the job keeps its date.` : dispatchRefusal(job);
}

const ymd = (date: Date) => date.toISOString().slice(0, 10);
const dateOf = (day: string) => new Date(`${day}T00:00:00.000Z`);

/**
 * Moves a job to another day with everybody on it: the job's dates and every card together, or nothing. The only way the
 * two move at once: the Reschedule dialog calls it from a card; an edit of the job's date calls it from the job.
 *
 *   const plan = await jobDate.plan(jobId, days);
 *   const blocks = await checks.allow(plan.asked, overrideReason);
 *   await prisma.$transaction((tx) => jobDate.save(tx, plan, blocks, { user, actor, reason, overrideReason }));
 */
@Injectable()
export class JobDateService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: RecordEventsService,
    private readonly checks: DispatchChecks,
  ) {}

  async plan(workOrderId: string, days: number, card?: MovedCard): Promise<JobMovePlan> {
    const job = await this.prisma.workOrder.findUnique({ where: { id: workOrderId }, select: JOB_FACTS });
    if (!job) throw new NotFoundException('Work order not found');
    const before = jobDays(job);
    const refusal = dateRefusal(job) ?? (before ? null : `${job.code} has no date yet, so there is no date to move.`);
    if (refusal || !before) throw new ConflictException({ code: 'JOB_DATE_FIXED', message: refusal });
    const rows = await this.prisma.dispatchAssignment.findMany({ where: { workOrderId, status: { notIn: INACTIVE } }, include: CARD_INCLUDE, orderBy: [{ scheduledDate: 'asc' }, { id: 'asc' }] });
    const movers = rows.map((row): Mover =>
      row.id === card?.id ? { row, day: card.day, employeeId: card.employeeId } : { row, day: addDaysYmd(ymd(row.scheduledDate), days), employeeId: row.employeeId },
    );
    if (card) {
      const same = movers.filter((one) => one.employeeId === card.employeeId && one.day === card.day);
      if (same.length > 1) throw new ConflictException('This technician is already on this job that day.');
    }
    // Somebody who declined moves along on paper only, so a reassign finds the right day. Nobody is checked for an empty card.
    const checked = movers.filter((one) => one.employeeId && (one.row.id === card?.id || one.row.status !== DispatchAssignmentStatus.DECLINED));
    const dates = shiftJob(job, days);
    return {
      job,
      before,
      after: { start: addDaysYmd(before.start, days), end: addDaysYmd(before.end, days) },
      dates,
      movers,
      checked,
      asked: checked.map(({ row, day, employeeId }) => ({ job: { ...job, ...dates }, assignmentId: row.id, employeeId, day, startTime: row.startTime, endTime: row.endTime, truck: row.truckName })),
    };
  }

  /**
   * Saves the plan in the caller's transaction. `blocks`: what the checks of `plan.asked` found and the reason lets past
   * (DispatchChecks.allow). The job and its cards must still be as they were planned from; otherwise 409 and nothing is saved.
   */
  async save(
    tx: Prisma.TransactionClient,
    plan: JobMovePlan,
    blocks: Check[][],
    by: { user: AuthUser; actor: string; reason: string; overrideReason?: string },
  ): Promise<AssignmentRow[]> {
    const { job, movers, checked } = plan;
    const { user, actor, reason, overrideReason } = by;
    // The job's row first, as every step of a job does; then its people.
    await tx.$queryRaw`SELECT id FROM "WorkOrder" WHERE id = ${job.id} FOR UPDATE`;
    await this.checks.lockPeople(tx, plan.asked, blocks);
    const now = await tx.dispatchAssignment.findMany({ where: { workOrderId: job.id, status: { notIn: INACTIVE } }, select: { id: true } });
    const known = new Set(movers.map(({ row }) => row.id));
    const { count } = await tx.workOrder.updateMany({
      where: { id: job.id, status: job.status, serviceDate: job.serviceDate, serviceEndDate: job.serviceEndDate, scheduledStart: job.scheduledStart, scheduledEnd: job.scheduledEnd },
      data: plan.dates,
    });
    if (!count || now.length !== known.size || now.some(({ id }) => !known.has(id))) {
      throw new ConflictException(`${job.code} was just changed by someone else. Open it again.`);
    }
    const saved: AssignmentRow[] = [];
    for (const mover of movers) {
      const { row, employeeId } = mover;
      const day = dateOf(mover.day);
      const index = checked.indexOf(mover);
      if (index < 0) {
        saved.push(await changeAssignment(tx, row, user, { scheduledDate: day, notes: appendNote(row.notes, `RESCHEDULED ${ymd(row.scheduledDate)} → ${mover.day}`, actor, reason) }));
        continue;
      }
      const after = await changeAssignment(tx, row, user, { ...movedTo(row, day, actor, reason), employeeId, ...this.checks.overrideColumns(blocks[index], overrideReason, actor) });
      await this.checks.noteOverride(tx, user, { ...after, technician: after.employee && shortName(after.employee.firstName, after.employee.lastName) }, blocks[index], overrideReason);
      saved.push(after);
    }
    await this.events.record(tx, { type: 'WORK_ORDER', id: job.id, action: 'DATE_CHANGED', old: plan.before, new: plan.after, reason, user });
    return saved;
  }
}

@Module({ imports: [RecordEventsModule, DispatchChecksModule], providers: [JobDateService], exports: [JobDateService] })
export class JobDateModule {}
