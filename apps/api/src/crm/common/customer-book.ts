import { Prisma } from '@prisma/client';
import {
  addDays,
  addMonths,
  periodCalendar,
  type PeriodCalendar,
} from '../../common/utils/period.util';
import { yardTodayYmd } from '../../common/utils/yard-time.util';
import { billedByDay, yardDaySql, type BilledDay } from './job-billing';

/*
 * Jobs and billed money per customer and day. The CRM dashboard's tiles, chart and lists, and the customer list's
 * period columns, are all summed from these rows, so they cannot disagree. Jobs are the real work orders of the Jobs
 * tab; billed is what billedByYear gives the customer page.
 */
export type JobDay = { customerId: string; day: string; jobs: number };
export type Range = { from: string; to: string };
export type Book = {
  jobs: JobDay[];
  billed: BilledDay[];
  calendar: PeriodCalendar;
};

type Db = { $queryRaw<T>(query: Prisma.Sql): Promise<T> };

export async function loadBook(db: Db, today = yardTodayYmd()): Promise<Book> {
  const [jobs, billed] = await Promise.all([
    db.$queryRaw<JobDay[]>(Prisma.sql`
      SELECT "customerId", ${yardDaySql(Prisma.sql`"serviceDate"`)} AS day, count(*)::int AS jobs FROM "WorkOrder"
      WHERE "archivedAt" IS NULL AND NOT "isTest" AND ("recordKind" IS NULL OR "recordKind" = 'work_order')
        AND "serviceDate" IS NOT NULL AND "customerId" IS NOT NULL
      GROUP BY 1, 2`),
    billedByDay(db),
  ]);
  return { jobs, billed, calendar: bookCalendar(jobs, today) };
}

export function bookCalendar(jobs: JobDay[], today: string) {
  const days = new Map<string, number>();
  for (const row of jobs) days.set(row.day, (days.get(row.day) ?? 0) + row.jobs);
  return periodCalendar([...days].map(([day, n]) => ({ day, n })), today);
}

export type Figures = {
  jobs: number;
  /** Null: nothing is billed yet, which is not the same as $0. */
  billed: number | null;
};

const within = ({ from, to }: Range, day: string) => day >= from && day <= to;

/** Jobs and billed per customer inside the range; customers with neither are not in the map. */
export function customerFigures(book: Pick<Book, 'jobs' | 'billed'>, range: Range) {
  const figures = new Map<string, Figures>();
  const of = (id: string) => {
    let row = figures.get(id);
    if (!row) figures.set(id, (row = { jobs: 0, billed: null }));
    return row;
  };
  for (const r of book.jobs) if (within(range, r.day)) of(r.customerId).jobs += r.jobs;
  for (const r of book.billed)
    if (within(range, r.day)) {
      const row = of(r.customerId);
      row.billed = (row.billed ?? 0) + r.billed;
    }
  return figures;
}

export type JobSpan = {
  first: string;
  /** The newest job up to today, as on the customer page; null when all of them are still to come. */
  last: string | null;
  newest: string;
};

export function jobSpans({ jobs, calendar }: Pick<Book, 'jobs' | 'calendar'>) {
  const spans = new Map<string, JobSpan>();
  for (const { customerId, day } of jobs) {
    const span = spans.get(customerId) ?? { first: day, last: null, newest: day };
    if (day < span.first) span.first = day;
    if (day > span.newest) span.newest = day;
    if (day <= calendar.today && day > (span.last ?? '')) span.last = day;
    spans.set(customerId, span);
  }
  return spans;
}

export const WORK_FILTERS = ['jobs', 'new', 'returning', 'billed'] as const;
export type WorkFilter = (typeof WORK_FILTERS)[number];

/** "New": the customer's first job ever is inside the range. "Returning": it worked with us before that. */
export function hasWork(filter: WorkFilter, range: Range, figures?: Figures, span?: JobSpan) {
  if (!figures) return false;
  if (filter === 'billed') return figures.billed !== null;
  if (!figures.jobs || !span) return false;
  if (filter === 'jobs') return true;
  return filter === 'new' ? span.first >= range.from : span.first < range.from;
}

/** Quiet: no job in this many days before the latest day with work... */
export const QUIET_DAYS = 60;
/** ...after jobs in at least this many different months of the 12 months before. */
export const REGULAR_MONTHS = 3;

/** Customers with regular work before and none lately (nor any planned), with what they were billed in those 12 months. */
export function quietCustomers(book: Book) {
  const quiet = new Map<string, Figures>();
  const end = book.calendar.latestDay;
  if (!end) return quiet;
  const cut = addDays(end, -QUIET_DAYS);
  const before = { from: addDays(addMonths(cut, -12), 1), to: cut };
  const months = new Map<string, Set<string>>();
  for (const { customerId, day } of book.jobs)
    if (within(before, day)) {
      const set = months.get(customerId) ?? new Set();
      months.set(customerId, set.add(day.slice(0, 7)));
    }
  const spans = jobSpans(book);
  const figures = customerFigures(book, before);
  for (const [id, set] of months)
    if (set.size >= REGULAR_MONTHS && spans.get(id)!.newest <= cut) quiet.set(id, figures.get(id)!);
  return quiet;
}
