import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { yardDaySql } from '../../crm/common/job-billing';
import { yardYmd } from '../../common/utils/yard-time.util';
import { asciiSafe, daysUntil, fmtShortDate, shortName } from '../common/fleet.util';
import { calibrationsNow, LATEST_FIRST_SQL } from '../calibration/calibration-now';
import { ensureFleetTables } from '../ensure-fleet-tables';
import { NOT_STAFF } from '../../hr/employees/staff';
import type { FleetAssetRow } from '../assets/assets.service';

export type CardStatus = 'NEED_REVIEW' | 'READY' | 'ACTIVE' | 'IN_REPAIR' | 'AT_CAPACITY';

export type FleetPlaceCard = {
  id: string;
  kind: 'TRUCK' | 'LOCATION';
  name: string;
  unit: string;
  driver: string | null;
  site: string | null;
  readiness: number | null;
  assets: number;
  repairs: number;
  /** The truck itself has an open repair request (not a piece of equipment on it). */
  inShop: boolean;
  calibExpired: number;
  inspFailed: number;
  lastAudit: string | null;
  status: CardStatus;
  statusLabel: string;
  /** Not one of the client's trucks any more: a number only old forms use. Its page still opens. */
  old: boolean;
};

/** Not on the client's vehicle list and driven by nobody. With no list to go by, every truck counts. */
export const isOldTruck = (vehicles: Map<string, unknown>, name: string, drivers: number) => vehicles.size > 0 && !vehicles.has(name) && !drivers;

/** The trucks the client has: on their vehicle list, or driven by somebody. Every screen that counts trucks counts these. */
export const currentTrucks = <T extends { kind: string; old: boolean }>(cards: T[]) => cards.filter((card) => card.kind === 'TRUCK' && !card.old);

/** A truck's name as every table keeps it: "DHS-1025". */
export const truckKey = (name?: string | null) => asciiSafe(name ?? '').trim().toUpperCase() || null;

/**
 * The names chosen for a job, each a current truck of the fleet. One that is not on the list, or an old number, is
 * refused; a truck that needs attention is not (that is for the dispatch checks to say).
 */
export async function chosenTrucks(prisma: PrismaService, names: Array<string | null | undefined>) {
  const keys = names.map(truckKey);
  if (!keys.some(Boolean)) return keys;
  const known = new Set(currentTrucks((await loadFleetPlaces(prisma)).cards).map((card) => card.name));
  const unknown = keys.find((key) => key && !known.has(key));
  if (unknown) throw new BadRequestException({ code: 'TRUCK_NOT_FOUND', message: `${unknown} is not one of the fleet's current trucks. Pick a truck from the list.` });
  return keys;
}

/** The inventory of what is on a truck, and the check of the truck itself (its older name and the app's own form too). */
const INVENTORY_FORMS = ['TRUCK INVENTORY', 'TRUCK INVENTORY REPORT'];
const TRUCK_CHECKS = ['TRUCK INSPECTION', 'COMPANY VEHICLE INSPECTION', 'MONTHLY'];
export type TruckForm = { truck: string; month: string; day: string; id: string };

/** Each truck's latest truck form of every month, newest first. */
export const loadTruckForms = (prisma: PrismaService) => prisma.$queryRaw<TruckForm[]>`
  SELECT DISTINCT ON (left(day, 7), truck) truck, left(day, 7) AS month, day, id
  FROM (
    SELECT id, ${yardDaySql(Prisma.sql`"inspectedAt"`)} AS day,
           upper(trim(CASE WHEN type = ANY(${INVENTORY_FORMS}) THEN COALESCE(NULLIF(trim("parentTruck"), ''), "assetCode") ELSE "assetCode" END)) AS truck
    FROM "FleetInspection"
    WHERE "archivedAt" IS NULL AND "inspectedAt" IS NOT NULL AND type = ANY(${[...INVENTORY_FORMS, ...TRUCK_CHECKS]})
  ) forms
  ORDER BY left(day, 7) DESC, truck, day DESC, id`;

/** No truck form that month. A truck that came later had none to fill in. */
export const withoutForm = (forms: TruckForm[], month: string, inService: string | null) =>
  !forms.some((form) => form.month === month) && !(inService && inService.slice(0, 7) > month);

