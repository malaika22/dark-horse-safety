import type { Prisma } from '@prisma/client';

/**
 * Sales work: what a rep did. The app also keeps its own notes as sales activities (a quote became a job, a reminder
 * was sent); every list and count of sales work leaves those out with this. In SQL: `"archivedAt" IS NULL AND NOT "automatic"`.
 */
export const REP_ACTIVITY = { archivedAt: null, automatic: false } satisfies Prisma.SalesActivityWhereInput;

/** A reminder the app sent to a rep that nobody has marked done. */
export const APP_REMINDER = { archivedAt: null, automatic: true, status: 'PENDING', followUpAt: { not: null } } satisfies Prisma.SalesActivityWhereInput;

/** A follow-up of the coming 24 hours, or an earlier one. */
export const followUpDue = () => ({ followUpAt: { not: null, lte: new Date(Date.now() + 24 * 60 * 60 * 1000) } }) satisfies Prisma.SalesActivityWhereInput;
