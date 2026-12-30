import type { CrmJobPacket, CrmWorkOrder } from "@/lib/crm-api";
import { addDaysYmd } from "./yard-time";

const DAY = 86_400_000;
const at = (day: string) => Date.parse(`${day}T00:00:00Z`);

/**
 * When a copy of a job starts and ends: the day after the job it is copied from, or today when that has passed (the
 * same people can't be on both at once), at the same hours. The client's jobs have no hours: 8:00 and no end.
 */
export function copiedTimes(job: Pick<CrmWorkOrder, "scheduledStart" | "scheduledEnd" | "serviceDate">, today: string) {
  const read = (text?: string | null) => /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(text ?? "");
  const start = read(job.scheduledStart);
  const end = read(job.scheduledEnd);
  const day = start?.[1] ?? job.serviceDate?.slice(0, 10);
  const next = day && day >= today ? addDaysYmd(day, 1) : today;
  const days = start && end ? Math.round((at(end[1]!) - at(start[1]!)) / DAY) : 0;
  // A job over several days: the copy starts after its last day.
  const first = day && days > 0 && addDaysYmd(day, days) >= today ? addDaysYmd(day, days + 1) : next;
  return { start: `${first}T${start?.[2] ?? "08:00"}`, end: end && days >= 0 ? `${addDaysYmd(first, days)}T${end[2]}` : "" };
}

const OFF_THE_JOB = ["REASSIGNED", "CANCELLED", "DECLINED"];
/** The people still on the job and the truck each had last. A name that matched no employee is left out. */
export const copiedCrew = (crew: CrmJobPacket["crew"]) =>
  crew.flatMap(({ id, dispatches }) => {
    const stays = dispatches.filter((one) => !OFF_THE_JOB.includes(one.status));
    if (!id || (dispatches.length && !stays.length)) return [];
    return [{ id, truck: stays.findLast((one) => one.truck)?.truck ?? "" }];
  });

/** The forms picked for the job, on the form's own list. The job keeps their names in capitals. */
export const copiedForms = (names: string[] | undefined, known: Array<{ id: string; label: string }>) => {
  const plain = (name: string) => name.trim().replace(/\s+/g, " ").toUpperCase();
  const picked = new Set((names ?? []).map(plain));
  return Object.fromEntries(known.filter((form) => picked.has(plain(form.label))).map((form) => [form.id, true]));
};

/** "HOT WORK; SITE SAFETY / STANBY" as the form's own types (the client writes STANDBY without its D). */
export const copiedJobTypes = (text: string | null | undefined, known: string[]) => {
  const types = (text ?? "").split(";").map((type) => type.trim().toUpperCase().replace("STANBY", "STANDBY"));
  return known.filter((type) => types.includes(type));
};
