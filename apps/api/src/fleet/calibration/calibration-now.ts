import {
  FleetCalibration,
  FleetCalibrationStatus,
  Prisma,
} from '@prisma/client';
import { isClientRecord } from '../../common/client-record';
import { yardYmd } from '../../common/utils/yard-time.util';
import type { PrismaService } from '../../prisma/prisma.service';
import { asciiSafe } from '../common/fleet.util';

/**
 * A client's calibration is never rewritten. A date, an interval or "out of service" set in the app is kept beside it
 * (FleetCalibrationExtra, key "now", only what differs from the client's row) and laid over it on every read.
 */
type StoredNow = {
  /** The day on the client's row when it was set: a newer form in the same row ends it. */
  of?: string;
  lastCalAt?: string;
  nextDueAt?: string;
  frequencyDays?: number;
  status?: FleetCalibrationStatus;
};
export type CalibrationChange = {
  lastCalAt?: Date;
  nextDueAt?: Date | null;
  frequencyDays?: number;
  status?: FleetCalibrationStatus;
};
type Edit = { at: string; reason: string; by?: string };

/** The asset's latest calibration first. A replaced one never counts, and re-reading a client's file changes nothing. */
export const LATEST_FIRST = [
  { supersededAt: { sort: 'asc', nulls: 'first' } },
  { lastCalAt: { sort: 'desc', nulls: 'last' } },
  { createdAt: 'desc' },
  { id: 'desc' },
] satisfies Prisma.FleetCalibrationOrderByWithRelationInput[];
export const LATEST_FIRST_SQL = Prisma.sql`("supersededAt" IS NOT NULL), "lastCalAt" DESC NULLS LAST, "createdAt" DESC, id DESC`;

const day = (value: Date | null) => (value ? yardYmd(value) : null);
const midnight = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);
const isOut = (status: string) => status === 'OUT_OF_SERVICE';

const inForce = (
  now: StoredNow | undefined,
  row: { lastCalAt: Date | null },
): StoredNow =>
  now && (now.of ?? '') === (day(row.lastCalAt) ?? '') ? now : {};

function lay<T extends { lastCalAt: Date | null }>(
  row: T,
  stored: StoredNow | undefined,
): T {
  const now = inForce(stored, row);
  return {
    ...row,
    ...(now.lastCalAt ? { lastCalAt: midnight(now.lastCalAt) } : {}),
    ...(now.nextDueAt ? { nextDueAt: midnight(now.nextDueAt) } : {}),
    ...(now.frequencyDays ? { frequencyDays: now.frequencyDays } : {}),
    ...(now.status ? { status: now.status } : {}),
  };
}

/** The rows as they stand today: what the app set beside a client's calibration wins. */
export async function calibrationsNow<
  T extends { id: string; code: string; lastCalAt: Date | null },
>(prisma: PrismaService, rows: T[]): Promise<T[]> {
  const ids = rows
    .filter((row) => isClientRecord('CALIBRATION', row))
    .map((row) => row.id);
  if (!ids.length) return rows;
  const kept = await prisma.$queryRaw<Array<{ id: string; now: StoredNow }>>`
    SELECT "calibrationId" AS id, extra->'now' AS now FROM "FleetCalibrationExtra"
    WHERE "calibrationId" = ANY(${ids}::text[]) AND extra->'now' IS NOT NULL`;
  if (!kept.length) return rows;
  const nowOf = new Map(kept.map((row) => [row.id, row.now]));
  return rows.map((row) => lay(row, nowOf.get(row.id)));
}

/** Every asset's latest calibration, as it stands today. */
export async function latestCalibrations(
  prisma: PrismaService,
): Promise<FleetCalibration[]> {
  const rows = await prisma.fleetCalibration.findMany({
    where: { archivedAt: null, supersededAt: null },
    orderBy: LATEST_FIRST,
  });
  const seen = new Set<string>();
  return calibrationsNow(
    prisma,
    rows.filter((row) => !seen.has(row.assetCode) && seen.add(row.assetCode)),
  );
}

/** One asset's latest calibration, as it stands today. */
export async function latestCalibrationOf(
  prisma: PrismaService,
  assetCode: string,
): Promise<FleetCalibration | null> {
  const row = await prisma.fleetCalibration.findFirst({
    where: { assetCode, archivedAt: null },
    orderBy: LATEST_FIRST,
  });
  return row && (await calibrationsNow(prisma, [row]))[0];
}

/** What is left to keep beside the client's row after a change: a value put back to the client's own goes away. */
export function nowAfter(
  client: Pick<
    FleetCalibration,
    'lastCalAt' | 'nextDueAt' | 'frequencyDays' | 'status'
  >,
  before: StoredNow,
  change: CalibrationChange,
): StoredNow {
  const next: StoredNow = { ...before, of: day(client.lastCalAt) ?? '' };
  const last = change.lastCalAt && day(change.lastCalAt);
  if (last) {
    if (last === day(client.lastCalAt)) delete next.lastCalAt;
    else next.lastCalAt = last;
  }
  const due = change.nextDueAt && day(change.nextDueAt);
  if (due) {
    if (due === day(client.nextDueAt)) delete next.nextDueAt;
    else next.nextDueAt = due;
  }
  if (change.frequencyDays) {
    if (change.frequencyDays === client.frequencyDays)
      delete next.frequencyDays;
    else next.frequencyDays = change.frequencyDays;
  }
  if (change.status) {
    // Overdue and due soon are worked out on every read; only "out of service" is a state of its own.
    if (isOut(change.status) === isOut(client.status)) delete next.status;
    else next.status = change.status;
  }
  return next;
}

/** Keeps a change beside a client's calibration, with a line in its changes list. Returns the row as it now stands. */
export async function setCalibrationNow(
  prisma: PrismaService,
  id: string,
  change: CalibrationChange,
  reason: string,
  by?: string,
): Promise<FleetCalibration> {
  const row = await prisma.fleetCalibration.findUniqueOrThrow({
    where: { id },
  });
  const [stored] = await prisma.$queryRaw<
    Array<{ extra: { now?: StoredNow; edits?: Edit[] } }>
  >`
    SELECT extra FROM "FleetCalibrationExtra" WHERE "calibrationId" = ${id}`;
  const before = inForce(stored?.extra.now, row);
  const now = nowAfter(row, before, change);
  if (
    (['lastCalAt', 'nextDueAt', 'frequencyDays', 'status'] as const).some(
      (key) => before[key] !== now[key],
    )
  ) {
    const edits = [
      {
        at: new Date().toISOString(),
        reason: asciiSafe(reason),
        ...(by ? { by } : {}),
      },
      ...(stored?.extra.edits ?? []),
    ];
    await prisma.$executeRaw`
      INSERT INTO "FleetCalibrationExtra" ("calibrationId", extra, "updatedAt")
      VALUES (${id}, ${JSON.stringify({ now, edits })}::jsonb, NOW())
      ON CONFLICT ("calibrationId") DO UPDATE SET extra = "FleetCalibrationExtra".extra || EXCLUDED.extra, "updatedAt" = NOW()`;
  }
  return lay(row, now);
}
