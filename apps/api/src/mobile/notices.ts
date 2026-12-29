import type { Prisma } from '@prisma/client';
import { isClientRecord } from '../common/client-record';

type Tx = Prisma.TransactionClient;

/**
 * One line in a technician's notification list. The title and body say everything in plain words, because a phone
 * app that is older than a type can only show those two.
 */
export type NoticeText = {
  /** What it is about, e.g. "job:<assignment id>:POSTED". Closing a thread closes every open question in it. */
  thread: string;
  /** For a step that can happen again (a second return, a second hold): makes this round its own notice. */
  at?: Date;
  type: string;
  title: string;
  body: string;
  /** Set when the technician has to do something; the notice then stays open until that is done. */
  actionLabel?: string;
  reference?: Record<string, unknown>;
};
/** `to` is the employee; someone without a login has no list, so gets no notice. */
export type Notice = NoticeText & { to: string | null | undefined };

/**
 * Saves notices in the transaction of the decision they are about: both are kept or neither.
 * `by` is the user who decided. They are not told about their own action.
 */
export async function tell(tx: Tx, by: string | null, notices: Notice[]) {
  const ids = [...new Set(notices.map((notice) => notice.to).filter((id): id is string => !!id))];
  if (!ids.length) return;
  const people = await tx.employee.findMany({ where: { id: { in: ids }, userId: { not: null }, archivedAt: null }, select: { id: true, userId: true } });
  const userOf = new Map(people.map((person) => [person.id, person.userId!]));
  await saveNotices(
    tx,
    notices.flatMap(({ to, ...notice }) => {
      const userId = to ? userOf.get(to) : undefined;
      return userId && userId !== by ? [{ ...notice, userId }] : [];
    }),
  );
}

/** A switched-off notification is saved like any other, only marked so that it is never pushed. */
export async function saveNotices(tx: Tx, notices: Array<NoticeText & { userId: string }>, silent = false) {
  if (!notices.length) return;
  const users = [...new Set(notices.map((notice) => notice.userId))];
  const off = new Set((await tx.mobileProfile.findMany({ where: { userId: { in: users }, notificationsEnabled: false }, select: { userId: true } })).map((row) => row.userId));

  // A question replaces the open one of its thread; the very same question, still open, is not asked twice.
  const asked = notices.filter((notice) => notice.actionLabel);
  const open = asked.length
    ? await tx.mobileNotification.findMany({
        where: { requiresAction: true, resolved: false, OR: asked.map((notice) => ({ userId: notice.userId, dedupeKey: { startsWith: notice.thread } })) },
        select: { id: true, userId: true, dedupeKey: true, body: true },
      })
    : [];
  const ofThread = (notice: NoticeText & { userId: string }) => open.filter((row) => notice.actionLabel && row.userId === notice.userId && row.dedupeKey.startsWith(notice.thread));
  const fresh = notices.filter((notice) => !ofThread(notice).some((row) => row.body === notice.body));
  const replaced = fresh.flatMap(ofThread).map((row) => row.id);
  if (replaced.length) await tx.mobileNotification.updateMany({ where: { id: { in: replaced } }, data: { resolved: true } });

  await tx.mobileNotification.createMany({
    data: fresh.map((notice) => ({
      userId: notice.userId,
      dedupeKey: notice.at ? `${notice.thread}:${notice.at.getTime()}` : notice.thread,
      type: notice.type,
      title: notice.title,
      body: notice.body,
      actionLabel: notice.actionLabel,
      reference: notice.reference as Prisma.InputJsonValue | undefined,
      requiresAction: !!notice.actionLabel,
      push: silent || off.has(notice.userId) ? 'SILENT' : 'WAITING',
    })),
    // The same notice again changes nothing. A failed insert would undo the decision with it.
    skipDuplicates: true,
  });
}

