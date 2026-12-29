import type { Prisma } from '@prisma/client';

/** What the client's NetSuite customer list says a customer owes. The list carries no date for its balances. */
export type Receivable = {
  /** Below zero: the customer has a credit. */
  balance: number;
  overdue: number;
  daysOverdue: number;
  terms: string | null;
  creditLimit: number | null;
  creditHold: boolean;
  unbilledOrders: number;
  firstSale: string | null;
};

type Payload = Record<string, unknown>;

const num = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;
const text = (value: unknown) =>
  typeof value === 'string' && value.trim() ? value.trim() : null;

export function readReceivable(p: Payload): Receivable {
  return {
    balance: num(p.balance) ?? 0,
    overdue: num(p.overdue_balance) ?? 0,
    daysOverdue: num(p.days_overdue) ?? 0,
    terms: text(p.terms),
    creditLimit: num(p.credit_limit),
    creditHold: /^(yes|true)$/i.test(text(p.on_credit_hold) ?? ''),
    unbilledOrders: num(p.unbilled_orders) ?? 0,
    firstSale: text(p.date_of_first_sale)?.slice(0, 10) ?? null,
  };
}

type Db = Pick<Prisma.TransactionClient, 'customer' | 'handoffRecord'>;
type Holder = { id: string; name: string; code: string };

/** The customer a balance belongs to when several carry its NetSuite id; `customers` are live, oldest first. */
const holderOf = <T extends { code: string }>(
  customers: T[],
  netsuiteId: string,
): T | undefined =>
  customers.find((c) => c.code === netsuiteId) ?? customers[0];

/** Every balance on file by customer id, matched as customerReceivable does. */
export async function allReceivables(
  db: Db,
): Promise<Map<string, Receivable>> {
  const [rows, customers] = await Promise.all([
    db.handoffRecord.findMany({
      where: { dataset: 'supp_customer_receivables' },
      select: { payload: true },
      orderBy: { recordKey: 'asc' },
    }),
    db.customer.findMany({
      where: { netsuiteId: { not: null }, archivedAt: null },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, code: true, netsuiteId: true },
    }),
  ]);
  const byNetsuiteId = new Map<string, typeof customers>();
  for (const c of customers) {
    const key = c.netsuiteId!.trim();
    byNetsuiteId.set(key, [...(byNetsuiteId.get(key) ?? []), c]);
  }
  const balances = new Map<string, Receivable>();
  for (const { payload } of rows) {
    const p = payload as Payload;
    const key = text(p.netsuite_id);
    const holder = key && holderOf(byNetsuiteId.get(key) ?? [], key);
    if (holder) balances.set(holder.id, readReceivable(p));
  }
  return balances;
}

/** What these customers owe together, and who is overdue, the largest amount first. */
export function owedFigures(balances: Array<[string, Receivable]>) {
  const total = (value: (b: Receivable) => number, rows: Array<[string, Receivable]>) => rows.reduce((sum, [, b]) => sum + value(b), 0);
  const owing = balances.filter(([, b]) => b.balance > 0);
  const late = balances
    .filter(([, b]) => b.overdue > 0)
    .sort(([, a], [, b]) => b.overdue - a.overdue || b.daysOverdue - a.daysOverdue);
  return {
    owed: { amount: total((b) => b.balance, owing), customers: owing.length },
    overdue: { amount: total((b) => b.overdue, late), customers: late.length, oldestDays: Math.max(0, ...late.map(([, b]) => b.daysOverdue)) },
    late,
  };
}

/**
 * The balance on file for a customer, matched by NetSuite id; null when there is none. When several live customers
 * carry the same id the balance belongs to one of them (the client's own record, else the oldest); the others get
 * `heldBy` and no figures, so it is never counted twice.
 */
export async function customerReceivable(
  db: Db,
  customer: { id: string; netsuiteId: string | null },
): Promise<{
  heldBy: { id: string; name: string } | null;
  figures: Receivable | null;
} | null> {
  const netsuiteId = customer.netsuiteId?.trim();
  if (!netsuiteId) return null;
  const [rows, holders] = await Promise.all([
    db.handoffRecord.findMany({
      where: {
        dataset: 'supp_customer_receivables',
        payload: { path: ['netsuite_id'], equals: netsuiteId },
      },
      select: { payload: true },
      take: 1,
      orderBy: { recordKey: 'desc' },
    }),
    db.customer.findMany({
      where: { netsuiteId, archivedAt: null },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, name: true, code: true },
    }) as Promise<Holder[]>,
  ]);
  if (!rows.length) return null;
  const holder = holderOf(holders, netsuiteId);
  if (holder && holder.id !== customer.id)
    return { heldBy: { id: holder.id, name: holder.name }, figures: null };
  return { heldBy: null, figures: readReceivable(rows[0].payload as Payload) };
}
