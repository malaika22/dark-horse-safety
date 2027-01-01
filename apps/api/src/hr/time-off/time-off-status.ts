import { Prisma, TimeOffStatus } from '@prisma/client';
import { knownValue } from '../../common/utils/known-value.util';

/**
 * One rule for which time-off requests still wait for a yes or no, used by every page that counts or decides them.
 * Requests from the client's old forms (adminNote starts with HANDOFF) are history: a form with no signature stays
 * PENDING in the database, but nobody can decide it any more.
 */
const IMPORTED: Prisma.TimeOffRequestWhereInput = { adminNote: { startsWith: 'HANDOFF' } };

export const isImported = (row: { adminNote: string | null }) => Boolean(row.adminNote?.startsWith('HANDOFF'));

/** Made in the app and not decided. (A plain NOT would also drop the rows with no adminNote at all.) */
export const WAITING_FOR_DECISION: Prisma.TimeOffRequestWhereInput = {
  archivedAt: null,
  status: TimeOffStatus.PENDING,
  OR: [{ adminNote: null }, { NOT: IMPORTED }],
};

/** What the screens show for an old form without an approval; the stored status stays PENDING. */
export const NO_APPROVAL_RECORDED = 'NO_APPROVAL_RECORDED';

export function shownStatus(row: { status: TimeOffStatus; adminNote: string | null }) {
  return row.status === TimeOffStatus.PENDING && isImported(row) ? NO_APPROVAL_RECORDED : row.status;
}

/** The status filter of the list, calendar and export. */
export function statusWhere(status?: string): Prisma.TimeOffRequestWhereInput | undefined {
  if (!status || status === 'ANY') return undefined;
  if (status === TimeOffStatus.PENDING) return WAITING_FOR_DECISION;
  if (status === NO_APPROVAL_RECORDED) return { status: TimeOffStatus.PENDING, ...IMPORTED };
  return { status: knownValue(status, TimeOffStatus, 'status') };
}

/** Nobody set to cover, and still to come. Over or denied time off needs no cover. */
export const coverNeededWhere = (today: Date): Prisma.TimeOffRequestWhereInput => ({
  coveragePersonId: null,
  coveragePersonName: null,
  status: { not: TimeOffStatus.DENIED },
  endDate: { gte: today },
});