/** Closes the open questions of these threads, once they are answered or no longer matter. */
export async function settle(tx: Tx, employeeIds: Array<string | null | undefined>, threads: string[]) {
  const ids = employeeIds.filter((id): id is string => !!id);
  if (!ids.length || !threads.length) return;
  const people = await tx.employee.findMany({ where: { id: { in: ids }, userId: { not: null } }, select: { userId: true } });
  if (!people.length) return;
  await tx.mobileNotification.updateMany({
    where: { userId: { in: people.map((person) => person.userId!) }, requiresAction: true, resolved: false, OR: threads.map((thread) => ({ dedupeKey: { startsWith: thread } })) },
    data: { resolved: true },
  });
}

/** The one employee with this name, for records that keep only a name. Nobody when two people share it. */
export async function employeeNamed(tx: Tx, name: string) {
  const same = { equals: name.trim(), mode: 'insensitive' as const };
  const [first, ...rest] = name.trim().split(/\s+/);
  const found = await tx.employee.findMany({
    where: {
      archivedAt: null,
      OR: [{ displayName: same }, { displayName: null, firstName: { startsWith: first, mode: 'insensitive' }, lastName: { endsWith: rest.at(-1) ?? first, mode: 'insensitive' } }],
    },
    select: { id: true, firstName: true, lastName: true, displayName: true },
  });
  const exact = found.filter((person) => (person.displayName ?? `${person.firstName} ${person.lastName}`).toLowerCase() === name.trim().toLowerCase());
  return exact.length === 1 ? exact[0].id : null;
}

/** The phone opens a job by assignment id: each person's newest one on this job. */
export async function assignmentOf(tx: Tx, employeeId: string, workOrderId: string | null) {
  if (!workOrderId) return null;
  const row = await tx.dispatchAssignment.findFirst({ where: { employeeId, workOrderId }, orderBy: { scheduledDate: 'desc' }, select: { id: true } });
  return row?.id ?? null;
}

/** Time edit requests the office approved or rejected. `note` is what was written with this decision. */
export async function timeEditsDecided(tx: Tx, by: string, rows: Array<{ id: string; employeeId: string; dateLabel: string }>, status: 'APPROVED' | 'REJECTED', note?: string | null) {
  await settle(tx, rows.map((row) => row.employeeId), rows.map((row) => `tecl:${row.id}`));
  const word = status.toLowerCase();
  await tell(
    tx,
    by,
    rows.map((row) => ({
      to: row.employeeId, thread: `te:${row.id}:${status}`, type: `TIME_CORRECTION_${status}`, title: `Time correction ${word}`,
      body: `Your time edit for ${row.dateLabel} was ${word}${note ? `: ${note}` : '.'}`, reference: { type: 'EDIT_REQUEST', id: row.id },
    })),
  );
}

// ── Jobs ──

/** An assignment in these states is on the technician's phone, so they know about the job. */
const ON_PHONE: string[] = ['POSTED', 'ACCEPTED'];
type Card = { id: string; employeeId: string | null; status: string; scheduledDate: Date; workOrder: { code: string; recordKind: string | null } };

export const postedThread = (assignmentId: string) => `job:${assignmentId}:POSTED`;
const day = (date: Date) => date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
const jobRef = (assignmentId: string) => ({ type: 'JOB', id: assignmentId });

export function jobPosted(tx: Tx, by: string, cards: Card[]) {
  const at = new Date();
  return tell(
    tx,
    by,
    cards
      .filter((card) => !isClientRecord('JOB', card.workOrder))
      .map((card) => ({
        to: card.employeeId, thread: postedThread(card.id), at, type: 'NEW_JOB_ASSIGNED', title: 'New job assigned', reference: jobRef(card.id),
        // Given to someone new when it was already accepted, there is nothing left to answer.
        ...(card.status === 'ACCEPTED' ? { body: `${card.workOrder.code} on ${day(card.scheduledDate)} is now yours.` } : { body: `${card.workOrder.code} needs your response.`, actionLabel: 'Respond' }),
      })),
  );
}

