import { CustomerOwnedStatus, Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import {
  yardDayRangeWhere,
  yardTodayYmd,
  yardYmd,
} from '../../common/utils/yard-time.util';

/**
 * Customer equipment status from Texas today, worked out on every read (the stored column is set once at load or save
 * and goes stale). A failed inspection nobody has reviewed, or no due date, needs review; else the due date decides.
 */
export const CO_STATUSES = [
  'OVERDUE',
  'EXPIRING',
  'NEEDS_REVIEW',
  'CURRENT',
] as const satisfies readonly CustomerOwnedStatus[];

const addDays = (ymd: string, days: number) => {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/** One customer's equipment: linked to it, or not linked to anyone and typed with its name. */
export const ownedByWhere = (
  customerId: string,
  customerName?: string,
): Prisma.CustomerOwnedEquipmentWhereInput => ({
  OR: [
    { customerId },
    ...(customerName?.trim()
      ? [
          {
            customerId: null,
            customerName: {
              equals: customerName.trim(),
              mode: 'insensitive' as const,
            },
          },
        ]
      : []),
  ],
});

export const isFailResult = (result: string | null | undefined) =>
  /FAIL/i.test(result ?? '');

export function coStatusOf(
  row: {
    lastInspectionResult: string | null;
    reviewedAt: Date | null;
    nextDueAt: Date | null;
  },
  today = yardTodayYmd(),
): CustomerOwnedStatus {
  if (
    (isFailResult(row.lastInspectionResult) && !row.reviewedAt) ||
    !row.nextDueAt
  )
    return 'NEEDS_REVIEW';
  const due = yardYmd(row.nextDueAt);
  if (due < today) return 'OVERDUE';
  if (due <= addDays(today, 30)) return 'EXPIRING';
  return 'CURRENT';
}

export function coStatusWhere(
  status: CustomerOwnedStatus,
  today = yardTodayYmd(),
): Prisma.CustomerOwnedEquipmentWhereInput {
  const failedOpen: Prisma.CustomerOwnedEquipmentWhereInput = {
    lastInspectionResult: { contains: 'FAIL', mode: 'insensitive' },
    reviewedAt: null,
  };
  if (status === 'NEEDS_REVIEW')
    return { OR: [failedOpen, { nextDueAt: null }] };
  const ok: Prisma.CustomerOwnedEquipmentWhereInput = {
    OR: [
      { lastInspectionResult: null },
      {
        NOT: {
          lastInspectionResult: { contains: 'FAIL', mode: 'insensitive' },
        },
      },
      { reviewedAt: { not: null } },
    ],
  };
  const [from, to] =
    status === 'OVERDUE'
      ? ['1900-01-01', addDays(today, -1)]
      : status === 'EXPIRING'
        ? [today, addDays(today, 30)]
        : [addDays(today, 31), '2999-12-31'];
  return { AND: [ok, yardDayRangeWhere('nextDueAt', from, to)] };
}

/**
 * Every check of a device is a row of its own; a check added in the app names its device's first row in its extra
 * (`deviceId`). These are the rows with a newer check beside them: lists and counts leave them out, so a device counts once.
 */
export async function olderCheckIds(prisma: PrismaService) {
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM (
      SELECT e.id, row_number() OVER (
        PARTITION BY COALESCE(x.extra->>'deviceId', e.id)
        ORDER BY e."lastInspectionAt" DESC NULLS LAST, e."createdAt" DESC, e.id) AS n
      FROM "CustomerOwnedEquipment" e LEFT JOIN "FleetCustomerOwnedExtra" x ON x."equipmentId" = e.id
      WHERE e."archivedAt" IS NULL) checks
    WHERE n > 1`;
  return rows.map((row) => row.id);
}

/** The devices as they were last checked. */
export const latestChecks = async (
  prisma: PrismaService,
): Promise<Prisma.CustomerOwnedEquipmentWhereInput> => ({
  archivedAt: null,
  id: { notIn: await olderCheckIds(prisma) },
});
