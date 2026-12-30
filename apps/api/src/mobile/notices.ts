import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { sessionMayContinue } from '../auth/session-user';
import { isClientRecord } from '../common/client-record';
import { isClientRow } from '../hr/time-entries/client-rows';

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
/** `to` is the employee; someone without a login or without phone access has no list, so gets no notice. */
export type Notice = NoticeText & { to: string | null | undefined };

/**
 * Saves notices in the transaction of the decision they are about: both are kept or neither.
 * `by` is the user who decided. They are not told about their own action.
 */
export async function tell(tx: Tx, by: string | null, notices: Notice[]) {
  const ids = [...new Set(notices.map((notice) => notice.to).filter((id): id is string => !!id))];
  if (!ids.length) return;
  const people = await tx.employee.findMany({ where: { id: { in: ids }, userId: { not: null }, mobileAppAccess: true, archivedAt: null }, select: { id: true, userId: true } });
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

// ── Hours ──

/** A time entry, as far as a notice about it needs one. Pay is not part of it, so no notice can name any. */
type Hours = {
  id: string; employeeId: string; workDate: Date; hours: Prisma.Decimal; clockIn: string | null; clockOut: string | null;
  workOrderCode: string | null; source: string; importKey: string | null; status: string; correctionRequested: boolean;
};

/** Every notice about one time entry starts with this. */
const hoursThread = (entryId: string) => `time:${entryId}:`;
const hoursRef = (entryId: string) => ({ type: 'TIME_ENTRY', id: entryId });
const hoursOf = (hours: number) => `${+hours.toFixed(2)} ${hours === 1 ? 'hour' : 'hours'}`;
/** "your time on Mon, Sep 14 (8 hours)". No hours yet, without a clock-out: left out. */
const timeOn = ({ workDate, hours }: Hours) => `your time on ${day(workDate)}${Number(hours) ? ` (${hoursOf(Number(hours))})` : ''}`;
/** "17:00" as the phone shows it; any other text the office typed as it is. */
const clock = (time: string) => {
  const [, hour, minute] = /^(\d{2}):(\d{2})$/.exec(time) ?? [];
  return hour ? `${Number(hour) % 12 || 12}:${minute} ${Number(hour) < 12 ? 'AM' : 'PM'}` : time;
};

/** Without the client's timesheet rows and time on a test job. */
async function realHours(tx: Tx, entries: Hours[]) {
  const own = entries.filter((entry) => !isClientRow(entry));
  const codes = [...new Set(own.flatMap((entry) => entry.workOrderCode ?? []))];
  const test = codes.length ? await tx.workOrder.findMany({ where: { code: { in: codes }, isTest: true }, select: { code: true } }) : [];
  return own.filter((entry) => !test.some((job) => job.code === entry.workOrderCode));
}

/** Whatever was asked about this entry is answered. */
export const hoursAnswered = (tx: Tx, entry: { id: string; employeeId: string }) => settle(tx, [entry.employeeId], [hoursThread(entry.id)]);

/** `entries` as they were before. However many of one person's were approved in this step, they are told once. */
export async function hoursApproved(tx: Tx, by: string | null, entries: Hours[]) {
  const asked = entries.filter((entry) => entry.correctionRequested);
  await settle(tx, asked.map((entry) => entry.employeeId), asked.map((entry) => hoursThread(entry.id)));
  const people = new Map<string, Hours[]>();
  for (const entry of await realHours(tx, entries.filter((one) => one.status !== 'APPROVED'))) people.set(entry.employeeId, [...(people.get(entry.employeeId) ?? []), entry]);
  const at = new Date();
  await tell(
    tx,
    by,
    [...people].map(([to, theirs]) => {
      const [first, ...more] = theirs.sort((a, b) => a.workDate.getTime() - b.workDate.getTime());
      const news = { to, thread: `${hoursThread(first.id)}APPROVED`, at, type: 'TIME_ENTRY_APPROVED', title: 'Time approved' };
      if (!more.length) return { ...news, body: `The office approved ${timeOn(first)}.`, reference: hoursRef(first.id) };
      const [from, until] = [day(first.workDate), day(more.at(-1)!.workDate)];
      const total = theirs.reduce((sum, entry) => sum + Number(entry.hours), 0);
      return { ...news, body: `The office approved ${theirs.length} of your time entries ${from === until ? `on ${from}` : `from ${from} to ${until}`}, ${hoursOf(total)} in all.` };
    }),
  );
}

export async function hoursRejected(tx: Tx, by: string | null, entry: Hours, reason: string) {
  await hoursAnswered(tx, entry);
  await tellHours(tx, by, entry, 'REJECTED', { type: 'TIME_ENTRY_REJECTED', title: 'Time rejected', body: `The office rejected ${timeOn(entry)}: ${reason}` });
}

/** The office changed the hours or the clock times. Anything else on the entry is the office's own. */
export async function hoursChanged(tx: Tx, by: string | null, before: Hours, after: Hours, reason?: string) {
  const change = (what: string, old: string | null, now: string | null) => (now && old !== now ? [old ? `${what} from ${old} to ${now}` : `${what} set to ${now}`] : []);
  const times = (entry: Hours) => [entry.clockIn, entry.clockOut].map((time) => (time ? clock(time) : null));
  const [[oldIn, oldOut], [newIn, newOut]] = [times(before), times(after)];
  const changes = [...change('hours', String(+before.hours), String(+after.hours)), ...change('clock-in', oldIn, newIn), ...change('clock-out', oldOut, newOut)];
  if (!changes.length) return;
  await tellHours(tx, by, after, 'CHANGED', {
    type: 'TIME_ENTRY_CHANGED', title: 'Time changed',
    body: `The office changed your time on ${day(after.workDate)}: ${changes.join(', ')}.${reason ? ` Reason: ${reason}` : ''}`,
  });
}

/** "Ask for a correction", or a question about the entry. It stays open until the technician answers or the office decides. False: time on a test job, nobody is asked. */
export async function askAboutHours(tx: Tx, by: string | null, entry: Hours, ask: 'CORRECTION' | 'QUESTION', text?: string) {
  await mustHavePhone(tx, entry.employeeId);
  return tellHours(
    tx, by, entry, 'ASKED',
    ask === 'CORRECTION'
      ? { type: 'TIME_ENTRY_NEEDS_CORRECTION', title: 'Time needs a correction', body: `Please correct ${timeOn(entry)}${text ? `: ${text}` : '.'}`, actionLabel: 'Correct' }
      : { type: 'TIME_ENTRY_QUESTION', title: 'Question about your time', body: `About ${timeOn(entry)}: ${text}`, actionLabel: 'Answer' },
  );
}

async function tellHours(tx: Tx, by: string | null, entry: Hours, step: string, notice: Pick<NoticeText, 'type' | 'title' | 'body' | 'actionLabel'>) {
  const [real] = await realHours(tx, [entry]);
  if (real) await tell(tx, by, [{ to: entry.employeeId, thread: `${hoursThread(entry.id)}${step}`, at: new Date(), ...notice, reference: hoursRef(entry.id) }]);
  return !!real;
}

/** The office waits for an answer: refused, with the reason, when this person can't open the app to read the question. */
export async function mustHavePhone(tx: Tx, employeeId: string) {
  const person = await tx.employee.findUniqueOrThrow({
    where: { id: employeeId },
    select: { firstName: true, lastName: true, displayName: true, mobileAppAccess: true, archivedAt: true, user: { select: { status: true } } },
  });
  if (person.user && sessionMayContinue(person.user.status) && person.mobileAppAccess && !person.archivedAt) return;
  const name = person.displayName ?? `${person.firstName} ${person.lastName}`;
  throw new ConflictException({ code: 'NO_APP_ACCESS', message: `Not sent: ${name} has no access to the phone app. Ask by phone or in person.` });
}

// ── Jobs ──

/** An assignment in these states is on the technician's phone, so they know about the job. */
const ON_PHONE: string[] = ['POSTED', 'ACCEPTED'];
type Card = { id: string; employeeId: string | null; status: string; scheduledDate: Date; startTime?: string | null; endTime?: string | null; workOrder: { code: string; recordKind: string | null; highPriority?: boolean } };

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
        ...(card.status === 'ACCEPTED' ? { body: `${card.workOrder.code} on ${day(card.scheduledDate)} is now yours.` } : { body: `${card.workOrder.code} needs your response.${card.workOrder.highPriority ? ' High priority.' : ''}`, actionLabel: 'Respond' }),
      })),
  );
}

