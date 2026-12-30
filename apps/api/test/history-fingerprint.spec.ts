import { Prisma, PrismaClient } from '@prisma/client';
import { AssetsService } from '../src/fleet/assets/assets.service';
import { loadFleetPlaces } from '../src/fleet/trucks/trucks.snapshot';
import type { PrismaService } from '../src/prisma/prisma.service';
import {
  countQaSeed,
  QA_CUSTOMER,
  qaRows,
  removeQaSeed,
  seedQa,
} from './seed-qa';
import { describeWithDatabase } from './test-app';
import { effectiveEnv } from './test-env';

// The fleet pages create missing tables and fill old profiles on first use; a test must not.
jest.mock('../src/fleet/ensure-fleet-tables', () => ({
  ensureFleetTables: () => Promise.resolve(),
}));
jest.mock('../src/fleet/unaccounted/ensure-unaccounted-table', () => ({
  ensureUnaccountedTable: () => Promise.resolve(),
}));

type Hash = { rows: number; checksum: string };
type Taken = {
  tables: Record<string, Hash>;
  datasets: Record<string, Hash>;
  withoutPay?: Record<string, Hash>;
  notInConfig: Record<'tables' | 'datasets' | 'columns', string[]>;
};
type Db = PrismaClient | Prisma.TransactionClient;
const { differences, fingerprint, hashTable, readOnlyUrl, safeMessage } =
  jest.requireActual<{
    differences: (
      before: Taken,
      after: Taken,
      payOnly?: boolean,
    ) => string[];
    fingerprint: (db: Db) => Promise<Taken>;
    hashTable: (db: Db, name: string) => Promise<Hash & { other: number }>;
    readOnlyUrl: (url: string) => string;
    safeMessage: (error: Error) => string;
  }>('../scripts/history-fingerprint.cjs');

describe('history fingerprint without a database', () => {
  const taken = (checksum: string, rows = 2) => ({
    tables: { WorkOrder: { rows, checksum } },
    datasets: { bbs: { rows: 1, checksum: 'x' } },
    notInConfig: { tables: [], datasets: [], columns: [] },
  });

  it('names only the tables that differ', () => {
    expect(differences(taken('a'), taken('a'))).toEqual([]);
    expect(differences(taken('a'), taken('b'))).toEqual([
      'WorkOrder: 2 rows, contents changed',
    ]);
    expect(differences(taken('a'), taken('b', 1))).toEqual([
      'WorkOrder: rows 2 -> 1',
    ]);
  });

  it('sets apart a table whose only change is the pay that was sealed', () => {
    const at = (order: string, aside: string): Taken => ({
      tables: {},
      datasets: { work_order: { rows: 2, checksum: order } },
      withoutPay: { 'HandoffRecord work_order': { rows: 2, checksum: aside } },
      notInConfig: { tables: [], datasets: [], columns: [] },
    });
    const line = 'HandoffRecord work_order: 2 rows, contents changed';
    // The rows changed, and without their pay they are the same: expected, not a difference.
    expect(differences(at('a', 'x'), at('b', 'x'))).toEqual([]);
    expect(differences(at('a', 'x'), at('b', 'x'), true)).toEqual([line]);
    // Something else changed too.
    expect(differences(at('a', 'x'), at('b', 'y'))).toEqual([line]);
    expect(differences(at('a', 'x'), at('b', 'y'), true)).toEqual([]);
    // A "before" taken by the older script has no such hash: nothing is excused.
    const old = { ...at('a', 'x'), withoutPay: undefined };
    expect(differences(old, at('b', 'x'))).toEqual([line]);
  });

  it('shows a database error without its text', () => {
    const error = Object.assign(new Error('at db.example.com: a row'), {
      clientVersion: '6',
      code: 'P1001',
    });
    expect(safeMessage(error)).toBe('database error P1001');
  });
});

describe('QA seed guard', () => {
  const { DATABASE_URL } = process.env;
  afterEach(() => {
    process.env.DATABASE_URL = DATABASE_URL;
    if (DATABASE_URL === undefined) delete process.env.DATABASE_URL;
  });

  it.each([seedQa, removeQaSeed])(
    '%p refuses any other database',
    async (run) => {
      process.env.DATABASE_URL = 'postgresql://a:b@db.example.com:5432/live';
      // No method of the client may be reached.
      const db = new Proxy({} as PrismaClient, {
        get: () => {
          throw new Error('The database was touched');
        },
      });
      await expect(run(db)).rejects.toThrow('Refusing to run tests here');
    },
  );
});

/** Rolls everything back at the end, so other test files never see these rows and no row is left changed. */
class Rollback extends Error {}

