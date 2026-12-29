import { addMonths, monthsBetween, periodInfo, resolvePeriod, type Period, type PeriodCalendar, type PeriodQuery } from '../../common/utils/period.util';
import {
  customerFigures,
  hasWork,
  jobSpans,
  QUIET_DAYS,
  quietCustomers,
  type Book,
  type Figures,
  type Range,
} from '../common/customer-book';
import type { Receivable } from '../customers/receivables';

/** A rep is a user id or, with no login, a name in capitals: the same value the lists take in ?rep=. */
export const repKey = (id: string | null, name: string | null) => id ?? (name?.trim().toUpperCase() || NO_REP);
export const NO_REP = 'unassigned';

export type SummaryCustomer = { id: string; name: string; archived: boolean; rep: string };
export type FollowUpQuote = { id: string; quoteNumber: string; amount: number; day: string; customerId: string; rep: string };
export type QuoteTotals = { rep: string; quotes: number; quoted: number; before: number; quotedBefore: number };
export type ActivityTotals = { rep: string; activities: number; calls: number; visits: number };

export type SummaryInput = {
  book: Book;
  period: Period;
  /** Null: all reps. */
  rep: string | null;
  customers: SummaryCustomer[];
  balances: Map<string, Receivable>;
  followUps: FollowUpQuote[];
  /** Quotes and activities per rep in the period; reps with none in it are zeros. */
  quotes: QuoteTotals[];
  activities: ActivityTotals[];
  names: Map<string, string>;
};

/** Rows of each short list; "View all" opens the rest. */
const SHORT = 5;
const TOP = 10;
/** Longer than this, the chart shows years. */
const MONTH_BARS = 24;

const totalOf = (figures: Iterable<Figures>) => {
  let jobs = 0;
  let billed: number | null = null;
  for (const f of figures) {
    jobs += f.jobs;
    if (f.billed !== null) billed = (billed ?? 0) + f.billed;
  }
  return { jobs, billed };
};
const sum = <T>(rows: T[], value: (row: T) => number) => rows.reduce((total, row) => total + value(row), 0);

/** About 12 months with the period in them; a longer period shows all its months, a very long one its years. */
export function chartRanges(period: Period, calendar: PeriodCalendar): { unit: 'month' | 'year'; bars: (Range & { id: string })[] } {
  const { anchor, months } = calendar;
  const first = months[0]?.id;
  if (!first) return { unit: 'month', bars: [] };
  const recent = addMonths(anchor, -11).slice(0, 7);
  // Work planned after the last day with data still gets its bar when the period reaches it.
  const newest = months.filter((m) => m.id <= period.to.slice(0, 7)).at(-1)?.id ?? first;
  const reach = newest > anchor.slice(0, 7) ? newest : anchor.slice(0, 7);
  const end = period.from.slice(0, 7) >= recent || period.to > anchor ? reach : period.to.slice(0, 7);
  const year = addMonths(`${end}-01`, -11).slice(0, 7);
  const from = [period.from.slice(0, 7), year].sort()[0];
  const ids = monthsBetween(`${from < first ? first : from}-01`, `${end}-31`);
  if (ids.length <= MONTH_BARS) return { unit: 'month', bars: ids.map((id) => ({ id, from: `${id}-01`, to: `${id}-31` })) };
  const years = [...new Set(ids.map((id) => id.slice(0, 4)))];
  return { unit: 'year', bars: years.map((id) => ({ id, from: `${id}-01-01`, to: `${id}-12-31` })) };
}

