import type { PrismaService } from '../../prisma/prisma.service';
import { exclusive, full, pack, readyForChanges, registerArray, restoreSaved, saveChanges, whole } from './safety-store';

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

  it('holds a change until a reload has ended', async () => {
    const order: string[] = [];
    let end!: () => void;
    const reload = exclusive(() => new Promise<void>((resolve) => (end = resolve)).then(() => void order.push('reload')));
    const change = readyForChanges().then(() => order.push('change'));
    await new Promise((resolve) => setImmediate(resolve));
    end();
    await Promise.all([reload, change]);
    expect(order).toEqual(['reload', 'change']);
  });

  type Doc = { id: string; status: string; detail?: { audit: string[] } };
  let docs: Doc[] = [];
  registerArray('doc', () => docs, (next) => (docs = next));

  it('keeps packed detail out of the record until it is shown or edited, and saves an edited record whole', async () => {
    docs = [
      pack<Doc>({ id: 'D1', status: 'OPEN', detail: { audit: ['LOADED'] } }, ['detail']),
      pack<Doc>({ id: 'D2', status: 'OPEN', detail: { audit: ['LOADED'] } }, ['detail']),
    ];
    const { prisma, writes } = fakePrisma([{ kind: 'doc', recordKey: 'D2', payload: { id: 'D2', status: 'CLOSED', detail: { audit: ['SAVED'] } } }]);
    await restoreSaved(prisma);

    expect(docs[0].detail).toBeUndefined();
    expect(Object.keys(docs[0])).toEqual(['id', 'status', 'detail']);
    expect(full(docs[0])).toEqual({ id: 'D1', status: 'OPEN', detail: { audit: ['LOADED'] } });
    expect(full(docs[1])).toBe(docs[1]); // a restored edit is stored whole
    expect(docs[1].detail).toEqual({ audit: ['SAVED'] });
    expect(await saveChanges(prisma)).toBe(0); // showing a record changes nothing

    whole(docs[0]).detail?.audit.unshift('EDITED');
    expect(await saveChanges(prisma)).toBe(1);
    expect(writes.pop()).toEqual({ kind: 'doc', recordKey: 'D1', payload: { id: 'D1', status: 'OPEN', detail: { audit: ['EDITED', 'LOADED'] } } });
    expect(full(docs[0])).toBe(docs[0]);
  });
});