/**
 * One assignment, before and after the office changed it on the dispatch board. Says the one thing that happened to
 * each person: a job they never had on their phone, or one of the client's old jobs, is not mentioned.
 * `also`: what else changed on the job in the same save (its site).
 */
export async function assignmentChanged(tx: Tx, by: string, before: Card, after: Card, also?: string) {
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
  const moved = before.scheduledDate.getTime() !== after.scheduledDate.getTime();
  const newHours = (before.startTime ?? null) !== (after.startTime ?? null) || (before.endTime ?? null) !== (after.endTime ?? null);
  if (knew && (moved || newHours || also)) {
    const said = [
      moved ? `${code} moved from ${day(before.scheduledDate)} to ${day(after.scheduledDate)}.` : null,
      newHours ? `${moved ? 'It' : `${code} on ${day(after.scheduledDate)}`} ${hoursWords(after)}.` : null,
      also,
      ON_PHONE.includes(after.status) ? null : 'The office still has to confirm it.',
    ];
    await tell(tx, by, [
      { to: after.employeeId, thread: `job:${after.id}:MOVED`, at, type: 'JOB_RESCHEDULED', title: moved ? 'Job moved' : 'Job changed', body: said.filter(Boolean).join(' '), reference: jobRef(after.id) },
    ]);
  }
}

