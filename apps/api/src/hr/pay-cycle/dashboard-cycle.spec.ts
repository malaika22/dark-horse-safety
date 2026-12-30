import { toCycleCheck } from '../payroll-review/cycle-checks';
import { NotFoundException } from '@nestjs/common';
import { opsPayCycle } from '../../operations/common/cycle-work-orders';
import { OpsDashboardService } from '../../operations/dashboard/ops-dashboard.service';
import { HrCockpitService } from '../dashboard/hr-cockpit.service';
import { PayrollReviewService } from '../payroll-review/payroll-review.service';
import { dashboardCycle, latestCycleWithData } from './cycle-calendar';

const both = (id: string) => ({ id, jobs: 89, time: 152 });
const jobsOnly = (id: string) => ({ id, jobs: 29, time: 0 });
const timeOnly = (id: string) => ({ id, jobs: 0, time: 1 });

describe('latestCycleWithData', () => {
  it('stays on the current cycle once it has any job or time entry', () => {
    expect(latestCycleWithData('now', [jobsOnly('now'), both('old')])).toBe('now');
    expect(latestCycleWithData('now', [timeOnly('now'), both('old')])).toBe('now');
  });

  it('falls back to the latest cycle with both jobs and time entries', () => {
    expect(latestCycleWithData('now', [jobsOnly('c20'), both('c19'), both('c18')])).toBe('c19');
  });

  it('falls back to the latest with either when none has both', () => {
    expect(latestCycleWithData('now', [jobsOnly('c20'), timeOnly('c19')])).toBe('c20');
  });

  it('skips a cycle holding only a stray entry, with or without a stray job', () => {
    const client = [jobsOnly('c20'), both('c19')];
    expect(latestCycleWithData('now', [timeOnly('c26'), ...client])).toBe('c19');
    expect(latestCycleWithData('now', [{ id: 'c26', jobs: 1, time: 1 }, ...client])).toBe('c19');
    // A small cycle still counts when no fuller one exists.
    expect(latestCycleWithData('now', [timeOnly('c26'), { id: 'c25', jobs: 1, time: 1 }])).toBe('c25');
  });

  it('gives the current cycle when nothing has data', () => {
    expect(latestCycleWithData('now', [])).toBe('now');
  });
});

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
const c19 = cycle('c19', '1999-09-05', '1999-09-18', 'CLOSED');
const empty = cycle('empty', '1999-10-03', '1999-10-16', 'UPCOMING');

/** Every other model answers "nothing". */
function fakePrisma(withData: unknown[], extra: Record<string, unknown> = {}) {
  const none: Record<string, unknown> = { count: 0, findMany: [], groupBy: [], findUnique: null, aggregate: { _sum: {}, _min: {}, _max: {} } };
  const known: Record<string, unknown> = {
    // The cycle query; the dashboards' other raw queries read card counts.
    $queryRaw: jest.fn((sql: TemplateStringsArray | { sql: string }) => Promise.resolve(('sql' in sql ? sql.sql : sql.join('')).includes('"PayCycle"') ? withData : [])),
    payCycle: {
      findFirst: () => Promise.resolve(current),
      findUnique: ({ where }: { where: { id: string } }) =>
        Promise.resolve([current, c19, empty].find((c) => c.id === where.id) ?? null),
      updateMany: () => Promise.resolve({ count: 0 }),
    },
    ...extra,
  };
  return new Proxy(known, {
    get: (target, model: string) =>
      target[model] ?? new Proxy({}, { get: (_, method: string) => () => Promise.resolve(none[method]) }),
  }) as never;
}

