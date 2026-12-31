import type { PayCycle } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import { addPay, round2, type Pay } from '../payroll-review/payroll-hours';
import { PayrollReviewService } from '../payroll-review/payroll-review.service';

/**
 * Company gross payroll of a cycle, for the dashboards. Pay data: call it for admins only, and leave it out of every
 * other answer. The people, hours and pay are Payroll Review's own rows, so the same cycle has one gross everywhere.
 */
export async function grossPayroll(prisma: PrismaService, cycle: PayCycle) {
  const rows = await new PayrollReviewService(prisma).buildRows({ ...cycle, paidOn: null });
  const paid = rows.some((r) => r.check);
  // Before the cycle is paid only the time that is paid from: approved job time and leave.
  const people = rows.flatMap((r) => {
    if (paid) return r.check ? [{ hours: r.check, pay: r.pay }] : [];
    return r.basis.rt + r.basis.ot + r.basis.leave ? [{ hours: { ...r.basis, other: 0 }, pay: r.pay }] : [];
  });
  const known = people.flatMap((p) => p.pay ?? []);
  const hours = (part: 'rt' | 'ot' | 'leave' | 'other') => round2(people.reduce((sum, p) => sum + p.hours[part], 0));
  // Nobody's pay is known: not available, never $0.
  const pay = (part: keyof Pay) => (known.length ? addPay(known.map((p) => p[part])) : null);
  const [regular, overtime, pto, other] = [hours('rt'), hours('ot'), hours('leave'), hours('other')];
  return {
    total: pay('total'),
    // Every hour paid, as "Paid hours" on Payroll Review.
    hours: round2(regular + overtime + pto + other),
    regular: { hours: regular, value: pay('rt') },
    overtime: { hours: overtime, value: pay('ot') },
    pto: { hours: pto, value: pay('leave') },
    other: pay('other'),
    source: paid ? ('PAY_CHECKS' as const) : ('TIME_ENTRIES' as const),
    /** False when the pay checks give hours without saying which are overtime or PTO, as the client's recent ones do. */
    split: rows.every((r) => r.check?.split !== false),
    techs: people.length,
    /** People with hours whose pay is not known; they are not in the total. */
    withoutPay: people.length - known.length,
  };
}
