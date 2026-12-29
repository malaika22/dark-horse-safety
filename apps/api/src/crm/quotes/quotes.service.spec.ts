import { ConflictException } from '@nestjs/common';
import * as billing from '../common/job-billing';
import { QuotesService, mergeQuoteLines, quoteTaxRate } from './quotes.service';

const service = (prisma: unknown) =>
  new QuotesService(prisma as never, {} as never, {} as never, {} as never, {} as never, {} as never);

describe('quote delete guard', () => {
  const prismaFor = (status: string) => ({
    quote: {
      findUnique: jest.fn(async () => ({ id: 'q1', status })),
      update: jest.fn(async () => ({ id: 'q1', status: 'ARCHIVED' })),
      count: jest.fn(async () => (status === 'DRAFT' ? 0 : 1)),
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
  });

  it.each(['SENT', 'WON', 'LOST', 'OPEN', 'CONVERTED', 'ARCHIVED'])('refuses to delete a %s quote', async (status) => {
    const prisma = prismaFor(status);
    await expect(service(prisma).archive('q1')).rejects.toBeInstanceOf(ConflictException);
    await expect(service(prisma).bulkArchive(['q1'])).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.quote.update).not.toHaveBeenCalled();
    expect(prisma.quote.updateMany).not.toHaveBeenCalled();
  });

  it('archives a draft, and only where it is still a draft', async () => {
    const prisma = prismaFor('DRAFT');
    await service(prisma).archive('q1');
    expect(prisma.quote.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'q1', status: 'DRAFT' } }),
    );
    await expect(service(prisma).bulkArchive(['q1'])).resolves.toEqual({ data: { updated: 1 } });
    expect(prisma.quote.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: { in: ['q1'] }, status: 'DRAFT' } }),
    );
  });
});

describe('quote tax and KPI filters', () => {
  it('reads the tax the form stored in the notes, and none otherwise', () => {
    expect(quoteTaxRate('Quote date: 2026-01-02\nTax: 8.25%')).toBeCloseTo(0.0825);
    expect(quoteTaxRate('estimate only')).toBe(0);
    expect(quoteTaxRate(null)).toBe(0);
  });

  it('counts the KPI strip within the list filters', async () => {
    const count = jest.fn(async () => 0);
    const aggregate = jest.fn(async () => ({ _sum: { amount: 0 }, _count: 0 }));
    await service({ quote: { count, aggregate } }).kpi({ customerId: 'c1' } as never);
    const calls = [...count.mock.calls, ...aggregate.mock.calls] as unknown as [{ where: { AND: unknown[] } }][];
    for (const [args] of calls) {
      expect(JSON.stringify(args.where.AND[0])).toContain('"customerId":"c1"');
    }
  });
});

describe('editing an imported quote keeps the client\'s amounts', () => {
  // 21000312: lines add up to $8,401.50, the client's total is $15,601.50.
  const stored = [
    { id: 'l1', item: '300-0001 SITE SAFETY & TECHNICIAN (PER HOUR)', quantity: '96.00', rate: '75.00', amount: '7200.00', sortOrder: 0 },
    { id: 'l2', item: 'DHS-1011 AIR TRUCK  (RENTAL PER DAY)', quantity: '8.00', rate: '150.00', amount: '1200.00', sortOrder: 1 },
    { id: 'l3', item: '400-0010 ROUND TRIP MILEAGE', quantity: '1.00', rate: '1.50', amount: '1.50', sortOrder: 2 },
  ];
  // What the edit form sends back: whitespace collapsed, qty x rate only.
  const resent = [
    { item: '300-0001 SITE SAFETY & TECHNICIAN (PER HOUR)', quantity: 96, rate: 75 },
    { item: 'DHS-1011 AIR TRUCK (RENTAL PER DAY)', quantity: 8, rate: 150 },
    { item: '400-0010 ROUND TRIP MILEAGE', quantity: 1, rate: 1.5 },
  ];

  it('treats a resend of the same lines as no change and keeps the total', () => {
    const merged = mergeQuoteLines('15601.50', stored, resent);
    expect(merged.changed).toBe(false);
    expect(merged.amount).toBe(15601.5);
  });

  it('keeps stored line amounts and the other charges when a line changes', () => {
    // 21000240 style: stored $6,000 where qty x rate is $6,200.
    const lines = [{ item: 'AIR TRUCK', quantity: '31.00', rate: '200.00', amount: '6000.00' }];
    const merged = mergeQuoteLines('6000', lines, [{ item: 'AIR TRUCK', quantity: 31, rate: 200 }, { item: 'NEW', quantity: 2, rate: 10 }]);
    expect(merged.changed).toBe(true);
    expect(merged.lines.map((l) => l.amount)).toEqual([6000, 20]);
    expect(merged.amount).toBe(6020);
    const edited = mergeQuoteLines('15601.50', stored, [...resent.slice(0, 2), { item: '400-0010 ROUND TRIP MILEAGE', quantity: 2, rate: 1.5 }]);
    expect(edited.amount).toBe(15603);
  });

  it('update() leaves the lines and total alone when the lines did not change', async () => {
    const prisma = {
      quote: {
        findUnique: jest.fn(async () => ({ id: 'q1', status: 'SENT', amount: '15601.50', revision: 1, lineItems: stored })),
        update: jest.fn(async (args: unknown) => ({ id: 'q1', status: 'SENT', ...(args as object) })),
      },
      quoteLineItem: { findMany: jest.fn(async () => stored), deleteMany: jest.fn(), createMany: jest.fn() },
      quoteVersion: { upsert: jest.fn() },
      $transaction: jest.fn(async (fn: (tx: unknown) => unknown) => fn(prisma)),
    };
    await service(prisma).update('q1', { notes: 'x', lineItems: resent } as never);
    expect(prisma.quoteLineItem.deleteMany).not.toHaveBeenCalled();
    expect(prisma.quoteLineItem.createMany).not.toHaveBeenCalled();
    const data = (prisma.quote.update.mock.calls[0] as unknown as [{ data: Record<string, unknown> }])[0].data;
    expect(data).not.toHaveProperty('amount');
    expect(data.notes).toBe('x');
  });
});

