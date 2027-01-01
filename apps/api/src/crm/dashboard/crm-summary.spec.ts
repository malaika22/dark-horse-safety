import { bookCalendar, type Book } from '../common/customer-book';
import type { Receivable } from '../customers/receivables';
import { billedByYear } from '../common/job-billing';
import { figureTotals, figuresFilter, sortByFigure } from '../customers/figures-filter';
import { quotesToFollowUp } from '../quotes/quote-follow-up';
import { buildSummary, chartRanges, summaryPeriod, type SummaryInput } from './crm-summary';

const TODAY = '2026-12-29';
const month = (n: number) => `2026-${String(n).padStart(2, '0')}`;

// Invented. "big" works all year; "gone" stopped in May; "fresh" started in August; "old" has nothing in 2026.
const jobs = [
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap((m) => [
    { customerId: 'big', day: `${month(m)}-10`, jobs: 3 },
    { customerId: 'big', day: `${month(m)}-12`, jobs: 4 },
  ]),
  ...[2, 3, 4, 5].map((m) => ({ customerId: 'gone', day: `${month(m)}-05`, jobs: 1 })),
  { customerId: 'fresh', day: '2026-08-20', jobs: 2 },
  { customerId: 'big', day: '2025-06-10', jobs: 1 },
  { customerId: 'old', day: '2025-05-01', jobs: 1 },
];
const billed = [
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((m) => ({ customerId: 'big', day: `${month(m)}-10`, billed: 1000.5 })),
  ...[2, 3, 4, 5].map((m) => ({ customerId: 'gone', day: `${month(m)}-05`, billed: 300 })),
  { customerId: 'big', day: '2025-06-10', billed: 5000 },
];
const book: Book = { jobs, billed, calendar: bookCalendar(jobs, TODAY) };
const owes = (balance: number, overdue: number): Receivable => ({
  balance, overdue, daysOverdue: overdue ? 40 : 0, terms: null, creditLimit: null, creditHold: false, unbilledOrders: 0, firstSale: null,
});
const balances = new Map([['big', owes(900, 250)], ['gone', owes(-50, 0)]]);

const summary = (query: object, extra: Partial<SummaryInput> = {}) =>
  buildSummary({
    book,
    period: summaryPeriod(query, book),
    rep: null,
    customers: [
      { id: 'big', name: 'QA BIG', archived: false, rep: 'QA REP ONE' },
      { id: 'gone', name: 'QA GONE', archived: false, rep: 'QA REP TWO' },
      { id: 'fresh', name: 'QA FRESH', archived: false, rep: 'QA REP TWO' },
      { id: 'old', name: 'QA OLD', archived: false, rep: 'QA REP TWO' },
      { id: 'junk', name: 'QA JUNK', archived: false, rep: 'QA REP TWO' },
    ],
    balances,
    followUps: [],
    quotes: [{ rep: 'QA REP ONE', quotes: 2, quoted: 700, before: 0, quotedBefore: 0 }],
    quotedMonths: [{ rep: 'QA REP ONE', month: '2026-03', quoted: 500 }, { rep: 'QA REP ONE', month: '2026-08', quoted: 200 }, { rep: 'QA REP TWO', month: '2024-01', quoted: 9 }],
    activities: [{ rep: 'QA REP TWO', activities: 0, calls: 0, visits: 0 }],
    names: new Map(),
    ...extra,
  });

/** The rows the database would give, for the code that loads them itself. */
const db = {
  $queryRaw: jest.fn((query: { sql: string }) => Promise.resolve(query.sql.includes('count(*)::int AS jobs') ? jobs : billed)),
  handoffRecord: {
    findMany: () => Promise.resolve([{ payload: { netsuite_id: '77', balance: 900, overdue_balance: 250, days_overdue: 40 } }]),
  },
  customer: { findMany: () => Promise.resolve([{ id: 'big', code: '77', netsuiteId: '77' }]) },
};

