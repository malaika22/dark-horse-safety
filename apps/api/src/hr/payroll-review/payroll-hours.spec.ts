import type { CycleCheck } from './cycle-checks';
import {
  addPay,
  payBasis,
  payFromChecks,
  payFromHours,
  payrollStatus,
  requestHours,
  timesheetHours,
  type HoursEntry,
} from './payroll-hours';

const day = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);
/** Made-up rows. Sep 6, 2026 is a Sunday. */
const entry = (
  ymd: string,
  hours: number,
  more: Partial<HoursEntry> = {},
): HoursEntry => ({
  workDate: day(ymd),
  hours,
  billable: true,
  category: 'REGULAR',
  status: 'APPROVED',
  ...more,
});
const leave = (ymd: string, hours: number, reason: string) =>
  entry(ymd, hours, {
    billable: false,
    category: 'NON_BILLABLE',
    nonBillableReason: reason,
  });

describe('timesheetHours: what the hours were for', () => {
  it('keeps jobs, other work, holiday, sick and vacation apart', () => {
    const h = timesheetHours(
      [
        entry('2026-09-08', 10),
        entry('2026-09-09', 5, { billable: false }),
        entry('2026-09-09', 4, { billable: false, category: 'NON_BILLABLE' }),
        entry('2026-09-10', 9, {
          billable: false,
          category: 'NON_BILLABLE',
          nonBillableReason: 'OFFICE',
        }),
        entry('2026-09-11', 8.25, {
          billable: false,
          category: 'ON_JOB_TRAINING',
        }),
        leave('2026-09-07', 8, 'HOLIDAY'),
        leave('2026-09-14', 7, 'SICK'),
        leave('2026-09-15', 6, 'Vacation'),
      ],
      40,
    );
    expect(h).toMatchObject({
      job: 10,
      otherWork: 26.25,
      worked: 36.25,
      holiday: 8,
      sick: 7,
      vacation: 6,
      overtime: 0,
    });
  });

  it('counts only approved time', () => {
    const h = timesheetHours(
      [
        entry('2026-09-08', 10, { status: 'LOCKED' }),
        entry('2026-09-09', 10, { status: 'PENDING' }),
        entry('2026-09-10', 10, { status: 'MISSING_CO' }),
      ],
      40,
    );
    expect(h.worked).toBe(10);
  });
});

describe('timesheetHours: overtime over 40 h in a Sunday-Saturday week', () => {
  const week = (first: number, hours: number[]) =>
    hours.map((h, i) =>
      entry(`2026-09-${String(first + i).padStart(2, '0')}`, h),
    );
  const overtime = (entries: HoursEntry[]) =>
    timesheetHours(entries, 40).overtime;

  it('exactly 40 is no overtime, anything over is', () => {
    expect(overtime(week(6, [8, 8, 8, 8, 8]))).toBe(0);
    expect(overtime(week(6, [8, 8, 8, 8, 8.25]))).toBe(0.25);
  });

  it('starts a new week on Sunday: Saturday and Sunday are not added up', () => {
    // Sep 12 is a Saturday, Sep 13 a Sunday.
    expect(overtime([entry('2026-09-12', 30), entry('2026-09-13', 30)])).toBe(
      0,
    );
    // Sunday and Saturday of one week are.
    expect(overtime([entry('2026-09-13', 30), entry('2026-09-19', 30)])).toBe(
      20,
    );
  });

  it('never sets a short week against a long one', () => {
    expect(
      overtime([...week(6, [10, 10, 10, 10, 10]), ...week(13, [10])]),
    ).toBe(10);
  });

  it('holiday, sick and vacation are not work, so they make no overtime', () => {
    const h = timesheetHours(
      [...week(6, [10, 10, 10, 10]), leave('2026-09-10', 8, 'HOLIDAY')],
      40,
    );
    expect(h).toMatchObject({ worked: 40, holiday: 8, overtime: 0 });
  });

  it('counts non-billable work and training', () => {
    expect(
      overtime([
        ...week(6, [10, 10, 10]),
        entry('2026-09-10', 10, { billable: false, category: 'NON_BILLABLE' }),
        entry('2026-09-11', 5, {
          billable: false,
          category: 'ON_JOB_TRAINING',
        }),
      ]),
    ).toBe(5);
  });

  it('keeps time somebody marked as overtime, without adding it twice', () => {
    const marked = entry('2026-09-08', 4, { category: 'OVERTIME' });
    expect(overtime([entry('2026-09-07', 10), marked])).toBe(4);
    expect(overtime([...week(6, [10, 10, 10, 10]), marked])).toBe(4);
  });
});

