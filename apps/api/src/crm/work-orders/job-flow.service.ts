import { BadRequestException, ConflictException, Injectable, Module, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { assertNotClientRecord, isClientRecord } from '../../common/client-record';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { RecordEventsModule } from '../../common/record-events.module';
import { RecordEventsService } from '../../common/services/record-events.service';
import { PrismaService } from '../../prisma/prisma.service';
import { MobileSettingsLink } from '../../mobile/mobile-settings-link.service';
import { jobStepped } from '../../mobile/notices';
import { filedFormCounts, returnedForm } from '../../operations/common/filed-forms';
import { JOB_MOVES, isJobStatus, judgeMove, whatIsMissing, type FinishedBy, type JobActor, type JobMove, type JobStatus } from './job-flow';

type Tx = Prisma.TransactionClient;

/** History actions of a closeout: sent (also "sent again"), added to by another technician, and the office's answers. */
export const CLOSEOUT_STEPS = ['CLOSEOUT_SENT', 'CLOSEOUT_ADDED', 'CLOSEOUT_ACCEPTED', 'CLOSEOUT_RETURNED', 'CLOSEOUT_HELD'] as const;
/** A note of up to 1,000 characters, in two history fields: one field keeps 500. */
export const roundNote = (note?: string | null) => (note?.trim() ? { note: note.trim().slice(0, 499), noteContinued: note.trim().slice(499) || undefined } : {});
type Fields = Record<string, unknown>;

export type MoveInput = {
  /** A technician is told apart from the office by the route that calls, not by a role in the token. */
  by: JobActor;
  user: AuthUser;
  reason?: string;
  /** The status the person saw when they decided. If the job has moved since, the move is refused. */
  expectedStatus?: string;
  /** Other columns saved with the status (notes, archivedAt). */
  data?: Prisma.WorkOrderUncheckedUpdateInput;
  /** More for the history entry, besides the status. */
  old?: Fields;
  new?: Fields;
};
export type Moved = { id: string; code: string; from: JobStatus; to: JobStatus };

/**
 * The forms test of a job, for the office's Approve and for completing by itself: a form is on file (or the closeout's
 * own list is all sent in, or the office ticked it), no form a rule asks for is missing, and none is back with the technician.
 */
export async function jobFormsDone(db: Tx | PrismaService, job: { id: string; code: string; formsCompletedAt: Date | null }) {
  const [filed, closeout, missing, returned] = await Promise.all([
    filedFormCounts(db as PrismaService, [job]),
    db.closeoutReview.findUnique({ where: { workOrderId: job.id }, select: { forms: true } }),
    new MobileSettingsLink(db as PrismaService).missingFormNames(job.id),
    db.safetyFormSubmission.count({ where: { workOrderId: job.id, ...returnedForm } }),
  ]);
  const list = Array.isArray(closeout?.forms) ? (closeout.forms as Array<{ status?: string }>) : [];
  const onFile = Boolean(job.formsCompletedAt) || (filed.get(job.id) ?? 0) > 0 || (list.length > 0 && list.every((form) => String(form.status ?? '').toUpperCase().includes('SUBMIT')));
  return onFile && !missing.length && !returned;
}

/** What the phone says when work is to start on a held job. */
export const jobOnHold = (code: string, reason?: string | null) =>
  new ConflictException({ code: 'JOB_ON_HOLD', message: `${code} is on hold${reason ? `: ${reason}` : ''}. The office has to release it before work can start.` });

/** A phone user as the history's author. */
export const technicianUser = (userId: string): AuthUser => ({ id: userId, email: '', role: 'TECHNICIAN', status: 'ACTIVE' });

/**
 * The only writer of WorkOrder.status after a job is made. Each move locks the job's row first, so two people
 * deciding at once are judged one after the other, the second against what the first one left.
 */
@Injectable()
export class JobFlowService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: RecordEventsService,
  ) {}

  /** The move and whatever belongs to it are saved together or not at all. */
  run<T>(work: (tx: Tx) => Promise<T>) {
    return this.prisma.$transaction(work);
  }

  /**
   * Call first in the transaction of a step that can finish a job (a closeout decision, a ticket approval, a form).
   * Two such steps at once then wait for each other, so the later one sees what the earlier one saved.
   */
  async lock(tx: Tx, jobId: string) {
    await tx.$queryRaw`SELECT id FROM "WorkOrder" WHERE id = ${jobId} FOR UPDATE`;
  }

  /**
   * Completes the job if nothing is missing any more; otherwise, and for a held, cancelled, finished, draft or client
   * job, does nothing. Call it in the transaction of the step that may have been the last one, after lock().
   */
  async completeIfDone(tx: Tx, jobId: string, finishedBy: FinishedBy, user: AuthUser): Promise<Moved | null> {
    const job = await tx.workOrder.findUnique({
      where: { id: jobId },
      select: {
        id: true, code: true, status: true, recordKind: true, formsCompletedAt: true,
        closeoutReviews: { select: { status: true } },
        salesTickets: { where: { archivedAt: null, status: { not: 'CANCELLED' } }, select: { status: true } },
      },
    });
    if (!job || isClientRecord('JOB', job) || !judgeMove(job.code, job.status, 'COMPLETE_BY_ITSELF').ok) return null;
    const missing = whatIsMissing({ formsDone: await jobFormsDone(tx, job), closeout: job.closeoutReviews[0]?.status ?? null, tickets: job.salesTickets });
    if (missing.length) return null;
    return this.tryMove(tx, jobId, 'COMPLETE_BY_ITSELF', {
      by: 'SYSTEM',
      user,
      data: job.formsCompletedAt ? undefined : { formsCompletedAt: new Date() },
      new: { finishedBy },
    });
  }

  /** A line in the job's history for a step that is not a move of the job itself (a closeout round, its review). */
  async note(tx: Tx, jobId: string, action: string, user: AuthUser, detail: { reason?: string | null; new?: Fields } = {}) {
    await this.events.record(tx, { type: 'WORK_ORDER', id: jobId, action, new: detail.new, reason: detail.reason ?? undefined, user });
  }

  /** The closeout rounds of a job, oldest first: each time it was sent, and each answer of the office with its reason. */
  async closeoutRounds(db: Tx | PrismaService, jobId: string) {
    const events = await db.recordEvent.findMany({
      where: { recordType: 'WORK_ORDER', recordId: jobId, action: { in: [...CLOSEOUT_STEPS] } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, action: true, new: true, reason: true, userName: true, createdAt: true },
    });
    return events.map((event) => {
      const detail = (event.new ?? {}) as { round?: number; note?: string; noteContinued?: string };
      return {
        id: event.id,
        action: event.action,
        round: detail.round ?? null,
        // The technician's note of that round, or the office's reason.
        note: event.reason ?? ([detail.note, detail.noteContinued].filter(Boolean).join('') || null),
        by: event.userName,
        at: event.createdAt.toISOString(),
      };
    });
  }

  /** Makes the move or throws: 404, 409 CLIENT_RECORD, 409 JOB_CHANGED, 409 INVALID_MOVE, 400 REASON_REQUIRED. */
  async move(tx: Tx, jobId: string, move: JobMove, input: MoveInput): Promise<Moved> {
    const moved = await this.apply(tx, jobId, move, input, true);
    return moved!;
  }

  /** For a phone step that must never be lost (a clock-in, a closeout): moves the job if the table allows, else leaves it. */
  tryMove(tx: Tx, jobId: string, move: JobMove, input: MoveInput): Promise<Moved | null> {
    return this.apply(tx, jobId, move, input, false);
  }

  private async apply(tx: Tx, jobId: string, move: JobMove, input: MoveInput, strict: boolean): Promise<Moved | null> {
    const [job] = await tx.$queryRaw<Array<{ code: string; status: string; recordKind: string | null }>>`
      SELECT code, status::text AS status, "recordKind" FROM "WorkOrder" WHERE id = ${jobId} FOR UPDATE`;
    if (!job) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Work order not found' });
    assertNotClientRecord('JOB', job);
    if (input.expectedStatus && input.expectedStatus !== job.status) {
      throw new ConflictException({ code: 'JOB_CHANGED', message: `${job.code} was changed by someone else while you had it open. Check it again before you decide.` });
    }
    const rule = JOB_MOVES[move];
    const verdict = judgeMove(job.code, job.status, move);
    if (!verdict.ok || !rule.by.includes(input.by)) {
      if (!strict) return null;
      throw new ConflictException({
        code: 'INVALID_MOVE',
        message: verdict.ok ? `${job.code} can't be ${rule.refused} from here.` : verdict.message,
      });
    }
    const reason = input.reason?.trim();
    if (rule.reasonRequired && !reason) throw new BadRequestException({ code: 'REASON_REQUIRED', message: 'Write down a reason.' });

    const from = job.status as JobStatus;
    const to = verdict.to === 'SAME' ? from : verdict.to === 'BEFORE_HOLD' ? await this.statusBeforeHold(tx, jobId) : verdict.to;
    if (to !== from || input.data) {
      await tx.workOrder.update({ where: { id: jobId }, data: { ...input.data, status: to } });
    }
    await this.events.record(tx, {
      type: 'WORK_ORDER',
      id: jobId,
      action: rule.history,
      old: { ...input.old, status: from },
      new: { ...input.new, status: to },
      reason,
      user: input.user,
    });
    await jobStepped(tx, input.user.id, { id: jobId, code: job.code }, move, reason);
    return { id: jobId, code: job.code, from, to };
  }

  /** The newest hold of a job: who, why, when, and the status it had. */
  async lastHold(db: Tx | PrismaService, jobId: string) {
    const hold = await db.recordEvent.findFirst({
      where: { recordType: 'WORK_ORDER', recordId: jobId, action: JOB_MOVES.HOLD.history },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { old: true, reason: true, userName: true, createdAt: true },
    });
    if (!hold) return null;
    const before = (hold.old as { status?: unknown } | null)?.status;
    return { before: typeof before === 'string' && isJobStatus(before) ? before : null, reason: hold.reason, by: hold.userName, at: hold.createdAt };
  }

  /** A hold made before history was kept has no entry: such a job goes back to Open. */
  private async statusBeforeHold(tx: Tx, jobId: string): Promise<JobStatus> {
    const before = (await this.lastHold(tx, jobId))?.before;
    return before && JOB_MOVES.HOLD.from.includes(before) ? before : 'OPEN';
  }
}

@Module({ imports: [RecordEventsModule], providers: [JobFlowService], exports: [JobFlowService] })
export class JobFlowModule {}
