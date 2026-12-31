import { Prisma, TimeEntryCategory, TimeEntryStatus } from '@prisma/client';
import type { CycleCheck } from './cycle-checks';

type Num = Prisma.Decimal | number | null;
/** What the hour rules read from a time entry. */
export type HoursEntry = {
  workDate: Date;
  hours: Num;
  payrollHours?: Num;
  billableHours?: Num;
  billable: boolean;
  category: TimeEntryCategory;
  nonBillableReason?: string | null;
  status: TimeEntryStatus;
};

const DAY = 86_400_000;
export const round2 = (n: number) => Math.round(n * 100) / 100;
const round1 = (n: number) => Math.round(n * 10) / 10;

/** Leave as the client's timesheet writes it: non-billable time with one of these reasons. */
const LEAVE = {
  HOLIDAY: 'holiday',
  SICK: 'sick',
  VACATION: 'vacation',
  PTO: 'vacation',
} as const;
const leaveOf = (e: HoursEntry) =>
  e.category === TimeEntryCategory.NON_BILLABLE
    ? LEAVE[
        (e.nonBillableReason ?? '').trim().toUpperCase() as keyof typeof LEAVE
      ]
    : undefined;

const isApproved = (e: Pick<HoursEntry, 'status'>) =>
  e.status === TimeEntryStatus.APPROVED || e.status === TimeEntryStatus.LOCKED;

/** Billable job time and training: the only time the app works out pay from while the client has not paid the cycle. */
export const inPayBasis = (
  e: Pick<HoursEntry, 'status' | 'billable' | 'category'>,
) =>
  e.billable && isApproved(e) && e.category !== TimeEntryCategory.NON_BILLABLE;

/** The hours that basis pays, rounded as it always was. The calculated overtime is not in it. */
export function payBasis(entries: HoursEntry[]) {
  let rt = 0;
  let ot = 0;
  for (const e of entries.filter(inPayBasis)) {
    const h = Number(e.payrollHours ?? e.billableHours ?? e.hours ?? 0);
    if (e.category === TimeEntryCategory.OVERTIME) ot += h;
    else rt += h;
  }
  return { rt: round1(rt), ot: round1(ot) };
}

/** Pay of one person in a cycle, in whole cents. The parts always add up to the total. */
export type Pay = {
  rt: number;
  ot: number;
  leave: number;
  other: number;
  total: number;
};
const cents = (n: Prisma.Decimal) => n.toDecimalPlaces(2).toNumber();
/** Adds amounts up without losing a cent. */
export const addPay = (values: number[]) =>
  cents(values.reduce((sum, v) => sum.plus(v), new Prisma.Decimal(0)));

/**
 * The one place gross pay is worked out: every screen, total and file that shows it gets it from here.
 * Before there is a pay check: the pay basis at the person's rate; null without a rate, never a made-up one.
 */
export function payFromHours(
  basis: { rt: number; ot: number; leave: number },
  rate: number | null,
  otMultiplier: number,
): Pay | null {
  if (rate == null) return null;
  const at = (hours: number) => new Prisma.Decimal(hours).times(rate);
  const overtime = at(basis.ot).times(otMultiplier);
  const total = cents(at(basis.rt).plus(overtime).plus(at(basis.leave)));
  const ot = cents(overtime);
  const leave = cents(at(basis.leave));
  return { rt: addPay([total, -ot, -leave]), ot, leave, other: 0, total };
}

/** What the client paid: the amounts on the person's checks; null when one of them cannot be read. */
export function payFromChecks(checks: CycleCheck[]): Pay | null {
  if (!checks.every((c) => c.hasPay)) return null;
  const pay = {
    rt: addPay(checks.map((c) => c.regularPay)),
    ot: addPay(checks.map((c) => c.overtimePay)),
    leave: addPay(checks.map((c) => c.ptoPay)),
    other: addPay(checks.map((c) => c.otherPay)),
  };
  return { ...pay, total: addPay([pay.rt, pay.ot, pay.leave, pay.other]) };
}

