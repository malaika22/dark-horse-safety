import type { PrismaService } from '../../prisma/prisma.service';
import { registerArray, restoreSaved, saveChanges } from './safety-store';

type Row = { id: string; status: string };

function fakePrisma(saved: Array<{ kind: string; recordKey: string; payload: unknown }>) {
  const writes: Array<{ kind: string; recordKey: string; payload: unknown }> = [];
  const prisma = {
    safetyRecord: {
      findMany: async () => saved,
      upsert: (args: { create: { kind: string; recordKey: string; payload: unknown } }) => args.create,
    },
    $transaction: async (ops: Array<{ kind: string; recordKey: string; payload: unknown }>) => {
      writes.push(...ops);
      return ops;
    },
  };
  return { prisma: prisma as unknown as PrismaService, writes };
}

describe('safety-store', () => {
  let rows: Row[] = [
    { id: 'A', status: 'OPEN' },
    { id: 'B', status: 'OPEN' },
  ];
  registerArray('thing', () => rows, (next) => (rows = next));

  it('lays saved records over the loaded ones, then saves only what changed', async () => {
    const { prisma, writes } = fakePrisma([
      { kind: 'thing', recordKey: 'B', payload: { id: 'B', status: 'CLOSED' } },
      { kind: 'thing', recordKey: 'NEW', payload: { id: 'NEW', status: 'OPEN' } },
    ]);
    await restoreSaved(prisma);
    expect(rows).toEqual([
      { id: 'NEW', status: 'OPEN' },
      { id: 'A', status: 'OPEN' },
      { id: 'B', status: 'CLOSED' },
    ]);

    expect(await saveChanges(prisma)).toBe(0);
    rows[1].status = 'CLOSED';
    expect(await saveChanges(prisma)).toBe(1);
    expect(writes).toEqual([{ kind: 'thing', recordKey: 'A', payload: { id: 'A', status: 'CLOSED' } }]);
  });
});