describe('payBasis: what the app pays without a pay check', () => {
  it('stays the approved billable job time, whatever else is counted', () => {
    expect(
      payBasis([
        entry('2026-09-08', 60),
        entry('2026-09-09', 9, { billable: false }),
        entry('2026-09-09', 9, { status: 'PENDING' }),
        entry('2026-09-10', 3, { category: 'OVERTIME' }),
        leave('2026-09-07', 8, 'HOLIDAY'),
        // Marked billable by the client all the same.
        { ...leave('2026-09-07', 8, 'HOLIDAY'), billable: true },
      ]),
    ).toEqual({ rt: 60, ot: 3 });
  });
});

describe('requestHours', () => {
  const cycle = { startDate: day('2026-09-06'), endDate: day('2026-09-19') };
  const sheet = (...entries: HoursEntry[]) =>
    timesheetHours(entries, 40).leaveDays;

  it('leaves out the days the timesheet already has leave on', () => {
    const request = {
      startDate: day('2026-09-07'),
      endDate: day('2026-09-09'),
      hoursRequested: 24,
    };
    expect(requestHours(request, cycle)).toEqual({
      all: 24,
      notOnTimesheet: 24,
    });
    expect(
      requestHours(request, cycle, sheet(leave('2026-09-08', 8, 'VACATION'))),
    ).toEqual({ all: 24, notOnTimesheet: 16 });
    // Work on that day is not leave.
    expect(
      requestHours(request, cycle, sheet(entry('2026-09-08', 8)))
        .notOnTimesheet,
    ).toBe(24);
  });

  it('counts only the part inside the cycle', () => {
    expect(
      requestHours(
        {
          startDate: day('2026-09-18'),
          endDate: day('2026-09-21'),
          hoursRequested: 32,
        },
        cycle,
      ).all,
    ).toBe(16);
  });
});

describe('gross pay', () => {
  it('is worked out in cents, and its parts always add up to it', () => {
    // 1.115 x 3 parts: rounding each on its own would give a cent more than the total.
    const pay = payFromHours({ rt: 0.1, ot: 0.1, leave: 0.1 }, 11.15, 1.5)!;
    expect(pay).toEqual({ rt: 1.11, ot: 1.67, leave: 1.12, other: 0, total: 3.9 });
    expect(addPay([pay.rt, pay.ot, pay.leave])).toBe(pay.total);
    expect(payFromHours({ rt: 8, ot: 2, leave: 0 }, 10, 1.5)?.total).toBe(110);
    expect(payFromHours({ rt: 8, ot: 0, leave: 0 }, null, 1.5)).toBeNull();
    expect(addPay([0.1, 0.2, 0.3])).toBe(0.6);
  });

  it('is the sum of the checks, and not known when one cannot be read', () => {
    const one = { regularPay: 100.1, overtimePay: 0.2, ptoPay: 0, otherPay: 5, hasPay: true } as CycleCheck;
    expect(payFromChecks([one, one])).toEqual({ rt: 200.2, ot: 0.4, leave: 0, other: 10, total: 210.6 });
    expect(payFromChecks([one, { ...one, hasPay: false }])).toBeNull();
  });
});

describe('payrollStatus', () => {
  const open = { paidOn: null };
  const paid = { paidOn: '2026-09-25' };
  const fine = {
    hasCheck: false,
    exported: false,
    blocked: false,
    toReview: false,
  };

  it('a paid cycle is paid, whatever is still open in the app', () => {
    const person = { ...fine, hasCheck: true, blocked: true, toReview: true };
    expect(payrollStatus(person, paid)).toBe('PAID');
    expect(payrollStatus(fine, paid)).toBe('NO_CHECK');
  });

  it('a cycle to be paid goes by its open exceptions', () => {
    expect(payrollStatus({ ...fine, blocked: true }, open)).toBe('BLOCK');
    expect(payrollStatus({ ...fine, toReview: true }, open)).toBe('REVIEW');
    expect(payrollStatus(fine, open)).toBe('READY');
    // Per person: the others in the cycle still have to be exported.
    expect(
      payrollStatus({ ...fine, exported: true, toReview: true }, open),
    ).toBe('EXPORTED');
  });
});