describe('version history', () => {
  it('reads an imported quote as V1 without writing a version row', async () => {
    const quote = { id: 'q1', revision: 1, status: 'SENT', amount: '15601.50', sentAt: new Date('2026-09-14T00:00:00Z'), createdAt: new Date('2026-09-14T00:00:00Z'), notes: null, terms: null, quoteNumber: 'Q', customer: { id: 'c', name: 'C' }, owner: null, ownerName: 'A. B.', lineItems: [{ item: 'X', quantity: 1, rate: 8401.5, amount: '8401.50' }] };
    const prisma = {
      quote: { findUnique: jest.fn(async () => quote), update: jest.fn() },
      quoteVersion: { findMany: jest.fn(async () => []), upsert: jest.fn(), create: jest.fn() },
    };
    const res = await service(prisma).listVersions('q1');
    expect(res.data.versions).toEqual([expect.objectContaining({ label: 'V1', amount: 15601.5, badge: 'CURRENT' })]);
    const cmp = await service(prisma).compareVersions('q1');
    expect(cmp.data.rows.find((r) => r.field === 'Total')?.right).toBe('$15,601.50');
    expect(cmp.data.rows.find((r) => r.field === 'Other charges / adjustment')?.right).toBe('$7,200.00');
    expect(prisma.quoteVersion.upsert).not.toHaveBeenCalled();
    expect(prisma.quoteVersion.create).not.toHaveBeenCalled();
    expect(prisma.quote.update).not.toHaveBeenCalled();
  });
});

