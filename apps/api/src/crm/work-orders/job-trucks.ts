import { Prisma } from '@prisma/client';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import type { RecordEventsService } from '../../common/services/record-events.service';
import { shortName } from '../../fleet/common/fleet.util';
import { isOldTruck, truckKey } from '../../fleet/trucks/trucks.snapshot';
import { NOT_STAFF } from '../../hr/employees/staff';
import type { PrismaService } from '../../prisma/prisma.service';
import { REAL_WORK_ORDER } from '../common/open-jobs.util';

/**
 * The trucks of a job: the one reader of the job page, the work order list and its filter, and the truck's own page.
 *
 * A job made in the app has a truck per technician (`DispatchAssignment.truckName`). The client's jobs, and older app
 * jobs, name their trucks among the job's assets (`WorkOrderAsset`): those are read only while no technician on the job
 * has a truck.
 */

/**
 * `old`: the number is not on the client's vehicle list, so the job names a vehicle we can't confirm.
 * `people`: who takes it, given only where the job has several trucks (it is clear with one).
 */
export type JobTruck = { name: string; old: boolean; people?: string[] };

/** Still on the job: not cancelled, and not given to somebody else. */
const LIVE = { status: { notIn: ['CANCELLED', 'REASSIGNED'] } } satisfies Prisma.DispatchAssignmentWhereInput;
const WITH_TRUCK = { ...LIVE, truckName: { not: null } } satisfies Prisma.DispatchAssignmentWhereInput;

/** The jobs `name` is a truck of, by the same rule as `jobTrucks`. */
export const truckJobWhere = (name: string): Prisma.WorkOrderWhereInput => ({
  OR: [
    { dispatchAssignments: { some: { ...LIVE, truckName: name } } },
    { dispatchAssignments: { none: WITH_TRUCK }, assets: { some: { assetCode: name } } },
  ],
});

/** Those jobs as the work order list has them: no test rows or loose revenue rows, and none that were cancelled. */
export const truckJobs = (name: string): Prisma.WorkOrderWhereInput => ({ archivedAt: null, AND: [REAL_WORK_ORDER, truckJobWhere(name)] });

/** Every number that is a vehicle (on the client's vehicle list, a vehicle in their asset list, or driven by somebody). */
export async function truckNames(prisma: Pick<PrismaService, '$queryRaw' | 'employee'>) {
  const [vehicles, drivers] = await Promise.all([
    prisma.$queryRaw<Array<{ name: string | null; listed: boolean }>>`
      SELECT COALESCE(NULLIF(trim(payload->>'vehicle_label'), ''), payload->>'asset_number') AS name, true AS listed
      FROM "HandoffRecord" WHERE dataset = 'supp_truck_assignments'
      UNION ALL
      SELECT payload->>'asset_number', false
      FROM "HandoffRecord" WHERE dataset = 'fleet_asset' AND upper(payload->>'asset_type') IN ('TRUCK', 'TRUCKS & TRAILERS')`,
    prisma.employee.findMany({ where: { archivedAt: null, status: 'ACTIVE', NOT: NOT_STAFF, assignedTruck: { not: null } }, select: { assignedTruck: true } }),
  ]);
  const listed = new Map(vehicles.flatMap((row) => (row.listed && truckKey(row.name) ? [[truckKey(row.name)!, true] as const] : [])));
  const driven = new Set(drivers.flatMap((row) => truckKey(row.assignedTruck) ?? []));
  const names = new Set([...listed.keys(), ...driven, ...vehicles.flatMap((row) => truckKey(row.name) ?? [])]);
  return { names, isOld: (name: string) => isOldTruck(listed, name, driven.has(name) ? 1 : 0) };
}

type Db = Pick<PrismaService, '$queryRaw' | 'employee' | 'dispatchAssignment' | 'workOrderAsset'>;

/** The trucks given to technicians, and the ones named on the jobs where nobody was given one. */
async function loadTrucks(prisma: Db, ids?: string[]) {
  const jobs = ids ? { workOrderId: { in: ids } } : {};
  const { names, isOld } = await truckNames(prisma);
  const [assigned, linked] = await Promise.all([
    prisma.dispatchAssignment.findMany({ where: { ...jobs, ...WITH_TRUCK }, select: { workOrderId: true, truckName: true, employee: { select: { firstName: true, lastName: true } } } }),
    prisma.workOrderAsset.findMany({ where: { ...jobs, assetCode: { in: [...names] } }, select: { workOrderId: true, assetCode: true } }),
  ]);
  const group = (rows: Array<{ job: string; name: string }>) => {
    const found = new Map<string, Set<string>>();
    for (const { job, name } of rows) found.set(job, (found.get(job) ?? new Set<string>()).add(name));
    return new Map([...found].map(([job, trucks]) => [job, [...trucks].sort().map((name): JobTruck => ({ name, old: isOld(name) }))] as const));
  };
  const given = group(assigned.map((row) => ({ job: row.workOrderId, name: row.truckName! })));
  for (const row of assigned) {
    const trucks = given.get(row.workOrderId)!;
    const truck = trucks.find(({ name }) => name === row.truckName)!;
    if (trucks.length > 1 && row.employee) (truck.people ??= []).push(shortName(row.employee.firstName, row.employee.lastName));
  }
  const named = group(linked.filter((row) => !given.has(row.workOrderId)).map((row) => ({ job: row.workOrderId, name: row.assetCode })));
  return { given, named, isOld };
}

/** The trucks of the given jobs (of every job without `ids`), by name. A job with none is not in the map. */
export async function jobTrucks(prisma: Db, ids?: string[]) {
  const { given, named } = await loadTrucks(prisma, ids);
  return new Map([...given, ...named]);
}

/** The trucks to show on each dispatch card: the technician's own; where nobody on the job was given one, the ones the job names. */
export async function cardTrucks(prisma: Db, cards: Array<{ workOrderId: string; truckName: string | null }>) {
  if (!cards.length) return () => [] as JobTruck[];
  const { named, isOld } = await loadTrucks(prisma, [...new Set(cards.map((card) => card.workOrderId))]);
  return (card: { workOrderId: string; truckName: string | null }): JobTruck[] =>
    card.truckName ? [{ name: card.truckName, old: isOld(card.truckName) }] : (named.get(card.workOrderId) ?? []);
}

/** A line in the job's history when the truck of a technician is set, changed or cleared. Nothing when it stays the same. */
export async function noteTruck(
  events: RecordEventsService,
  tx: Prisma.TransactionClient,
  user: AuthUser,
  change: { workOrderId: string; assignmentId: string; technician: string | null; from: string | null; to: string | null },
) {
  const { workOrderId: id, assignmentId, technician, from, to } = change;
  if (from === to) return;
  await events.record(tx, { type: 'WORK_ORDER', id, action: 'TRUCK_CHANGED', old: { truck: from }, new: { truck: to, assignmentId, technician }, user });
}