describeWithDatabase('the client history on the test database', () => {
  const url = effectiveEnv().DATABASE_URL ?? '';
  const db = new PrismaClient({ datasourceUrl: url });
  const rolledBack = (run: (tx: Prisma.TransactionClient) => Promise<void>) =>
    expect(
      db.$transaction(
        async (tx) => {
          await run(tx);
          throw new Rollback();
        },
        { timeout: 200_000 },
      ),
    ).rejects.toThrow(Rollback);
  afterAll(() => db.$disconnect());

  it('is the same with, and after, the QA seed', async () => {
    const before = await fingerprint(db);
    expect(before.notInConfig).toEqual({
      tables: [],
      datasets: [],
      columns: [],
    });
    expect(Object.values(before.tables).every((table) => table.rows)).toBe(
      true,
    );
    const expected = Object.fromEntries(
      Object.entries(qaRows()).map(([model, rows]) => [model, rows.length]),
    );

    await rolledBack(async (tx) => {
      await seedQa(tx);
      await seedQa(tx); // a second run adds nothing
      expect(await countQaSeed(tx)).toEqual(expected);
      expect(differences(before, await fingerprint(tx))).toEqual([]);

      await removeQaSeed(tx);
      expect(Object.values(await countQaSeed(tx)).every((n) => n === 0)).toBe(
        true,
      );
      const left = await Promise.all([
        tx.customer.count({ where: { code: { startsWith: 'QA-' } } }),
        tx.fleetInspection.count({
          where: { assetCode: { startsWith: 'QA-' } },
        }),
        tx.safetyForm.count({ where: { code: { startsWith: 'QA-' } } }),
      ]);
      expect(left).toEqual([0, 0, 0]);
    });
    expect(await fingerprint(db)).toEqual(before);
  }, 300_000);

  it('shows the QA trucks and assets in every state the fleet pages have', async () => {
    await rolledBack(async (tx) => {
      await seedQa(tx);
      const prisma = tx as unknown as PrismaService;
      const { cards } = await loadFleetPlaces(prisma);
      expect(
        cards
          .filter((card) => card.name.startsWith('QA-'))
          .map((card) => [card.name, card.kind, card.status]),
      ).toEqual([
        ['QA-TRUCK-1', 'TRUCK', 'READY'],
        ['QA-TRUCK-2', 'TRUCK', 'NEED_REVIEW'],
      ]);
      const assets = await new AssetsService(prisma).catalog();
      const states = assets
        .filter((asset) => asset.assetCode.startsWith('QA-'))
        .map((a) => [a.assetCode, [a.status, a.calibration, a.exception]]);
      expect(Object.fromEntries(states)).toEqual({
        'QA-READY': ['READY', 'CURRENT', null],
        'QA-CAL-DUE-SOON': ['READY', 'DUE SOON', null],
        'QA-CAL-NO-DUE-DATE': ['READY', 'DUE DATE UNKNOWN', null],
        'QA-CAL-EXPIRED': ['NEEDS_REVIEW', 'EXPIRED', 'CALIBRATION_EXPIRED'],
        'QA-CAL-FAILED': ['NEEDS_REVIEW', 'FAILED', 'CALIBRATION_FAILED'],
        'QA-FAILED': ['NEEDS_REVIEW', 'N/A', 'FAILED_INSPECTION'],
        'QA-IN-REPAIR': ['NEEDS_REVIEW', 'N/A', 'OPEN_REPAIR'],
        'QA-LOW-STOCK': ['NEEDS_REVIEW', 'N/A', 'LOW_STOCK'],
        'QA-OUT-OF-SERVICE': ['OUT_OF_SERVICE', 'N/A', 'OUT_OF_SERVICE'],
        'QA-CHECKED-OUT': ['CHECKED_OUT', 'N/A', null],
        'QA-MISSING': ['CHECKED_OUT', 'N/A', 'MISSING'],
      });
    });
  }, 60_000);

  it('keeps the seed while a row it did not make uses it', async () => {
    await rolledBack(async (tx) => {
      await seedQa(tx);
      await tx.workOrder.create({
        data: { code: 'QA-WO-1', customerId: QA_CUSTOMER },
      });
      await expect(removeQaSeed(tx)).rejects.toThrow('"WorkOrder"');
    });
  }, 60_000);

  it('changes when a client row is changed or removed, not when the app adds one', async () => {
    const before = await hashTable(db, 'WorkOrder');
    await rolledBack(async (tx) => {
      await seedQa(tx);
      await tx.workOrder.create({
        data: { code: 'QA-WO-1', customerId: QA_CUSTOMER },
      });
      const added = await hashTable(tx, 'WorkOrder');
      expect(added).toEqual({ ...before, other: before.other + 1 });

      const row = await tx.workOrder.findFirstOrThrow({
        where: { recordKind: { not: null } },
      });
      // The link to a quote is the office's own (crm/quotes/quote-link.service.ts).
      const quote = await tx.quote.create({
        data: { quoteNumber: 'QA-Q-1', customerId: row.customerId },
      });
      await tx.workOrder.update({
        where: { id: row.id },
        data: { quoteId: quote.id, quoteLinkSource: 'OFFICE' },
      });
      expect(await hashTable(tx, 'WorkOrder')).toEqual(added);
      await tx.workOrder.update({
        where: { id: row.id },
        data: { notes: 'QA' },
      });
      const changed = await hashTable(tx, 'WorkOrder');
      expect(changed.rows).toBe(before.rows);
      expect(changed.checksum).not.toBe(before.checksum);

      // Losing the mark of an imported row shows too.
      await tx.workOrder.update({
        where: { id: row.id },
        data: { recordKind: null },
      });
      expect((await hashTable(tx, 'WorkOrder')).rows).toBe(before.rows - 1);
    });
    expect(await hashTable(db, 'WorkOrder')).toEqual(before);
  }, 60_000);

  it('connects so that Postgres refuses a write', async () => {
    const reader = new PrismaClient({
      datasourceUrl: readOnlyUrl(url),
      log: [],
    });
    try {
      await expect(
        reader.$executeRaw`DELETE FROM "WorkOrder" WHERE false`,
      ).rejects.toThrow('25006');
    } finally {
      await reader.$disconnect();
    }
  });
});
