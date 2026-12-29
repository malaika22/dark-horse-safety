/**
 * Every CRM date and time shows in yard (Texas) time, whatever the viewer's own zone.
 * Date-only values (imported dates with no time) are stored at UTC midnight: their day is the UTC day.
 */
export const YARD_TZ = "America/Chicago";

// shortcut: a real timestamp at exactly 00:00:00.000 UTC reads as date-only; storing date-only values at noon UTC would remove this.
// A plain "YYYY-MM-DD" (what the API sends for work dates) is date-only too; new Date() would read it as UTC midnight.
export function isStoredDateOnly(iso?: string | null) {
  return Boolean(iso && (iso.endsWith("T00:00:00.000Z") || /^\d{4}-\d{2}-\d{2}$/.test(iso)));
}

function toDate(iso?: string | null) {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? d : null;
}

const DATE_OPTS: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", year: "numeric" };

/** "Sep 10, 2026" (or the given format) for the yard day; "—" when empty. */
export function formatYardDate(iso?: string | null, opts: Intl.DateTimeFormatOptions = DATE_OPTS) {
  const d = toDate(iso);
  if (!d) return "—";
  return d.toLocaleDateString("en-US", { ...opts, timeZone: isStoredDateOnly(iso) ? "UTC" : YARD_TZ });
}

/** "6:58 PM" in yard time; "" for date-only or empty values. */
export function formatYardTime(iso?: string | null) {
  const d = toDate(iso);
  if (!d || isStoredDateOnly(iso)) return "";
  return d.toLocaleTimeString("en-US", { timeZone: YARD_TZ, hour: "numeric", minute: "2-digit" });
}

/** "Sep 10, 2026, 6:58 PM CT", or just the date for date-only values. */
export function formatYardDateTime(iso?: string | null, opts: Intl.DateTimeFormatOptions = DATE_OPTS) {
  const date = formatYardDate(iso, opts);
  const time = formatYardTime(iso);
  return time ? `${date}, ${time} CT` : date;
}

/** "2026-09-10": the yard day a value falls on, for grouping and calendars. "" when empty. */
export function yardYmd(iso?: string | null) {
  const d = toDate(iso);
  if (!d) return "";
  return isStoredDateOnly(iso) ? iso!.slice(0, 10) : d.toLocaleDateString("en-CA", { timeZone: YARD_TZ });
}

/** Today's yard day, "YYYY-MM-DD". */
export function yardTodayYmd(now = new Date()) {
  return now.toLocaleDateString("en-CA", { timeZone: YARD_TZ });
}

/** "YYYY-MM-DDTHH:mm": the yard wall clock at an instant. */
function yardWall(d: Date) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: YARD_TZ,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    })
      .formatToParts(d)
      .map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day}T${p.hour === "24" ? "00" : p.hour}:${p.minute}`;
}

/** A value for a datetime-local input, in yard time; date-only values give that day at 00:00. "" when empty. */
export function yardDateTimeLocal(iso?: string | null) {
  const d = toDate(iso);
  if (!d) return "";
  return isStoredDateOnly(iso) ? `${iso!.slice(0, 10)}T00:00` : yardWall(d);
}

/** A datetime-local value read as yard time ("2025-11-12T14:03" → "2025-11-12T20:03:00.000Z"); "" when invalid. */
export function yardDateTimeToIso(local: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(local)) return "";
  const asUtc = Date.parse(`${local.slice(0, 16)}:00Z`);
  // Shift by the yard offset at the result; a second pass settles DST changes.
  let t = asUtc;
  for (let i = 0; i < 2; i++) t = asUtc - (Date.parse(`${yardWall(new Date(t))}:00Z`) - t);
  return new Date(t).toISOString();
}

const count = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;

/** How far a due day is from today: "3 years 8 months overdue", "12 days overdue", "Due today", "Due in 5 days". */
export function dueWords(due: string, today = yardTodayYmd()) {
  const [from, to] = [due.slice(0, 10), today].sort() as [string, string];
  if (from === to) return "Due today";
  const [y1, m1, d1] = from.split("-").map(Number) as [number, number, number];
  const [y2, m2, d2] = to.split("-").map(Number) as [number, number, number];
  const months = (y2 - y1) * 12 + (m2 - m1) - (d2 < d1 ? 1 : 0);
  const gap = months
    ? [Math.floor(months / 12) && count(Math.floor(months / 12), "year"), months % 12 && count(months % 12, "month")].filter(Boolean).join(" ")
    : count(Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000), "day");
  return from === today ? `Due in ${gap}` : `${gap} overdue`;
}

/** Shift a "YYYY-MM-DD" by whole days. */
export function addDaysYmd(ymd: string, days: number) {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
