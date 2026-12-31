import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  CrmRecordStatus,
  PayCycleStatus,
  Prisma,
  TimeEditRequestStatus,
  TimeEntryStatus,
} from '@prisma/client';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { RecordEventsService } from '../../common/services/record-events.service';
import { yardTodayYmd } from '../../common/utils/yard-time.util';
import { MobileSettingsLink } from '../../mobile/mobile-settings-link.service';
import type { PrismaService } from '../../prisma/prisma.service';
import { APP_ENTRY } from '../time-entries/client-rows';
import { canLock, cycleStatus, isLocked, refusePaid } from './cycle-calendar';

type Tx = Prisma.TransactionClient;
type Days = { startDate: Date; endDate: Date };

/** The history of a pay cycle: who locked and unlocked it. */
export const CYCLE_HISTORY = 'PAY_CYCLE' as const;

/** One reason a cycle can't be locked yet, and the page where it is solved. */
export type LockProblem = {
  id: 'open' | 'clock-out' | 'approval' | 'edit' | 'gps' | 'document' | 'form';
  count: number;
  /** "2 time entries are not approved" */
  label: string;
  href: string;
};

/** What the rule reads from a time entry made in the app. */
export type LockEntry = {
  id: string;
  workDate: Date;
  status: TimeEntryStatus;
  clockIn: string | null;
  clockOut: string | null;
  gpsFlagged: boolean;
  missingDocs: boolean;
  docsRequired: number;
  docsSubmitted: number;
  payrollBlockCount: number;
  workOrderCode: string | null;
};

const REJECTED = TimeEntryStatus.REJECTED;
const sum = (list: boolean[]) => list.filter(Boolean).length;

/** The rule itself. `edits`: time edits that wait for an answer; `jobs`: ids of unfinished jobs without a required form. */
export function lockProblems(
  cycleId: string,
  all: LockEntry[],
  waiting: { edits: number; jobs: string[] },
  today = yardTodayYmd(),
): LockProblem[] {
  // Rejected time is decided and is not paid.
  const entries = all.filter((e) => e.status !== REJECTED);
  const noClockOut = (e: LockEntry) =>
    !e.clockOut &&
    (Boolean(e.clockIn) || e.status === TimeEntryStatus.MISSING_CO);
  /** Clocked in today: still at work, not forgotten. */
  const atWork = (e: LockEntry) =>
    noClockOut(e) && e.workDate.toISOString().slice(0, 10) >= today;
  const undecided = (e: LockEntry) =>
    e.status === TimeEntryStatus.PENDING ||
    e.status === TimeEntryStatus.MISSING_CO;
  const list = `/hr/time-entries?cycle=${cycleId}`;
  const problem = (
    id: LockProblem['id'],
    count: number,
    one: string,
    many: string,
    href: string,
  ): LockProblem => ({
    id,
    count,
    label: `${count} ${count === 1 ? one : many}`,
    href,
  });
  return [
    problem(
      'open',
      sum(entries.map(atWork)),
      'person is still clocked in',
      'people are still clocked in',
      `${list}&mco=1`,
    ),
    problem(
      'clock-out',
      sum(entries.map((e) => noClockOut(e) && !atWork(e))),
      'time entry has no clock-out',
      'time entries have no clock-out',
      `${list}&mco=1`,
    ),
    problem(
      'approval',
      sum(entries.map((e) => undecided(e) && !noClockOut(e))),
      'time entry is not approved',
      'time entries are not approved',
      `${list}&status=TO_APPROVE`,
    ),
    problem(
      'edit',
      waiting.edits,
      'time edit request is waiting',
      'time edit requests are waiting',
      '/hr/time-entries?tab=edit-requests&status=OPEN',
    ),
    problem(
      'gps',
      sum(entries.map((e) => e.gpsFlagged)),
      'GPS flag is open',
      'GPS flags are open',
      '/hr/time-entries?tab=gps-flags',
    ),
    problem(
      'document',
      sum(
        entries.map(
          (e) =>
            e.missingDocs ||
            e.docsRequired > e.docsSubmitted ||
            e.payrollBlockCount > 0,
        ),
      ),
      'time entry is marked with a missing form',
      'time entries are marked with a missing form',
      `/hr/payroll?cycle=${cycleId}&status=BLOCK`,
    ),
    problem(
      'form',
      waiting.jobs.length,
      'job has a required form missing',
      'jobs have a required form missing',
      waiting.jobs.length === 1
        ? `/operations/work-orders/${waiting.jobs[0]}`
        : '/operations/work-orders?exceptions=MISSING%20FORMS',
    ),
  ].filter(({ count }) => count);
}

/** The time made in the app on the cycle's days. The client's own rows are never in it: they are read, not changed. */
const appTime = (cycle: Days) =>
  ({
    ...APP_ENTRY,
    archivedAt: null,
    workDate: { gte: cycle.startDate, lte: cycle.endDate },
  }) satisfies Prisma.TimeEntryWhereInput;

