import type { PrismaService } from '../../prisma/prisma.service';

export type CycleCheck = {
  employeeName: string;
  /** Regular + unclassified hours (recent exports put all hours in "unclassified"), as on the employee Pay checks tab. */
  regularHours: number;
  overtimeHours: number;
  ptoHours: number;
  regularPay: number;
  overtimePay: number;
  ptoPay: number;
  gross: number;
};

const n = (v: unknown) => Number(v) || 0;

/** One handoff `payroll_check` payload → hours and pay; regular pay is gross minus OT and PTO so the split always adds up to gross. */
export function toCycleCheck(p: Record<string, unknown>): CycleCheck {
  const gross = n(p.gross_pay);
  const overtimePay = n(p.overtime_pay);
  const ptoPay = n(p.pto_pay);
  return {
    employeeName: String(p.employee_name ?? ''),
    regularHours: n(p.regular_hours) + n(p.unclassified_hours),
    overtimeHours: n(p.overtime_hours),
    ptoHours: n(p.pto_hours),
    regularPay: Math.round((gross - overtimePay - ptoPay) * 100) / 100,
    overtimePay,
    ptoPay,
    gross,
  };
}

/**
 * Pay checks the client's payroll export issued for one pay cycle (handoff `payroll_check`,
 * matched through the cycle's check date in `supp_pay_cycles`). Used when a cycle has no
 * timesheet rows, so payroll screens show the real cycle instead of $0.
 */
export async function cycleChecks(prisma: PrismaService, cycleCode: string): Promise<CycleCheck[]> {
  const cycle = await prisma.handoffRecord.findFirst({
    where: { dataset: 'supp_pay_cycles', payload: { path: ['code'], equals: cycleCode } },
    select: { payload: true },
  });
  const checkDate = (cycle?.payload as { check_date?: unknown } | null)?.check_date;
  if (typeof checkDate !== 'string' || !checkDate) return [];
  const rows = await prisma.handoffRecord.findMany({
    where: { dataset: 'payroll_check', payload: { path: ['check_date'], equals: checkDate } },
    select: { payload: true },
  });
  return rows.map((r) => toCycleCheck(r.payload as Record<string, unknown>));
}
