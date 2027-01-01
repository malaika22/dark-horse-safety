import { BadRequestException } from '@nestjs/common';
import { isRealDay } from '../../common/validators/day.decorator';

/** What a reader who is not an admin gets in place of injury and medical text. */
export const ADMIN_ONLY = 'Only admins can see this';

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

/** Trimmed text, capped at `max`; rejects an empty value. */
export function required(value: unknown, label: string, max = 200) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw new BadRequestException(`${label} is required.`);
  if (text.length > max) throw new BadRequestException(`${label} must be ${max} characters or fewer.`);
  return text;
}

// Same zone the fleet screens use; the crews work in the Permian Basin.
const TZ = 'America/Chicago';

/** Today as YYYY-MM-DD in the yard's time zone. */
export function today(now = new Date()) {
  return now.toLocaleDateString('en-CA', { timeZone: TZ });
}

/** YYYY-MM-DD plus `days`. */
export function addDays(iso: string, days: number) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The yard day of a stored date or time ("YYYY-MM-DD"); date-only values keep their day. Null for a label with no year. */
export function eventDay(value: string | null | undefined) {
  const match = /^(\d{4}-\d{2}-\d{2})(T.*(Z|[+-]\d{2}:?\d{2}))?/.exec(
    value ?? '',
  );
  if (!match) return null;
  if (!match[2] || /T00:00:00(\.000)?Z$/.test(value!)) return match[1];
  const at = new Date(value!);
  return Number.isNaN(at.getTime()) ? match[1] : today(at);
}

/** OSHA TRIR / DART: cases × 200,000 ÷ hours worked, to 1 decimal; null when there are no hours to divide by. */
export function oshaRate(cases: number, hours: number) {
  return hours > 0 ? Math.round(((cases * 200000) / hours) * 10) / 10 : null;
}

/** "DEC 28, 2026, 9:41 AM CT": a history time with its year, for records that span years. */
export function stampWithYear(now = new Date()) {
  return `${stamp(now).replace(/^([A-Z]{3} \d{1,2}),/, `$1, ${today(now).slice(0, 4)},`)} CT`;
}

/** "DEC 12, 9:41 AM" — for history entries, which are saved, so never "JUST NOW". */
export function stamp(now = new Date()) {
  const time = now.toLocaleTimeString('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' });
  return `${dayLabel(today(now))}, ${time}`;
}

/** The Monday on or before a YYYY-MM-DD day (weeks run Monday to Sunday). */
export function weekStart(iso: string) {
  return addDays(iso, -((new Date(`${iso}T12:00:00Z`).getUTCDay() + 6) % 7));
}

/** "R. CRAWFORD" from a user's name, else the email's local part. */
export function actorLabel(first?: string | null, last?: string | null, email?: string | null) {
  if (first?.trim() && last?.trim()) return `${first.trim()[0]}. ${last.trim()}`.toUpperCase();
  return (first?.trim() || last?.trim() || email?.split('@')[0] || 'UNKNOWN USER').toUpperCase();
}

/** YYYY-MM-DD from the body, or today. */
export function isoDate(value: unknown) {
  if (value == null || value === '') return today();
  const text = String(value);
  if (!isRealDay(text)) {
    throw new BadRequestException('Date must be a real date, YYYY-MM-DD.');
  }
  return text;
}

/** "2026-06-13" → "JUN 13", the label the safety screens show. */
export function dayLabel(iso: string) {
  return `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}`;
}

/** Next `${prefix}N` after the highest existing one with that prefix. */
export function nextId(prefix: string, ids: string[], floor: number, pad = 0) {
  const top = ids
    .filter((id) => id.startsWith(prefix))
    .map((id) => Number(id.slice(prefix.length)))
    .filter((n) => Number.isInteger(n));
  return `${prefix}${String(Math.max(floor, ...top) + 1).padStart(pad, '0')}`;
}
