import { NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { asciiSafe, daysUntil, fmtShortDate, shortName } from '../common/fleet.util';
import { ensureFleetTables } from '../ensure-fleet-tables';
import { NOT_STAFF } from '../../hr/employees/staff';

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
  calibExpired: number;
  inspFailed: number;
  lastAudit: string | null;
  status: CardStatus;
  statusLabel: string;
};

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
  const [employees, calibrations, inspections, repairs, savedLocations, vehicles, profiles] = await Promise.all([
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
      ORDER BY "assetCode", "updatedAt" DESC
    `,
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
      ORDER BY "assetCode", "inspectedAt" DESC NULLS LAST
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
  ]);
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
      if (row.assetCode) assetIds.add(row.assetCode);
    }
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
        inspFailed > 0 || calibExpired > 0 || openRepairs.length > 0 || readiness < 85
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
      calibExpired,
      inspFailed,
      lastAudit: fmtShortDate(latest),
      status,
      statusLabel: status.replace('_', ' '),
    };
  });

  return { employees, calibrations, inspections, repairs, savedLocations, cards, now, vehicleByName, inventoryByName, baseYard };
}

export async function fleetDetail(prisma: PrismaService, id: string) {
  const snap = await loadFleetPlaces(prisma);
  const card = snap.cards.find((row) => row.id === id);
  if (!card) throw new NotFoundException('Truck or location not found');
  const peers = snap.cards.filter((row) => row.kind === card.kind);
  const index = peers.findIndex((row) => row.id === card.id);
  const sameName = (value?: string | null) =>
    asciiSafe(value ?? '').toUpperCase() === card.name;

  const cals = snap.calibrations.filter((row) => sameName(row.parentTruck));
  const insps = snap.inspections.filter((row) => sameName(row.parentTruck));
  const openRepairs = snap.repairs.filter((row) => sameName(row.parentTruck));

  const children = new Map<
    string,
    {
      id: string;
      assetLabel: string;
      assetCode: string;
      equipmentType: string;
      status: string;
      statusLabel: string;
      statusTone: string;
      readiness: number | null;
      calibration: string;
      repair: string;
      inspectionId: string | null;
      calibrationId: string | null;
      repairId: string | null;
      lastCalibration: string | null;
      nextDue: string | null;
      dueDays: number | null;
      registerStatus: string | null;
      reviewNote: string | null;
    }
  >();

  const ensure = (code: string, label: string | null | undefined, type?: string | null) => {
    const key = code || label || 'ASSET';
    const current = children.get(key);
    if (current) {
      if (type && current.equipmentType === 'EQUIPMENT') current.equipmentType = type;
      return current;
    }
    const created = {
      id: key,
      assetLabel: (label || code).toUpperCase(),
      assetCode: asciiSafe(code.toUpperCase()),
      equipmentType: type ? asciiSafe(type.toUpperCase()) : 'EQUIPMENT',
      status: 'READY',
      statusLabel: 'READY',
      statusTone: 'success',
      readiness: 100,
      calibration: 'N/A',
      repair: 'NONE',
      inspectionId: null as string | null,
      calibrationId: null as string | null,
      repairId: null as string | null,
      lastCalibration: null as string | null,
      nextDue: null as string | null,
      dueDays: null as number | null,
      registerStatus: null as string | null,
      reviewNote: null as string | null,
    };
    children.set(key, created);
    return created;
  };

  for (const row of cals) {
    const child = ensure(row.assetCode, row.assetLabel, row.model);
    child.calibrationId = row.id;
    const expired = calibrationExpired(row, snap.now);
    // Same words as the Assets screen: no due date is unknown, not current.
    child.calibration = expired ? 'EXPIRED' : row.nextDueAt ? 'CURRENT' : 'DUE DATE UNKNOWN';
    child.lastCalibration = fmtShortDate(row.lastCalAt);
    child.nextDue = fmtShortDate(row.nextDueAt);
    child.dueDays = daysUntil(row.nextDueAt, snap.now);
    if (expired) {
      child.status = 'NEED_REVIEW';
      child.statusLabel = 'NEED REVIEW';
      child.statusTone = 'warning';
      child.readiness = 70;
    }
  }
  for (const row of insps) {
    const child = ensure(row.assetCode, row.assetLabel);
    child.inspectionId = row.id;
    if (row.result === 'FAILED') {
      child.status = 'NEED_REVIEW';
      child.statusLabel = 'NEED REVIEW';
      child.statusTone = 'warning';
      child.readiness = Math.min(child.readiness ?? 100, 60);
    }
  }
  for (const row of openRepairs) {
    const child = ensure(row.assetCode, row.assetLabel);
    child.repairId = row.id;
    child.repair = 'OPEN';
    child.status = 'NEED_REVIEW';
    child.statusLabel = 'NEED REVIEW';
    child.statusTone = 'warning';
    child.readiness = Math.min(child.readiness ?? 100, 75);
  }

  // The client's asset register: category (the equipment type), Confirmed / Unconfirmed on this truck, and its review note.
  const codes = [...children.values()].map((child) => child.assetCode).filter(Boolean);
  const register = codes.length
    ? await prisma.$queryRaw<Array<{ code: string; category: string | null; status: string | null; note: string | null }>>`
        SELECT DISTINCT ON (upper(payload->'fields'->>'Asset #')) upper(payload->'fields'->>'Asset #') AS code,
               payload->'fields'->>'Category' AS category, payload->'fields'->>'Status' AS status,
               payload->'fields'->>'Review Notes' AS note
        FROM "HandoffRecord"
        WHERE dataset = 'supp_ref_register_asset_register' AND upper(payload->'fields'->>'Asset #') = ANY(${codes})
        ORDER BY upper(payload->'fields'->>'Asset #'), "recordKey"`
    : [];
  const registerByCode = new Map(register.map((row) => [row.code, row]));
  for (const child of children.values()) {
    const hit = registerByCode.get(child.assetCode);
    if (!hit) continue;
    if (hit.category?.trim()) child.equipmentType = hit.category.trim().toUpperCase();
    child.registerStatus = hit.status?.trim().toUpperCase() || null;
    child.reviewNote = hit.note?.trim() || null;
  }

  const childList = [...children.values()];
  const expired = card.calibExpired;
  const stock = snap.inventoryByName.get(card.name);
  const breakdown = truckReadiness({
    assets: card.assets,
    calibrations: cals.length,
    calibExpired: card.calibExpired,
    inspections: insps.length,
    inspFailed: card.inspFailed,
    openRepairs: openRepairs.length,
    inventoryTracked: stock?.tracked ?? 0,
    inventoryShort: stock?.short ?? 0,
  });
  const vehicle = card.kind === 'TRUCK' ? snap.vehicleByName.get(card.name) : undefined;

  const latestInspections = [...insps].sort((a, b) => (b.inspectedAt?.getTime() ?? 0) - (a.inspectedAt?.getTime() ?? 0));
  const activity = latestInspections
    .slice(0, 3)
    .map((row) => ({
      asset: `${row.assetCode} · ${row.assetLabel}`,
      event: row.result === 'FAILED' ? 'FAILED INSPECTION' : `${row.type ?? 'INSPECTION'} ${row.result}`,
      when: fmtShortDate(row.inspectedAt),
      place: card.name,
      who: row.inspectorName,
    }));

  const services = [...cals]
    .filter((row) => row.nextDueAt)
    .sort((a, b) => a.nextDueAt!.getTime() - b.nextDueAt!.getTime())
    .slice(0, 6)
    .map((row) => {
      const days = daysUntil(row.nextDueAt, snap.now)!;
      return {
        label: `${row.assetCode} · ${row.assetLabel ?? row.model}`,
        due: fmtShortDate(row.nextDueAt),
        days,
        tone: days < 0 ? 'danger' : days <= 14 ? 'warning' : 'success',
      };
    });

  const saved = snap.savedLocations.find(
    (location) => asciiSafe(location.name).toUpperCase() === card.name,
  );

  return {
    data: {
      card,
      children: childList,
      trucks: snap.cards
        .filter((row) => row.kind === 'TRUCK')
        .map((row) => ({ id: row.id, name: row.name, unit: row.unit })),
      prevId: index > 0 ? peers[index - 1].id : null,
      nextId: index >= 0 && index < peers.length - 1 ? peers[index + 1].id : null,
      index,
      total: peers.length,
      technician: card.driver,
      baseLocation: card.site ?? (card.kind === 'TRUCK' ? snap.baseYard : null),
      lastInspection: card.lastAudit,
      openIssues: `${openRepairs.length} REPAIR · ${expired} CALIB`,
      fleetNo: vehicle?.label ?? null,
      model: vehicle?.model ?? null,
      vin: vehicle?.vin ?? null,
      plate: vehicle?.plate ?? null,
      recalls: vehicle?.recalls ?? null,
      inService: vehicle?.inService ?? null,
      // Latest inspection of each asset on the truck, newest first.
      inspections: latestInspections.map((row) => ({
        id: row.id,
        code: row.code,
        asset: `${row.assetCode} · ${row.assetLabel}`,
        type: row.type,
        result: row.result,
        when: fmtShortDate(row.inspectedAt),
        inspector: row.inspectorName,
      })),
      breakdown,
      workOrder: null,
      services,
      activity,
      employees: snap.employees.map((employee) => ({
        id: employee.id,
        name:
          employee.displayName?.trim() ||
          shortName(employee.firstName, employee.lastName),
        assignedTruck: employee.assignedTruck,
      })),
      location: saved
        ? {
            id: saved.id,
            name: saved.name,
            type: saved.type,
            address: saved.address,
            city: saved.city,
            state: saved.state,
            latitude: saved.latitude ? Number(saved.latitude) : null,
            longitude: saved.longitude ? Number(saved.longitude) : null,
            responsibleName: saved.responsibleName,
            accessHours: saved.accessHours,
            maxCapacity: saved.maxCapacity,
            bayCount: saved.bayCount,
            emergencyContact: saved.emergencyContact,
            status: saved.status,
            notes: saved.notes,
          }
        : null,
    },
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
