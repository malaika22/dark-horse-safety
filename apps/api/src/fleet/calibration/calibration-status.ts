import { FleetCalibrationResult, FleetCalibrationStatus } from '@prisma/client';
import { yardTodayYmd, yardYmd } from '../../common/utils/yard-time.util';

/**
 * The status a calibration shows, worked out from Texas today on every read (the stored column only keeps
 * OUT_OF_SERVICE). A failed calibration cannot deploy, so it counts with out of service; no due date is "no interval",
 * never "current".
 */
export const CAL_STATUSES = [
  'OVERDUE',
  'DUE_SOON',
  'CURRENT',
  'NO_INTERVAL',
  'OUT_OF_SERVICE',
] as const;
export type CalStatus = (typeof CAL_STATUSES)[number];

const addDays = (ymd: string, days: number) => {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

export function calStatusOf(
  row: {
    status: FleetCalibrationStatus;
    result: FleetCalibrationResult;
    nextDueAt: Date | null;
  },
  today = yardTodayYmd(),
): CalStatus {
  if (row.status === 'OUT_OF_SERVICE' || row.result === 'FAILED')
    return 'OUT_OF_SERVICE';
  if (!row.nextDueAt) return 'NO_INTERVAL';
  const due = yardYmd(row.nextDueAt);
  if (due < today) return 'OVERDUE';
  if (due <= addDays(today, 30)) return 'DUE_SOON';
  return 'CURRENT';
}

/** Stored column on a write (other Fleet screens still read it). These screens use calStatusOf. */
export function storedCalStatus(
  status: FleetCalibrationStatus | undefined,
  nextDueAt: Date | null,
): FleetCalibrationStatus {
  if (status === 'OUT_OF_SERVICE') return 'OUT_OF_SERVICE';
  const s = calStatusOf({ status: 'CURRENT', result: 'PASS', nextDueAt });
  return s === 'OVERDUE' || s === 'DUE_SOON' ? s : 'CURRENT';
}

export function calStatusTone(status: CalStatus) {
  if (status === 'OVERDUE' || status === 'OUT_OF_SERVICE') return 'danger';
  if (status === 'DUE_SOON') return 'warning';
  if (status === 'NO_INTERVAL') return 'muted';
  return 'success';
}

/** The due date for a calibration day plus an interval, as a date-only value (UTC midnight of the yard day). */
export function dueDateFor(lastCalAt: Date, frequencyDays: number) {
  return new Date(
    `${addDays(yardYmd(lastCalAt), frequencyDays)}T00:00:00.000Z`,
  );
}

/**
 * What the detail page shows of the client's gas form. Readings someone saved in the app win; otherwise the client's
 * readings stay, whatever else (technician, lot, date) was edited.
 */
export function readingsToShow<T>(
  saved: T[] | undefined,
  client: T[] | undefined,
) {
  return saved?.length ? saved : (client ?? []);
}