describe('dashboardCycle', () => {
  const now = new Date();

  it('shows a picked cycle even when it is empty, and refuses an unknown one', async () => {
    const { period } = await dashboardCycle(fakePrisma([both('c19')]), now, 'empty');
    expect(period).toMatchObject({ id: 'empty', isCurrent: false, latestId: 'c19', current: { id: 'now' } });
    const picked = await dashboardCycle(fakePrisma([both('c19')]), now, 'now');
    expect(picked.period).toMatchObject({ id: 'now', isCurrent: true, latestId: 'c19' });
    await expect(dashboardCycle(fakePrisma([]), now, 'nope')).rejects.toThrow(NotFoundException);
  });

  it('puts the HR and Operations dashboards, payroll and billing on the same older cycle', async () => {
    const prisma = fakePrisma([both('c19')]);
    const hr = await new HrCockpitService(prisma).cockpit({ id: 'u1' } as never);
    const ops = await new OpsDashboardService(prisma, { count: () => Promise.resolve(0) } as never, {} as never, {} as never, { counts: () => Promise.resolve([]) } as never).operations();
    expect(hr.data.period).toMatchObject({ id: 'c19', state: 'LOCKED', isCurrent: false });
    expect(ops.data.period).toEqual(hr.data.period);
    expect(hr.data.cycle).toMatchObject({ code: 'c19', lockIn: 'LOCKED' });

    const review = new PayrollReviewService(prisma) as unknown as { resolveCycle(): Promise<{ id: string }> };
    expect((await review.resolveCycle()).id).toBe('c19');
    expect((await opsPayCycle(prisma)).cycle?.id).toBe('c19');
  });

  it('gives gross payroll on the main dashboard to admins, and no pay at all to anyone else', async () => {
    const answer = async (role: string) => {
      const prisma = fakePrisma([both('c19')], {
        user: { findUnique: () => Promise.resolve({ role, status: 'ACTIVE' }) },
        payCycle: {
          findFirst: () => Promise.resolve(current),
          findUnique: () => Promise.resolve(c19),
          updateMany: () => Promise.resolve({ count: 0 }),
          findMany: () => Promise.resolve([c19]),
        },
        handoffRecord: {
          count: () => Promise.resolve(0),
          findFirst: () => Promise.resolve({ payload: { check_date: '1999-09-24' } }),
          findMany: () => Promise.resolve([{ recordKey: 'k1', payload: { employee_name: 'T', regular_hours: 12, gross_pay: 31337 } }]),
        },
        employee: { count: () => Promise.resolve(1), findMany: () => Promise.resolve([{ id: 'e1', code: 'PAY-T', displayName: 'T' }]) },
        restrictedRecord: { findMany: () => Promise.resolve([]) },
      });
      return (await new OpsDashboardService(prisma, {} as never, {} as never, {} as never, {} as never).main({ id: 'u1' })).data;
    };
    expect((await answer('ADMIN')).gross).toMatchObject({ value: 31337, source: 'PAY_CHECKS', people: 1 });
    for (const role of ['SUPERVISOR', 'OPERATOR']) {
      const data = await answer(role);
      expect(data).not.toHaveProperty('gross');
      expect(JSON.stringify(data)).not.toMatch(/31337|gross|PAY_CHECKS/);
    }
  });

  it('payroll says why it opened on an older cycle, and each empty cycle leads to the worked one', async () => {
    const review = new PayrollReviewService(fakePrisma([both('c19')]));
    expect((await review.kpi()).data).toMatchObject({ cycleId: 'c19', currentIsEmpty: true, currentCycle: { id: 'now' }, latestWithData: null });
    expect((await review.kpi('now')).data).toMatchObject({ currentIsEmpty: false, currentCycle: null, latestWithData: { id: 'c19' } });
    expect((await review.kpi('empty')).data).toMatchObject({ currentIsEmpty: false, currentCycle: { id: 'now' }, latestWithData: { id: 'c19' } });
  });

  it('never approves, locks, unlocks or exports a cycle that was not named', async () => {
    const review = new PayrollReviewService(fakePrisma([both('c19')]));
    const actor = { id: 'u1' } as never;
    await expect(review.approve(undefined, actor)).rejects.toThrow('Choose a pay cycle first');
    await expect(review.lockCycle(undefined, actor)).rejects.toThrow('Choose a pay cycle first');
    await expect(review.unlockCycle(undefined, 'a reason', actor)).rejects.toThrow('Choose a pay cycle first');
    await expect(review.adpExportNow(undefined, actor)).rejects.toThrow('Choose a pay cycle first');
  });

  it('takes the older cycle\'s gross payroll from its pay checks, and never shows $0 for hours with no pay on file', async () => {
    const none = () => Promise.resolve([]);
    const extra = {
      user: { findUnique: () => Promise.resolve({ role: 'ADMIN', status: 'ACTIVE' }) },
      timeEntry: {
        groupBy: () => Promise.resolve([{ employeeId: 'e1', category: 'REGULAR', status: 'LOCKED', billable: true, _sum: { hours: 10 }, _count: { _all: 1 } }]),
        findMany: () => Promise.resolve([{ id: 't1', employeeId: 'e1', category: 'REGULAR', status: 'LOCKED', billable: true, hours: 10, workDate: c19.startDate }]),
        aggregate: () => Promise.resolve({ _min: {}, _max: {} }),
      },
      employee: { count: () => Promise.resolve(1), findMany: () => Promise.resolve([{ id: 'e1', code: 'PAY-T', displayName: 'T', payRate: null, firstName: 'Test', lastName: 'Person' }]) },
    };
    const cockpit = async (more = {}) =>
      (await new HrCockpitService(fakePrisma([both('c19')], { ...extra, ...more })).cockpit({ id: 'u1' } as never)).data.gross;
    expect(await cockpit()).toMatchObject({ source: 'TIME_ENTRIES', hours: 10, total: null, regular: { value: null } });

    const handoffRecord = {
      count: () => Promise.resolve(0),
      findFirst: () => Promise.resolve({ payload: { check_date: '1999-09-24' } }),
      findMany: () => Promise.resolve([{ recordKey: 'k1', payload: { employee_name: 'T', regular_hours: 12, gross_pay: 300 } }]),
    };
    expect(await cockpit({ handoffRecord, restrictedRecord: { findMany: none } })).toMatchObject({ source: 'PAY_CHECKS', hours: 12, total: 300 });
  });
});

describe('pay checks that do not split their hours', () => {
  it('keeps the unsplit hours apart, so the dashboard does not claim zero overtime', () => {
    const check = toCycleCheck({
      unclassified_hours: 70,
      gross_pay: 1000,
      other_pay: 100,
    });
    expect(check).toMatchObject({
      regularHours: 70,
      unclassifiedHours: 70,
      overtimeHours: 0,
      regularPay: 900,
      otherPay: 100,
      gross: 1000,
    });
    expect(
      toCycleCheck({ regular_hours: 70, gross_pay: 1000 }).unclassifiedHours,
    ).toBe(0);
  });
});
