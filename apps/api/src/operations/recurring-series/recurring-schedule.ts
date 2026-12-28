/**
 * A series' service days, worked out from its first day and frequency. Days are "YYYY-MM-DD" yard (Texas) days;
 * the first day is stored as a date-only value (UTC midnight).
 */
export type Frequency =
  'WEEKLY' | 'FORTNIGHTLY' | 'MONTHLY' | 'QUARTERLY' | 'ANNUALLY';

const DAYS: Partial<Record<Frequency, number>> = { WEEKLY: 7, FORTNIGHTLY: 14 };
const MONTHS: Partial<Record<Frequency, number>> = {
  MONTHLY: 1,
  QUARTERLY: 3,
  ANNUALLY: 12,
};
const WEEKDAYS = [
  'SUNDAY',
  'MONDAY',
  'TUESDAY',
  'WEDNESDAY',
  'THURSDAY',
  'FRIDAY',
  'SATURDAY',
];
const MONTH_NAMES = [
  'JAN',
  'FEB',
  'MAR',
  'APR',
  'MAY',
  'JUN',
  'JUL',
  'AUG',
  'SEP',
  'OCT',
  'NOV',
  'DEC',
];

const parts = (ymd: string) =>
  ymd.split('-').map(Number) as [number, number, number];

/** The service day of occurrence `index` (0 = the first day). Month steps keep the day, or the month's last day. */
export function occurrenceYmd(
  startYmd: string,
  frequency: Frequency,
  index: number,
) {
  const [y, m, d] = parts(startYmd);
  const days = DAYS[frequency];
  if (days)
    return new Date(Date.UTC(y, m - 1, d + days * index))
      .toISOString()
      .slice(0, 10);
  const month = m - 1 + (MONTHS[frequency] ?? 1) * index;
  const lastDay = new Date(Date.UTC(y, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, month, Math.min(d, lastDay)))
    .toISOString()
    .slice(0, 10);
}

/**
 * The first planned day on or after today that has no work order yet, or null when the series has none left.
 * Occurrences 1..generated already have work orders; the series ends after `endsAfter` occurrences.
 */
export function nextOccurrenceYmd(
  startYmd: string,
  frequency: Frequency,
  generated: number,
  endsAfter: number,
  todayYmd: string,
) {
  for (let i = generated; i < endsAfter; i++) {
    const day = occurrenceYmd(startYmd, frequency, i);
    if (day >= todayYmd) return day;
  }
  return null;
}

/** "EVERY MONDAY", "SAME DATE · 28TH", "SAME DATE · DEC 28". */
export function dayRuleLabel(startYmd: string, frequency: Frequency) {
  const [y, m, d] = parts(startYmd);
  const weekday = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  if (frequency === 'WEEKLY') return `EVERY ${weekday}`;
  if (frequency === 'FORTNIGHTLY') return `EVERY OTHER ${weekday}`;
  if (frequency === 'ANNUALLY') return `SAME DATE · ${MONTH_NAMES[m - 1]} ${d}`;
  const suffix =
    d % 10 === 1 && d !== 11
      ? 'ST'
      : d % 10 === 2 && d !== 12
        ? 'ND'
        : d % 10 === 3 && d !== 13
          ? 'RD'
          : 'TH';
  return `SAME DATE · ${d}${suffix}${d > 28 ? ' (OR MONTH END)' : ''}`;
}

/** "DEC 28, 2026". */
export function longDayLabel(ymd: string) {
  const [y, m, d] = parts(ymd);
  return `${MONTH_NAMES[m - 1]} ${d}, ${y}`;
}
