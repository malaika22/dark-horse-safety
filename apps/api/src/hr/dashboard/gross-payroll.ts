import { TimeEntryCategory, TimeOffStatus, type PayCycle } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import { payRates } from '../employees/restricted.service';
import { cycleChecks } from '../payroll-review/cycle-checks';
import { inPayBasis } from '../payroll-review/payroll-hours';

const num = (v: unknown) => (v == null ? 0 : Number(v));

/**
 * Company gross payroll of a cycle. Pay data: call it for admins only, and leave it out of every other answer.
 * The pay checks issued for the cycle are what was paid (Payroll Review's rule); hours × rate only without them.
 */
export async function grossPayroll(prisma: PrismaService, cycle: Pick<PayCycle, 'code' | 'startDate' | 'endDate'>) {
  const checks = await cycleChecks(prisma, cycle.code);
  return checks.length ? fromChecks(checks) : fromHours(prisma, cycle);
}

type Part = { hours: number; value: number };
type Parts = { regular: Part; overtime: Part; pto: Part; other: Part };

/** `readable` false: a part of the pay can't be read (no rate on file, or sealed and no key). A part is not the total. */
function figures({ regular, overtime, pto, other }: Parts, readable: boolean) {
  const parts = [regular, overtime, pto, other];
  const value = parts.reduce((sum, part) => sum + part.value, 0);
  // Hours but no pay found: not available, never $0.
  const noPay = !readable || (value === 0 && regular.hours + overtime.hours + pto.hours > 0);
  const pay = (part: Part) => ({ hours: part.hours, value: noPay ? null : part.value });
  return {
    total: noPay ? null : value,
    // Every hour paid, as "Paid hours" on Payroll Review.
    hours: parts.reduce((sum, part) => sum + part.hours, 0),
    regular: pay(regular),
    overtime: pay(overtime),
    pto: pay(pto),
    other: pay(other).value,
  };
}

function fromChecks(checks: Awaited<ReturnType<typeof cycleChecks>>) {
  const sum = (f: (c: (typeof checks)[number]) => number) => checks.reduce((a, c) => a + f(c), 0);
  return {
    ...figures(
      {
        regular: { hours: sum((c) => c.regularHours), value: sum((c) => c.regularPay) },
        overtime: { hours: sum((c) => c.overtimeHours), value: sum((c) => c.overtimePay) },
        pto: { hours: sum((c) => c.ptoHours), value: sum((c) => c.ptoPay) },
        other: { hours: sum((c) => c.otherHours), value: sum((c) => c.otherPay) },
      },
      checks.every((c) => c.hasPay),
    ),
    source: 'PAY_CHECKS' as const,
    /** False when the pay checks give hours without saying which are overtime or PTO, as the client's recent ones do. */
    split: !checks.some((c) => c.unclassifiedHours),
    techs: checks.length,
  };
}

async function fromHours(prisma: PrismaService, { startDate, endDate }: Pick<PayCycle, 'startDate' | 'endDate'>) {
  const [entries, leave] = await Promise.all([
    prisma.timeEntry.groupBy({
      by: ['employeeId', 'category', 'status', 'billable'],
      where: { workDate: { gte: startDate, lte: endDate }, duplicateOfId: null, archivedAt: null },
      _sum: { hours: true },
    }),
    prisma.timeOffRequest.findMany({
      where: { status: TimeOffStatus.APPROVED, startDate: { lte: endDate }, endDate: { gte: startDate } },
      select: { hoursRequested: true, employee: { select: { code: true, payRate: true } } },
    }),
  ]);
  const people = await prisma.employee.findMany({
    where: { id: { in: [...new Set(entries.map((e) => e.employeeId))] } },
    select: { id: true, code: true, payRate: true },
  });
  // Rates live encrypted (plain column only until the v8 step moves it).
  const { rates, unreadable } = await payRates(prisma, [...people.map((p) => p.code), ...leave.map((r) => r.employee.code)]);
  const rateFor = (e: { code: string; payRate: unknown }) => rates.get(e.code) ?? num(e.payRate);
  const rateOf = new Map(people.map((person) => [person.id, rateFor(person)]));
  const parts: Parts = { regular: { hours: 0, value: 0 }, overtime: { hours: 0, value: 0 }, pto: { hours: 0, value: 0 }, other: { hours: 0, value: 0 } };
  const add = (part: Part, hours: number, rate: number) => {
    part.hours += hours;
    part.value += hours * rate;
  };
  // The same hours Payroll Review works pay out from, so both give the same gross.
  for (const e of entries.filter(inPayBasis)) {
    const rate = rateOf.get(e.employeeId) ?? 0;
    if (e.category === TimeEntryCategory.OVERTIME) add(parts.overtime, num(e._sum.hours), rate * 1.5);
    else add(parts.regular, num(e._sum.hours), rate);
  }
  for (const r of leave) add(parts.pto, num(r.hoursRequested), rateFor(r.employee));
  return { ...figures(parts, unreadable === 0), source: 'TIME_ENTRIES' as const, split: true, techs: people.length };
}
