import { addDaysYmd } from "../../lib/yard-time";

// What the List and the Calendar of Sales share. Calendar days are yard (Texas) days, "YYYY-MM-DD"; noon UTC stands for a day in Date math.
export type CalView = "day" | "week" | "month";

const noonUtc = (ymd: string) => new Date(`${ymd}T12:00:00Z`);
const startOfMonth = (ymd: string) => `${ymd.slice(0, 8)}01`;

function startOfWeek(ymd: string) {
  const day = noonUtc(ymd).getUTCDay();
  return addDaysYmd(ymd, day === 0 ? -6 : 1 - day);
}

function daysInMonth(ymd: string) {
  const d = noonUtc(ymd);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
}

/** The view named in the address; a week when it names none. */
export const viewOf = (view: string): CalView => (view === "day" || view === "month" ? view : "week");

/** The days on the screen. A week runs Monday to Sunday: reps also work weekends. */
export function calendarDays(view: CalView, date: string) {
  const [start, length] = view === "day" ? [date, 1] : view === "week" ? [startOfWeek(date), 7] : [startOfMonth(date), daysInMonth(date)];
  return Array.from({ length }, (_, i) => addDaysYmd(start, i));
}

/** The date one view further on, or back. */
export function shiftDate(view: CalView, date: string, dir: -1 | 1) {
  if (view !== "month") return addDaysYmd(date, view === "day" ? dir : dir * 7);
  const d = noonUtc(startOfMonth(date));
  d.setUTCMonth(d.getUTCMonth() + dir);
  return d.toISOString().slice(0, 10);
}

/** The day the calendar opens on, coming from a list that ends on `listEnds`: its latest day, never one still to come. */
export const calendarStart = (picked: string, listEnds: string, today: string) => picked || (listEnds < today ? listEnds : today);

/** The filters that a task has too. With any other one on, no task can fit. */
const TASK_FILTERS = ["q", "customerId", "repId"];
export const tasksFit = (filters: Record<string, string>) => Object.keys(filters).every((key) => TASK_FILTERS.includes(key));

/** The reps of ?rep=A,B in capitals: a name in another case is the same rep. */
export const repsIn = (value = "") => value.split(",").flatMap((rep) => rep.trim().toUpperCase() || []);

/** Turns one rep on or off; "" is every rep. */
export function toggleRep(value: string, rep: string) {
  const reps = value.split(",").filter((one) => one.trim());
  const left = reps.filter((one) => one.trim().toUpperCase() !== rep.toUpperCase());
  return (left.length < reps.length ? left : [...reps, rep]).join(",");
}
