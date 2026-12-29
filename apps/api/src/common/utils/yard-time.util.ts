/**
 * Day filters in yard (Texas) time. Imported date-only values are stored at UTC midnight and belong to that UTC day;
 * everything else belongs to the yard day it falls on.
 */
export const YARD_TZ = 'America/Chicago';

const utcMidnight = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);

function addDays(ymd: string, days: number) {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Minutes the yard clock is behind UTC at `at` (300 in CDT, 360 in CST). */
function yardOffsetMinutes(at: Date) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: YARD_TZ,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
      .formatToParts(at)
      .map((x) => [x.type, x.value]),
  );
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute);
  return Math.round((at.getTime() - asUtc) / 60000);
}

/** The instant the yard day `ymd` starts. */
export function yardDayStart(ymd: string) {
  const guess = utcMidnight(ymd).getTime();
  const first = guess + yardOffsetMinutes(new Date(guess)) * 60000;
  return new Date(guess + yardOffsetMinutes(new Date(first)) * 60000);
}

/** The last millisecond of the yard day `ymd`. */
export function yardDayEnd(ymd: string) {
  return new Date(yardDayStart(addDays(ymd, 1)).getTime() - 1);
}

/** Today's yard day, "YYYY-MM-DD". */
export function yardTodayYmd(now = new Date()) {
  return now.toLocaleDateString('en-CA', { timeZone: YARD_TZ });
}

/** The yard day of a stored value, "YYYY-MM-DD" (date-only values keep their UTC day). */
export function yardYmd(value: Date) {
  return value.toISOString().endsWith('T00:00:00.000Z')
    ? value.toISOString().slice(0, 10)
    : value.toLocaleDateString('en-CA', { timeZone: YARD_TZ });
}

/**
 * Prisma `where` part for "`field` is on a yard day from `from` to `to`" (inclusive, "YYYY-MM-DD"), counting
 * date-only values by their UTC day. Spread it into a where, or put it in an AND list if the where has its own OR.
 */
export function yardDayRangeWhere(field: string, from: string, to: string) {
  // Inside the yard range, UTC midnights from+1..to are date-only days in range; to+1's midnight is the next day's.
  return {
    OR: [
      { [field]: { gte: yardDayStart(from), lte: yardDayEnd(to), not: utcMidnight(addDays(to, 1)) } },
      { [field]: utcMidnight(from) },
    ],
  };
}

/** The instant the yard clock shows `minutes` past midnight on the day `ymd`. */
export function yardInstant(ymd: string, minutes: number) {
  const guess = utcMidnight(ymd).getTime() + minutes * 60000;
  const first = guess + yardOffsetMinutes(new Date(guess)) * 60000;
  return new Date(guess + yardOffsetMinutes(new Date(first)) * 60000);
}