describe("the client's own quotes", () => {
  const formRow = {
    quote: 'Q-1',
    fields: { 'PRODUCT OR SERVICE DESCRIPTION': 'AIR TRUCK', QUANTITY: 1, PRICE: 200, 'CONTACT NAME & PHONE NUMBER': 'Jane Doe', 'EMAIL ADDRESS': 'jane@example.com', 'ADDITIONAL INFORMATION': 'With trailer' },
  };
  const day = (ymd: string) => new Date(`${ymd}T18:00:00Z`);
  const quote = {
    id: 'q1', quoteNumber: 'Q-1', customerId: 'c1', status: 'SENT', revision: 1, amount: '200.00', notes: 'Contact: Jane Doe\nEmail: jane@example.com\nWith trailer',
    createdAt: day('2026-01-10'), sentAt: day('2026-01-10'), customer: { id: 'c1', name: 'Acme Test Co', email: null }, contact: null, owner: null,
    lineItems: [{ id: 'l1', item: 'AIR TRUCK', quantity: '1.00', rate: '200.00', amount: '200.00', sortOrder: 0 }],
    workOrders: [], attachments: [], versions: [],
  };
  const prismaWith = (rows: unknown[], more: object = {}) => {
    const prisma: { quote: Record<'findUnique' | 'findMany' | 'update', jest.Mock>; quoteLineItem: Record<string, jest.Mock> } & Record<string, unknown> = {
      quote: { findUnique: jest.fn().mockResolvedValue(quote), findMany: jest.fn().mockResolvedValue([]), update: jest.fn() },
      quoteLineItem: { findMany: jest.fn().mockResolvedValue(quote.lineItems), findFirst: jest.fn().mockResolvedValue(quote.lineItems[0]), count: jest.fn().mockResolvedValue(1), create: jest.fn(), update: jest.fn(), delete: jest.fn(), deleteMany: jest.fn(), createMany: jest.fn() },
      $queryRaw: jest.fn().mockResolvedValue(rows),
      $transaction: jest.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
      ...more,
    };
    return prisma;
  };

  it('never changes their items', async () => {
    const prisma = prismaWith([formRow]);
    const refused = { response: { code: 'CLIENT_RECORD' } };
    await expect(service(prisma).update('q1', { lineItems: [{ item: 'OTHER', quantity: 1, rate: 1 }] })).rejects.toMatchObject(refused);
    await expect(service(prisma).addLineItem('q1', { item: 'OTHER', rate: 1 })).rejects.toMatchObject(refused);
    await expect(service(prisma).updateLineItem('q1', 'l1', { rate: 1 })).rejects.toMatchObject(refused);
    await expect(service(prisma).deleteLineItem('q1', 'l1')).rejects.toMatchObject(refused);
    for (const write of ['create', 'update', 'delete', 'deleteMany', 'createMany'] as const) expect(prisma.quoteLineItem[write]).not.toHaveBeenCalled();
    expect(prisma.quote.update).not.toHaveBeenCalled();
  });

  it('mails a copy to the office without marking the quote as sent', async () => {
    const prisma = prismaWith([]);
    const sendCrmEmail = jest.fn<Promise<void>, [{ to: string }]>().mockResolvedValue(undefined);
    const deps = [prisma, { sendCrmEmail }, { sendCrmEmail }, { sendCrmEmail }, { sendCrmEmail }, { sendCrmEmail }] as unknown as ConstructorParameters<typeof QuotesService>;
    await new QuotesService(...deps).send('q1', { to: 'office@example.com', copyOnly: true });
    expect(sendCrmEmail.mock.calls[0][0].to).toBe('office@example.com');
    expect(prisma.quote.update).not.toHaveBeenCalled();
  });

  it('reads the form behind the quote and suggests the jobs after it, writing nothing', async () => {
    const job = (id: string, ymd: string, quoteId: string | null = null) => ({ id, code: id.toUpperCase(), status: 'COMPLETED', serviceDate: day(ymd), jobType: null, location: null, quoteId });
    const prisma = prismaWith([formRow], {
      workOrder: { findMany: jest.fn().mockResolvedValue([job('before', '2026-01-09'), job('near', '2026-01-20'), job('taken', '2026-01-21', 'q9'), job('late', '2026-06-01')]) },
      contact: { findMany: jest.fn().mockResolvedValue([{ id: 'p1', fullName: 'J. Doe', email: 'jane@example.com', mobile: null, officePhone: null, roleTitle: null }, { id: 'p2', fullName: 'Jane Doe', email: null, mobile: null, officePhone: null, roleTitle: null }]) },
      fleetLocation: { findFirst: jest.fn().mockResolvedValue(null) },
      salesActivity: { findMany: jest.fn().mockResolvedValue([]) },
      crmTask: { findMany: jest.fn().mockResolvedValue([]) },
    });
    const quotes = service(prisma);
    jest.spyOn(quotes as never, 'chargedOn').mockResolvedValue(new Map([['near', [{ lines: [{ item: 'Air Trucks', unitPrice: 200 }] }]]]) as never);
    jest.spyOn(billing, 'billedByJob').mockResolvedValue(new Map([['near', 640]]));
    const { data } = await quotes.overview('q1');
    expect(data.sourceContact).toMatchObject({ name: 'Jane Doe', email: 'jane@example.com' });
    expect(data.lineItems[0]).toMatchObject({ note: 'With trailer', quantityTyped: true });
    expect(data.ownNotes).toBeNull();
    expect(data.possibleJobs).toEqual([expect.objectContaining({ id: 'near', days: 10, billed: 640, same: [{ item: 'AIR TRUCK', samePrice: true, everyday: false }] })]);
    expect(data.customerJobs).toMatchObject({ total: 4, next: { id: 'near' }, last: { id: 'before' } });
    expect(data.contactMatches.map((c) => c.id)).toEqual(['p1']);
    expect(prisma.quote.update).not.toHaveBeenCalled();
  });
});
