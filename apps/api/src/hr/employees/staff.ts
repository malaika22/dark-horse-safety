import type { Prisma } from '@prisma/client';

/**
 * Records that are not employees: EXT- imported contacts and TRN- training-file people who are
 * not on payroll (often a second record of a PAY- employee). Use as `NOT: NOT_STAFF` everywhere
 * employees are listed or counted, so every screen counts the same people once.
 */
export const NOT_STAFF: Prisma.EmployeeWhereInput[] = [
  { code: { startsWith: 'EXT-' } },
  { code: { startsWith: 'TRN-' } },
];
