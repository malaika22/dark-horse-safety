import type { Prisma, PrismaClient } from '@prisma/client';
import { yardTodayYmd } from '../../common/utils/yard-time.util';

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

/** Everybody who works here, whether or not they do field work: who a search on the dispatch board can find. */
export const ACTIVE_STAFF: Prisma.EmployeeWhereInput = { archivedAt: null, status: 'ACTIVE', NOT: NOT_STAFF };

const YEAR = 365 * 86_400_000;

/**
 * Current staff who do field work, for the dispatch board and its lists: a technician by title (shown before their first
 * job), by login (a phone user), or by having been on a job in the last 12 months. Office people and the trainees of
 * other companies are none of these.
 */
export async function fieldStaffWhere(prisma: Pick<PrismaClient, '$queryRaw'>): Promise<Prisma.EmployeeWhereInput> {
  const titled = ['tech', 'field'].flatMap((word): Prisma.EmployeeWhereInput[] => {
    const like = { contains: word, mode: 'insensitive' as const };
    return [{ roleTitle: like }, { jobTitle: like }];
  });
  const since = new Date(Date.parse(`${yardTodayYmd()}T00:00:00.000Z`) - YEAR);
  return {
    ...(await currentStaffWhere(prisma)),
    OR: [
      ...titled,
      { user: { role: 'TECHNICIAN' } },
      { dispatchAssignments: { some: { status: { notIn: ['CANCELLED', 'REASSIGNED'] }, scheduledDate: { gte: since } } } },
    ],
  };
}

/** Each word somewhere in the name, so "john sm" and "smith john" both find John Smith. */
export function namedLike(q: string): Prisma.EmployeeWhereInput {
  return {
    AND: q.trim().split(/\s+/).filter(Boolean).map((word) => {
      const like = { contains: word.replace(/[.,]+$/, ''), mode: 'insensitive' as const };
      return { OR: [{ firstName: like }, { lastName: like }, { displayName: like }] };
    }),
  };
}
