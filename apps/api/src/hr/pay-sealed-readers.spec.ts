import { randomBytes } from 'crypto';
import { HrCockpitService } from './dashboard/hr-cockpit.service';
import { EmployeesService } from './employees/employees.service';
import {
  EDITS_DATASET,
  encryptRow,
  payRates,
} from './employees/restricted.service';
import { PayCycleService } from './pay-cycle/pay-cycle.service';
import {
  cycleChecks,
  PAY_DATASET,
  sealedAmount,
} from './payroll-review/cycle-checks';

/**
 * Pay is plain until scripts/seal-pay.cjs has run, sealed after, and both while it runs. Every reader must give
 * the same answer in the three states, and "not available" (never 0) for sealed pay on a server with no key.
 */
type Json = Record<string, unknown>;
type Where = {
  dataset: string;
  keyId?: string;
  recordKey: { in: string[] };
};
const key = randomBytes(32);
const sealed = (dataset: string, recordKey: string, value: Json) => ({
  dataset,
  recordKey,
  ...encryptRow(key, dataset, recordKey, value),
});
/** RestrictedRecord as the readers query it; counts the queries. */
function restricted(rows: ReturnType<typeof sealed>[]) {
  const findMany = jest.fn(({ where }: { where: Where }) =>
    Promise.resolve(
      rows.filter(
        (row) =>
          row.dataset === where.dataset &&
          (where.keyId === undefined || row.keyId === where.keyId) &&
          where.recordKey.in.includes(row.recordKey),
      ),
    ),
  );
  return { findMany };
}

// Two made-up pay checks of one check date.
const CHECKS = [
  { recordKey: 'A|1', hours: 10, gross: 300 },
  { recordKey: 'B|2', hours: 20, gross: 450.5 },
];
const STATES = ['plain', 'sealed', 'half way'] as const;
type StateName = (typeof STATES)[number];
/** Which of the two rows are sealed (and so have no plain amount) in each state. */
const isSealed = (state: StateName, index: number) =>
  state === 'sealed' || (state === 'half way' && index === 0);

function checkRows(state: StateName) {
  return {
    handoff: CHECKS.map((check, i) => ({
      id: `h${i}`,
      recordKey: check.recordKey,
      payload: {
        employee_name: 'T',
        check_date: '2026-10-09',
        regular_hours: check.hours,
        ...(isSealed(state, i) ? {} : { gross_pay: check.gross }),
      },
    })),
    sealed: CHECKS.filter((_, i) => isSealed(state, i)).map((check) =>
      sealed(PAY_DATASET, `payroll_check|${check.recordKey}`, {
        gross_pay: check.gross,
      }),
    ),
  };
}

