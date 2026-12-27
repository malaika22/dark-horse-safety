import { ConflictException } from '@nestjs/common';
import { QuotesService, quoteTaxRate } from './quotes.service';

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
