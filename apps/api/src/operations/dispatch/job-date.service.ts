import { ConflictException, Injectable, Module, NotFoundException } from '@nestjs/common';
import { DispatchAssignmentStatus, Prisma } from '@prisma/client';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { RecordEventsModule } from '../../common/record-events.module';
import { RecordEventsService } from '../../common/services/record-events.service';
import { dispatchRefusal } from '../../crm/work-orders/job-flow';
import { PrismaService } from '../../prisma/prisma.service';
import { clockTime } from './job-hours';
import { appendNote, CARD_INCLUDE, changeAssignment, INACTIVE, movedTo, shortName, type AssignmentRow } from './assignment-change';
import type { Check } from './checks';
import { DispatchChecks, DispatchChecksModule, JOB_FACTS, type Asked } from './checks.service';
import { addDaysYmd, daysBetween, jobDays, shiftJob, type JobTimes } from './job-date';

type Job = Prisma.WorkOrderGetPayload<{ select: typeof JOB_FACTS }>;
type Mover = { row: AssignmentRow; day: string; employeeId: string | null; startTime: string | null; endTime: string | null };
type Days = { start: string; end: string };

/** The one card somebody is moving by hand: it goes to this day and person, the others move along with the job. */
export type MovedCard = { id: string; day: string; employeeId: string; startTime: string | null; endTime: string | null };

/** What a move of the whole job would do, before anything is saved. */
export type JobMovePlan = {
  job: Job;
  /** Null: the job had no date yet. */
  before: Days | null;
  after: Days;
  dates: JobTimes;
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
/** The hours of a job, as its history keeps them. */
const hoursOf = (job: Pick<JobTimes, 'scheduledStart' | 'scheduledEnd'>) => ({ startTime: clockTime(job.scheduledStart), endTime: clockTime(job.scheduledEnd) });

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

  /** `to`: by how many days everything moves, or the new dates and times themselves (an edit of the job). */
  async plan(workOrderId: string, to: number | JobTimes, card?: MovedCard): Promise<JobMovePlan> {
    const job = await this.prisma.workOrder.findUnique({ where: { id: workOrderId }, select: JOB_FACTS });
    if (!job) throw new NotFoundException('Work order not found');
    const before = jobDays(job);
    const dates = typeof to === 'number' ? shiftJob(job, to) : to;
    const after = jobDays(dates);
    const refusal = dateRefusal(job) ?? (after ? null : `${job.code} has no date yet, so there is no date to move.`);
    if (refusal || !after) throw new ConflictException({ code: 'JOB_DATE_FIXED', message: refusal });
    const rows = await this.prisma.dispatchAssignment.findMany({ where: { workOrderId, status: { notIn: INACTIVE } }, include: CARD_INCLUDE, orderBy: [{ scheduledDate: 'asc' }, { id: 'asc' }] });
    // A job without a date brings its people along from the first day one of them has.
    const from = before?.start ?? (rows[0] && ymd(rows[0].scheduledDate));
    const days = typeof to === 'number' ? to : from ? daysBetween(from, after.start) : 0;
    const [old, now] = [hoursOf(job), hoursOf(dates)];
    // Somebody with hours of their own keeps them; the others follow the job's.
    const hours = (row: AssignmentRow) => ({
      startTime: clockTime(row.startTime) === old.startTime ? now.startTime : row.startTime,
      endTime: clockTime(row.endTime) === old.endTime ? now.endTime : row.endTime,
    });
    const movers = rows.map((row): Mover => ({
      row,
      ...(typeof to === 'number' ? { startTime: row.startTime, endTime: row.endTime } : hours(row)),
      ...(row.id === card?.id ? { day: card.day, employeeId: card.employeeId, startTime: card.startTime, endTime: card.endTime } : { day: addDaysYmd(ymd(row.scheduledDate), days), employeeId: row.employeeId }),
    }));
    if (card) {
      const same = movers.filter((one) => one.employeeId === card.employeeId && one.day === card.day);
      if (same.length > 1) throw new ConflictException('This technician is already on this job that day.');
    }
    const left = before && movers.find(({ row, day }) => row.id !== card?.id && ymd(row.scheduledDate) <= before.end && day > after.end);
    if (left) {
      const who = left.row.employee ? shortName(left.row.employee.firstName, left.row.employee.lastName) : 'Somebody';
      throw new ConflictException({ code: 'CARD_AFTER_JOB', message: `${who} is on ${job.code} on ${ymd(left.row.scheduledDate)}, and the job would end before that day. Change that day on the Dispatch board first.` });
    }
    // Somebody who declined moves along on paper only, so a reassign finds the right day. Nobody is checked for an empty card.
    const checked = movers.filter((one) => one.employeeId && (one.row.id === card?.id || one.row.status !== DispatchAssignmentStatus.DECLINED));
    return {
      job,
      before,
      after,
      dates,
      movers,
      checked,
      asked: checked.map(({ row, day, employeeId, startTime, endTime }) => ({ job: { ...job, ...dates }, assignmentId: row.id, employeeId, day, startTime, endTime, truck: row.truckName })),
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
    /** `also`: another change of the same save, told to the technicians in the same notice. */
    by: { user: AuthUser; actor: string; reason?: string; overrideReason?: string; also?: string },
  ): Promise<AssignmentRow[]> {
    const { job, movers, checked } = plan;
    const { user, actor, overrideReason, also } = by;
    const reason = by.reason ?? 'The work order was edited';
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
      const { row, employeeId, startTime, endTime } = mover;
      const day = dateOf(mover.day);
      const index = checked.indexOf(mover);
      const moves = mover.day !== ymd(row.scheduledDate);
      if (index < 0) {
        saved.push(await changeAssignment(tx, row, user, { startTime, endTime, ...(moves ? { scheduledDate: day, notes: appendNote(row.notes, `RESCHEDULED ${ymd(row.scheduledDate)} → ${mover.day}`, actor, reason) } : {}) }));
        continue;
      }
      // Only the job's last day changed: this card stays as it is, with an override it may have.
      if (!moves && !also && !blocks[index].length && employeeId === row.employeeId && startTime === row.startTime && endTime === row.endTime) {
        saved.push(row);
        continue;
      }
      const after = await changeAssignment(tx, row, user, { ...(moves ? movedTo(row, day, actor, reason) : {}), employeeId, startTime, endTime, ...this.checks.overrideColumns(blocks[index], overrideReason, actor) }, also);
      await this.checks.noteOverride(tx, user, { ...after, technician: after.employee && shortName(after.employee.firstName, after.employee.lastName) }, blocks[index], overrideReason);
      saved.push(after);
    }
    await this.events.record(tx, { type: 'WORK_ORDER', id: job.id, action: 'DATE_CHANGED', old: { ...plan.before, ...hoursOf(job) }, new: { ...plan.after, ...hoursOf(plan.dates) }, reason: by.reason, user });
    return saved;
  }
}

@Module({ imports: [RecordEventsModule, DispatchChecksModule], providers: [JobDateService], exports: [JobDateService] })
export class JobDateModule {}
