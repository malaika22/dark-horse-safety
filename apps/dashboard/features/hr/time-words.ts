import { sentenceCase } from "@dark-horse-safety/ui";
import type { HrTimeEntry } from "@/lib/hr-api";

/** From the client's timesheets: read-only. */
export const isClientEntry = (entry: HrTimeEntry) => entry.clientRecord ?? entry.source === "IMPORTED";

const number = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
/** "8.33 h": as the timesheet gives them. */
export const hours = (n: number) => `${number(n)} h`;
/** "8.33 hours" */
export const hoursInWords = (n: number) => `${number(n)} ${n === 1 ? "hour" : "hours"}`;

/** Minutes after midnight of "07:00", "17:30" or "07:00 AM"; null for anything else. */
function minutesOf(time: string) {
  const match = /^(\d{1,2}):(\d{2})(?::\d{2})?\s*([AP]M)?$/i.exec(time.trim());
  if (!match) return null;
  const half = match[3]?.toUpperCase();
  const hour = half ? (Number(match[1]) % 12) + (half === "PM" ? 12 : 0) : Number(match[1]);
  return hour < 24 && Number(match[2]) < 60 ? hour * 60 + Number(match[2]) : null;
}

/** "7:00 AM", from the timesheet's "07:00" or the form's "07:00 AM"; any other text as it was typed. */
export function clockTime(time: string) {
  const minutes = minutesOf(time);
  if (minutes === null) return time.trim();
  const hour = Math.floor(minutes / 60);
  return `${hour % 12 || 12}:${String(minutes % 60).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
}

/** A clock-out earlier than the clock-in is the next day. */
export function endsNextDay(clockIn?: string | null, clockOut?: string | null) {
  const [from, to] = [clockIn, clockOut].map((time) => (time ? minutesOf(time) : null));
  return from != null && to != null && to < from;
}

/** "7:00 AM – 5:30 PM"; "" when neither was written down. */
export function clockRange(clockIn?: string | null, clockOut?: string | null) {
  if (clockIn && clockOut) return `${clockTime(clockIn)} – ${clockTime(clockOut)}${endsNextDay(clockIn, clockOut) ? " (next day)" : ""}`;
  if (clockIn) return `In ${clockTime(clockIn)}`;
  return clockOut ? `Out ${clockTime(clockOut)}` : "";
}

const CATEGORIES: Record<string, string> = { ON_JOB_TRAINING: "On-the-job training", NON_BILLABLE: "Non-billable" };
export const categoryWords = (category: string) => CATEGORIES[category] ?? sentenceCase(category.replace(/_/g, " "));

/** What the time was for when it names no job: "Vacation", "On-the-job training"; null for regular time, which should name one. */
export function insteadOfJob(entry: { category: string; nonBillableReason?: string | null }) {
  if (entry.nonBillableReason) return sentenceCase(entry.nonBillableReason.replace(/_/g, " "));
  return ["REGULAR", "OVERTIME"].includes(entry.category) ? null : categoryWords(entry.category);
}

/** Text in the work order field that at least looks like a number, not "Office" or ".". */
export const typedJob = (code?: string | null) => (code && /\d{4}/.test(code) ? code : null);

export const statusWords = (status: string) =>
  status === "MISSING_CO" ? "Missing clock-out" : status === "PENDING" ? "To approve" : sentenceCase(status.replace(/_/g, " "));

/** The client's own checks on a timesheet row. */
export const FLAG_WORDS: Record<string, string> = {
  repeated: "Repeated rows",
  week: "Date outside its pay week",
  number: "No work order number",
  several: "Several work order numbers",
  unknown: "Work order not on file",
};
