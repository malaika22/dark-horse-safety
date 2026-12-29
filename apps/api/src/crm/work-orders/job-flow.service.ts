import { BadRequestException, ConflictException, Injectable, Module, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { assertNotClientRecord } from '../../common/client-record';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { RecordEventsModule } from '../../common/record-events.module';
import { RecordEventsService } from '../../common/services/record-events.service';
import { PrismaService } from '../../prisma/prisma.service';
import { JOB_MOVES, isJobStatus, judgeMove, type JobActor, type JobMove, type JobStatus } from './job-flow';

type Tx = Prisma.TransactionClient;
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