/** What still stops the lock, and how many approved entries it would lock. */
export async function lockCheck(db: Tx, cycle: Days & { id: string }) {
  const entries = await db.timeEntry.findMany({
    where: appTime(cycle),
    select: {
      id: true,
      workDate: true,
      status: true,
      clockIn: true,
      clockOut: true,
      gpsFlagged: true,
      missingDocs: true,
      docsRequired: true,
      docsSubmitted: true,
      payrollBlockCount: true,
      workOrderCode: true,
    },
  });
  const codes = entries.flatMap((e) =>
    e.workOrderCode && e.status !== REJECTED ? [e.workOrderCode] : [],
  );
  const [edits, jobs] = await Promise.all([
    db.timeEditRequest.count({
      where: {
        status: {
          in: [
            TimeEditRequestStatus.PENDING,
            TimeEditRequestStatus.NEEDS_CLARIFICATION,
          ],
        },
        // A request without an entry asks for time that is not there yet.
        OR: [
          { timeEntryId: { in: entries.map((e) => e.id) } },
          {
            timeEntryId: null,
            workDate: { gte: cycle.startDate, lte: cycle.endDate },
          },
        ],
      },
    }),
    // On a finished job the office has already answered for the forms.
    db.workOrder.findMany({
      where: {
        code: { in: [...new Set(codes)] },
        status: { notIn: [CrmRecordStatus.COMPLETE, CrmRecordStatus.ARCHIVED] },
      },
      select: { id: true },
    }),
  ]);
  const forms = await new MobileSettingsLink(db as PrismaService).formProgress(
    jobs.map((job) => job.id),
  );
  return {
    problems: lockProblems(cycle.id, entries, {
      edits,
      jobs: jobs
        .map(({ id }) => id)
        .filter((id) => forms.get(id)?.missing.length),
    }),
    toLock: sum(entries.map((e) => e.status === TimeEntryStatus.APPROVED)),
  };
}

/** The cycle, held until the transaction ends: of two people at once, the second sees what the first one did. */
export async function holdCycle(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM "PayCycle" WHERE id = ${id} FOR UPDATE`;
  const cycle = await tx.payCycle.findUnique({ where: { id } });
  if (!cycle) throw new NotFoundException('Pay cycle not found');
  return cycle;
}

const record = (
  prisma: PrismaService,
  tx: Tx,
  event: Omit<Parameters<RecordEventsService['record']>[1], 'type'>,
) =>
  new RecordEventsService(prisma).record(tx, { type: CYCLE_HISTORY, ...event });

/**
 * Locks a cycle and its approved app time, or refuses with everything that is still open. Every route that locks
 * goes through here.
 */
export function lockCycle(prisma: PrismaService, id: string, user: AuthUser) {
  return prisma.$transaction(
    async (tx) => {
      const cycle = await holdCycle(tx, id);
      await refusePaid(tx, cycle, 'locked');
      const state = cycleStatus(cycle);
      if (!canLock(state))
        throw new ConflictException({
          code: 'CYCLE_NOT_OPEN',
          message:
            state === 'LOCKED'
              ? `Cycle ${cycle.code} is already locked`
              : `Cycle ${cycle.code} has not started yet`,
        });
      // Nobody can change an entry between the check and the lock.
      await tx.$queryRaw`
        SELECT t.id FROM "TimeEntry" t
        JOIN "PayCycle" c ON c.id = ${id} AND t."workDate" BETWEEN c."startDate" AND c."endDate"
        WHERE t."importKey" IS NULL AND t.source <> 'IMPORTED'
        ORDER BY t.id FOR UPDATE OF t`;
      const { problems } = await lockCheck(tx, cycle);
      if (problems.length)
        throw new ConflictException({
          code: 'CYCLE_NOT_READY',
          message: `Cycle ${cycle.code} cannot be locked yet: ${problems.map((p) => p.label).join(', ')}.`,
          details: { problems },
        });
      const now = new Date();
      const updated = await tx.payCycle.update({
        where: { id },
        data: { status: PayCycleStatus.CLOSED, closedAt: now, lockAt: now },
      });
      const { count } = await tx.timeEntry.updateMany({
        where: { ...appTime(cycle), status: TimeEntryStatus.APPROVED },
        data: { locked: true, status: TimeEntryStatus.LOCKED },
      });
      await record(prisma, tx, {
        id,
        action: 'LOCK',
        old: { status: state },
        new: { status: 'LOCKED', lockedEntries: count },
        user,
      });
      return updated;
    },
    // The forms check reads each job of the cycle.
    { timeout: 30_000 },
  );
}

/** Opens a locked cycle again and gives its app time back as approved. The routes are for admins only. */
export async function unlockCycle(
  prisma: PrismaService,
  id: string,
  reason: string,
  user: AuthUser,
) {
  if (!reason?.trim())
    throw new BadRequestException({
      code: 'REASON_REQUIRED',
      message: 'Write down why this cycle is unlocked.',
    });
  return prisma.$transaction(async (tx) => {
    const cycle = await holdCycle(tx, id);
    await refusePaid(tx, cycle, 'unlocked');
    if (!isLocked(cycle))
      throw new ConflictException({
        code: 'CYCLE_NOT_LOCKED',
        message: `Cycle ${cycle.code} is not locked`,
      });
    const updated = await tx.payCycle.update({
      where: { id },
      data: { status: PayCycleStatus.OPEN, closedAt: null, lockAt: null },
    });
    const { count } = await tx.timeEntry.updateMany({
      where: { ...appTime(cycle), status: TimeEntryStatus.LOCKED },
      data: { locked: false, status: TimeEntryStatus.APPROVED },
    });
    await record(prisma, tx, {
      id,
      action: 'UNLOCK',
      old: { status: 'LOCKED' },
      new: { status: cycleStatus(updated), unlockedEntries: count },
      reason,
      user,
    });
    return updated;
  });
}