/**
 * One assignment, before and after the office changed it on the dispatch board. Says the one thing that happened to
 * each person: a job they never had on their phone, or one of the client's old jobs, is not mentioned.
 */
export async function assignmentChanged(tx: Tx, by: string, before: Card, after: Card) {
  if (isClientRecord('JOB', before.workOrder)) return;
  const at = new Date();
  const { code } = before.workOrder;
  const knew = ON_PHONE.includes(before.status);
  const samePerson = before.employeeId === after.employeeId;
  const off = !samePerson || !after.employeeId || after.status === 'CANCELLED' || after.status === 'REASSIGNED';
  // Off the phone again, whatever the reason: there is nothing left to answer.
  if (knew && (off || !ON_PHONE.includes(after.status))) await settle(tx, [before.employeeId], [postedThread(before.id)]);
  if (knew && off) {
    const given = after.status === 'REASSIGNED' || (!samePerson && !!after.employeeId);
    // The phone can only open an assignment that still carries this person's name.
    const reference = samePerson ? jobRef(before.id) : undefined;
    await tell(tx, by, [
      given
        ? { to: before.employeeId, thread: `job:${before.id}:REASSIGNED`, at, type: 'JOB_REASSIGNED', title: 'Job reassigned', body: `${code} was given to someone else. You are no longer on it.`, reference }
        : { to: before.employeeId, thread: `job:${before.id}:REMOVED`, at, type: 'JOB_REMOVED', title: 'Taken off a job', body: `You are no longer on ${code} on ${day(before.scheduledDate)}.`, reference },
    ]);
  }
  if (off && samePerson) return;
  if (ON_PHONE.includes(after.status) && (!samePerson || !knew)) return jobPosted(tx, by, [after]);
  if (knew && before.scheduledDate.getTime() !== after.scheduledDate.getTime()) {
    const waits = ON_PHONE.includes(after.status) ? '' : ' The office still has to confirm it.';
    await tell(tx, by, [
      { to: after.employeeId, thread: `job:${after.id}:MOVED`, at, type: 'JOB_RESCHEDULED', title: 'Job moved', body: `${code} moved from ${day(before.scheduledDate)} to ${day(after.scheduledDate)}.${waits}`, reference: jobRef(after.id) },
    ]);
  }
}

const JOB_STEP: Partial<Record<string, (code: string, reason?: string) => Pick<NoticeText, 'type' | 'title' | 'body'>>> = {
  HOLD: (code, reason) => ({ type: 'JOB_ON_HOLD', title: 'Job on hold', body: `${code} is on hold${reason ? `: ${reason}` : '.'}` }),
  RELEASE: (code) => ({ type: 'JOB_RELEASED', title: 'Job released', body: `${code} is no longer on hold.` }),
  CANCEL: (code, reason) => ({ type: 'JOB_CANCELLED', title: 'Job cancelled', body: `${code} was cancelled${reason ? `: ${reason}` : '.'}` }),
};

/** Tells everyone who has the job on their phone that it was held, released or cancelled. Called by the job's own move. */
export async function jobStepped(tx: Tx, by: string, job: { id: string; code: string }, move: string, reason?: string) {
  const text = JOB_STEP[move]?.(job.code, reason);
  if (!text) return;
  const cards = await tx.dispatchAssignment.findMany({
    where: { workOrderId: job.id, employeeId: { not: null }, status: { in: ['POSTED', 'ACCEPTED'] } },
    orderBy: { scheduledDate: 'desc' },
    select: { id: true, employeeId: true },
  });
  if (move === 'CANCEL') await settle(tx, cards.map((card) => card.employeeId), cards.map((card) => postedThread(card.id)));
  const at = new Date();
  // Someone with several days on the job is told once.
  const newest = cards.filter((card, index) => cards.findIndex((other) => other.employeeId === card.employeeId) === index);
  await tell(tx, by, newest.map((card) => ({ to: card.employeeId, thread: `job:${card.id}:${move}`, at, ...text, reference: jobRef(card.id) })));
}
