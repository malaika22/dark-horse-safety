import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import { isClientRecord } from '../../common/client-record';
import type { PrismaService } from '../../prisma/prisma.service';
import { assetKey } from '../common/asset-now';

/**
 * What the app adds to a client's inspection, kept beside it: the form's row is never written. A repair names the
 * inspection it was raised from and a re-inspection names its parent; notes are kept with the asset
 * (FleetAssetProfile.profile.inspectionNotes, by inspection id).
 */
export type InspectionNote = { text: string; by: string; at: string };

export async function notesBeside(
  prisma: PrismaService,
  row: { id: string; assetCode: string },
): Promise<InspectionNote[]> {
  const [kept] = await prisma.$queryRaw<
    Array<{ notes: InspectionNote[] | null }>
  >`
    SELECT profile->'inspectionNotes'->${row.id}::text AS notes FROM "FleetAssetProfile" WHERE "assetCode" = ${assetKey(row.assetCode)}`;
  return Array.isArray(kept?.notes) ? kept.notes : [];
}

export async function addNoteBeside(
  prisma: PrismaService,
  row: { id: string; assetCode: string },
  note: InspectionNote,
) {
  const added = JSON.stringify([note]);
  await prisma.$executeRaw`
    INSERT INTO "FleetAssetProfile" AS p (id, "assetCode", profile, "updatedAt")
    VALUES (${randomUUID()}, ${assetKey(row.assetCode)}, jsonb_build_object('inspectionNotes', jsonb_build_object(${row.id}::text, ${added}::jsonb)), NOW())
    ON CONFLICT ("assetCode") DO UPDATE SET "updatedAt" = NOW(),
      profile = p.profile || jsonb_build_object('inspectionNotes', COALESCE(p.profile->'inspectionNotes', '{}'::jsonb)
        || jsonb_build_object(${row.id}::text, COALESCE(p.profile->'inspectionNotes'->${row.id}::text, '[]'::jsonb) || ${added}::jsonb))`;
}

export type Marks = {
  repairCode: string | null;
  reInspectionId: string | null;
  reInspectionDueAt: Date | null;
};

/** The repair and the re-inspection raised from each of these client inspections, by id. */
export async function marksBeside(
  prisma: PrismaService,
  rows: Array<{ id: string; code: string }>,
): Promise<Map<string, Marks>> {
  const client = rows.filter((row) => isClientRecord('INSPECTION', row));
  if (!client.length) return new Map();
  const [repairs, again] = await Promise.all([
    prisma.fleetRepairRequest.findMany({
      where: {
        archivedAt: null,
        inspectionCode: { in: client.map((row) => row.code) },
      },
      orderBy: { createdAt: 'asc' },
      select: { code: true, inspectionCode: true },
    }),
    prisma.fleetInspection.findMany({
      where: {
        archivedAt: null,
        parentInspectionId: { in: client.map((row) => row.id) },
      },
      orderBy: { createdAt: 'asc' },
      select: { id: true, parentInspectionId: true, dueAt: true },
    }),
  ]);
  // Oldest first, so the newest one is the one kept.
  const repairOf = new Map(
    repairs.map((row) => [row.inspectionCode, row.code]),
  );
  const againOf = new Map(again.map((row) => [row.parentInspectionId, row]));
  return new Map(
    client.map((row) => {
      const next = againOf.get(row.id);
      return [
        row.id,
        {
          repairCode: repairOf.get(row.code) ?? null,
          reInspectionId: next?.id ?? null,
          reInspectionDueAt: next?.dueAt ?? null,
        },
      ];
    }),
  );
}

/**
 * Nobody reviews a client's inspection, so one that did not simply pass says what happened after it: the item has passed
 * since, a repair was raised from it, or there is no newer pass.
 */
export const FOLLOW_UPS = [
  'NO_NEWER_PASS',
  'REPAIR_RAISED',
  'PASSED_SINCE',
] as const;
export type FollowUp = (typeof FOLLOW_UPS)[number];

