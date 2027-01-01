import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { isRealDay } from '../../common/validators/day.decorator';
import { yardTodayYmd, yardYmd } from '../../common/utils/yard-time.util';

export const FLEET_TZ = 'America/Chicago';
export const DAY_MS = 86_400_000;

export function asciiSafe(s: string) {
  return s
    .replace(/\uFFFD/g, '')
    .replace(/[·•]/g, ' - ')
    .replace(/[—–−]/g, '-')
    .replace(/[^\x09\x0A\x0D\x20-\x7E]/g, '');
}

export function shortName(first?: string | null, last?: string | null) {
  const f = (first ?? '').trim();
  const l = (last ?? '').trim();
  if (f && l) return `${f.charAt(0).toUpperCase()}. ${l.toUpperCase()}`;
  return (f || l || 'TECH').toUpperCase();
}

export function parseDate(value?: string | null) {
  if (!value?.trim()) return null;
  const d = new Date(value);
  // new Date('2027-02-30') quietly reads as March 2.
  const ymd = /^\d{4}-\d{2}-\d{2}/.exec(value.trim())?.[0];
  if (Number.isNaN(d.getTime()) || (ymd && !isRealDay(ymd))) {
    throw new BadRequestException(`Invalid date: ${value}`);
  }
  return d;
}

export function fmtShortDate(d: Date | null | undefined) {
  if (!d) return null;
  // Date-only values are stored at UTC midnight: read them in UTC or Chicago shows the day before.
  const dateOnly = d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0;
  return d
    .toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: dateOnly ? 'UTC' : FLEET_TZ,
    })
    .toUpperCase();
}

/** Whole yard (Texas) days from today to `d`'s day: 0 = due today, -1 = due yesterday. Date-only values keep their UTC day. */
export function daysUntil(d: Date | null | undefined, now = new Date()) {
  if (!d) return null;
  const day = (ymd: string) => Date.parse(`${ymd}T00:00:00Z`);
  return Math.round((day(yardYmd(d)) - day(yardTodayYmd(now))) / DAY_MS);
}

const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;

/** How far apart two yard days are: "12 days", "7 months", "4 years 5 months". The dashboard's dueWords counts the same way. */
function spanWords(from: string, to: string) {
  const [y1, m1, d1] = from.split('-').map(Number);
  const [y2, m2, d2] = to.split('-').map(Number);
  const months = (y2 - y1) * 12 + (m2 - m1) - (d2 < d1 ? 1 : 0);
  if (!months) return count(Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS), 'day');
  return [Math.floor(months / 12) && count(Math.floor(months / 12), 'year'), months % 12 && count(months % 12, 'month')].filter(Boolean).join(' ');
}

/** "Was due Jul 31, 2022, 4 years 5 months ago", "Due today", "Due Jan 5, 2027, in 7 days". `what` for another kind of date: "ETA". */
export function buildDueLabel(dueAt: Date | null | undefined, what = 'Due', now = new Date()) {
  const days = daysUntil(dueAt, now);
  if (!dueAt || days == null) return null;
  if (days === 0) return `${what} today`;
  const [due, today] = [yardYmd(dueAt), yardTodayYmd(now)];
  const date = new Date(`${due}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  if (days > 0) return `${what} ${date}, in ${spanWords(today, due)}`;
  return `${what === 'Due' ? 'Was due' : `${what} was`} ${date}, ${spanWords(due, today)} ago`;
}

export function labelOf(value: string) {
  return asciiSafe(value.replace(/_/g, ' ').toUpperCase());
}

export function dateRangeWhere(
  from?: string,
  to?: string,
): Prisma.DateTimeFilter | undefined {
  const gte = parseDate(from);
  const lte = parseDate(to);
  if (!gte && !lte) return undefined;
  return {
    ...(gte ? { gte } : {}),
    ...(lte ? { lte } : {}),
  };
}

export function cmpField(
  a: string | number | Date | null | undefined,
  b: string | number | Date | null | undefined,
  dir: 'asc' | 'desc',
) {
  const av = a instanceof Date ? a.getTime() : (a ?? '');
  const bv = b instanceof Date ? b.getTime() : (b ?? '');
  if (av < bv) return dir === 'asc' ? -1 : 1;
  if (av > bv) return dir === 'asc' ? 1 : -1;
  return 0;
}

export type FindingRow = { label: string; detail?: string; failed?: boolean };

export function findingsOf(value: Prisma.JsonValue | null): FindingRow[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((x) => x && typeof x === 'object')
    .map((x) => {
      const row = x as Record<string, unknown>;
      return {
        label: String(row.label ?? ''),
        detail: row.detail != null ? String(row.detail) : undefined,
        failed: Boolean(row.failed),
      };
    });
}

export function countFailedItems(value: Prisma.JsonValue | null) {
  return findingsOf(value).filter((f) => f.failed !== false).length;
}