export function slug(name: string) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function isLocationName(name: string) {
  return /yard|bay|shop|hq|location|storage/i.test(name);
}

function clamp(value: number) {
  return Math.max(0, Math.min(100, Math.round(value)));
}

/** The one truck readiness rule: the Trucks list, truck detail and fleet dashboard all read it. */
export function truckReadiness(input: {
  assets: number;
  calibrations: number;
  calibExpired: number;
  inspections: number;
  inspFailed: number;
  openRepairs: number;
  inventoryTracked: number;
  inventoryShort: number;
}) {
  const equipment = clamp(100 - input.inspFailed * 20 - (input.assets ? 0 : 40));
  const calibration = input.calibrations
    ? clamp(100 - (input.calibExpired / input.calibrations) * 100)
    : 100;
  const inspections = input.inspections
    ? clamp(100 - (input.inspFailed / input.inspections) * 100)
    : 100;
  const repair = clamp(100 - input.openRepairs * 15);
  const inventory = input.inventoryTracked
    ? clamp(100 - (input.inventoryShort / input.inventoryTracked) * 100)
    : 100;
  const weighted = clamp(
    equipment * 0.3 + calibration * 0.25 + inspections * 0.2 + repair * 0.15 + inventory * 0.1,
  );
  return { equipment, calibration, inspections, repair, inventory, weighted };
}

/**
 * Expired = due before today's yard (Texas) day, worked out at read time (the stored status is set once at load).
 * Due today is still valid. No due date = interval unknown, so it can't count as expired.
 */
export function calibrationExpired(row: { status: string; nextDueAt: Date | null }, now: Date) {
  return row.status === 'OUT_OF_SERVICE' || (daysUntil(row.nextDueAt, now) ?? 0) < 0;
}

/** Out (none on hand), or under its minimum where one is set. The client's forms give no minimum (par level). */
export function inventoryShort(item: { qty?: number; minimum?: number | null }) {
  const qty = Number(item.qty) || 0;
  const minimum = Number(item.minimum) || 0;
  return qty <= 0 || (minimum > 0 && qty < minimum);
}

/** OUT = none on hand. LOW / CRITICAL only against a minimum someone set; with none set, any stock is STOCKED. */
export function inventoryStatus(qty: number, minimum: number | null) {
  if (qty <= 0) return 'OUT';
  if (minimum && minimum > 0 && qty / minimum <= 0.3) return 'CRITICAL';
  if (minimum && qty < minimum) return 'LOW';
  return 'STOCKED';
}

/**
 * What is wrong with the equipment on a truck: each problem of the one asset readiness rule (AssetsService.catalog) and
 * how many pieces have it. A form that failed an item and put it out of service is one problem, not two.
 */
