/* eslint-disable @typescript-eslint/require-await -- the fake prisma methods stand in for async ones */
import { CalibrationService } from './calibration.service';
import { calStatusOf, dueDateFor } from './calibration-status';

/** In-memory stand-in for the few Prisma calls the edit path makes. */
function fakePrisma(code = 'CAL-0001') {
  const row = {
    id: 'cal-1',
    code,
    assetCode: 'DHS-4000',
    assetLabel: 'Gas Monitor',
    model: 'BW MaxXT II',
    serial: null as string | null,
    parentTruck: 'DHS-1025',
    lastCalAt: new Date('2026-06-01T00:00:00.000Z') as Date | null,
    nextDueAt: new Date('2026-07-02T00:00:00.000Z') as Date | null,
    result: 'PASS',
    status: 'OVERDUE',
    frequencyDays: 31 as number | null,
    archivedAt: null,
    supersededAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const extras = new Map<string, unknown>([
    ['cal-1', { technician: 'Z.M.', lotExpiry: '', history: [] }],
  ]);
  const gasForm = {
    asset_number: 'DHS-4000',
    submission_date: '2026-06-01',
    pass_fail: 'PASS',
    h2s: '25',
    carbon_monoxide: '100',
    lel_methane: '50',
    oxygen: '18',
    cal_gas_lot_number: '25-4111',
    cal_gas_expiry_date: '2027-12-01',
    wo_number: '46002797',
  };
  const sql = (strings: TemplateStringsArray) => strings.join('?');
  return {
    row,
    extras,
    prisma: {
      fleetCalibration: {
        findFirst: jest.fn(async () => row),
        findMany: jest.fn(async () => []),
        update: jest.fn(async ({ data }: { data: Record<string, unknown> }) =>
          Object.assign(row, data),
        ),
        updateMany: jest.fn(async () => ({ count: 0 })),
      },
      fleetInspection: { findMany: jest.fn(async () => []) },
      $transaction: jest.fn(async (ops: Array<Promise<unknown>>) =>
        Promise.all(ops),
      ),
      $queryRawUnsafe: jest.fn(async () => []),
      $queryRaw: jest.fn(
        async (strings: TemplateStringsArray, ...values: unknown[]) => {
          const text = sql(strings);
          if (text.includes('"FleetCalibrationExtra"')) {
            const extra = extras.get(values[0] as string);
            return extra ? [{ extra }] : [];
          }
          if (text.includes('supp_calibration_gas_readings')) {
            // Matched by asset number and the calibration's yard day, like the real query.
            const day = values[values.length - 1];
            return values[0] === gasForm.asset_number &&
              day === gasForm.submission_date
              ? [{ p: gasForm }]
              : [];
          }
          if (text.includes('row_number()'))
            return [{ pos: 1, total: 1, prev: null, next: null }];
          return [];
        },
      ),
      $executeRaw: jest.fn(
        async (strings: TemplateStringsArray, ...values: unknown[]) => {
          if (sql(strings).includes('INSERT INTO "FleetCalibrationExtra"')) {
            extras.set(values[0] as string, JSON.parse(values[1] as string));
          }
          return 1;
        },
      ),
    },
  };
}

describe('CalibrationService edit keeps the client gas readings', () => {
  const expectClientReadings = (
    readings: Array<{ gas: string; expected?: string }>,
  ) =>
    expect(readings.map((r) => `${r.gas} ${r.expected}`)).toEqual([
      'H2S 25 PPM',
      'CO 100 PPM',
      'LEL 50 % LEL',
      'O2 18 % VOL',
    ]);

  it('shows the readings after an edit that saves the technician and lot', async () => {
    const { prisma } = fakePrisma();
    const service = new CalibrationService(prisma as never);
    const before = await service.getById('CAL-0001');
    expectClientReadings(before.data.readings);

    const after = await service.update(
      'CAL-0001',
      {
        assetCode: 'DHS-4000',
        technician: 'Z.M.',
        lot: '25-4111',
        reason: 'fix technician',
      },
      'A. ADMIN',
    );
    expectClientReadings(after.data.readings);
    expect(after.data.lot).toBe('25-4111');
    expect(after.data.lotExpiry).toBe('2027-12-01');
    expect(after.data.edits[0]).toMatchObject({
      reason: 'fix technician',
      by: 'A. ADMIN',
    });
  });

  it('keeps them when the edit moves the calibration date (no longer matching the form)', async () => {
    const { prisma, extras } = fakePrisma();
    const service = new CalibrationService(prisma as never);
    const after = await service.update('cal-1', {
      assetCode: 'DHS-4000',
      lastCalAt: '2026-06-03T15:00:00.000Z',
      reason: 'date typo',
    });
    expectClientReadings(after.data.readings);
    expect(
      (extras.get('cal-1') as { readings: unknown[] }).readings,
    ).toHaveLength(4);
  });

  it('shows them when an older edit stored a lot but no readings', async () => {
    const { prisma, extras } = fakePrisma();
    extras.set('cal-1', {
      lot: 'TYPED-LOT',
      edits: [{ at: '2026-12-01T00:00:00.000Z', reason: 'old edit' }],
    });
    const service = new CalibrationService(prisma as never);
    const shown = await service.getById('cal-1');
    expectClientReadings(shown.data.readings);
    expect(shown.data.lot).toBe('TYPED-LOT');
  });

  it('a note keeps them too', async () => {
    const { prisma } = fakePrisma();
    const service = new CalibrationService(prisma as never);
    const after = await service.addNote('cal-1', 'checked bottle', 'B. SUP');
    expectClientReadings(after.data.readings);
    expect(after.data.edits[0].reason).toBe('NOTE - checked bottle');
  });
});

describe('client calibrations are read-only', () => {
  const client = 'CAL-H-0a1b2c3d4e5f';
  it('refuses an edit and writes nothing', async () => {
    const { prisma } = fakePrisma(client);
    const service = new CalibrationService(prisma as never);
    await expect(
      service.update(
        client,
        { assetCode: 'DHS-4000', result: 'FAILED', reason: 'x' },
        'A',
      ),
    ).rejects.toMatchObject({
      response: { code: 'CLIENT_RECORD' },
      status: 409,
    });
    expect(prisma.fleetCalibration.update).not.toHaveBeenCalled();
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
  });

  it('still takes a note, a new interval and out of service, and keeps the result the form gives', async () => {
    const { prisma, row, extras } = fakePrisma(client);
    const service = new CalibrationService(prisma as never);
    await service.addNote(client, 'checked bottle', 'A');
    await service.adjustFrequency(client, { frequencyDays: 60 }, 'A');
    await service.markOutOfService(client, 'A');
    expect(row).toMatchObject({
      result: 'PASS',
      status: 'OUT_OF_SERVICE',
      frequencyDays: 60,
      lastCalAt: new Date('2026-06-01T00:00:00.000Z'),
    });
    expect((extras.get('cal-1') as { edits: unknown[] }).edits).toHaveLength(3);
  });
});

describe('calStatusOf (Texas day, read time)', () => {
  const today = '2026-12-28';
  const base = { status: 'CURRENT' as const, result: 'PASS' as const };
  it('never calls a failed calibration or one with no due date current', () => {
    expect(
      calStatusOf(
        {
          ...base,
          result: 'FAILED',
          nextDueAt: new Date('2027-06-01T00:00:00.000Z'),
        },
        today,
      ),
    ).toBe('OUT_OF_SERVICE');
    expect(calStatusOf({ ...base, nextDueAt: null }, today)).toBe(
      'NO_INTERVAL',
    );
  });
  it('a date-only due date is valid through its own day', () => {
    expect(
      calStatusOf(
        { ...base, nextDueAt: new Date('2026-12-28T00:00:00.000Z') },
        today,
      ),
    ).toBe('DUE_SOON');
    expect(
      calStatusOf(
        { ...base, nextDueAt: new Date('2026-12-27T00:00:00.000Z') },
        today,
      ),
    ).toBe('OVERDUE');
    expect(
      calStatusOf(
        { ...base, nextDueAt: new Date('2027-01-27T00:00:00.000Z') },
        today,
      ),
    ).toBe('DUE_SOON');
    expect(
      calStatusOf(
        { ...base, nextDueAt: new Date('2027-01-28T00:00:00.000Z') },
        today,
      ),
    ).toBe('CURRENT');
  });
  it('a stored overdue status goes current again once the date moves (and the reverse)', () => {
    expect(
      calStatusOf(
        {
          status: 'OVERDUE',
          result: 'PASS',
          nextDueAt: new Date('2027-06-01T00:00:00.000Z'),
        },
        today,
      ),
    ).toBe('CURRENT');
  });
  it('due date = the yard day of the calibration plus the interval', () => {
    // Dec 28, 8 PM CST is Dec 29 02:00 UTC: still Dec 28 in Texas.
    expect(dueDateFor(new Date('2026-12-29T02:00:00Z'), 31).toISOString()).toBe(
      '2027-01-28T00:00:00.000Z',
    );
  });
});
