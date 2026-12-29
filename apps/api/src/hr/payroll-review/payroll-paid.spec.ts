import { ConflictException } from '@nestjs/common';
import { PayCycleService } from '../pay-cycle/pay-cycle.service';
import { SettingsService } from '../../settings/settings.service';
import { PayrollExportController } from './payroll-export.controller';
import { PayrollReviewController } from './payroll-review.controller';
import { PayrollReviewService } from './payroll-review.service';

// Made-up people, hours and pay. Sep 6, 2026 is a Sunday.
const day = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);
const cycle = {
  id: 'c1',
  code: '2026-19',
  label: 'Test cycle',
  startDate: day('2026-09-06'),
  endDate: day('2026-09-19'),
  status: 'OPEN',
  closedAt: null,
  lockAt: null,
  payrollApprovedAt: null,
  payrollReportAt: null,
};
const person = (id: string) => ({
  id,
  code: `PAY-${id}`,
  firstName: 'Test',
  lastName: id,
  displayName: `${id}, TEST`,
  payRate: 10,
  adpEmployeeId: null as string | null,
  supervisor: null,
});
const entry = (employeeId: string, ymd: string, hours: number, more = {}) => ({
  id: `${employeeId}-${ymd}-${hours}`,
  employeeId,
  workDate: day(ymd),
  hours,
  billable: true,
  category: 'REGULAR',
  status: 'APPROVED',
  ...more,
});
const office = { billable: false, category: 'NON_BILLABLE' };
const entries = [
  // A: 50 h worked in one week (45 on jobs), a holiday, and a missing clock-out that would block an unpaid cycle.
  entry('A', '2026-09-08', 45),
  entry('A', '2026-09-09', 5, office),
  entry('A', '2026-09-07', 8, { ...office, nonBillableReason: 'HOLIDAY' }),
  entry('B', '2026-09-08', 8.33),
  entry('C', '2026-09-08', 8),
];
const check = (name: string, hours: object) => ({
  recordKey: name,
  payload: { employee_name: `${name}, TEST`, gross_pay: 700, ...hours },
});

function fake({
  paid = false,
  checks = [] as ReturnType<typeof check>[],
  adp = null as string | null,
  timeOff = [] as object[],
  sheet = entries,
} = {}) {
  const writes = jest.fn(() => Promise.resolve({ ...cycle, count: 0 }));
  const known: Record<string, Record<string, unknown>> = {
    payCycle: {
      findUnique: () => Promise.resolve(cycle),
      update: writes,
    },
    employee: {
      findMany: () =>
        Promise.resolve(
          ['A', 'B', 'C', 'D', 'E'].map((id) => ({
            ...person(id),
            adpEmployeeId: adp,
          })),
        ),
    },
    timeEntry: { findMany: () => Promise.resolve(sheet), updateMany: writes },
    timeOffRequest: {
      findMany: () => Promise.resolve(timeOff),
      count: () => Promise.resolve(0),
    },
    handoffRecord: {
      findFirst: () =>
        Promise.resolve(
          paid ? { payload: { check_date: '2026-09-25' } } : null,
        ),
      findMany: () => Promise.resolve(checks),
    },
  };
  const prisma = new Proxy(
    {},
    {
      get: (_, model: string) => {
        if (model === 'then') return undefined;
        if (model === '$queryRaw')
          return (sql: TemplateStringsArray) =>
            Promise.resolve(
              paid && sql.join('').includes('supp_pay_cycles')
                ? [{ code: '2026-19', checkDate: '2026-09-25' }]
                : [],
            );
        if (model === '$transaction')
          return (work: unknown[] | ((tx: unknown) => unknown)) =>
            Array.isArray(work) ? Promise.all(work) : work(prisma);
        return new Proxy(known[model] ?? {}, {
          get: (target, method: string) =>
            target[method] ??
            (() => Promise.resolve(/Many$/.test(method) ? [] : null)),
        });
      },
    },
  ) as never;
  const service = new PayrollReviewService(prisma);
  return {
    prisma,
    service,
    writes,
    review: new PayrollReviewController(service),
    exports: new PayrollExportController(service),
  };
}
const admin = { id: 'u1', email: 'a@example.com' } as never;
const paidCycle = {
  paid: true,
  checks: [
    check('A', { unclassified_hours: 60 }),
    check('B', { unclassified_hours: 8.33 }),
    // Salaried: a check with no hours; and somebody paid with no timesheet.
    check('D', {}),
    check('E', { unclassified_hours: 70 }),
  ],
};
const missingClockOut = entry('A', '2026-09-10', 0, { status: 'MISSING_CO' });
const query = { cycleId: 'c1' } as never;
const statuses = (res: {
  data: { items: { code: string; status: string }[] };
}) => Object.fromEntries(res.data.items.map((r) => [r.code, r.status]));

