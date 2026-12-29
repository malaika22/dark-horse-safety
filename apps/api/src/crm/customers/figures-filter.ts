import {
  customerFigures,
  hasWork,
  jobSpans,
  loadBook,
  quietCustomers,
} from '../common/customer-book';
import type { CustomerListQueryDto } from './dto/customer.dto';
import { allReceivables } from './receivables';

/** What the customer list shows next to each name while one of the money or work filters is on. */
export type ListFigures = {
  jobs: number | null;
  billed: number | null;
  lastJob: string | null;
  /** Null: the client's customer list holds no balance for this customer. */
  balance: number | null;
  overdue: number | null;
  daysOverdue: number | null;
};

const SORTS = ['jobs', 'billed', 'lastJob', 'balance', 'overdue'] as const;
type FigureSort = (typeof SORTS)[number];

/** The customers the CRM dashboard counted, with the same figures; null when the list asks for none of them. */
export async function figuresFilter(
  db: Parameters<typeof loadBook>[0] & Parameters<typeof allReceivables>[0],
  query: Pick<CustomerListQueryDto, 'work' | 'from' | 'to' | 'quiet' | 'balance'>,
): Promise<Map<string, ListFigures> | null> {
  const work = query.work ?? (query.from || query.to ? 'jobs' : undefined);
  if (!work && !query.quiet && !query.balance) return null;
  const [book, balances] = await Promise.all([loadBook(db), allReceivables(db)]);
  const range = { from: query.from?.slice(0, 10) || '1900-01-01', to: query.to?.slice(0, 10) || '2999-12-31' };
  const quiet = query.quiet ? quietCustomers(book) : null;
  const figures = quiet ?? customerFigures(book, range);
  const spans = jobSpans(book);
  const found = new Map<string, ListFigures>();
  for (const id of new Set([...figures.keys(), ...balances.keys()])) {
    const own = figures.get(id);
    const owes = balances.get(id);
    if (work && !hasWork(work, range, own, spans.get(id))) continue;
    if (quiet && !own) continue;
    if (query.balance === 'owed' && !(owes && owes.balance > 0)) continue;
    if (query.balance === 'overdue' && !(owes && owes.overdue > 0)) continue;
    found.set(id, {
      jobs: own?.jobs ?? null,
      billed: own?.billed ?? null,
      lastJob: spans.get(id)?.last ?? null,
      balance: owes?.balance ?? null,
      overdue: owes?.overdue ?? null,
      daysOverdue: owes?.overdue ? owes.daysOverdue : null,
    });
  }
  return found;
}

export const isFigureSort = (sort?: string): sort is FigureSort => SORTS.includes(sort as FigureSort);

/** Ids in the order of one figure; customers without it come last either way. */
export function sortByFigure(ids: string[], figures: Map<string, ListFigures>, sort: FigureSort, desc: boolean) {
  const value = (id: string) => figures.get(id)?.[sort] ?? null;
  return [...ids].sort((a, b) => {
    const [x, y] = [value(a), value(b)];
    if (x === null || y === null) return x === y ? a.localeCompare(b) : x === null ? 1 : -1;
    const order = x < y ? -1 : x > y ? 1 : 0;
    return (desc ? -order : order) || a.localeCompare(b);
  });
}

/** What the whole list adds up to, not just the page shown. A credit does not lower what others owe. */
export function figureTotals(ids: string[], figures: Map<string, ListFigures>) {
  const totals = { jobs: 0, billed: 0, owed: 0, overdue: 0 };
  for (const id of ids) {
    const row = figures.get(id);
    totals.jobs += row?.jobs ?? 0;
    totals.billed += row?.billed ?? 0;
    totals.owed += Math.max(0, row?.balance ?? 0);
    totals.overdue += Math.max(0, row?.overdue ?? 0);
  }
  return totals;
}