export function truckProblems(items: Array<{ exceptions: string[] }>) {
  const counts: Record<string, number> = {};
  for (const { exceptions } of items) {
    for (const key of exceptions) if (key !== 'FAILED_INSPECTION' || !exceptions.includes('OUT_OF_SERVICE')) counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

/**
 * A truck's status with the equipment on it: the one rule of the Trucks list, the truck page and the Fleet dashboard.
 * `card` adds what the truck's own records say (its repair, its inspection).
 */
export function truckStatus(card: Pick<FleetPlaceCard, 'status' | 'inShop'>, items: Array<{ exceptions: string[] }>) {
  const count = (key: string) => items.filter((item) => item.exceptions.includes(key)).length;
  // Equipment in repair does not put its truck in the shop.
  if (card.inShop) return { key: 'IN_SHOP', label: 'IN SHOP', tone: 'error' };
  if (count('MISSING')) return { key: 'MISSING', label: `${count('MISSING')} MISSING`, tone: 'error' };
  if (count('UNCONFIRMED')) return { key: 'NEED_REVIEW', label: `${count('UNCONFIRMED')} NOT CONFIRMED`, tone: 'warning' };
  const ready = card.status === 'READY' && items.every((item) => !item.exceptions.length);
  if (!ready) return { key: 'NEED_REVIEW', label: 'NEED REVIEW', tone: 'warning' };
  // Nothing is wrong, but there is nothing on it to go out with either.
  return items.length ? { key: 'READY', label: 'READY', tone: 'success' } : { key: 'NO_EQUIPMENT', label: 'NO EQUIPMENT LISTED', tone: 'neutral' };
}

type TruckRecord = {
  label: string;
  model: string | null;
  vin: string | null;
  plate: string | null;
  recalls: string | null;
  inService: string | null;
};

export async function loadFleetPlaces(prisma: PrismaService) {
  await ensureFleetTables(prisma);
  const [employees, foundCalibrations, foundInspections, foundRepairs, savedLocations, vehicles, profiles, homes, openCases] = await Promise.all([
    prisma.employee.findMany({
      where: { archivedAt: null, status: 'ACTIVE', NOT: NOT_STAFF },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        displayName: true,
        assignedTruck: true,
      },
      orderBy: { lastName: 'asc' },
    }),
    prisma.$queryRaw<
      Array<{
        id: string;
        code: string;
        assetCode: string;
        assetLabel: string | null;
        model: string;
        parentTruck: string | null;
        status: string;
        lastCalAt: Date | null;
        nextDueAt: Date | null;
      }>
    >`
      SELECT DISTINCT ON ("assetCode")
        id, code, "assetCode", "assetLabel", model, "parentTruck",
        status::text AS status, "lastCalAt", "nextDueAt"
      FROM "FleetCalibration"
      WHERE "archivedAt" IS NULL
      ORDER BY "assetCode", ${LATEST_FIRST_SQL}
    `.then((rows) => calibrationsNow(prisma, rows)),
    prisma.$queryRaw<
      Array<{
        id: string;
        code: string;
        assetCode: string;
        assetLabel: string;
        parentTruck: string | null;
        result: string;
        inspectedAt: Date | null;
        inspectorName: string;
        type: string | null;
      }>
    >`
      SELECT DISTINCT ON ("assetCode")
        id, code, "assetCode", "assetLabel", "parentTruck",
        result::text AS result, "inspectedAt", "inspectorName", type
      FROM "FleetInspection"
      WHERE "archivedAt" IS NULL
      ORDER BY "assetCode", "inspectedAt" DESC NULLS LAST, "submissionNumber" DESC NULLS LAST, id
    `,
    prisma.fleetRepairRequest.findMany({
      where: { archivedAt: null, status: { notIn: ['CLOSED', 'CANCELLED'] } },
      select: {
        id: true,
        code: true,
        assetCode: true,
        assetLabel: true,
        parentTruck: true,
        status: true,
        issue: true,
        reportedAt: true,
      },
    }),
    prisma.fleetLocation.findMany({
      where: { archivedAt: null },
      orderBy: { name: 'asc' },
    }),
    // Client vehicle list (supplement truck_assignments, 18 rows): label, model, year, VIN, plate.
    prisma.$queryRaw<Array<{ p: Record<string, string | null> }>>`
      SELECT payload AS p FROM "HandoffRecord" WHERE dataset = 'supp_truck_assignments'`,
    prisma.$queryRaw<Array<{ name: string; inventory: unknown }>>`
      SELECT name, inventory FROM "FleetTruckProfile"`.catch(() => []),
    // Where each asset is kept: set in the app, else the client's current truck. Vehicles are trucks, not equipment on one.
    prisma.$queryRaw<Array<{ code: string; home: string }>>`
      SELECT upper(trim("assetCode")) AS code, upper(COALESCE(NULLIF(trim(profile->>'home'), ''), trim(profile->>'current_truck'))) AS home FROM "FleetAssetProfile"
      WHERE COALESCE(NULLIF(trim(profile->>'home'), ''), NULLIF(trim(profile->>'current_truck'), '')) IS NOT NULL AND upper(COALESCE(profile->>'category', '')) NOT IN ('TRUCK', 'TRUCKS & TRAILERS')`.catch(() => []),
    prisma.unaccountedAsset.findMany({ where: { archivedAt: null, status: { not: 'RECOVERED' } }, select: { assetCode: true, lastTruck: true } }),
  ]);
  // An asset counts on the truck it is kept on, as on its own page and in the Assets list. A form or a calibration keeps
  // the truck it named at the time.
  const homeOf = new Map((homes as Array<{ code: string; home: string }>).map((row) => [asciiSafe(row.code), asciiSafe(row.home)] as const));
  const kept = <T extends { assetCode: string; parentTruck: string | null }>(row: T): T => ({ ...row, parentTruck: homeOf.get(asciiSafe(row.assetCode.trim().toUpperCase())) ?? row.parentTruck });
  const calibrations = foundCalibrations.map(kept);
  const inspections = foundInspections.map(kept);
  const repairs = foundRepairs.map(kept);
  const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
  const vehicleByName = new Map<string, TruckRecord>();
  for (const { p } of vehicles) {
    const label = asciiSafe(text(p.vehicle_label || p.asset_number).toUpperCase());
    if (!label) continue;
    const model = asciiSafe([text(p.model_year), text(p.model)].filter(Boolean).join(' ').toUpperCase());
    const plate = text(p.license_plate);
    vehicleByName.set(label, {
      label,
      model: model || null,
      vin: text(p.vin) || null,
      // The export fills unknown plates with zeros.
      plate: plate && !/^0+$/.test(plate) ? asciiSafe(plate.toUpperCase()) : null,
      // "--" is the export's "none".
      recalls: text(p.recalls).replace(/^-+$/, '') || null,
      inService: /^\d{4}-\d{2}-\d{2}/.test(text(p.date_added)) ? text(p.date_added).slice(0, 10) : null,
    });
  }
  const inventoryByName = new Map<string, { tracked: number; short: number }>();
  for (const row of profiles) {
    const items = (Array.isArray(row.inventory)
      ? (row.inventory as Array<{ qty?: number; minimum?: number | null; tracked?: boolean }>)
      : []
    ).filter((item) => item.tracked !== false);
    inventoryByName.set(asciiSafe(row.name.toUpperCase()), {
      tracked: items.length,
      short: items.filter((item) => inventoryShort(item)).length,
    });
  }
  // Base yard: shown only while the client has a single yard (client answer: Andrews HQ is the only yard).
  const yards = savedLocations.filter((location) => location.type === 'YARD' && location.status !== 'INACTIVE');
  const baseYard = yards.length === 1 ? asciiSafe(yards[0].name.toUpperCase()) : null;

  const names = new Set<string>();
  for (const employee of employees) {
    const truck = employee.assignedTruck?.trim();
    if (truck) names.add(asciiSafe(truck.toUpperCase()));
  }
  for (const row of [...calibrations, ...inspections, ...repairs]) {
    const truck = row.parentTruck?.trim();
    if (truck) names.add(asciiSafe(truck.toUpperCase()));
  }
  for (const location of savedLocations) names.add(asciiSafe(location.name.toUpperCase()));
  // Every vehicle on the client's list is a truck, even with no crew or assets on it yet.
  for (const label of vehicleByName.keys()) names.add(label);

  const now = new Date();
  const cards: FleetPlaceCard[] = [...names].sort().map((name) => {
    const drivers = employees
      .filter((employee) => asciiSafe(employee.assignedTruck ?? '').toUpperCase() === name)
      .map(
        (employee) =>
          employee.displayName?.trim() || shortName(employee.firstName, employee.lastName),
      );
    const cals = calibrations.filter(
      (row) => asciiSafe(row.parentTruck ?? '').toUpperCase() === name,
    );
    const insps = inspections.filter(
      (row) => asciiSafe(row.parentTruck ?? '').toUpperCase() === name,
    );
    const openRepairs = repairs.filter(
      (row) => asciiSafe(row.parentTruck ?? '').toUpperCase() === name,
    );
    const assetIds = new Set<string>();
    for (const row of [...cals, ...insps, ...openRepairs]) {
      // The truck itself is not equipment on it.
      if (row.assetCode && asciiSafe(row.assetCode.toUpperCase()) !== name) assetIds.add(row.assetCode);
    }
    for (const [code, home] of homeOf) if (home === name) assetIds.add(code);
    // Equipment nobody can place, reported missing or not confirmed.
    const unplaced = openCases.filter((row) => (homeOf.get(asciiSafe(row.assetCode.toUpperCase())) ?? asciiSafe(row.lastTruck ?? '').toUpperCase()) === name).length;
    const calibExpired = cals.filter((row) => calibrationExpired(row, now)).length;
    const inspFailed = insps.filter((row) => row.result === 'FAILED').length;
    const latest = insps
      .map((row) => row.inspectedAt)
      .filter((value): value is Date => Boolean(value))
      .sort((a, b) => b.getTime() - a.getTime())[0];
    const saved = savedLocations.find(
      (location) => asciiSafe(location.name).toUpperCase() === name,
    );
    const location = Boolean(saved) || isLocationName(name);
    let readiness: number | null = null;
    let status: CardStatus = 'READY';
    const vehicle = vehicleByName.get(name);
    if (!location) {
      const stock = inventoryByName.get(name);
      readiness = truckReadiness({
        assets: assetIds.size,
        calibrations: cals.length,
        calibExpired,
        inspections: insps.length,
        inspFailed,
        openRepairs: openRepairs.length,
        inventoryTracked: stock?.tracked ?? 0,
        inventoryShort: stock?.short ?? 0,
      }).weighted;
      status =
        inspFailed > 0 || calibExpired > 0 || openRepairs.length > 0 || unplaced > 0 || readiness < 85
          ? 'NEED_REVIEW'
          : 'READY';
    } else if (saved?.status === 'INACTIVE') {
      status = 'IN_REPAIR';
    } else if (openRepairs.length > 0) {
      status = 'IN_REPAIR';
    } else if (saved?.maxCapacity && assetIds.size >= saved.maxCapacity) {
      status = 'AT_CAPACITY';
    } else if (assetIds.size >= 15) {
      status = 'AT_CAPACITY';
    } else {
      status = 'ACTIVE';
    }
    return {
      id: slug(name),
      kind: location ? 'LOCATION' : 'TRUCK',
      name,
      // Trucks have no unit number of their own; the client's vehicle list gives year and model.
      unit: location ? (saved?.type ?? name) : (vehicle?.model ?? '—'),
      driver: drivers[0] ?? saved?.responsibleName ?? null,
      site: location ? [saved?.city, saved?.state].filter(Boolean).join(', ') || '—' : null,
      readiness,
      assets: assetIds.size,
      repairs: openRepairs.length,
      inShop: openRepairs.some((row) => asciiSafe(row.assetCode.toUpperCase()) === name),
      calibExpired,
      inspFailed,
      lastAudit: fmtShortDate(latest),
      status,
      statusLabel: status.replace('_', ' '),
      old: !location && isOldTruck(vehicleByName, name, drivers.length),
    };
  });

  return { employees, calibrations, inspections, repairs, savedLocations, cards, now, vehicleByName, inventoryByName, baseYard };
}

/** The equipment kept on a truck or in a yard: the Assets list's own rows, so its status is the one the asset page shows. */
export const equipmentOn = (catalog: FleetAssetRow[], place: string) => catalog.filter((row) => (row.parentTruck ?? row.location) === place);

/** What the Trucks list and the Fleet dashboard say about each truck. `month` (YYYY-MM): did it file a truck form then? */
export function truckCards(snap: Awaited<ReturnType<typeof loadFleetPlaces>>, catalog: FleetAssetRow[], forms: TruckForm[], month?: string) {
  return snap.cards
    .filter((card) => card.kind === 'TRUCK')
    .map((card) => {
      const equipment = equipmentOn(catalog, card.name);
      const own = forms.filter((form) => form.truck === card.name);
      return {
        ...card,
        truck: {
          ...truckStatus(card, equipment),
          total: equipment.length,
          ready: equipment.filter((row) => row.status === 'READY').length,
          problems: truckProblems(equipment),
          shortStock: snap.inventoryByName.get(card.name)?.short ?? 0,
          lastForm: own[0] ? { id: own[0].id, day: own[0].day } : null,
          noForm: Boolean(month) && withoutForm(own, month!, snap.vehicleByName.get(card.name)?.inService ?? null),
        },
      };
    });
}

export async function fleetDetail(prisma: PrismaService, id: string, catalog: FleetAssetRow[]) {
  const snap = await loadFleetPlaces(prisma);
  // Typed or shared addresses come in capitals too ("DHS-1025").
  const card = snap.cards.find((row) => row.id === slug(id));
  if (!card) throw new NotFoundException('Truck or location not found');
  const peers = snap.cards.filter((row) => row.kind === card.kind && row.old === card.old);
  const index = peers.findIndex((row) => row.id === card.id);

  const equipment = equipmentOn(catalog, card.name);
  const codes = equipment.map((row) => row.assetCode);
  const ids = (key: 'inspectionId' | 'calibrationId') => equipment.map((row) => row[key]).filter((value): value is string => Boolean(value));
  const [inspections, calibrations, register] = await Promise.all([
    prisma.fleetInspection.findMany({ where: { id: { in: ids('inspectionId') } }, select: { id: true, code: true, formName: true, type: true, result: true, inspectedAt: true, inspectorName: true } }),
    prisma.fleetCalibration.findMany({ where: { id: { in: ids('calibrationId') } }, select: { id: true, code: true, lastCalAt: true, nextDueAt: true } }).then((rows) => calibrationsNow(prisma, rows)),
    // The client's asset register: Confirmed / Unconfirmed on this truck, and its review note.
    codes.length
      ? prisma.$queryRaw<Array<{ code: string; status: string | null; note: string | null }>>`
          SELECT DISTINCT ON (upper(payload->'fields'->>'Asset #')) upper(payload->'fields'->>'Asset #') AS code,
                 payload->'fields'->>'Status' AS status, payload->'fields'->>'Review Notes' AS note
          FROM "HandoffRecord"
          WHERE dataset = 'supp_ref_register_asset_register' AND upper(payload->'fields'->>'Asset #') = ANY(${codes})
          ORDER BY upper(payload->'fields'->>'Asset #'), "recordKey"`
      : ([] as Array<{ code: string; status: string | null; note: string | null }>),
  ]);
  const inspectionOf = new Map(inspections.map((row) => [row.id, row] as const));
  const calibrationOf = new Map(calibrations.map((row) => [row.id, row] as const));
  const registerOf = new Map(register.map((row) => [row.code, row] as const));
  const children = equipment.map((row) => {
    const inspection = inspectionOf.get(row.inspectionId ?? '');
    const calibration = calibrationOf.get(row.calibrationId ?? '');
    const onRegister = registerOf.get(row.assetCode);
    return {
      ...row,
      equipmentType: row.equipmentType || 'EQUIPMENT',
      lastCalibration: fmtShortDate(calibration?.lastCalAt),
      nextDue: fmtShortDate(calibration?.nextDueAt),
      dueDays: daysUntil(calibration?.nextDueAt, snap.now),
      lastInspection: inspection
        ? {
            id: inspection.id,
            code: inspection.code,
            type: inspection.type,
            form: (inspection.formName ?? inspection.type ?? 'INSPECTION').trim(),
            result: String(inspection.result),
            date: inspection.inspectedAt ? yardYmd(inspection.inspectedAt) : null,
            person: inspection.inspectorName,
          }
        : null,
      registerStatus: onRegister?.status?.trim().toUpperCase() || null,
      reviewNote: onRegister?.note?.trim() || null,
    };
  });

  const vehicle = card.kind === 'TRUCK' ? snap.vehicleByName.get(card.name) : undefined;
  const driver = snap.employees.find((employee) => asciiSafe(employee.assignedTruck ?? '').toUpperCase() === card.name);
  const saved = snap.savedLocations.find((location) => asciiSafe(location.name).toUpperCase() === card.name);
  const stock = snap.inventoryByName.get(card.name);

  return {
    data: {
      card,
      status: truckStatus(card, equipment),
      children,
      prevId: index > 0 ? peers[index - 1].id : null,
      nextId: index >= 0 && index < peers.length - 1 ? peers[index + 1].id : null,
      index,
      total: peers.length,
      technician: card.driver,
      driver: driver ? { id: driver.id, name: driver.displayName?.trim() || shortName(driver.firstName, driver.lastName) } : null,
      baseLocation: card.site ?? (card.kind === 'TRUCK' ? snap.baseYard : null),
      model: vehicle?.model ?? null,
      vin: vehicle?.vin ?? null,
      plate: vehicle?.plate ?? null,
      recalls: vehicle?.recalls ?? null,
      inService: vehicle?.inService ?? null,
      employees: snap.employees.map((employee) => ({
        id: employee.id,
        name: employee.displayName?.trim() || shortName(employee.firstName, employee.lastName),
        assignedTruck: employee.assignedTruck,
      })),
      location: saved ? locationData(saved) : null,
      ...phoneFields(card, children, {
        calibrations: calibrations.length,
        inspections: inspections.length,
        inventoryTracked: stock?.tracked ?? 0,
        inventoryShort: stock?.short ?? 0,
      }),
      fleetNo: vehicle?.label ?? null,
      trucks: snap.cards.filter((row) => row.kind === 'TRUCK').map((row) => ({ id: row.id, name: row.name, unit: row.unit })),
    },
  };
}

type TruckChild = {
  assetCode: string;
  assetLabel: string;
  nextDue: string | null;
  dueDays: number | null;
  lastInspection: { id: string; code: string; type: string | null; result: string; date: string | null; person: string } | null;
};

/** Older summaries of the same rows. The dashboard no longer reads them; the phone app gets this whole record (GET /mobile/v1/fleet/truck). */
function phoneFields(card: FleetPlaceCard, children: TruckChild[], have: { calibrations: number; inspections: number; inventoryTracked: number; inventoryShort: number }) {
  const asset = (row: TruckChild) => `${row.assetCode} · ${row.assetLabel}`;
  const when = (ymd: string | null) => fmtShortDate(ymd ? new Date(`${ymd}T00:00:00Z`) : null);
  const inspections = children
    .flatMap((row) => (row.lastInspection ? [{ ...row.lastInspection, asset: asset(row) }] : []))
    .sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''))
    .map((row) => ({ id: row.id, code: row.code, asset: row.asset, type: row.type, result: row.result, when: when(row.date), inspector: row.person }));
  return {
    workOrder: null,
    lastInspection: card.lastAudit,
    openIssues: `${card.repairs} REPAIR · ${card.calibExpired} CALIB`,
    inspections,
    breakdown: truckReadiness({ assets: card.assets, calibExpired: card.calibExpired, inspFailed: card.inspFailed, openRepairs: card.repairs, ...have }),
    services: children
      .flatMap((row) => (row.dueDays == null ? [] : [{ label: asset(row), due: row.nextDue, days: row.dueDays, tone: row.dueDays < 0 ? 'danger' : row.dueDays <= 14 ? 'warning' : 'success' }]))
      .sort((a, b) => a.days - b.days)
      .slice(0, 6),
    activity: inspections.slice(0, 3).map((row) => ({
      asset: row.asset,
      event: row.result === 'FAILED' ? 'FAILED INSPECTION' : `${row.type ?? 'INSPECTION'} ${row.result}`,
      when: row.when,
      place: card.name,
      who: row.inspector,
    })),
  };
}

export function locationData(row: {
  id: string;
  name: string;
  type: string;
  address: string | null;
  city: string | null;
  state: string | null;
  latitude: Prisma.Decimal | null;
  longitude: Prisma.Decimal | null;
  responsibleName: string | null;
  accessHours: string | null;
  maxCapacity: number | null;
  bayCount: number | null;
  emergencyContact: string | null;
  status: string;
  notes: string | null;
}) {
  return {
    id: row.id,
    slug: slug(asciiSafe(row.name.toUpperCase())),
    name: row.name,
    type: row.type,
    address: row.address,
    city: row.city,
    state: row.state,
    latitude: row.latitude ? Number(row.latitude) : null,
    longitude: row.longitude ? Number(row.longitude) : null,
    responsibleName: row.responsibleName,
    accessHours: row.accessHours,
    maxCapacity: row.maxCapacity,
    bayCount: row.bayCount,
    emergencyContact: row.emergencyContact,
    status: row.status,
    notes: row.notes,
  };
}