describe('a cycle the client has paid', () => {
  const setup = () =>
    fake({ ...paidCycle, sheet: [...entries, missingClockOut] });

  it('is Paid on Payroll Review and Payroll Export, with no error for a missing ADP number', async () => {
    const { review, exports } = setup();
    const onReview = statuses(await review.list(query));
    expect(onReview).toEqual({
      'PAY-A': 'PAID',
      'PAY-B': 'PAID',
      // On the timesheet, but the client's payroll has no check for them.
      'PAY-C': 'NO_CHECK',
      'PAY-D': 'PAID',
      'PAY-E': 'PAID',
    });
    expect(statuses(await exports.list(query))).toEqual(onReview);

    const figures = (await review.kpi('c1')).data;
    expect(figures).toMatchObject({
      paidOn: '2026-09-25',
      cycleStatus: 'PAID SEP 25, 2026',
      canLock: false,
      missingAdp: null,
      statuses: { PAID: 4, NO_CHECK: 1 },
    });
    expect((await exports.kpi('c1')).data).toEqual(figures);
  });

  it('cannot be approved, locked, unlocked or exported (409), and nothing is written', async () => {
    const { prisma, service, review, exports, writes } = setup();
    const cycles = new PayCycleService(prisma);
    for (const act of [
      () => review.approve(admin, 'c1'),
      () => review.lock(admin, 'c1'),
      () => review.lockPreview('c1'),
      () => exports.confirm('c1'),
      () => exports.exportNow('c1', admin),
      () => review.unlockPreview('c1'),
      () => service.unlockCycle('c1', 'Wrong hours', admin),
      () => cycles.closeCycle('c1', admin),
      () => cycles.reopenCycle('c1', 'Wrong hours', admin),
    ]) {
      const error = await act().then(
        () => null,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).message).toContain(
        "already paid: the client's pay checks are dated Sep 25, 2026",
      );
    }
    expect(writes).not.toHaveBeenCalled();
  });

  it('shows the paid hours beside the timesheet, and says so when there are none', async () => {
    const rows = (await setup().review.list(query)).data.items;
    const row = (code: string) => rows.find((r) => r.code === code);
    expect(row('PAY-A')).toMatchObject({
      jobHours: 45,
      otherWorkHours: 5,
      workedHours: 50,
      rtHours: 40,
      otHours: 10,
      holidayHours: 8,
      totalHours: 58,
      paidHours: 60,
      gross: 700,
    });
    expect(row('PAY-C')).toMatchObject({ totalHours: 8, paidHours: null });
    expect(row('PAY-D')).toMatchObject({ totalHours: 0, paidHours: 0 });
    // The check does not split its hours, so none of them are called regular or overtime.
    expect(row('PAY-E')).toMatchObject({
      workedHours: 0,
      totalHours: 0,
      paidHours: 70,
      hoursFromChecks: false,
    });
  });

  it('takes overtime from a check that gives it, and never counts it twice', async () => {
    const split = { regular_hours: 44, overtime_hours: 6, pto_hours: 8 };
    const { review } = fake({
      paid: true,
      checks: [check('A', split), check('E', split)],
    });
    const rows = (await review.list(query)).data.items;
    // On the timesheet: the hours stay the timesheet's (10 would be calculated), the overtime is the check's.
    expect(rows.find((r) => r.code === 'PAY-A')).toMatchObject({
      workedHours: 50,
      rtHours: 44,
      otHours: 6,
      totalHours: 58,
      paidHours: 58,
    });
    expect(rows.find((r) => r.code === 'PAY-E')).toMatchObject({
      hoursFromChecks: true,
      workedHours: 50,
      rtHours: 44,
      otHours: 6,
      ptoHours: 8,
      totalHours: 58,
      paidHours: 58,
    });
    expect((await review.kpi('c1')).data.overtimeFromChecks).toBe(true);
  });
});

