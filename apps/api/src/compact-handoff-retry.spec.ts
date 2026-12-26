// eslint-disable-next-line @typescript-eslint/no-require-imports
const { retrying, withTimeouts } = require('../scripts/compact-handoff-records.cjs');

describe('compact-handoff-records retrying client', () => {
  const dropped = Object.assign(new Error('Server has closed the connection.'), { code: 'P1017' });

  /** Each call to connect() is a new client; `outcomes` says what the nth createMany does. */
  function fake(outcomes: Array<'drop' | 'stall' | 'ok' | Error>) {
    const calls = { clients: 0, createMany: 0, disconnect: 0 };
    const connect = () => {
      calls.clients++;
      return {
        handoffRecord: {
          createMany: (args: { data: unknown[] }) => {
            const outcome = outcomes[calls.createMany++] ?? 'ok';
            if (outcome === 'stall') return new Promise(() => undefined);
            if (outcome === 'drop') return Promise.reject(dropped);
            if (outcome instanceof Error) return Promise.reject(outcome);
            return Promise.resolve({ count: args.data.length });
          },
        },
        $disconnect: async () => void calls.disconnect++,
      };
    };
    return { prisma: retrying(connect, { wait: () => 0, stallMs: 20 }), calls };
  }

  beforeEach(() => jest.spyOn(console, 'log').mockImplementation(() => undefined));
  afterEach(() => jest.restoreAllMocks());

  it('runs the same batch again on a new client after a dropped or stalled connection', async () => {
    const { prisma, calls } = fake(['drop', 'stall', 'ok']);
    await expect(prisma.handoffRecord.createMany({ data: [1, 2] })).resolves.toEqual({ count: 2 });
    expect(calls).toEqual({ clients: 3, createMany: 3, disconnect: 2 });
  });

  it('gives up after 5 tries, and never retries other errors', async () => {
    await expect(fake(Array(9).fill('drop')).prisma.handoffRecord.createMany({ data: [] })).rejects.toBe(dropped);
    const bad = new Error('Unique constraint failed');
    const { prisma, calls } = fake([bad]);
    await expect(prisma.handoffRecord.createMany({ data: [] })).rejects.toBe(bad);
    expect(calls.createMany).toBe(1);
  });

  it('adds the timeouts to the URL unless it has its own', () => {
    expect(withTimeouts('postgresql://u:p@h:5432/db?schema=public')).toBe(
      'postgresql://u:p@h:5432/db?schema=public&socket_timeout=60&connect_timeout=30',
    );
    expect(withTimeouts('postgresql://h/db?socket_timeout=5')).toBe('postgresql://h/db?socket_timeout=5&connect_timeout=30');
  });
});
