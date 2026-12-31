import { YARD_TZ, yardInstant, yardYmd } from '../common/utils/yard-time.util';

type ShiftRow = {
  workDate: Date;
  clockIn: string | null;
  clockOut: string | null;
  clockInAt?: Date | null;
  clockOutAt?: Date | null;
};

const DAY_MIN = 24 * 60;

/** Minutes past midnight of "07:05", "7:05 PM" or "19:05"; null when it is not a clock time. */
export function clockMinutes(value?: string | null): number | null {
  const m = /^\s*(\d{1,2}):(\d{2})(?::\d{2})?\s*([AP])?\.?(?:M\.?)?\s*$/i.exec(value ?? '');
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2]);
  if (m[3]) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (m[3].toUpperCase() === 'P' ? 12 : 0);
  }
  return h < 24 && min < 60 ? h * 60 + min : null;
}

const minutesOf = (at: Date) =>
  clockMinutes(at.toLocaleTimeString('en-GB', { timeZone: YARD_TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }));

/**
 * The real start and end of a time entry. The stored instants are used while they still agree with the "HH:mm" text;
 * once the office corrects a time (or on an imported row) the instant comes from the work date and the Texas clock.
 */
export function shiftInstants(e: ShiftRow): { clockInAt: Date | null; clockOutAt: Date | null } {
  const day = e.workDate.toISOString().slice(0, 10);
  const inMin = clockMinutes(e.clockIn);
  const outMin = clockMinutes(e.clockOut);
  const clockInAt =
    inMin === null ? null
    : e.clockInAt && minutesOf(e.clockInAt) === inMin && yardYmd(e.clockInAt) === day ? e.clockInAt
    : yardInstant(day, inMin);
  if (outMin === null) return { clockInAt, clockOutAt: null };
  if (e.clockOutAt && minutesOf(e.clockOutAt) === outMin && (!clockInAt || e.clockOutAt >= clockInAt)) {
    return { clockInAt, clockOutAt: e.clockOutAt };
  }
  const nextDay = inMin !== null && outMin < inMin;
  return { clockInAt, clockOutAt: yardInstant(day, outMin + (nextDay ? DAY_MIN : 0)) };
}

type Pause = { startedAt: Date; endedAt: Date | null };
type WorkedRow = ShiftRow & { billable: boolean; nonBillableHours?: unknown; payrollHours?: unknown };

/** Hours from start to end without the pauses in between, to two decimals. A pause never ended runs until the end. */
export function workedHours(from: Date, to: Date, pauses: Pause[]) {
  const within = (at: Date) => Math.min(Math.max(at.getTime(), from.getTime()), to.getTime());
  const paused = pauses.reduce((sum, p) => sum + within(p.endedAt ?? to) - within(p.startedAt), 0);
  return Math.round(Math.max(0, to.getTime() - from.getTime() - paused) / 36_000) / 100;
}

/** Every field of an entry that holds its hours, so what is shown, billed and paid never differ after a change of time. */
export const hoursData = (entry: Pick<WorkedRow, 'billable' | 'nonBillableHours' | 'payrollHours'>, hours: number) => ({
  hours,
  workHours: hours,
  billableHours: entry.billable ? Math.round(Math.max(0, hours - Number(entry.nonBillableHours ?? 0)) * 100) / 100 : 0,
  nonBillableHours: entry.billable ? undefined : hours,
  // Only over hours the office had set for pay before.
  payrollHours: entry.payrollHours == null ? undefined : hours,
});

/** An entry with another clock-in or clock-out; null while one of the two times is not known. */
export function changedTime(entry: WorkedRow, change: { clockIn?: string | null; clockOut?: string | null }, pauses: Pause[]) {
  const clockIn = change.clockIn ?? entry.clockIn;
  const clockOut = change.clockOut ?? entry.clockOut;
  const { clockInAt, clockOutAt } = shiftInstants({ ...entry, clockIn, clockOut });
  if (!clockInAt || !clockOutAt) return null;
  return { clockIn, clockOut, clockInAt, clockOutAt, ...hoursData(entry, workedHours(clockInAt, clockOutAt, pauses)) };
}