describe('the figures on top', () => {
  it.each([
    ['paid', paidCycle],
    ['not paid', {}],
  ])(
    '%s: every total is the sum of the rows, and regular + overtime = worked',
    async (_, setup) => {
      const { review } = fake(setup);
      const { hours } = (await review.kpi('c1')).data;
      const rows = (await review.list(query)).data.items;
      const sum = (f: (r: (typeof rows)[number]) => number | null) =>
        rows.reduce((total, r) => total + (f(r) ?? 0), 0);
      expect(hours.job).toBeCloseTo(
        sum((r) => r.jobHours),
        6,
      );
      expect(hours.otherWork).toBeCloseTo(
        sum((r) => r.otherWorkHours),
        6,
      );
      expect(hours.overtime).toBeCloseTo(
        sum((r) => r.otHours),
        6,
      );
      expect(hours.total).toBeCloseTo(
        sum((r) => r.totalHours),
        6,
      );
      expect(hours.paid).toBeCloseTo(
        sum((r) => r.paidHours),
        6,
      );
      for (const r of rows) {
        expect(r.rtHours + r.otHours).toBeCloseTo(r.workedHours, 6);
        expect(r.paidHours !== null || r.status !== 'PAID').toBe(true);
      }
    },
  );
});

describe('a cycle that is still to be paid', () => {
  it('asks once for the missing ADP numbers, and both pages give the same status', async () => {
    const { review, exports } = fake({ sheet: [...entries, missingClockOut] });
    const onReview = statuses(await review.list(query));
    expect(onReview).toEqual({
      'PAY-A': 'BLOCK',
      'PAY-B': 'READY',
      'PAY-C': 'READY',
    });
    expect(statuses(await exports.list(query))).toEqual(onReview);
    expect((await exports.kpi('c1')).data).toMatchObject({
      paidOn: null,
      missingAdp: { people: 3, firstEmployeeId: 'A' },
    });
  });

  it('pays the approved job hours only, on the page and in the ADP file', async () => {
    const { review, exports } = fake({ adp: 'X1' });
    const a = (await review.list(query)).data.items.find(
      (r) => r.code === 'PAY-A',
    );
    // 45 h on jobs x 10; not the 5 h of office time, the holiday or the 10 h of calculated overtime.
    expect(a).toMatchObject({ workedHours: 50, otHours: 10, gross: 450 });

    const confirm = (await exports.confirm('c1')).data;
    expect(confirm.totalHours).toBe('61.3 h');
    expect(confirm.warning).toMatch(/13\.03 h of other work and leave/);
    const file = (await exports.exportNow('c1', admin)).data;
    if (!file.ok) throw new Error('no file');
    expect(file.csv.split('\n')[1]).toBe(
      'T. A,PAY-A,X1,2026-19,45.0,0.0,0.0,0.0,450.00,',
    );
  });

  it('does not count a holiday twice when a time-off request covers the same day', async () => {
    const request = {
      employeeId: 'A',
      type: 'HOLIDAY',
      hoursRequested: 8,
      startDate: day('2026-09-07'),
      endDate: day('2026-09-07'),
    };
    const { review } = fake({
      timeOff: [request, { ...request, employeeId: 'B' }],
    });
    const rows = (await review.list(query)).data.items;
    expect(rows.find((r) => r.code === 'PAY-A')?.holidayHours).toBe(8);
    expect(rows.find((r) => r.code === 'PAY-B')?.holidayHours).toBe(8);
  });
});

it('Settings cannot record an export of a paid cycle', async () => {
  const { prisma, writes } = fake(paidCycle);
  const settings = Object.assign(Object.create(SettingsService.prototype), {
    prisma: new Proxy(prisma as object, {
      get: (target, model: string) =>
        model === 'payCycle'
          ? { findFirst: () => Promise.resolve(cycle), update: writes }
          : (target as Record<string, unknown>)[model],
    }),
    ensure: () => Promise.resolve(),
  }) as SettingsService;
  await expect(settings.exportPayroll()).rejects.toThrow(ConflictException);
  expect(writes).not.toHaveBeenCalled();
});
