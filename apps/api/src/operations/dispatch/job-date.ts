import { yardInstant, YARD_TZ, yardYmd } from '../../common/utils/yard-time.util';
import type { JobDates } from './job-hours';

const DAY = 86_400_000;
export const addDaysYmd = (ymd: string, days: number) => new Date(Date.parse(`${ymd}T00:00:00.000Z`) + days * DAY).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / DAY);

const dayOfText = (text: string | null | undefined) => /^\d{4}-\d{2}-\d{2}/.exec(text ?? '')?.[0] ?? null;

/** The yard days the job runs from and to; null when nobody gave it a date. */
export function jobDays(job: JobDates): { start: string; end: string } | null {
  const start = (job.serviceDate && yardYmd(job.serviceDate)) ?? dayOfText(job.scheduledStart);
  if (!start) return null;
  const ends = [job.serviceEndDate && yardYmd(job.serviceEndDate), dayOfText(job.scheduledEnd)].filter((day): day is string => Boolean(day));
  return { start, end: [start, ...ends].sort().at(-1)! };
}

/** A stored date moved by whole yard days. One with a time keeps it on the yard's clock, also across a clock change. */
function shiftDate(date: Date | null | undefined, days: number) {
  if (!date) return null;
  const day = addDaysYmd(yardYmd(date), days);
  if (date.toISOString().endsWith('T00:00:00.000Z')) return new Date(`${day}T00:00:00.000Z`);
  const [hour, minute] = date.toLocaleTimeString('en-GB', { timeZone: YARD_TZ, hour: '2-digit', minute: '2-digit' }).split(':').map(Number);
  return new Date(yardInstant(day, hour * 60 + minute).getTime() + (date.getTime() % 60_000));
}

/** "2027-03-13T06:00" is the yard's clock written down: only its day moves. A time without a day stays. */
function shiftText(text: string | null | undefined, days: number) {
  const day = dayOfText(text);
  return day ? `${addDaysYmd(day, days)}${text!.slice(10)}` : (text ?? null);
}

/** Every date and time kept on a job. */
export type JobTimes = { serviceDate: Date | null; serviceEndDate: Date | null; scheduledStart: string | null; scheduledEnd: string | null };

/** All of a job's dates, moved by the same number of days. */
export const shiftJob = (job: JobDates, days: number): JobTimes => ({
  serviceDate: shiftDate(job.serviceDate, days),
  serviceEndDate: shiftDate(job.serviceEndDate, days),
  scheduledStart: shiftText(job.scheduledStart, days),
  scheduledEnd: shiftText(job.scheduledEnd, days),
});

/**
 * By how many days the job moves when one of its cards goes `from` one day `to` another. A card that was not on one of
 * the job's days brings the job to its own new day, so the two agree again.
 */
export function daysToMove(job: { start: string; end: string }, from: string, to: string) {
  return from >= job.start && from <= job.end ? daysBetween(from, to) : daysBetween(job.start, to);
}
