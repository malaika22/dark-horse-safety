import { formatYardDate } from "./yard-time";

/** What an event keeps: only the fields that changed. */
type Fields = Record<string, unknown> | null;

const said = (value: unknown) => (typeof value === "string" && value ? value : null);
const day = (value: unknown) => (said(value) ? formatYardDate(String(value)) : null);
/** "06:30" as "6:30 AM". */
const clock = (value: unknown) => {
  const [hour, minute] = (said(value) ?? "").split(":");
  return minute ? `${Number(hour) % 12 || 12}:${minute} ${Number(hour) < 12 ? "AM" : "PM"}` : null;
};
const days = (dates: Fields) => [...new Set([day(dates?.start), day(dates?.end)].filter(Boolean))].join(" to ");

/** "Job moved from Mar 5, 2027 to Mar 7, 2027, start time from 6:00 AM to 8:00 AM": the days and hours of a job that changed. */
export function movedWords(old: Fields, next: Fields) {
  const hours = (["start", "end"] as const).flatMap((which) => {
    const [from, to] = [clock(old?.[`${which}Time`]), clock(next?.[`${which}Time`])];
    return from === to ? [] : [`${which} time from ${from ?? "none"} to ${to ?? "none"}`];
  });
  const [from, to] = [days(old), days(next)];
  // Without its first day, only the last one changed.
  const moved = !to ? null : !from ? `Job planned for ${to}` : next?.start ? `Job moved from ${from} to ${to}` : `Last day of the job changed from ${from} to ${to}`;
  return [moved ?? "Hours of the job changed", ...hours].join(", ");
}

const FIELDS: Record<string, string> = {
  customer: "Customer", site: "Site", contact: "Contact", title: "Job title", jobType: "Job type", scope: "What is to be done",
  poRequired: "PO needed", poNumber: "PO number", poDate: "PO date", forms: "Required forms",
  // Of a recurring series.
  repeats: "Repeats", countedFrom: "Counted from", endsAfter: "Work orders in all", startTime: "Start time", endTime: "End time", jobDays: "Days for each work order", crew: "Who usually goes",
};

/** One line for each changed field: "Site: from PAD ONE to PAD TWO". */
export const editedWords = (old: Fields, next: Fields) =>
  Object.entries(FIELDS).flatMap(([key, label]) => {
    const words = ["poDate", "countedFrom"].includes(key) ? day : ["startTime", "endTime"].includes(key) ? clock : said;
    const show = (value: unknown) => words(value) ?? "none";
    return next && key in next ? [`${label}: from ${show(old?.[key])} to ${show(next[key])}`] : [];
  });

/** What was done to the time, the POs and the quote of a cancelled job. */
export const cancelledWords = (next: Fields) => [
  ...(next?.hours ? [`${String(next.hours)} h marked ${String(next.hoursMarked)}`] : []),
  ...(said(next?.posCancelled) ? [`Cancelled with it: PO ${String(next?.posCancelled)}`] : []),
  ...(said(next?.quoteOpen) ? [`Quote ${String(next?.quoteOpen)} can be used again`] : []),
];
