import { Prisma } from '@prisma/client';
import { nextCode, previewCode } from './next-code';

/** A database with one sequence and the codes already in use. */
function fakeDb(used: string[], last = 0) {
  let n = last;
  const $queryRaw = jest.fn(
    (strings: TemplateStringsArray, ...values: unknown[]) => {
      const query = Prisma.sql(strings, ...values);
      if (query.sql.includes('nextval'))
        return Promise.resolve(
          Array.from({ length: query.values[0] as number }, () => ({
            n: BigInt(++n),
          })),
        );
      if (query.sql.includes('is_called'))
        return Promise.resolve([{ n: BigInt(n + 1) }]);
      return Promise.resolve(
        (query.values[0] as string[])
          .filter((code) => used.includes(code))
          .map((code) => ({ code })),
      );
    },
  );
  return { $queryRaw } as unknown as Parameters<typeof nextCode>[0] & {
    $queryRaw: jest.Mock;
  };
}

describe('nextCode', () => {
  it('keeps the look of each kind', async () => {
    expect(await nextCode(fakeDb([], 122), 'workOrder')).toBe('WO-000123');
    expect(await nextCode(fakeDb([], 1001), 'employee')).toBe('EMP-1002');
    expect(await nextCode(fakeDb([]), 'purchaseOrder')).toBe('PO-APP-0001');
    expect(await nextCode(fakeDb([], 1_234_566), 'workOrder')).toBe(
      'WO-1234567',
    );
  });

  it('skips codes a data load already used, in a few steps', async () => {
    const db = fakeDb(
      Array.from(
        { length: 1000 },
        (_, i) => `WO-${String(i + 1).padStart(6, '0')}`,
      ),
    );
    expect(await nextCode(db, 'workOrder')).toBe('WO-001001');
    expect(db.$queryRaw.mock.calls.length).toBeLessThanOrEqual(20);
  });

  it('previews the next code without taking it', async () => {
    const db = fakeDb([], 4);
    expect(await previewCode(db, 'inspection')).toBe('INS-0005');
    expect(await nextCode(db, 'inspection')).toBe('INS-0005');
  });
});