describe('pay readers in the plain, sealed and half-way states', () => {
  const saved = process.env.RESTRICTED_DATA_KEY;
  beforeEach(() => (process.env.RESTRICTED_DATA_KEY = key.toString('base64')));
  afterAll(() => {
    if (saved === undefined) delete process.env.RESTRICTED_DATA_KEY;
    else process.env.RESTRICTED_DATA_KEY = saved;
  });

  describe.each(STATES)('%s', (state) => {
    it('work order gross pay', async () => {
      const plain = state === 'plain' ? 1234.5 : undefined;
      const rows =
        state === 'plain'
          ? []
          : [sealed(PAY_DATASET, 'work_order|S1', { gross_pay: 1234.5 })];
      const prisma = { restrictedRecord: restricted(rows) } as never;
      expect(
        await sealedAmount(prisma, 'work_order', 'S1', 'gross_pay', plain),
      ).toBe(1234.5);

      delete process.env.RESTRICTED_DATA_KEY;
      // Without the key only a plain copy can be read; a sealed amount is not available, and never 0.
      expect(
        await sealedAmount(prisma, 'work_order', 'S1', 'gross_pay', plain),
      ).toBe(plain);
    });

    it('employee pay checks, with one query for the whole list', async () => {
      const { handoff, sealed: rows } = checkRows(state);
      const restrictedRecord = restricted(rows);
      const prisma = {
        employee: {
          findUnique: () => Promise.resolve({ code: 'PAY-T', displayName: 'T' }),
        },
        handoffRecord: { findMany: () => Promise.resolve(handoff) },
        restrictedRecord,
      };
      const service = new EmployeesService(
        prisma as never,
        null as never,
        null as never,
        null as never,
        null as never,
        null as never,
      );
      const gross = async () =>
        (await service.payChecks('e1')).data
          .map((check) => check.gross)
          .sort();
      expect(await gross()).toEqual([300, 450.5]);
      expect(restrictedRecord.findMany).toHaveBeenCalledTimes(1);

      delete process.env.RESTRICTED_DATA_KEY;
      const noKey = (await service.payChecks('e1')).data;
      for (const [i, check] of CHECKS.entries()) {
        const row = noKey.find((r) => r.id === `h${i}`);
        expect(row?.gross).toBe(isSealed(state, i) ? null : check.gross);
      }
    });

    it('pay cycle checks (payroll review and export)', async () => {
      const { handoff, sealed: rows } = checkRows(state);
      const prisma = {
        handoffRecord: {
          findFirst: () =>
            Promise.resolve({ payload: { check_date: '2026-10-09' } }),
          findMany: () => Promise.resolve(handoff),
        },
        restrictedRecord: restricted(rows),
      } as never;
      const checks = await cycleChecks(prisma, '2026-20');
      expect(checks.map((c) => [c.hasPay, c.gross])).toEqual([
        [true, 300],
        [true, 450.5],
      ]);

      delete process.env.RESTRICTED_DATA_KEY;
      // hasPay false is what payroll review shows as "not known".
      expect(
        (await cycleChecks(prisma, '2026-20')).map((c) => c.hasPay),
      ).toEqual(CHECKS.map((_, i) => !isSealed(state, i)));
    });

    it('pay cycle totals', async () => {
      const cycles = CHECKS.map((check, i) => ({
        code: `2026-0${i}`,
        totalAmount: isSealed(state, i) ? null : check.gross,
      }));
      const prisma = {
        $queryRaw: () =>
          Promise.resolve(
            cycles.map((cycle, i) => ({
              recordKey: `f|${i}`,
              code: cycle.code,
            })),
          ),
        restrictedRecord: restricted(
          CHECKS.map((check, i) =>
            sealed(PAY_DATASET, `supp_pay_cycles|f|${i}`, {
              totalAmount: check.gross,
            }),
          ).filter((_, i) => isSealed(state, i)),
        ),
      };
      const service = new PayCycleService(prisma as never) as unknown as {
        cycleAmounts(rows: typeof cycles): Promise<Map<string, number>>;
      };
      expect([...(await service.cycleAmounts(cycles))]).toEqual([
        ['2026-00', 300],
        ['2026-01', 450.5],
      ]);

      delete process.env.RESTRICTED_DATA_KEY;
      // A cycle with no readable total is left out: the page shows "—", not $0.
      expect([...(await service.cycleAmounts(cycles)).keys()]).toEqual(
        cycles.filter((_, i) => !isSealed(state, i)).map((c) => c.code),
      );
    });

    it('gross payroll on the HR dashboard (the main dashboard reads the same)', async () => {
      const { handoff, sealed: rows } = checkRows(state);
      const prisma = cockpitPrisma({
        handoffRecord: {
          count: () => Promise.resolve(0),
          findFirst: () =>
            Promise.resolve({ payload: { check_date: '2026-10-09' } }),
          findMany: () => Promise.resolve(handoff),
        },
        employee: {
          count: () => Promise.resolve(1),
          findMany: () =>
            Promise.resolve([{ id: 'e1', code: 'PAY-T', displayName: 'T' }]),
        },
        restrictedRecord: restricted(rows),
      });
      const gross = async () =>
        (await new HrCockpitService(prisma).cockpit({ id: 'u1' } as never)).data
          .gross;
      expect(await gross()).toMatchObject({
        source: 'PAY_CHECKS',
        hours: 30,
        total: 750.5,
      });

      delete process.env.RESTRICTED_DATA_KEY;
      // All of it plain: the total. Any of it sealed and no key: not available, not a part of the total, not $0.
      expect((await gross())?.total).toBe(state === 'plain' ? 750.5 : null);
    });
  });

  it('pay rates: one query for every person, and a count of the rows this server cannot open', async () => {
    const rows = [
      sealed(EDITS_DATASET, 'PAY-1', { pay_rate_from_checks: '21.5' }),
      sealed(EDITS_DATASET, 'EMP-2', {
        pay_rate: '$30.00',
        pay_rate_from_checks: '1',
      }),
    ];
    const restrictedRecord = restricted(rows);
    const prisma = { restrictedRecord } as never;
    const codes = ['PAY-1', 'EMP-2', 'EMP-3'];
    expect(await payRates(prisma, codes)).toEqual({
      rates: new Map([
        ['PAY-1', 21.5],
        ['EMP-2', 30],
      ]),
      unreadable: 0,
    });
    expect(restrictedRecord.findMany).toHaveBeenCalledTimes(1);

    delete process.env.RESTRICTED_DATA_KEY;
    expect(await payRates(prisma, codes)).toEqual({
      rates: new Map(),
      unreadable: 2,
    });
    process.env.RESTRICTED_DATA_KEY = randomBytes(32).toString('base64');
    expect((await payRates(prisma, codes)).unreadable).toBe(2);
  });

  it('gross payroll from hours and rates says for how many people it is not known while a rate cannot be opened', async () => {
    const people = [
      { id: 'e1', code: 'PAY-1', payRate: null, firstName: 'A', lastName: 'B' },
      { id: 'e2', code: 'EMP-2', payRate: 10, firstName: 'C', lastName: 'D' },
    ];
    const prisma = cockpitPrisma({
      timeEntry: {
        groupBy: () =>
          Promise.resolve(
            people.map((p) => ({
              employeeId: p.id,
              category: 'REGULAR',
              status: 'LOCKED',
              billable: true,
              _sum: { hours: 10 },
              _count: { _all: 1 },
            })),
          ),
        findMany: () =>
          Promise.resolve(
            people.map((p) => ({
              id: p.id,
              employeeId: p.id,
              category: 'REGULAR',
              status: 'LOCKED',
              billable: true,
              hours: 10,
              workDate: new Date('1999-09-08T00:00:00.000Z'),
            })),
          ),
        aggregate: () => Promise.resolve({ _min: {}, _max: {} }),
      },
      employee: {
        count: () => Promise.resolve(2),
        findMany: () => Promise.resolve(people),
      },
      restrictedRecord: restricted([
        sealed(EDITS_DATASET, 'PAY-1', { pay_rate_from_checks: '20' }),
      ]),
    });
    const gross = async () =>
      (await new HrCockpitService(prisma).cockpit({ id: 'u1' } as never)).data
        .gross;
    // Half way: one rate sealed, one still in the plain column.
    expect(await gross()).toMatchObject({ total: 300, withoutPay: 0 });
    delete process.env.RESTRICTED_DATA_KEY;
    // The same as on Payroll: the one that is known, and that one person is missing in it.
    expect(await gross()).toMatchObject({ total: 100, withoutPay: 1, techs: 2 });
  });
});