/** Every client inspection that failed or passed with findings, by id. "Passed since" follows the detail page's rule. */
export async function followUps(
  prisma: PrismaService,
): Promise<Map<string, FollowUp>> {
  const rows = await prisma.$queryRaw<
    Array<{ id: string; passed: boolean; repair: boolean }>
  >`
    WITH newest AS (
      SELECT DISTINCT ON ("assetCode") "assetCode", "inspectedAt", result FROM "FleetInspection"
      WHERE "archivedAt" IS NULL AND "inspectedAt" IS NOT NULL AND result <> 'NOT_DONE'
      ORDER BY "assetCode", "inspectedAt" DESC, id)
    SELECT i.id, COALESCE(n."inspectedAt" > i."inspectedAt" AND n.result <> 'FAILED', false) AS passed,
           EXISTS (SELECT 1 FROM "FleetRepairRequest" r WHERE r."inspectionCode" = i.code AND r."archivedAt" IS NULL AND r.status <> 'CANCELLED') AS repair
    FROM "FleetInspection" i LEFT JOIN newest n USING ("assetCode")
    WHERE i."archivedAt" IS NULL AND i.code LIKE 'INS-H-%' AND i.result IN ('FAILED', 'PASS_WITH_FINDINGS') AND i.status <> 'REVIEWED'`;
  return new Map(
    rows.map((row) => [
      row.id,
      row.passed
        ? 'PASSED_SINCE'
        : row.repair
          ? 'REPAIR_RAISED'
          : 'NO_NEWER_PASS',
    ]),
  );
}

const FOLLOW_UP: Record<FollowUp, { label: string; tone: string }> = {
  NO_NEWER_PASS: { label: 'NO NEWER PASS', tone: 'warning' },
  REPAIR_RAISED: { label: 'REPAIR RAISED', tone: 'warning' },
  PASSED_SINCE: { label: 'PASSED SINCE', tone: 'success' },
};

type Shown = { code: string; result: string; status: string };
/** The status words of a client's inspection, or null for one made in the app: that one keeps its own status. */
export function clientStatus(
  row: Shown,
  followUp: FollowUp | undefined,
): { label: string; tone: string } | null {
  if (!isClientRecord('INSPECTION', row) || row.status === 'REVIEWED')
    return null;
  if (row.result === 'PASS') return { label: 'COMPLETE', tone: 'success' };
  if (row.result === 'NOT_DONE') return { label: 'NO RESULT', tone: 'muted' };
  return FOLLOW_UP[followUp ?? 'NO_NEWER_PASS'];
}

const CLIENT = {
  code: { startsWith: 'INS-H-' },
  status: { not: 'REVIEWED' as const },
} satisfies Prisma.FleetInspectionWhereInput;
const APP = {
  OR: [
    { NOT: { code: { startsWith: 'INS-H-' } } },
    { status: 'REVIEWED' as const },
  ],
} satisfies Prisma.FleetInspectionWhereInput;

/** The same rule as a filter: the rows that show this status. The list, its filter and its figures all use it. */
export function statusWhere(
  status: string,
  open: Map<string, FollowUp>,
): Prisma.FleetInspectionWhereInput {
  const followed: Prisma.FleetInspectionWhereInput = {
    id: {
      in: [...open].filter(([, value]) => value === status).map(([id]) => id),
    },
  };
  if (status === 'NO_NEWER_PASS' || status === 'PASSED_SINCE') return followed;
  const app: Prisma.FleetInspectionWhereInput = {
    AND: [
      APP,
      { status: status as Prisma.EnumFleetInspectionStatusFilter['equals'] },
    ],
  };
  if (status === 'REPAIR_RAISED') return { OR: [app, followed] };
  if (status === 'COMPLETE')
    return { OR: [app, { ...CLIENT, result: 'PASS' }] };
  if (status === 'MISSING')
    return { OR: [app, { ...CLIENT, result: 'NOT_DONE' }] };
  return app;
}
