import { customerReceivable, owedFigures, readReceivable } from './receivables';

const row = {
  netsuite_id: '77',
  balance: 1200.5,
  overdue_balance: 200,
  days_overdue: 12,
  terms: 'Net 30',
  credit_limit: null,
  on_credit_hold: 'No',
  unbilled_orders: 0,
  date_of_first_sale: '2021-03-04',
};
const db = (payload: object | null, holders: object[]) =>
  ({
    handoffRecord: {
      findMany: () => Promise.resolve(payload ? [{ payload }] : []),
    },
    customer: { findMany: () => Promise.resolve(holders) },
  }) as never;
const own = { id: 'c1', name: 'QA ONE', code: 'NM-QA1' };
const twin = { id: 'c2', name: 'QA TWO', code: 'NM-QA2' };

describe('customer receivable', () => {
  it('reads the figures and makes none up', () => {
    expect(readReceivable(row)).toEqual({
      balance: 1200.5,
      overdue: 200,
      daysOverdue: 12,
      terms: 'Net 30',
      creditLimit: null,
      creditHold: false,
      unbilledOrders: 0,
      firstSale: '2021-03-04',
    });
    expect(
      readReceivable({ balance: -5, on_credit_hold: 'Yes', terms: ' ' }),
    ).toMatchObject({
      balance: -5,
      creditHold: true,
      terms: null,
      firstSale: null,
    });
  });

  it('is null without a NetSuite id or a row for it', async () => {
    const holders = [own];
    expect(
      await customerReceivable(db(row, holders), {
        id: 'c1',
        netsuiteId: null,
      }),
    ).toBeNull();
    expect(
      await customerReceivable(db(null, holders), {
        id: 'c1',
        netsuiteId: '77',
      }),
    ).toBeNull();
  });

  it('gives a shared balance to one customer only', async () => {
    const at = (id: string, holders: object[]) =>
      customerReceivable(db(row, holders), { id, netsuiteId: '77' });
    expect(await at('c1', [own, twin])).toMatchObject({
      heldBy: null,
      figures: { balance: 1200.5 },
    });
    expect(await at('c2', [own, twin])).toEqual({
      heldBy: { id: 'c1', name: 'QA ONE' },
      figures: null,
    });
    // The client's own record for that id wins over an older one.
    const client = { id: 'c3', name: 'QA THREE', code: '77' };
    expect(await at('c1', [own, client])).toMatchObject({
      heldBy: { id: 'c3' },
    });
  });
});

it('adds up what is owed and overdue, without credits, the largest overdue amount first', () => {
  const customer = (id: string, balance: number, overdue: number, days: number): [string, ReturnType<typeof readReceivable>] => [id, readReceivable({ balance, overdue_balance: overdue, days_overdue: days })];
  const { owed, overdue, late } = owedFigures([customer('a', 100, 40, 90), customer('b', 500, 300, 10), customer('credit', -50, 0, 0), customer('paid', 0, 0, 0)]);
  expect(owed).toEqual({ amount: 600, customers: 2 });
  expect(overdue).toEqual({ amount: 340, customers: 2, oldestDays: 90 });
  expect(late.map(([id]) => id)).toEqual(['b', 'a']);
});
