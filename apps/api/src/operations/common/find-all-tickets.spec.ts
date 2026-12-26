import { findAllTickets } from './ticket-hours';

describe('findAllTickets', () => {
  it('reads every ticket in pages, continuing after the last id', async () => {
    const ids = Array.from({ length: 5 }, (_, i) => ({ id: `t${i}` }));
    const calls: Array<{ take: number; cursor?: { id: string }; skip?: number }> = [];
    const prisma = {
      salesTicket: {
        findMany: jest.fn(async (args: { take: number; cursor?: { id: string }; skip?: number }) => {
          calls.push(args);
          const start = args.cursor ? ids.findIndex((t) => t.id === args.cursor!.id) + (args.skip ?? 0) : 0;
          return ids.slice(start, start + args.take);
        }),
      },
    };
    const rows = await findAllTickets(prisma as never, { select: { id: true } }, 2);
    expect(rows.map((r) => r.id)).toEqual(['t0', 't1', 't2', 't3', 't4']);
    expect(calls).toHaveLength(3);
    expect(calls[1]).toMatchObject({ take: 2, skip: 1, cursor: { id: 't1' } });
  });
});
