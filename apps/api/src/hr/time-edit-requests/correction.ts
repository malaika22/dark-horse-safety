import type { Prisma, TimeEditRequest } from '@prisma/client';
import { changedTime, hoursData } from '../../mobile/shift-instants';

/** One question from the office or answer from the technician, oldest first in `TimeEditRequest.messages`. */
export type TimeEditMessage = { at: string; from: 'OFFICE' | 'EMPLOYEE'; name: string | null; text: string; attachmentUrl?: string; attachmentName?: string };

type Asked = Pick<TimeEditRequest, 'messages' | 'adminNote' | 'needsClarification' | 'updatedAt'>;

/**
 * A question still open from before `messages` existed sits in the office's own note, as a "Clarification: …" line. Only that
 * line is given out: what stands around it is for the office.
 */
export function messagesOf(row: Asked): TimeEditMessage[] {
  if (Array.isArray(row.messages)) return row.messages as TimeEditMessage[];
  const old = row.needsClarification ? row.adminNote?.split('\n').findLast((line) => line.startsWith('Clarification: ')) : undefined;
  return old ? [{ at: row.updatedAt.toISOString(), from: 'OFFICE', name: null, text: old.slice('Clarification: '.length) }] : [];
}

const range = (from: string | null, to: string | null) => `${from ?? '?'} to ${to ?? '?'}`;

/** An approved correction: the entry gets the new times, and paid, worked and billed hours move together. */
export async function applyCorrection(tx: Prisma.TransactionClient, request: TimeEditRequest, actor: string, more: Prisma.TimeEntryUncheckedUpdateInput = {}) {
  const entry = request.timeEntryId ? await tx.timeEntry.findUnique({ where: { id: request.timeEntryId } }) : null;
  if (!entry) return;
  const asked = { clockIn: request.requestedClockIn, clockOut: request.requestedClockOut };
  const pauses = await tx.timeEntryPause.findMany({ where: { timeEntryId: entry.id } });
  const clockIn = asked.clockIn ?? entry.clockIn;
  const clockOut = asked.clockOut ?? entry.clockOut;
  // A request for other hours only keeps the times.
  const time = ((asked.clockIn || asked.clockOut) && changedTime(entry, asked, pauses)) || {
    clockIn, clockOut, ...(request.requestedHours == null ? { hours: null } : hoursData(entry, Number(request.requestedHours))),
  };
  const { hours, ...rest } = time;
  await tx.timeEntry.update({
    where: { id: entry.id },
    data: {
      ...rest,
      hours: hours ?? undefined,
      correctionApplied: true,
      correctionReason: request.technicianReason ?? undefined,
      correctionRequested: false,
      // A shift that is still running has nothing to approve yet.
      status: entry.clockIn && !clockOut ? undefined : 'APPROVED',
      editHistory: [
        {
          id: `h-${Date.now()}`,
          at: new Date().toISOString(),
          label: 'Correction approved',
          detail: `${range(entry.clockIn, entry.clockOut)}, ${Number(entry.hours)} hours, changed to ${range(clockIn, clockOut)}${hours == null ? '' : `, ${hours} hours`}`,
          actor,
        },
        ...(Array.isArray(entry.editHistory) ? entry.editHistory : []),
      ],
      ...more,
    },
  });
}