/**
 * The HR dashboard's database with one admin, today's cycle and an older closed one that has the data (as in
 * pay-cycle/dashboard-cycle.spec.ts); every other model answers "nothing".
 */
function cockpitPrisma(extra: Record<string, unknown>) {
  const cycle = (id: string, start: string, end: string, status: string) => ({
    id,
    code: id,
    label: id,
    cycleNumber: 1,
    startDate: new Date(`${start}T00:00:00.000Z`),
    endDate: new Date(`${end}T00:00:00.000Z`),
    status,
    closedAt: null,
    lockAt: null,
  });
  const current = cycle('now', '2000-01-02', '2099-01-03', 'OPEN');
  const older = cycle('c1', '1999-09-05', '1999-09-18', 'CLOSED');
  const none: Record<string, unknown> = {
    count: 0,
    findMany: [],
    groupBy: [],
    findUnique: null,
    aggregate: { _sum: {}, _min: {}, _max: {} },
  };
  const known: Record<string, unknown> = {
    $queryRaw: jest.fn((sql: TemplateStringsArray) =>
      Promise.resolve(
        sql.join('').includes('"PayCycle"')
          ? [{ id: 'c1', jobs: 89, time: 152 }]
          : [],
      ),
    ),
    payCycle: {
      findFirst: () => Promise.resolve(current),
      findUnique: ({ where }: { where: { id: string } }) =>
        Promise.resolve(where.id === 'c1' ? older : current),
      updateMany: () => Promise.resolve({ count: 0 }),
    },
    user: {
      findUnique: () => Promise.resolve({ role: 'ADMIN', status: 'ACTIVE' }),
    },
    ...extra,
  };
  return new Proxy(known, {
    get: (target, model: string) =>
      target[model] ??
      new Proxy(
        {},
        { get: (_, method: string) => () => Promise.resolve(none[method]) },
      ),
  }) as never;
}
