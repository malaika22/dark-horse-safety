/**
 * The period a page shows, and the choices of the shared period picker. Every day is a yard day, "YYYY-MM-DD".
 *
 * Quick choices ("30 days") count back from today, or from the latest day with regular work when the data stops
 * earlier, so they are never empty.
 */
export type DayCount = { day: string; n: number };
export type Period = {
  /** What the web address holds in ?period=; "custom" for ?from=&to=. */
  id: string;
  label: string;
  from: string;
  to: string;
};
export type PeriodCalendar = {
  today: string;
  firstDay: string | null;
  /** Latest day with regular work, never after today. */
  latestDay: string | null;
  /** Where quick choices end: today, or `latestDay` when the data stops earlier. */
  anchor: string;
  /** Whole months that hold anything, oldest first. */
  months: { id: string; n: number }[];
};

const DAY_MS = 86_400_000;
const at = (ymd: string) => Date.parse(`${ymd}T00:00:00Z`);
const ymdOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (ymd: string, days: number) => ymdOf(at(ymd) + days * DAY_MS);
/** Days from `from` to `to`, both counted. */
const daysIn = (from: string, to: string) => Math.round((at(to) - at(from)) / DAY_MS) + 1;
const lastOfMonth = (year: number, month: number) => ymdOf(Date.UTC(year, month, 0));
/** The same day some months away, kept inside the month (Mar 31 → Feb 28). */
export function addMonths(ymd: string, months: number) {
  const [y, m, d] = ymd.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = lastOfMonth(first.getUTCFullYear(), first.getUTCMonth() + 1);
  const same = `${last.slice(0, 8)}${String(d).padStart(2, '0')}`;
  return same < last ? same : last;
}

/** A lone job after the work has stopped (a typo in a date, a trial entry) does not move the latest day. */
const REGULAR_JOBS = 5;
const WEEK = 7;

/** `regular`: how many in a week count as work going on. 1 for records nobody dates by mistake: one of them is news. */
export function periodCalendar(days: DayCount[], today: string, regular = REGULAR_JOBS): PeriodCalendar {
  const filled = days.filter((d) => d.n > 0).sort((a, b) => a.day.localeCompare(b.day));
  const past = filled.filter((d) => d.day <= today);
  let latestDay = past.at(-1)?.day ?? null;
  for (let i = past.length - 1; i >= 0; i -= 1) {
    const weekStart = addDays(past[i].day, 1 - WEEK);
    let inWeek = 0;
    for (let j = i; j >= 0 && past[j].day >= weekStart; j -= 1) inWeek += past[j].n;
    if (inWeek >= regular) {
      latestDay = past[i].day;
      break;
    }
  }
  const months = new Map<string, number>();
  for (const d of filled) months.set(d.day.slice(0, 7), (months.get(d.day.slice(0, 7)) ?? 0) + d.n);
  return {
    today,
    firstDay: filled[0]?.day ?? null,
    latestDay,
    // A few quiet days (a weekend, a holiday) are not the end of the data.
    anchor: latestDay && latestDay <= addDays(today, -WEEK) ? latestDay : today,
    months: [...months].map(([id, n]) => ({ id, n })),
  };
}

const QUICK_DAYS = [14, 30, 90];
const YEAR = /^\d{4}$/;
const QUARTER = /^(\d{4})-Q([1-4])$/;
const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (value?: string): value is string =>
  Boolean(value && DAY.test(value) && !Number.isNaN(at(value)) && ymdOf(at(value)) === value);

/** The choices that move with the data. "12 months" is whole months, so the months of a chart add up to it. */
export function quickPeriods({ anchor, today }: PeriodCalendar): Period[] {
  const live = anchor === today;
  const label = (span: string) => (live ? `Last ${span}` : `Latest ${span} with data`);
  return [
    ...QUICK_DAYS.map((n) => ({ id: `${n}d`, label: label(`${n} days`), from: addDays(anchor, 1 - n), to: anchor })),
    { id: '12m', label: label('12 months'), from: `${addMonths(anchor, -11).slice(0, 7)}-01`, to: anchor },
  ];
}

