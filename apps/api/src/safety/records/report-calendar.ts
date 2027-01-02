import { addDays, weekStart } from './safety-input';

export type CycleDays = { start: string; end: string };
const MONTHS_OF: Record<string, number> = { MONTHLY: 1, QUARTERLY: 3, ANNUAL: 12 };

/** The 1st of the month `by` months from the one of `day`. */
const monthStart = (day: string, by: number) => {
  const at = Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1 + by;
  return `${Math.floor(at / 12)}-${String((at % 12) + 1).padStart(2, '0')}-01`;
};
/** Every other Monday, always the same ones. */
const evenWeek = (monday: string) => Math.round(Date.parse(`${monday}T00:00:00Z`) / 604_800_000 - 4 / 7) % 2 === 0;

/** The first day after `after` a report goes out, or null when its cadence has no date. */
export function nextRunDay(cadence: string, after: string, cycles: CycleDays[] = []): string | null {
  if (cadence === 'DAILY') return addDays(after, 1);
  const monday = addDays(weekStart(after), 7);
  if (cadence === 'WEEKLY') return monday;
  if (cadence === 'BI-WEEKLY') return evenWeek(monday) ? monday : addDays(monday, 7);
  const months = MONTHS_OF[cadence];
  if (months) {
    const month = Number(after.slice(5, 7)) - 1;
    return monthStart(after, months - (month % months));
  }
  if (cadence === 'PER PAY CYCLE') return cycles.map((cycle) => addDays(cycle.end, 1)).filter((day) => day > after).sort()[0] ?? null;
  return null;
}

/** The days a report that goes out on `day` covers: the period that just ended. */
export function reportDays(cadence: string, day: string, cycles: CycleDays[] = []): { from: string; to: string } {
  const to = addDays(day, -1);
  if (cadence === 'PER PAY CYCLE') return { from: cycles.find((cycle) => cycle.end === to)?.start ?? addDays(day, -14), to };
  const months = MONTHS_OF[cadence];
  if (months) return { from: monthStart(day, -months), to };
  return { from: addDays(day, cadence === 'DAILY' ? -1 : cadence === 'WEEKLY' ? -7 : -14), to };
}
