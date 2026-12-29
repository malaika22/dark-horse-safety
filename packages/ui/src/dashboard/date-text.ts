/**
 * Dates and times as text, for the date picker. Everything is plain "YYYY-MM-DD" / "HH:mm" arithmetic:
 * no value here is ever an instant, so nothing can shift with a time zone.
 */
export type DateKind = "date" | "time" | "month" | "datetime-local";

/** The office's clock decides what "today" is, wherever the computer is. */
const YARD_TZ = "America/Chicago";

export const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const two = (n: number) => String(n).padStart(2, "0");
const ymd = (y: number, m: number, d: number) => `${String(y).padStart(4, "0")}-${two(m)}-${two(d)}`;

/** Now on the office's clock: "2026-09-06T14:30". */
export const yardNow = (now = new Date()) =>
  now.toLocaleString("sv-SE", { timeZone: YARD_TZ }).slice(0, 16).replace(" ", "T");

/** The time a day gets when only the day is chosen: now for today, the start of the working day for any other. */
export const firstTime = (day: string | null, now = yardNow()) => (day === now.slice(0, 10) ? now.slice(11) : "08:00");

export const daysInMonth = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();
/** 0 = Sunday. */
export const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
export const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** The numbers of "2026-09-06"; the day is 1 for a bare "2026-09". */
export function splitDay(day: string): [number, number, number] {
  return [Number(day.slice(0, 4)), Number(day.slice(5, 7)), Number(day.slice(8, 10) || 1)];
}
/** Same day `n` months on, or the last day of that month when it is shorter. */
export function addMonths(day: string, n: number) {
  const [y, m, d] = splitDay(day);
  const index = y * 12 + (m - 1) + n;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  return ymd(year, month, Math.min(d, daysInMonth(year, month)));
}

const realDate = (y: number, m: number, d: number) =>
  y >= 1000 && y <= 9999 && m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m) ? ymd(y, m, d) : null;

const monthNumber = (word: string) =>
  word.length >= 3 ? MONTHS.findIndex((m) => m.toLowerCase().startsWith(word.toLowerCase())) + 1 : 0;

/** The three captures of the first pattern that fits. */
function captures(text: string, ...patterns: RegExp[]): [string, string, string] | null {
  for (const pattern of patterns) {
    const m = pattern.exec(text);
    if (m) return [m[1] ?? "", m[2] ?? "", m[3] ?? ""];
  }
  return null;
}

/** "85" → 1985, "27" → 2027: at most 20 years ahead. */
function fullYear(text: string) {
  if (text.length === 4) return Number(text);
  const now = Number(yardNow().slice(0, 4));
  const year = Math.floor(now / 100) * 100 + Number(text);
  return year > now + 20 ? year - 100 : year;
}

/** "9/6/2026", "09-06-2026", "09062026", "Sep 6, 2026" or "2026-09-06" → "2026-09-06"; null when it is not a real date. */
export function parseDate(text: string): string | null {
  const t = text.trim();
  let m = captures(t, /^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return realDate(+m[0], +m[1], +m[2]);
  m = captures(t, /^(\d{1,2})[/.\- ](\d{1,2})[/.\- ](\d{4}|\d{2})$/, /^(\d{2})(\d{2})(\d{4})$/);
  if (m) return realDate(fullYear(m[2]), +m[0], +m[1]);
  m = captures(t, /^([a-z]{3,9})\.? (\d{1,2}),? (\d{4}|\d{2})$/i);
  return m && realDate(fullYear(m[2]), monthNumber(m[0]), +m[1]);
}

/** "2:30 pm", "230p", "14:30" or "9am" → "14:30"; null when it is not a real time. */
export function parseTime(text: string): string | null {
  const m = captures(text.trim(), /^(\d{1,2})(?::?(\d{2}))?\s*(?:([ap])\.?(?:m\.?)?)?$/i);
  if (!m || (!m[1] && !m[2])) return null;
  let hour = +m[0];
  const minute = +m[1];
  if (m[2]) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (/p/i.test(m[2]) ? 12 : 0);
  }
  return hour < 24 && minute < 60 ? `${two(hour)}:${two(minute)}` : null;
}

/** "9/2026", "Sep 2026" or "2026-09" → "2026-09". */
function parseMonth(text: string): string | null {
  const t = text.trim();
  let m = captures(t, /^(\d{4})-(\d{1,2})$/);
  let day = m && realDate(+m[0], +m[1], 1);
  if (!m) {
    m = captures(t, /^(\d{1,2})[/.\- ](\d{4})$/, /^([a-z]{3,9})\.? (\d{4})$/i);
    day = m && realDate(+m[1], +m[0] || monthNumber(m[0]), 1);
  }
  return day && day.slice(0, 7);
}

/**
 * Typed text → the stored value, or null while it is not one yet.
 * `keepTime`: the time to use when only a day was typed into a date-and-time field.
 */
export function parseValue(kind: DateKind, text: string, keepTime?: string): string | null {
  if (kind === "date") return parseDate(text);
  if (kind === "time") return parseTime(text);
  if (kind === "month") return parseMonth(text);
  const m = captures(text.trim(), /^(.*\d{4}|\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[/.\-]\d{1,2}[/.\-]\d{2})[,\sT]+(\d{1,2}(?::?\d{2})?\s*(?:[ap]\.?(?:m\.?)?)?)$/i, /^(\d{8})(\d{4}\s*(?:[ap]\.?(?:m\.?)?)?)$/i);
  const day = parseDate(m ? m[0] : text);
  const time = m ? parseTime(m[1]) : keepTime;
  return day && time ? `${day}T${time}` : null;
}

export const showDate = (day: string) => `${day.slice(5, 7)}/${day.slice(8, 10)}/${day.slice(0, 4)}`;
export function showTime(time: string) {
  const hour = Number(time.slice(0, 2));
  return `${two(hour % 12 || 12)}:${time.slice(3, 5)} ${hour < 12 ? "AM" : "PM"}`;
}

/** The stored value as the field shows it; "" when it is not a value of this kind, as native inputs do. */
export function showValue(kind: DateKind, value: string): string {
  const day = parseDate(value.slice(0, 10));
  if (kind === "date") return value.length === 10 && day ? showDate(day) : "";
  if (kind === "time") return /^\d{2}:\d{2}/.test(value) ? showTime(value) : "";
  if (kind === "month") return /^\d{4}-\d{2}$/.test(value) ? `${MONTHS[+value.slice(5) - 1] ?? ""} ${value.slice(0, 4)}` : "";
  return day && /^T\d{2}:\d{2}/.test(value.slice(10)) ? `${showDate(day)} ${showTime(value.slice(11))}` : "";
}

/** "YYYY-MM-DD" and "HH:mm" sort as text, so limits are plain comparisons. */
export const inRange = (value: string, min?: string, max?: string) =>
  (!min || value >= min.slice(0, value.length)) && (!max || value <= max.slice(0, value.length));

/** The days a month page shows: whole weeks from Sunday, with the days outside the month as null. */
export function monthDays(year: number, month: number): Array<Array<string | null>> {
  const first = ymd(year, month, 1);
  const cells: Array<string | null> = Array.from({ length: weekday(first) }, () => null);
  for (let d = 1; d <= daysInMonth(year, month); d += 1) cells.push(ymd(year, month, d));
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, week) => cells.slice(week * 7, week * 7 + 7));
}