describe('CRM dashboard', () => {
  const { period, tiles, chart, attention, top, byRep } = summary({});

  it('tiles, chart, table, reps and the customer list agree', async () => {
    expect(period).toMatchObject({ id: '12m', from: '2025-10-01', to: '2026-09-12' });
    expect(tiles.billed.billed).toBeCloseTo(9 * 1000.5 + 1200);
    const total = (rows: { billed: number | null }[]) => rows.reduce((n, r) => n + (r.billed ?? 0), 0);
    expect(total(chart.bars)).toBeCloseTo(tiles.billed.billed!);
    expect(total(top)).toBeCloseTo(tiles.billed.billed!);
    expect(total(byRep)).toBeCloseTo(tiles.billed.billed!);
    expect(chart.bars.reduce((n, b) => n + b.jobs, 0)).toBe(tiles.billed.jobs);

    const list = (await figuresFilter(db as never, { work: 'billed', from: period.from, to: period.to }))!;
    expect(figureTotals([...list.keys()], list)).toMatchObject({ billed: tiles.billed.billed, jobs: tiles.billed.jobs - 2, owed: 900, overdue: 250 });
    expect(sortByFigure([...list.keys()], list, 'billed', true)).toEqual(top.filter((t) => t.billed !== null).map((t) => t.id));
  });

  it('shows what was quoted per month, and only the chosen rep\'s', () => {
    expect(chart.bars.filter((b) => b.quoted).map((b) => [b.id, b.quoted])).toEqual([['2026-03', 500], ['2026-08', 200]]);
    expect(summary({}, { rep: 'QA REP TWO' }).chart.bars.every((b) => b.quoted === 0)).toBe(true);
  });

  it('counts new and returning customers, and leaves out customers with no work', () => {
    // "big" worked before the period; the other two had their first job in it.
    expect(tiles.customers).toMatchObject({ total: 3, new: 2, returning: 1 });
    expect(top.map((t) => [t.id, t.isNew])).toEqual([['big', false], ['gone', true], ['fresh', true]]);
  });

  it('never turns unknown money into $0', () => {
    const fresh = top.find((t) => t.id === 'fresh')!;
    expect(fresh).toMatchObject({ jobs: 2, billed: null, before: null, balance: null });
    expect(summary({}, { balances: new Map() }).tiles).toMatchObject({ owed: null, overdue: null });
    // A credit is not a balance owed, and does not lower what others owe.
    expect(tiles.owed).toEqual({ amount: 900, customers: 1 });
  });

  it('compares with the period before, when the records reach back that far', () => {
    expect(period.previous).toBeNull();
    const nine = summary({ period: '2026-08' });
    expect(nine.period.previous).toEqual({ from: '2026-07-01', to: '2026-07-31' });
    expect(nine.tiles.billed.before).toBeCloseTo(1000.5);
  });

  it('lists customers gone quiet, whatever the period', () => {
    for (const q of [{}, { period: '2025' }])
      expect(summary(q).attention.quiet).toMatchObject({ customers: 1, billed: 1200, rows: [{ id: 'gone', lastJob: '2026-05-05' }] });
    expect(attention.overdue).toMatchObject({ customers: 1, amount: 250 });
  });

  it('a rep narrows everything but the rep table', () => {
    const two = summary({}, { rep: 'QA REP TWO' });
    expect(two.tiles.billed).toMatchObject({ billed: 1200, jobs: 6 });
    expect(two.tiles.quoted.quotes).toBe(0);
    expect(two.byRep).toEqual(byRep);
    expect(two.rep).toEqual({ id: 'QA REP TWO', name: 'QA REP TWO', known: true });
    expect(summary({}, { rep: 'QA NOBODY' }).rep?.known).toBe(false);
  });

  it('leaves reps with nothing in the period out of the table', () => {
    expect(summary({ period: '2025-Q2' }, { quotes: [] }).byRep.map((r) => r.id)).toEqual(['QA REP ONE']);
  });

  it('an empty period is empty, not zero dollars', () => {
    const empty = summary({ period: '2024' }, { quotes: [] });
    expect(empty.tiles.billed).toMatchObject({ billed: null, jobs: 0, before: null });
    expect(empty.top).toEqual([]);
    expect(empty.byRep).toEqual([]);
  });
});

describe('chart months', () => {
  const calendar = bookCalendar(
    Array.from({ length: 80 }, (_, i) => ({ customerId: 'x', day: `${2020 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}-15`, jobs: 9 })),
    TODAY,
  );
  const ids = (q: object) => {
    const { unit, bars } = chartRanges(summaryPeriod(q, { calendar } as Book), calendar);
    return [unit, bars[0].id, bars.at(-1)!.id, bars.length];
  };
  it('show about a year around the period, and years for a long one', () => {
    expect(ids({ period: '30d' })).toEqual(['month', '2025-09', '2026-08', 12]);
    expect(ids({ period: '2023-07' })).toEqual(['month', '2022-08', '2023-07', 12]);
    expect(ids({ from: '2024-11-01', to: '2026-08-15' })).toEqual(['month', '2024-11', '2026-08', 22]);
    expect(ids({ from: '2020-01-01', to: '2026-08-15' })).toEqual(['year', '2020', '2026', 7]);
  });
});

describe('quotes to follow up', () => {
  it('leaves out a quote whose customer worked on or after its day', async () => {
    const quote = (id: string, customerId: string, at: string) => ({
      id, customerId, quoteNumber: id, amount: 10, createdAt: new Date(at), ownerId: null, ownerName: null,
    });
    const rows = [
      quote('later work', 'big', '2026-07-01T12:00:00Z'),
      quote('no work since', 'gone', '2026-07-01T12:00:00Z'),
      quote('same day', 'gone', '2026-05-05T12:00:00Z'),
      quote('never worked', 'junk', '2026-07-01T12:00:00Z'),
    ];
    const found = await quotesToFollowUp({ quote: { findMany: () => Promise.resolve(rows) } } as never, book);
    expect(found.map((q) => q.id)).toEqual(['no work since', 'never worked']);
  });
});

describe('customer page', () => {
  it('sums billed with the same rules as the dashboard', async () => {
    const texts: string[] = [];
    const spy = { $queryRaw: (query: { sql: string }) => (texts.push(query.sql), Promise.resolve([])) };
    await billedByYear(spy as never, 'big');
    await figuresFilter({ ...db, ...spy } as never, { work: 'billed' });
    // The ticket rules both queries are built from, up to their own filter.
    const rules = (sql: string) => sql.slice(sql.indexOf('SELECT t.id'), sql.indexOf('AND ', sql.indexOf('"isTest", false) = false')));
    const [page, dashboard] = [texts[0], texts.find((t) => t.includes('AS billed') && t !== texts[0])!];
    expect(rules(page).length).toBeGreaterThan(400);
    expect(rules(dashboard)).toBe(rules(page));
  });
});
