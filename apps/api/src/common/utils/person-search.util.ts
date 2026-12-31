import type { Prisma } from '@prisma/client';

/** Everybody whose name holds each typed word: "flow tech" finds first name Flow, last name Tech. */
export function personWhere(typed: string): Prisma.EmployeeWhereInput {
  const words = typed.split(/[\s,]+/).filter(Boolean);
  if (!words.length) return { id: { in: [] } };
  return {
    AND: words.map((word) => {
      const like = { contains: word, mode: 'insensitive' as const };
      return { OR: [{ displayName: like }, { firstName: like }, { lastName: like }] };
    }),
  };
}
