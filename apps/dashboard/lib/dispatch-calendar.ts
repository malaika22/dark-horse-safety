import { addDaysYmd, formatYardDate } from "./yard-time";

/** The Monday of the week holding a "YYYY-MM-DD" day. */
export function mondayOf(ymd: string) {
  const dow = new Date(`${ymd}T12:00:00Z`).getUTCDay();
  return addDaysYmd(ymd, -((dow + 6) % 7));
}

/** The Monday of the week the address asks for: a link may name any day of it. Anything else is this week. */
export const shownWeek = (asked: string, today: string) => mondayOf(/^\d{4}-\d{2}-\d{2}$/.test(asked) && !Number.isNaN(Date.parse(asked)) ? asked : today);

/** The date of the Assign Job dialog, and whether it was filled in from the chosen job. */
export type AssignDate = { date: string; fromJob: boolean };
export type JobDays = { serviceDate?: string | null; serviceEndDate?: string | null };

/** A job brings its own date when there is none yet, or only another job's. A typed date and the day that was clicked stay. */
export const dateForJob = (now: AssignDate, job: JobDays | null): AssignDate =>
  !now.date || now.fromJob ? { date: job?.serviceDate ?? "", fromJob: Boolean(job?.serviceDate) } : now;

/** One line when the chosen date is not one of the job's own days; null when it is, or when one of the two is missing. */
export function otherDayNote(date: string, job: JobDays | null) {
  if (!date || !job?.serviceDate) return null;
  const last = job.serviceEndDate ?? job.serviceDate;
  if (date >= job.serviceDate && date <= last) return null;
  return last === job.serviceDate
    ? `The job is planned for ${formatYardDate(job.serviceDate)}.`
    : `The job is planned from ${formatYardDate(job.serviceDate)} to ${formatYardDate(last)}.`;
}