/** "now runs from 8:00 AM to 4:00 PM" */
function hoursWords({ startTime, endTime }: Card) {
  if (startTime && endTime) return `now runs from ${clock(startTime)} to ${clock(endTime)}`;
  return startTime ? `now starts at ${clock(startTime)}` : endTime ? `now ends at ${clock(endTime)}` : 'has no set hours any more';
}

/** Who has the job on their phone, newest day first. */
const cardsOnPhone = (tx: Tx, workOrderId: string) =>
  tx.dispatchAssignment.findMany({
    where: { workOrderId, employeeId: { not: null }, status: { in: ['POSTED', 'ACCEPTED'] } },
    orderBy: { scheduledDate: 'desc' },
    select: { id: true, employeeId: true },
  });
/** Someone with several days on the job is told once. */
const onePerPerson = (cards: Awaited<ReturnType<typeof cardsOnPhone>>) => cards.filter((card, index) => cards.findIndex((other) => other.employeeId === card.employeeId) === index);

/** The customer or the site of the job changed and its days did not. */
export async function jobChanged(tx: Tx, by: string, workOrderId: string, body: string) {
  const at = new Date();
  await tell(tx, by, onePerPerson(await cardsOnPhone(tx, workOrderId)).map((card) => ({ to: card.employeeId, thread: `job:${card.id}:MOVED`, at, type: 'JOB_RESCHEDULED', title: 'Job changed', body, reference: jobRef(card.id) })));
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
  const cards = await cardsOnPhone(tx, job.id);
  if (move === 'CANCEL') await settle(tx, cards.map((card) => card.employeeId), cards.map((card) => postedThread(card.id)));
  const at = new Date();
  await tell(tx, by, onePerPerson(cards).map((card) => ({ to: card.employeeId, thread: `job:${card.id}:${move}`, at, ...text, reference: jobRef(card.id) })));
}