const MONTH_NAME = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/** A whole year ("2026"), quarter ("2026-Q3") or month ("2026-07"); null for anything else. */
function wholePeriod(id: string): Period | null {
  if (YEAR.test(id)) return { id, label: id, from: `${id}-01-01`, to: `${id}-12-31` };
  const quarter = QUARTER.exec(id);
  if (quarter) {
    const [year, q] = [Number(quarter[1]), Number(quarter[2])];
    return { id, label: `Quarter ${q}, ${year}`, from: `${year}-${String(q * 3 - 2).padStart(2, '0')}-01`, to: lastOfMonth(year, q * 3) };
  }
  const month = MONTH.exec(id);
  if (month) return { id, label: MONTH_NAME.format(at(`${id}-01`)), from: `${id}-01`, to: lastOfMonth(Number(month[1]), Number(month[2])) };
  return null;
}

export type PeriodQuery = { period?: string; from?: string; to?: string };

/** What the web address asks for; the latest 12 months when it asks for nothing, or for something unknown. */
export function resolvePeriod(query: PeriodQuery, calendar: PeriodCalendar): Period {
  const quick = quickPeriods(calendar);
  if (query.period) {
    const found = quick.find((p) => p.id === query.period) ?? wholePeriod(query.period);
    if (found) return found;
  }
  const [from, to] = [query.from, query.to].map((v) => (isDay(v) ? v : null));
  if (from || to) {
    const a = from ?? calendar.firstDay ?? to!;
    const b = to ?? calendar.anchor;
    return { id: 'custom', label: 'Your dates', from: a <= b ? a : b, to: a <= b ? b : a };
  }
  return quick.at(-1)!;
}

/**
 * The equal period before: the month before a month, the year before a year or 12 months, the same number of days
 * before anything else. A period the data has not filled yet is compared up to the same point. Null when the records
 * do not reach back that far, or the period starts after them.
 */
export function previousPeriod(period: Period, { anchor, firstDay }: PeriodCalendar): { from: string; to: string } | null {
  if (!firstDay || period.from > anchor) return null;
  const whole = period.to <= anchor;
  const end = whole ? period.to : anchor;
  const back = period.id === '12m' || YEAR.test(period.id) ? 12 : QUARTER.test(period.id) ? 3 : MONTH.test(period.id) ? 1 : 0;
  let from: string;
  let to: string;
  if (back === 12) [from, to] = [addMonths(period.from, -12), addMonths(end, -12)];
  else if (back) {
    from = addMonths(period.from, -back);
    const dayBefore = addDays(period.from, -1);
    const samePoint = addDays(from, daysIn(period.from, end) - 1);
    to = whole || samePoint > dayBefore ? dayBefore : samePoint;
  } else {
    to = addDays(period.from, -1);
    from = addDays(to, 1 - daysIn(period.from, end));
  }
  return from < firstDay.slice(0, 7) ? null : { from, to };
}

/** The months from `from` to `to`, "YYYY-MM", oldest first. */
export function monthsBetween(from: string, to: string) {
  const months: string[] = [];
  for (let m = `${from.slice(0, 7)}-01`; m <= to; m = addMonths(m, 1)) months.push(m.slice(0, 7));
  return months;
}

/** What the picker needs from a page's API: the period shown, the quick choices and the months that hold anything. */
export function periodInfo(period: Period, calendar: PeriodCalendar) {
  return {
    ...period,
    previous: previousPeriod(period, calendar),
    quick: quickPeriods(calendar),
    months: calendar.months,
    today: calendar.today,
    /** Set when the data stops before today: quick choices count back from this day. */
    dataEnds: calendar.anchor === calendar.today ? null : calendar.anchor,
  };
}
export type PeriodInfo = ReturnType<typeof periodInfo>;
