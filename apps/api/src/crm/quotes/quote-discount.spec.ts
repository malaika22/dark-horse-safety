import { otherCharges, quoteAmount, quoteDiscountPct } from './quote-discount.util';
import { QuotesService, mergeQuoteLines } from './quotes.service';

type Saved = { amount: number; notes: string | null; lineItems: { id: string; item: string; quantity: number; rate: number; amount: number }[] };

/** One quote in memory, behind the calls the service makes. */
function setup(saved: Partial<Saved> = {}) {
  const quote = { id: 'q1', quoteNumber: 'Q-1', status: 'DRAFT', revision: 1, customerId: 'c', amount: 0, notes: null, lineItems: [], ...saved } as Saved & Record<string, unknown>;
  const write = (data: Record<string, unknown>) => {
    const lines = data.lineItems as { create?: Saved['lineItems'] } | undefined;
    const amount = data.amount as number | { increment: number } | undefined;
    Object.assign(quote, data, {
      lineItems: lines?.create ?? quote.lineItems,
      amount: amount === undefined ? quote.amount : typeof amount === 'object' ? quote.amount + amount.increment : amount,
    });
    return { ...quote };
  };
  const snapshots: { discount: number; total: number }[] = [];
  const prisma = {
    quote: {
      create: jest.fn(async ({ data }) => write(data)),
      update: jest.fn(async ({ data }) => write(data)),
      findUnique: jest.fn(async () => ({ ...quote })),
    },
    quoteLineItem: {
      findMany: jest.fn(async () => quote.lineItems),
      findFirst: jest.fn(async () => quote.lineItems[0]),
      deleteMany: jest.fn(async () => (quote.lineItems = [])),
      createMany: jest.fn(async ({ data }) => (quote.lineItems = data)),
      update: jest.fn(async ({ data }) => (quote.lineItems = [{ ...quote.lineItems[0]!, ...data }])),
    },
    quoteVersion: { upsert: jest.fn(async ({ create }) => snapshots.push(create.snapshot)) },
    $queryRaw: jest.fn(async () => []),
    $transaction: jest.fn(async (fn: (tx: unknown) => unknown) => fn(prisma)),
  };
  const service = new QuotesService(prisma as never, { next: async () => 'Q-1' } as never, {} as never, {} as never, {} as never, {} as never);
  jest.spyOn(service, 'getById').mockResolvedValue({} as never);
  return { service, quote, snapshots, prisma };
}

const LINE = { id: 'l1', item: 'AIR TRUCK', quantity: 10, rate: 100, amount: 1000 };
const SENT = { item: 'AIR TRUCK', quantity: 10, rate: 100 };

describe('the discount of a quote', () => {
  it('is read from the line the form writes, never from the office part or free text', () => {
    expect(quoteDiscountPct('Quote date: 2026-01-02\nDiscount: 12.5%\nTax: 8.25%')).toBe(12.5);
    expect(quoteDiscountPct('No Discount: 10% asked')).toBe(0);
    expect(quoteDiscountPct('Hello\n[INTERNAL] x\nDiscount: 10%')).toBe(0);
    expect(quoteDiscountPct('Discount: 400%')).toBe(100);
    expect(quoteDiscountPct(null)).toBe(0);
  });

  it('comes off the saved total of a new quote, before tax', async () => {
    const { service, quote, snapshots } = setup();
    await service.create({ customerId: 'c', notes: 'Discount: 10%\nTax: 10%', lineItems: [SENT] } as never);
    expect(quote.amount).toBe(900);
    expect(snapshots).toEqual([expect.objectContaining({ subtotal: 1000, discount: 10, tax: 90, total: 990 })]);
  });

  it('changes the total when only the discount changes, and goes when it is taken out', async () => {
    const { service, quote } = setup({ amount: 900, notes: 'Discount: 10%', lineItems: [LINE] });
    await service.update('q1', { notes: 'Discount: 25%', lineItems: [SENT] } as never);
    expect(quote.amount).toBe(750);
    await service.update('q1', { notes: 'Discount: 25%', lineItems: [SENT] } as never);
    expect(quote.amount).toBe(750);
    await service.update('q1', { notes: null } as never);
    expect(quote.amount).toBe(1000);
  });

  it('follows the lines, edited on the form or one by one', async () => {
    const { service, quote } = setup({ amount: 900, notes: 'Discount: 10%', lineItems: [LINE] });
    await service.update('q1', { lineItems: [{ ...SENT, quantity: 20 }] } as never);
    expect(quote.amount).toBe(1800);
    await service.updateLineItem('q1', 'l1', { quantity: 5 });
    expect(quote.amount).toBe(450);
  });

  it('leaves the total of an older quote until its form is saved again', async () => {
    const { service, quote } = setup({ amount: 1000, notes: 'Discount: 10%', lineItems: [LINE] });
    await service.update('q1', { notes: 'Discount: 10%\nhello' } as never);
    expect(quote.amount).toBe(1000);
    await service.update('q1', { notes: 'Discount: 10%', lineItems: [SENT] } as never);
    expect(quote.amount).toBe(900);
  });

  it('keeps other charges beside the discount', () => {
    expect(otherCharges(950, 1000, 10)).toBe(50);
    expect(quoteAmount(2000, 10, 50)).toBe(1850);
    expect(mergeQuoteLines(950, [LINE], [SENT], { from: 10, to: 20 }).amount).toBe(850);
  });
});
