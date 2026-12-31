import { personCase } from "@dark-horse-safety/ui";
import { clockTime } from "../features/hr/time-words";
import { addDaysYmd, formatYardDate, formatYardDateTime } from "./yard-time";

/** The Monday of the week holding a "YYYY-MM-DD" day. */
export function mondayOf(ymd: string) {
  const dow = new Date(`${ymd}T12:00:00Z`).getUTCDay();
  return addDaysYmd(ymd, -((dow + 6) % 7));
}

/** The Monday of the week the address asks for: a link may name any day of it. Anything else is null, and the API picks the week. */
export const askedWeek = (asked: string) => (/^\d{4}-\d{2}-\d{2}$/.test(asked) && !Number.isNaN(Date.parse(asked)) ? mondayOf(asked) : null);

/** Board and List. The old Table view and the old Tech Acceptance tab are the list now, and links to them still open it. */
export const shownView = (address: { view: string; tab: string }): "BOARD" | "LIST" | "MAP" =>
  address.view === "MAP" ? "MAP" : address.view === "LIST" || address.view === "TABLE" || address.tab === "ACCEPTANCE" ? "LIST" : "BOARD";

/** The state of a card in words (API operations/dispatch/board). */
const STATES: Record<string, string> = {
  NO_TECHNICIAN: "No technician",
  TO_DISPATCH: "Not posted yet",
  POSTED: "Waiting for an answer",
  NO_RESPONSE: "Not answered in time",
  DECLINED: "Declined",
  ACCEPTED: "Accepted",
  CONFLICT: "Saved with a conflict",
  COMPLETED: "Finished",
  CANCELLED: "Job cancelled",
  REASSIGNED: "Given to somebody else",
};
export const stateWords = (state: string) => STATES[state] ?? state;

/** "7:00 AM to 3:00 PM"; what is known when one of the two is missing, null when neither is there. */
export function cardHours({ startTime, endTime }: { startTime?: string | null; endTime?: string | null }) {
  if (startTime && endTime) return `${clockTime(startTime)} to ${clockTime(endTime)}`;
  return startTime ? `From ${clockTime(startTime)}` : endTime ? `Until ${clockTime(endTime)}` : null;
}

/** What is known about the answer besides the state itself, in one line; null when the state says it all. */
export function answerLine(card: { state: string; postedAt?: string | null; respondBy?: string | null; acceptedAt?: string | null; responseMinutes?: number | null; declineReason?: string | null; clientRecord?: boolean }) {
  // The client's records only say that somebody did the job, not when they answered.
  if (card.clientRecord) return null;
  if (card.state === "POSTED") return card.respondBy ? `Answer due by ${formatYardDateTime(card.respondBy)}` : null;
  if (card.state === "NO_RESPONSE") return card.respondBy ? `Was due by ${formatYardDateTime(card.respondBy)}` : "Not before the day of the job";
  if (card.state === "DECLINED") return card.declineReason ?? "No reason given";
  if (!card.acceptedAt) return null;
  const after = card.responseMinutes == null ? "" : `, after ${minutesWords(card.responseMinutes)}`;
  return `Accepted ${formatYardDateTime(card.acceptedAt)}${after}`;
}

const minutesWords = (minutes: number) => (minutes < 60 ? `${minutes} min` : [`${Math.floor(minutes / 60)} h`, minutes % 60 && `${minutes % 60} min`].filter(Boolean).join(" "));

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

/** A job's own date while one of its cards goes to another day (API operations/dispatch jobDates). */
export type DispatchJobDates = {
  start: string;
  end: string;
  /** Where the job goes when it moves along. */
  next: { start: string; end: string };
  /** The card leaves the job's days: somebody has to say whether the job goes too. */
  ask: boolean;
  /** Why the job keeps its date. */
  why: string | null;
  suggested: "JOB" | null;
  others: Array<{ name: string; date: string; next: string }>;
};
const daysText = (start: string, end: string) => (start === end ? formatYardDate(start) : `${formatYardDate(start)} to ${formatYardDate(end)}`);

/** The question of the Reschedule dialog in words, or null when there is nothing to ask. */
export function jobDateQuestion(job: DispatchJobDates | null | undefined) {
  if (!job?.ask) return null;
  const people = job.others.map((one) => `${one.name} (${formatYardDate(one.date)} to ${formatYardDate(one.next)})`);
  return {
    planned: `The job itself is planned for ${daysText(job.start, job.end)}. What moves?`,
    whole: `The job moves to ${daysText(job.next.start, job.next.end)} and keeps its hours.${people.length ? ` Also moved: ${people.join(", ")}.` : ""}`,
    alone: `The job stays on ${daysText(job.start, job.end)}.${people.length ? " So do the others on it." : ""}`,
  };
}

/** The hours of the Assign dialog: the chosen job's own, until somebody types others. */
export type AssignHours = { startTime: string; endTime: string; typed: boolean };
export const hoursForJob = (now: AssignHours, job: { startTime?: string | null; endTime?: string | null } | null): AssignHours =>
  now.typed ? now : { startTime: job?.startTime ?? "", endTime: job?.endTime ?? "", typed: false };

/** The notes of an assignment. The lines the app adds ("[CANCELLED · 2026-09-14 · R. SMITH] rig is late") in plain words. */
export const plainNotes = (notes: string) =>
  notes.replace(/^\[([A-Z]+)(?: (\d{4}-\d{2}-\d{2}))?(?: → (\d{4}-\d{2}-\d{2}))? · (\d{4}-\d{2}-\d{2}) · (.+?)\] /gm, (_line, tag: string, from: string | undefined, to: string | undefined, on: string, who: string) => {
    const what = tag === "RESCHEDULED" && from && to ? `Moved from ${formatYardDate(from)} to ${formatYardDate(to)}` : tag.charAt(0) + tag.slice(1).toLowerCase();
    return `${what} by ${personCase(who)} on ${formatYardDate(on)}: `;
  });