/** The whole CRM dashboard, worked out from rows that are already loaded. */
export function buildSummary(input: SummaryInput) {
  const { book, period, rep, balances, names } = input;
  const info = periodInfo(period, book.calendar);
  const mine = <T extends { rep: string }>(rows: T[]) => (rep ? rows.filter((r) => r.rep === rep) : rows);
  const customers = new Map(input.customers.map((c) => [c.id, c]));
  const isMine = (id: string) => !rep || customers.get(id)?.rep === rep;
  const inScope = { ...book, jobs: book.jobs.filter((r) => isMine(r.customerId)), billed: book.billed.filter((r) => isMine(r.customerId)) };

  const figures = customerFigures(inScope, period);
  const before = info.previous ? customerFigures(inScope, info.previous) : null;
  const spans = jobSpans(inScope);
  const now = totalOf(figures.values());
  const earlier = before ? totalOf(before.values()) : null;
  const count = (work: 'jobs' | 'new' | 'returning' | 'billed', of = figures, range: Range = period) =>
    [...of].filter(([id, f]) => hasWork(work, range, f, spans.get(id))).length;
  const customersBefore = before && info.previous ? count('jobs', before, info.previous) : 0;

  const owing = [...balances].filter(([id]) => isMine(id) && customers.has(id));
  const owed = owing.filter(([, b]) => b.balance > 0);
  const overdue = owing
    .filter(([, b]) => b.overdue > 0)
    .sort(([, a], [, b]) => b.overdue - a.overdue || b.daysOverdue - a.daysOverdue);

  const quoteTotals = mine(input.quotes);
  const quotes = sum(quoteTotals, (q) => q.quotes);
  const quotesBefore = sum(quoteTotals, (q) => q.before);

  const chart = chartRanges(period, book.calendar);
  const quiet = [...quietCustomers(inScope)]
    .filter(([id]) => customers.get(id) && !customers.get(id)!.archived)
    .sort(([, a], [, b]) => (b.billed ?? 0) - (a.billed ?? 0) || b.jobs - a.jobs);
  const followUps = mine(input.followUps);
  const name = (id: string) => customers.get(id)?.name ?? 'Customer';

  const top = [...figures].sort(([, a], [, b]) => (b.billed ?? -1) - (a.billed ?? -1) || b.jobs - a.jobs);

  const reps = new Map<string, { quotes: number; quoted: number; activities: number; calls: number; visits: number; billed: number | null }>();
  const row = (key: string) => {
    let r = reps.get(key);
    if (!r) reps.set(key, (r = { quotes: 0, quoted: 0, activities: 0, calls: 0, visits: 0, billed: null }));
    return r;
  };
  for (const q of input.quotes) Object.assign(row(q.rep), { quotes: q.quotes, quoted: q.quoted });
  for (const { rep: key, activities, calls, visits } of input.activities) Object.assign(row(key), { activities, calls, visits });
  for (const [id, f] of customerFigures(book, period)) {
    if (f.billed === null) continue;
    const r = row(customers.get(id)?.rep ?? NO_REP);
    r.billed = (r.billed ?? 0) + f.billed;
  }
  const repName = (key: string) => (key === NO_REP ? 'No rep' : (names.get(key) ?? key));
  const options = new Set([...reps.keys(), ...input.customers.map((c) => c.rep)]);

  return {
    period: info,
    rep: rep ? { id: rep, name: repName(rep), known: options.has(rep) } : null,
    reps: [...options].map((id) => ({ id, name: repName(id) })).sort((a, b) => Number(a.id === NO_REP) - Number(b.id === NO_REP) || a.name.localeCompare(b.name)),
    tiles: {
      billed: { ...now, before: earlier?.billed ?? null, customers: count('billed') },
      customers: {
        total: count('jobs'),
        new: count('new'),
        returning: count('returning'),
        // Everyone is new when the period starts with the first records.
        newKnown: Boolean(book.calendar.firstDay && period.from > book.calendar.firstDay),
        before: customersBefore || null,
      },
      quoted: { quotes, amount: sum(quoteTotals, (q) => q.quoted), before: quotesBefore ? sum(quoteTotals, (q) => q.quotedBefore) : null },
      // Null: no balance is on file for these customers, which is not the same as nothing owed.
      owed: owing.length ? { amount: sum(owed, ([, b]) => b.balance), customers: owed.length } : null,
      overdue: owing.length
        ? { amount: sum(overdue, ([, b]) => b.overdue), customers: overdue.length, oldestDays: Math.max(0, ...overdue.map(([, b]) => b.daysOverdue)) }
        : null,
    },
    chart: {
      unit: chart.unit,
      bars: chart.bars.map((bar) => ({
        id: bar.id,
        inPeriod: bar.from <= period.to && bar.to >= period.from,
        ...totalOf(customerFigures(inScope, bar).values()),
      })),
    },
    attention: {
      quiet: {
        days: QUIET_DAYS,
        customers: quiet.length,
        billed: sum(quiet, ([, f]) => f.billed ?? 0),
        rows: quiet.slice(0, SHORT).map(([id, f]) => ({ id, name: name(id), billed: f.billed, jobs: f.jobs, lastJob: spans.get(id)!.last })),
      },
      overdue: {
        customers: overdue.length,
        amount: sum(overdue, ([, b]) => b.overdue),
        rows: overdue.slice(0, SHORT).map(([id, b]) => ({ id, name: name(id), overdue: b.overdue, days: b.daysOverdue })),
      },
      quotes: {
        total: followUps.length,
        amount: sum(followUps, (q) => q.amount),
        rows: followUps.slice(0, SHORT).map((q) => ({ id: q.id, number: q.quoteNumber, amount: q.amount, day: q.day, customer: name(q.customerId) })),
      },
    },
    top: top.slice(0, TOP).map(([id, f]) => ({
      id,
      name: name(id),
      ...f,
      before: before?.get(id)?.billed ?? null,
      isNew: hasWork('new', period, f, spans.get(id)),
      lastJob: spans.get(id)?.last ?? null,
      balance: balances.get(id)?.balance ?? null,
      overdue: balances.get(id)?.overdue ?? null,
    })),
    byRep: [...reps]
      .filter(([, r]) => r.quotes || r.activities || r.billed !== null)
      .map(([id, r]) => ({ id, name: repName(id), ...r }))
      .sort((a, b) => (b.billed ?? 0) - (a.billed ?? 0) || b.quoted - a.quoted || b.activities - a.activities),
  };
}

export type SummaryQuery = PeriodQuery & { rep?: string };
export const summaryPeriod = (query: SummaryQuery, book: Book) => resolvePeriod(query, book.calendar);