const dayOf = (d: Date) => Math.floor(d.getTime() / DAY);
/** The Sunday a day's work week starts on; day 0 (Jan 1, 1970) was a Thursday. */
const weekOf = (day: number) => day - ((day + 4) % 7);

/**
 * One person's approved timesheet hours in a cycle. Overtime is worked out: hours worked over `weeklyLimit` in a
 * Sunday-Saturday week (every cycle is two whole ones). Leave is not work, so it never makes overtime.
 */
export function timesheetHours(entries: HoursEntry[], weeklyLimit: number) {
  const sum = { job: 0, otherWork: 0, holiday: 0, sick: 0, vacation: 0 };
  const weeks = new Map<number, { worked: number; marked: number }>();
  const leaveDays = new Set<number>();
  for (const e of entries.filter(isApproved)) {
    const h = Number(e.payrollHours ?? e.hours ?? 0);
    const day = dayOf(e.workDate);
    const leave = leaveOf(e);
    if (leave) {
      sum[leave] += h;
      leaveDays.add(day);
      continue;
    }
    const onJob =
      e.billable &&
      (e.category === TimeEntryCategory.REGULAR ||
        e.category === TimeEntryCategory.OVERTIME);
    sum[onJob ? 'job' : 'otherWork'] += h;
    const week = weeks.get(weekOf(day)) ?? { worked: 0, marked: 0 };
    week.worked += h;
    if (e.category === TimeEntryCategory.OVERTIME) week.marked += h;
    weeks.set(weekOf(day), week);
  }
  // Entries somebody marked as overtime stay overtime in a week under the limit.
  const overtime = [...weeks.values()].reduce(
    (total, w) => total + Math.max(w.marked, w.worked - weeklyLimit, 0),
    0,
  );
  const job = round2(sum.job);
  const otherWork = round2(sum.otherWork);
  return {
    job,
    otherWork,
    worked: round2(job + otherWork),
    overtime: round2(overtime),
    holiday: round2(sum.holiday),
    sick: round2(sum.sick),
    vacation: round2(sum.vacation),
    leaveDays,
  };
}

/** A time-off request's hours inside the cycle, spread evenly over its days: all of them, and those on days the timesheet has no leave for. */
export function requestHours(
  request: { startDate: Date; endDate: Date; hoursRequested: Num },
  cycle: { startDate: Date; endDate: Date },
  leaveDays: ReadonlySet<number> = new Set(),
) {
  const first = dayOf(request.startDate);
  const last = dayOf(request.endDate);
  const perDay =
    Number(request.hoursRequested ?? 0) / Math.max(1, last - first + 1);
  let all = 0;
  let notOnTimesheet = 0;
  for (
    let day = Math.max(first, dayOf(cycle.startDate));
    day <= Math.min(last, dayOf(cycle.endDate));
    day += 1
  ) {
    all += perDay;
    // The same absence is counted once: the timesheet's hours win.
    if (!leaveDays.has(day)) notOnTimesheet += perDay;
  }
  return { all, notOnTimesheet };
}

export type PayrollStatus =
  'PAID' | 'NO_CHECK' | 'BLOCK' | 'REVIEW' | 'READY' | 'EXPORTED';

/** One person's status in a cycle, for Payroll Review, Payroll Export and their files. */
export function payrollStatus(
  person: {
    hasCheck: boolean;
    exported: boolean;
    blocked: boolean;
    toReview: boolean;
  },
  cycle: { paidOn: string | null },
): PayrollStatus {
  // The client has paid the cycle, so nothing in the app can hold it up any more.
  if (cycle.paidOn) return person.hasCheck ? 'PAID' : 'NO_CHECK';
  // In a file for ADP already: a later problem does not take the person out of it.
  if (person.exported) return 'EXPORTED';
  if (person.blocked) return 'BLOCK';
  if (person.toReview) return 'REVIEW';
  return 'READY';
}
