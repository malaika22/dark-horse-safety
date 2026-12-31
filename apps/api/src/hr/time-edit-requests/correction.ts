import type { Prisma, TimeEditRequest, TimeEntry } from '@prisma/client';
import { shiftInstants } from '../../mobile/shift-instants';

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

type Shift = Pick<TimeEntry, 'workDate' | 'clockIn' | 'clockOut' | 'clockInAt' | 'clockOutAt'>;
type Pause = { startedAt: Date; endedAt: Date | null };
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Hours of the shift with these clock times, without its breaks: the same sum as a clock-out on the phone. Null while a time is missing. */
export function correctedHours(entry: Shift, asked: { clockIn?: string | null; clockOut?: string | null }, pauses: Pause[]) {
  const { clockInAt, clockOutAt } = shiftInstants({ ...entry, clockIn: asked.clockIn ?? entry.clockIn, clockOut: asked.clockOut ?? entry.clockOut });
  if (!clockInAt || !clockOutAt) return null;
  const [from, to] = [clockInAt.getTime(), clockOutAt.getTime()];
  const paused = pauses.reduce((sum, p) => sum + Math.max(0, Math.min(to, (p.endedAt ?? clockOutAt).getTime()) - Math.max(from, p.startedAt.getTime())), 0);
  return round2(Math.max(0, to - from - paused) / 3_600_000);
}

const range = (from: string | null, to: string | null) => `${from ?? '?'} to ${to ?? '?'}`;

/** An approved correction: the entry gets the new times, and paid, worked and billed hours move together. */
export async function applyCorrection(tx: Prisma.TransactionClient, request: TimeEditRequest, actor: string, more: Prisma.TimeEntryUncheckedUpdateInput = {}) {
  const entry = request.timeEntryId ? await tx.timeEntry.findUnique({ where: { id: request.timeEntryId } }) : null;
  if (!entry) return;
  const asked = { clockIn: request.requestedClockIn, clockOut: request.requestedClockOut };
  const pauses = await tx.timeEntryPause.findMany({ where: { timeEntryId: entry.id } });
  const counted = asked.clockIn || asked.clockOut ? correctedHours(entry, asked, pauses) : null;
  const hours = counted ?? (request.requestedHours == null ? null : Number(request.requestedHours));
  const clockIn = asked.clockIn ?? entry.clockIn;
  const clockOut = asked.clockOut ?? entry.clockOut;
  await tx.timeEntry.update({
    where: { id: entry.id },
    data: {
      clockIn,
      clockOut,
      ...(hours == null
        ? {}
        : {
            hours,
            workHours: entry.workHours == null ? undefined : hours,
            // Hours the office typed for pay would otherwise still be paid instead of the corrected ones.
            payrollHours: entry.payrollHours == null ? undefined : hours,
            billableHours: entry.billable ? round2(Math.max(0, hours - Number(entry.nonBillableHours ?? 0))) : 0,
            nonBillableHours: entry.billable ? undefined : hours,
          }),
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
