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

/**
 * Latest day of each kind of leaderboard data (sales activity, EOD, quote), skipping kinds with none. Imported data can
 * end long before today, and each kind can end at a different time.
 */
export async function latestRepDataAt(prisma: PrismaService): Promise<Date[]> {
  const [row] = await prisma.$queryRaw<{ activity: Date | null; eod: Date | null; quote: Date | null }[]>`
    SELECT (SELECT max("activityAt") FROM "SalesActivity" WHERE "archivedAt" IS NULL) AS activity,
      (SELECT max("reportDate") FROM "EodReport") AS eod,
      (SELECT max("createdAt") FROM "Quote" WHERE "archivedAt" IS NULL) AS quote`;
  return [row?.activity, row?.eod, row?.quote].filter((d): d is Date => d instanceof Date);
}

/**
 * The default `days`-day range ends today, unless all data is older than that range: then it ends on the newest data
 * day and starts `days` before the day the earliest-ending kind stops, so every kind (activities too) shows real
 * numbers. `latest` says the range was moved.
 */
export function defaultRepRange(today: Date, latest: Date[], days = 14) {
  const from = new Date(today);
  from.setDate(from.getDate() - (days - 1));
  const times = latest.map((d) => d.getTime());
  if (!times.length || Math.max(...times) >= from.getTime()) return { from, to: new Date(today), latest: false };
  const start = new Date(Math.min(...times));
  start.setDate(start.getDate() - (days - 1));
  return { from: start, to: new Date(Math.max(...times)), latest: true };
}
