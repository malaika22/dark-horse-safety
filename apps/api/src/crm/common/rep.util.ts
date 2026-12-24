import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';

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

/** Latest day any rep data exists (sales activity, EOD, quote, expense). Imported data can end long before today. */
export async function latestRepDataAt(prisma: PrismaService): Promise<Date | null> {
  const [row] = await prisma.$queryRaw<{ at: Date | null }[]>`
    SELECT max(d) AS at FROM (
      SELECT max("activityAt") d FROM "SalesActivity" WHERE "archivedAt" IS NULL
      UNION ALL SELECT max("reportDate") FROM "EodReport"
      UNION ALL SELECT max("createdAt") FROM "Quote" WHERE "archivedAt" IS NULL
      UNION ALL SELECT max("expenseDate") FROM "Expense" WHERE "archivedAt" IS NULL) x`;
  return row?.at ?? null;
}

/**
 * The default `days`-day range ends today, unless the latest data is older than that range: then it ends on the
 * latest data day so rep screens open on real numbers. `latest` says the range was moved.
 */
export function defaultRepRange(today: Date, latestAt: Date | null, days = 14) {
  const from = new Date(today);
  from.setDate(from.getDate() - (days - 1));
  if (!latestAt || latestAt >= from) return { from, to: new Date(today), latest: false };
  const to = new Date(latestAt);
  const start = new Date(to);
  start.setDate(start.getDate() - (days - 1));
  return { from: start, to, latest: true };
}
