import { ConflictException } from '@nestjs/common';
import { DispatchAssignmentStatus, Prisma } from '@prisma/client';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { yardTodayYmd } from '../../common/utils/yard-time.util';
import { assignmentChanged } from '../../mobile/notices';
import { postedNow } from './response-window';

/** An assignment with what its card and its notices need. */
export const CARD_INCLUDE = {
  employee: {
    select: {
      id: true,
      firstName: true,
      lastName: true,
      crew: true,
      certificationHeld: true,
      onLeave: true,
      assignedTruck: true,
    },
  },
  workOrder: {
    include: {
      customer: { select: { id: true, name: true } },
      location: { select: { id: true, name: true, county: true } },
    },
  },
} satisfies Prisma.DispatchAssignmentInclude;

export type AssignmentRow = Prisma.DispatchAssignmentGetPayload<{ include: typeof CARD_INCLUDE }>;

/** No longer on the job. */
export const INACTIVE: DispatchAssignmentStatus[] = [DispatchAssignmentStatus.CANCELLED, DispatchAssignmentStatus.REASSIGNED];

export function shortName(first: string, last: string) {
  const initial = first.trim().charAt(0).toUpperCase();
  return `${initial}. ${last.trim().toUpperCase()}`;
}

/** Appends "[TAG · 2026-09-14 · R. SMITH] reason" to the assignment notes. */
export function appendNote(notes: string | null, tag: string, actor: string, reason: string) {
  const line = `[${tag} · ${yardTodayYmd()} · ${actor}] ${reason}`;
  return notes ? `${notes}\n${line}` : line;
}

/** The change sends the job to a phone, or gives a sent one to someone else or another day: the time to answer starts now. */
function asksAgain(row: AssignmentRow, data: Prisma.DispatchAssignmentUncheckedUpdateManyInput) {
  if ((data.status ?? row.status) !== DispatchAssignmentStatus.POSTED) return false;
  const day = data.scheduledDate instanceof Date ? data.scheduledDate.getTime() : row.scheduledDate.getTime();
  return row.status !== DispatchAssignmentStatus.POSTED || (data.employeeId !== undefined && data.employeeId !== row.employeeId) || day !== row.scheduledDate.getTime();
}

/**
 * Changes one assignment and tells the technician, both or neither. Only if it is still as it was read: when two
 * people decide at once the second is refused, so nobody is told twice. `also`: one more sentence for the notice.
 */
export async function changeAssignment(tx: Prisma.TransactionClient, row: AssignmentRow, user: AuthUser, change: Prisma.DispatchAssignmentUncheckedUpdateManyInput, also?: string) {
  // A yes counts for the one who gave it: somebody else has to answer for themselves.
  const handedOver = Boolean(change.employeeId) && change.employeeId !== row.employeeId && (change.status ?? row.status) === DispatchAssignmentStatus.ACCEPTED;
  const data = handedOver ? { ...change, status: DispatchAssignmentStatus.POSTED, acceptedAt: null, responseMinutes: null } : change;
  const { count } = await tx.dispatchAssignment.updateMany({
    where: {
      id: row.id,
      status: row.status,
      employeeId: row.employeeId,
      scheduledDate: row.scheduledDate,
      truckName: row.truckName,
    },
    data: { ...data, ...(asksAgain(row, data) ? await postedNow(tx) : {}) },
  });
  if (!count) throw new ConflictException('This assignment was just changed by someone else. Open it again.');
  const saved = await tx.dispatchAssignment.findUniqueOrThrow({ where: { id: row.id }, include: CARD_INCLUDE });
  await assignmentChanged(tx, user.id, row, saved, also);
  return saved;
}

/** The columns of an assignment on its new day: what was sent stays sent, anything else waits to be posted. */
export function movedTo(row: AssignmentRow, day: Date, actor: string, reason: string) {
  const sent = row.status === DispatchAssignmentStatus.POSTED || row.status === DispatchAssignmentStatus.ACCEPTED;
  const [from, to] = [row.scheduledDate, day].map((date) => date.toISOString().slice(0, 10));
  return {
    scheduledDate: day,
    status: sent ? row.status : DispatchAssignmentStatus.TO_DISPATCH,
    conflictKind: 'NONE',
    conflictLabel: null,
    notes: appendNote(row.notes, from === to ? `CHANGED ${to}` : `RESCHEDULED ${from} → ${to}`, actor, reason),
  } satisfies Prisma.DispatchAssignmentUncheckedUpdateManyInput;
}
