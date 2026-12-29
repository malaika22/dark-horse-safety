import type { NestExpressApplication } from '@nestjs/platform-express';
import { PrismaClient } from '@prisma/client';
import { WorkOrdersService } from '../src/crm/work-orders/work-orders.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { effectiveEnv } from './test-env';

const { report } = jest.requireActual<{
  report: (
    db: PrismaClient,
    env: Record<string, string | undefined>,
  ) => Promise<string[]>;
}>('../scripts/check-pay-sealed.cjs');
const { readOnlyUrl } = jest.requireActual<{
  readOnlyUrl: (url: string) => string;
}>('../scripts/history-fingerprint.cjs');

/** Reads only. Works whether the test database's pay is still plain or already sealed. */
describeWithDatabase('pay on the test database', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
  });
  afterAll(() => app?.close());

  it('the owner count script prints places and counts only, on a read-only connection, with or without a key', async () => {
    const db = new PrismaClient({
      datasourceUrl: readOnlyUrl(effectiveEnv().DATABASE_URL ?? ''),
      log: [],
    });
    try {
      const lines = await report(db, {});
      expect(lines.at(-1)).toBe(
        'The key in the environment opens a sample: not given',
      );
      // "<a place>: <a count>", nothing else.
      for (const line of lines.slice(0, -1))
        expect(line).toMatch(/^ *[A-Za-z][A-Za-z_.' ]*: \d+( rows)?$/);
      expect(lines.join('\n')).toMatch(/HandoffRecord work_order: \d+/);
      const wrong = await report(db, { RESTRICTED_DATA_KEY: 'bm90IGEga2V5' });
      expect(wrong.at(-1)).toMatch(/: no \(it is not a 32-byte base64 key\)$/);
      await expect(
        db.$executeRawUnsafe(`UPDATE "PayCycle" SET code = code WHERE false`),
      ).rejects.toThrow();
    } finally {
      await db.$disconnect();
    }
  }, 60_000);

  it('a work order shows its gross pay only on reveal, and never as 0 when it cannot be read', async () => {
    const [found] = await prisma.$queryRaw<{ id: string }[]>`
      SELECT w.id FROM "WorkOrder" w
      JOIN "HandoffRecord" h ON h.dataset = 'work_order' AND h.payload->>'wo_number' = w.code
      WHERE h.payload->'payroll_summary'->>'matched' = 'true' AND w."archivedAt" IS NULL
      ORDER BY w.code LIMIT 1`;
    expect(found).toBeDefined();
    const service = app.get(WorkOrdersService);
    type Packet = {
      data: {
        payrollSummary: {
          grossPay: number | null;
          grossPayUnavailable: boolean;
        } | null;
      };
    };

    const masked = (await service.jobPacket(found.id, {
      canReveal: true,
    })) as unknown as Packet;
    expect(masked.data.payrollSummary).toMatchObject({
      grossPay: null,
      grossPayUnavailable: false,
    });

    // No actor: the reveal is not logged, so the test writes nothing.
    const revealed = (
      (await service.jobPacket(found.id, {
        canReveal: true,
        reveal: true,
      })) as unknown as Packet
    ).data.payrollSummary;
    expect(revealed).not.toBeNull();
    // Either the amount (plain, or sealed with the key at hand) or "not available": one of the two, never both.
    expect(revealed?.grossPayUnavailable).toBe(revealed?.grossPay === null);
    if (revealed?.grossPay !== null)
      expect(typeof revealed?.grossPay).toBe('number');

    // Not an admin: nothing is revealed, whatever was asked.
    const refused = (await service.jobPacket(found.id, {
      canReveal: false,
      reveal: true,
    })) as unknown as Packet;
    expect(refused.data.payrollSummary).toMatchObject({
      grossPay: null,
      grossPayUnavailable: false,
    });
  }, 60_000);
});
