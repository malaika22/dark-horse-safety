import type { Prisma, PrismaClient } from '@prisma/client';

/**
 * Records that are not employees: EXT- imported contacts and TRN- training-file people who are
 * not on payroll (often a second record of a PAY- employee). Use as `NOT: NOT_STAFF` everywhere
 * employees are listed or counted, so every screen counts the same people once.
 */
export const NOT_STAFF: Prisma.EmployeeWhereInput[] = [
  { code: { startsWith: 'EXT-' } },
  { code: { startsWith: 'TRN-' } },
];

/**
 * Current staff, as the Employees page counts them: active employees, without the payroll people the client's
 * profile marks "no recent paycheck" (supp_profile.status_proxy).
 */
export async function currentStaffWhere(prisma: Pick<PrismaClient, '$queryRaw'>): Promise<Prisma.EmployeeWhereInput> {
  const rows = await prisma.$queryRaw<Array<{ k: string }>>`
    SELECT payload->>'person_key' k FROM "HandoffRecord"
    WHERE dataset = 'supp_profile' AND payload->>'status_proxy' = 'no recent paycheck'`;
  const noRecentPay: Prisma.EmployeeWhereInput = { code: { startsWith: 'PAY-' }, displayName: { in: rows.map((r) => r.k) } };
  return { archivedAt: null, status: 'ACTIVE', NOT: [...NOT_STAFF, noRecentPay] };
}
