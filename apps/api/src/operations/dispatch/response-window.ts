import { DispatchAssignmentStatus, type Prisma } from '@prisma/client';
import { yardTodayYmd } from '../../common/utils/yard-time.util';

/** Minutes a technician has to answer a posted job, until an admin sets another time (Settings). 0: no limit. */
export const RESPONSE_MINUTES = 120;

type Db = Pick<Prisma.TransactionClient, 'globalDefaults'>;

/** Until when a job posted now has to be answered; null when there is no limit. */
export async function responseDeadline(db: Db, now = new Date()) {
  const row = await db.globalDefaults.findUnique({ where: { id: 'default' }, select: { dispatchResponseMinutes: true } });
  const minutes = row?.dispatchResponseMinutes ?? RESPONSE_MINUTES;
  return minutes ? new Date(now.getTime() + minutes * 60_000) : null;
}

/** The columns of an assignment that is sent to a phone now: the time to answer starts again. */
export async function postedNow(db: Db) {
  const now = new Date();
  return { postedAt: now, respondBy: await responseDeadline(db, now) };
}

type Asked = { status: string; respondBy?: Date | null; scheduledDate: Date };

/** Sent to a phone and not answered in time, or not before the day of the job had passed. Worked out, never stored. */
export const isUnanswered = (row: Asked, now = new Date()) =>
  row.status === 'POSTED' && ((row.respondBy != null && row.respondBy <= now) || row.scheduledDate.toISOString().slice(0, 10) < yardTodayYmd());

/** The status as it is now: NO_RESPONSE once the time to answer has passed. */
export const answerStatus = (row: Asked & { status: DispatchAssignmentStatus }): DispatchAssignmentStatus =>
  isUnanswered(row) ? DispatchAssignmentStatus.NO_RESPONSE : row.status;

/** isUnanswered, as a filter. */
export const unanswered = (now = new Date()) =>
  ({
    status: DispatchAssignmentStatus.POSTED,
    OR: [{ respondBy: { lte: now } }, { scheduledDate: { lt: new Date(`${yardTodayYmd()}T00:00:00.000Z`) } }],
  }) satisfies Prisma.DispatchAssignmentWhereInput;

/** Jobs a technician said no to, with nobody else asked or on them. */
export const declinedJobs = () =>
  ({
    dispatchAssignments: { some: { status: DispatchAssignmentStatus.DECLINED }, none: { status: { in: [DispatchAssignmentStatus.POSTED, DispatchAssignmentStatus.ACCEPTED] } } },
  }) satisfies Prisma.WorkOrderWhereInput;

/** Jobs where the time to answer has passed. */
export const unansweredJobs = () => ({ dispatchAssignments: { some: unanswered() } }) satisfies Prisma.WorkOrderWhereInput;

const DECLINE_WORDS: Record<string, string> = {
  NOT_AVAILABLE: 'Not available',
  WRONG_ASSIGNMENT: 'Wrong assignment',
  CERTIFICATION_ISSUE: 'Certification issue',
  EQUIPMENT_ISSUE: 'Equipment issue',
  SCHEDULE_CONFLICT: 'Schedule conflict',
  OTHER: 'Other',
};

/** A saved decline reason ("CERTIFICATION_ISSUE: my card has run out"): the choice, what was typed, and both in words. */
export function declineOf(saved: string | null | undefined) {
  if (!saved) return null;
  const [, code, note] = /^([A-Z_]+)(?::\s*([\s\S]*))?$/.exec(saved) ?? [];
  if (!code || !DECLINE_WORDS[code]) return { reason: null, notes: saved, text: saved };
  return { reason: code, notes: note?.trim() || null, text: note?.trim() ? `${DECLINE_WORDS[code]}: ${note.trim()}` : DECLINE_WORDS[code] };
}
