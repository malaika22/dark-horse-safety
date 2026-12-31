import { addDaysYmd } from '../dispatch/job-date';

/**
 * A series' planned days, worked out from its first day and how often it repeats. Days are "YYYY-MM-DD" yard (Texas)
 * days, so a clock change never moves one.
 */
export type Frequency =
  'WEEKLY' | 'FORTNIGHTLY' | 'MONTHLY' | 'QUARTERLY' | 'ANNUALLY';

const DAYS: Partial<Record<Frequency, number>> = { WEEKLY: 7, FORTNIGHTLY: 14 };
const MONTHS: Partial<Record<Frequency, number>> = {
  MONTHLY: 1,
  QUARTERLY: 3,
  ANNUALLY: 12,
};

const dateOf = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);

/** Planned day number `index` (0 = the first day). Month steps keep the day, or the month's last day. */
export function plannedDay(
  startYmd: string,
  frequency: Frequency,
  index: number,
) {
  const days = DAYS[frequency];
  if (days) return addDaysYmd(startYmd, days * index);
  const [y, m, d] = startYmd.split('-').map(Number);
  const month = m - 1 + (MONTHS[frequency] ?? 1) * index;
  const lastDay = new Date(Date.UTC(y, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, month, Math.min(d, lastDay)))
    .toISOString()
    .slice(0, 10);
}

/**
 * The first planned day from today on that has no work order, or null when the series has made all of them.
 * `made` holds the planned day of every work order it made: one that was cancelled or moved to another day keeps its
 * planned day, so it is never made twice. A planned day that passed without a work order is skipped and not counted.
 */
export function nextPlannedDay(
  startYmd: string,
  frequency: Frequency,
  made: string[],
  endsAfter: number,
  todayYmd: string,
) {
  if (made.length >= endsAfter) return null;
  for (let index = 0; ; index += 1) {
    const day = plannedDay(startYmd, frequency, index);
    if (day >= todayYmd && !made.includes(day)) return day;
  }
}

/** The dates and times of the job made for one planned day. The times are the yard's clock written down. */
export function jobOn(
  day: string,
  template: {
    jobDays: number;
    startTime: string | null;
    endTime: string | null;
  },
) {
  const last = addDaysYmd(day, template.jobDays - 1);
  return {
    serviceDate: day,
    serviceEndDate: last > day ? last : undefined,
    scheduledStart: template.startTime
      ? `${day}T${template.startTime}`
      : undefined,
    scheduledEnd: template.endTime ? `${last}T${template.endTime}` : undefined,
  };
}

/** "Mar 5, 2027". */
export const dayWords = (ymd: string) =>
  dateOf(ymd).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });

const ordinal = (n: number) => {
  const ending = { one: 'st', two: 'nd', few: 'rd' } as Record<string, string>;
  const rule = new Intl.PluralRules('en-US', { type: 'ordinal' }).select(n);
  return `${n}${ending[rule] ?? 'th'}`;
};

/** "Every Monday", "Every month on the 28th", "Every year on Dec 28". */
export function repeatWords(startYmd: string, frequency: Frequency) {
  const say = (options: Intl.DateTimeFormatOptions) =>
    dateOf(startYmd).toLocaleDateString('en-US', {
      ...options,
      timeZone: 'UTC',
    });
  if (frequency === 'WEEKLY') return `Every ${say({ weekday: 'long' })}`;
  if (frequency === 'FORTNIGHTLY')
    return `Every second ${say({ weekday: 'long' })}`;
  if (frequency === 'ANNUALLY')
    return `Every year on ${say({ month: 'short', day: 'numeric' })}`;
  const day = Number(startYmd.slice(8));
  return `Every ${frequency === 'QUARTERLY' ? '3 months' : 'month'} on the ${ordinal(day)}${day > 28 ? ', or the last day of a shorter month' : ''}`;
}
