import { Prisma } from '@prisma/client';

/*
 * Handoff v8.7 sales reps have no login, only a name (repName, Quote.ownerName, Customer.accountOwnerName). A rep is
 * a user id or, for a rep with no user, that name; these filters take either. A row with a user is never matched by
 * name.
 */
const named = (rep: string) => ({ equals: rep, mode: Prisma.QueryMode.insensitive });

export const activityRepWhere = (rep: string): Prisma.SalesActivityWhereInput => ({
  OR: [{ repId: rep }, { repId: null, repName: named(rep) }],
});
export const eodRepWhere = (rep: string): Prisma.EodReportWhereInput => ({
  OR: [{ repId: rep }, { repId: null, repName: named(rep) }],
});
export const expenseRepWhere = (rep: string): Prisma.ExpenseWhereInput => ({
  OR: [{ repId: rep }, { repId: null, repName: named(rep) }],
});
export const quoteOwnerWhere = (rep: string): Prisma.QuoteWhereInput => ({
  OR: [{ ownerId: rep }, { ownerId: null, ownerName: named(rep) }],
});
export const accountOwnerWhere = (rep: string): Prisma.CustomerWhereInput => ({
  OR: [{ assignedRepId: rep }, { assignedRepId: null, accountOwnerName: named(rep) }],
});
