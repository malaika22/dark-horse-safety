/**
 * From when to when somebody is on a job, in yard wall-clock time ("2030-03-10T06:00", which compares as text).
 * An assignment has one day and two times; how many days the job runs is on the job.
 */
export type JobDates = { serviceDate?: Date | null; serviceEndDate?: Date | null; scheduledStart?: string | null; scheduledEnd?: string | null };
/** `from` and `to` are the days it covers, always known. A time nobody wrote down is null. */
export type Span = { from: string; to: string; start: string | null; end: string | null };

const DAY = 86_400_000;
const addDays = (day: string, n: number) => new Date(Date.parse(day) + n * DAY).toISOString().slice(0, 10);

/** "06:00" of "06:00", "6:00 AM" or "2030-03-10T06:00". */
export function clockTime(value: string | null | undefined) {
  const found = /(?:^|[T\s])(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?\s*([AP]M)?/i.exec(value?.trim() ?? '');
  if (!found) return null;
  const half = found[3]?.toUpperCase();
  const hour = half ? (Number(found[1]) % 12) + (half === 'PM' ? 12 : 0) : Number(found[1]);
  return hour < 24 && Number(found[2]) < 60 ? `${String(hour).padStart(2, '0')}:${found[2]}` : null;
}

const dayIn = (date: Date | null | undefined, text: string | null | undefined) => date?.toISOString().slice(0, 10) ?? /^\d{4}-\d{2}-\d{2}/.exec(text ?? '')?.[0] ?? null;

export function spanOf(row: { day: string; startTime?: string | null; endTime?: string | null; job: JobDates }): Span {
  const { day, job } = row;
  const first = dayIn(job.serviceDate, job.scheduledStart);
  const last = [dayIn(job.serviceEndDate, null), dayIn(null, job.scheduledEnd)].filter((one) => one !== null).sort().at(-1);
  const days = first && last && last > first ? Math.round((Date.parse(last) - Date.parse(first)) / DAY) : 0;
  // On one of the job's days it runs to the job's end. Moved to another day, the job keeps its length.
  let to = !days ? day : day >= first! && day <= last! ? last! : addDays(day, days);
  const start = clockTime(row.startTime);
  let end = clockTime(row.endTime);
  if (to === day && start && end) {
    // 22:00 to 06:00 ends the next morning. The same time twice says nothing.
    if (end < start) to = addDays(day, 1);
    else if (end === start) end = null;
  }
  return { from: day, to, start: start && `${day}T${start}`, end: end && `${to}T${end}` };
}

/** APART: no day in common. BESIDE: a day in common, the hours not. UNSURE: a day in common, and a time is missing. */
export function meet(a: Span, b: Span): 'OVERLAP' | 'UNSURE' | 'BESIDE' | 'APART' {
  if (a.from > b.to || b.from > a.to) return 'APART';
  if (!a.start || !a.end || !b.start || !b.end) return 'UNSURE';
  // Ending at 11:00 and starting at 11:00 is no overlap.
  return a.start < b.end && b.start < a.end ? 'OVERLAP' : 'BESIDE';
}

const dayWords = (day: string) => new Date(day).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

/** "6:00 AM" */
const ampm = (time: string) => `${Number(time.slice(0, 2)) % 12 || 12}${time.slice(2, 5)} ${time < '12' ? 'AM' : 'PM'}`;

/** "6:00 AM to 10:00 AM", with the days when it is not all on `day`; what is missing is said. */
export function hoursWords({ from, to, start, end }: Span, day: string) {
  const plain = from === day && to === day;
  const at = (moment: string | null, on: string) => [plain ? '' : dayWords(on), moment && ampm(moment.slice(11))].filter(Boolean).join(' ');
  if (start && end) return `${at(start, from)} to ${at(end, to)}`;
  const known = start ? `from ${at(start, from)}, no end time` : end ? `until ${at(end, to)}, no start time` : 'no hours set';
  return start || end || plain ? known : `${from === to ? dayWords(from) : `${dayWords(from)} to ${dayWords(to)}`}, ${known}`;
}
