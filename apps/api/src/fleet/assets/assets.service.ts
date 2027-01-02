import { randomUUID } from 'crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { isClientRecord, NOT_CLIENT } from '../../common/client-record';
import { calibrationsNow, latestCalibrationOf, LATEST_FIRST, LATEST_FIRST_SQL, setCalibrationNow } from '../calibration/calibration-now';
import { storedCalStatus } from '../calibration/calibration-status';
import { linkedRecordPhotos, notSignature } from '../../common/r2-media';
import { clientMovements } from '../common/client-movements';
import { actorLabel } from '../../safety/records/safety-input';
import { assetKey } from '../common/asset-now';
import { asciiSafe, daysUntil, fmtShortDate, shortName } from '../common/fleet.util';
import { loadFleetPlaces, type FleetPlaceCard } from '../trucks/trucks.snapshot';
import { ensureUnaccountedTable } from '../unaccounted/ensure-unaccounted-table';
import { isUnconfirmed } from '../unaccounted/unaccounted.service';
import { yardTodayYmd, yardYmd } from '../../common/utils/yard-time.util';
import { nextCode } from '../../common/services/next-code';
import { truckJobs } from '../../crm/work-orders/job-trucks';
import { paginate } from '../../common/utils/pagination.util';
import { assetList, type AssetView } from './asset-list';

export { assetKey };

export type FleetAssetRow = {
  id: string;
  assetCode: string;
  /** The register's line in capitals, with its category in front. */
  assetLabel: string;
  /** What the asset page calls it, as it was written: its own name, else its model. */
  name: string;
  equipmentType: string;
  serial: string;
  model: string;
  parentTruck: string | null;
  location: string | null;
  holder: string | null;
  readiness: number | null;
  calibration: string;
  calibrationTone: string;
  repair: string;
  repairTone: string;
  status: string;
  statusLabel: string;
  statusTone: string;
  replacementValue: number | null;
  valueLabel: string | null;
  blockingDispatch: boolean;
  /** Can it be checked out, in words: "Yes", "Yes, with a warning: ..." or "No: ...". */
  checkoutLabel: string;
  /** The day its latest calibration runs out (YYYY-MM-DD), when a record gives one. */
  calibrationDueOn: string | null;
  /** The day of its latest inspection (YYYY-MM-DD). */
  lastInspectedOn: string | null;
  /** The last condition on record; '' when nobody wrote one. */
  condition: string;
  exception: string | null;
  exceptionLabel: string | null;
  exceptionTone: string | null;
  exceptions: string[];
  inspectionId: string | null;
  calibrationId: string | null;
  repairId: string | null;
  unaccountedId: string | null;
  /** Not confirmed: the day it was last seen. Missing: the day it was reported. */
  markedOn: string | null;
  lastSeenBy: string | null;
  checkoutDue: string | null;
  checkedOutAt: string | null;
  checkoutRef: string | null;
  lastCheckInAt: string | null;
  dailyRate: number | null;
  rentalVendor: string | null;
};

function slug(name: string) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
}

function money(value: number | null) {
  if (value == null) return null;
  return value.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
}

/** The client's asset type (fleet_asset asset_type, or the category set in the app); '' when the client sent none. */
export function equipmentType(category: string) {
  return asciiSafe(category.trim().toUpperCase());
}

/** A maker's serial. The client's forms often have "N/A", a "1" or an asset code (its own, or another asset's) in that box. */
export const isSerial = (value: string | null | undefined, code = '') => {
  const text = (value ?? '').trim();
  return text.length > 2 && /\d/.test(text) && !/^DHS\b|^DHS[\s-]*\d+$/i.test(text) && text.toUpperCase() !== code.toUpperCase();
};

/** The asset's serial: the profile's (app or client fleet_asset), else the client register's, else the calibration form's. */
export function assetSerial(code: string, ...candidates: Array<string | null | undefined>) {
  return candidates.map((s) => (s ?? '').trim()).find((s) => isSerial(s, code)) ?? '';
}

/**
 * What stops an asset from being checked out, in words; empty when nothing does. An overdue calibration is a warning on
 * every asset, gas monitors included (owner's decision, Dec 29, 2026); a failed one stops it.
 */
export function checkoutBlocks(exceptions: string[]) {
  const words: Record<string, string> = {
    MISSING: 'missing',
    UNCONFIRMED: 'location not confirmed',
    OUT_OF_SERVICE: 'out of service',
    FAILED_INSPECTION: 'inspection failed',
    CALIBRATION_FAILED: 'calibration failed',
  };
  return Object.keys(words).filter((key) => exceptions.includes(key)).map((key) => words[key]);
}

/** Issues to look at; the rest are red. */
const AMBER = new Set(['UNCONFIRMED', 'CALIBRATION_EXPIRED', 'OPEN_REPAIR', 'LOW_STOCK']);
const exceptionWords = (key: string) => (key === 'UNCONFIRMED' ? 'LOCATION NOT CONFIRMED' : key.replace(/_/g, ' '));

/** The client's vehicles (asset type Truck / Trucks & Trailers): trucks, not equipment, so not counted as assets. */
export const VEHICLE_TYPES = new Set(['TRUCK', 'TRUCKS & TRAILERS']);

/** The one asset readiness rule: the Assets list and asset detail read it. */
export function assetReadiness(input: { calibration: string; failed: boolean; open: boolean; out: boolean }) {
  // A failed latest calibration counts like an expired one.
  const calibration =
    input.calibration === 'EXPIRED' || input.calibration === 'FAILED' ? 55 : input.calibration === 'DUE SOON' ? 88 : 100;
  const inspection = input.failed ? 70 : 100;
  const repair = input.open ? 80 : 100;
  const readiness = input.out ? 0 : Math.max(0, calibration + inspection + repair - 200);
  return { calibration, inspection, repair, readiness };
}

const isOutOfUse = (status: string) => status === 'OUT OF SERVICE' || status === 'RETIRED';
const CALIBRATION_FIELDS = ['calibrationRequired', 'calibrationDate', 'calibrationInterval', 'nextCalibrationDue'] as const;

function isPlace(name: string | null) {
  return Boolean(name && /yard|bay|shop|hq|location|storage/i.test(name));
}

/** One CHECKING OUT / CHECKING IN line from the client's rental equipment check in/out forms (fleet handoff). */
export type RentalReport = {
  assetCode: string;
  date: string;
  direction: string;
  customer: string;
  workOrder: string | null;
  condition: string;
  submission: string;
};

/**
 * Assets whose latest rental report is a CHECKING OUT. The app state wins: an app checkout, or an app check-in
 * on or after the report date, means the report is no longer the asset's current state.
 */
export function openRentalCheckouts(rows: Array<RentalReport & { appHolder: string | null; appCheckInAt: string | null }>) {
  return rows
    // The report date is a yard day, so compare the yard day of the app check-in (not its UTC date).
    .filter((row) => row.direction === 'CHECKING OUT' && !row.appHolder && !(row.appCheckInAt && yardYmd(new Date(row.appCheckInAt)) >= row.date))
    .map(({ appHolder: _holder, appCheckInAt: _checkIn, ...report }) => report);
}

const RETURNS_SHOWN = 50;

/** GoCanvas file ids grow over time, so the highest ids are the latest photos. */
export function newestPhotos<T extends { url: string }>(photos: T[]) {
  const fileId = (url: string) => Number(url.match(/(\d+)\.\w+$/)?.[1] ?? 0);
  return [...photos].sort((a, b) => fileId(b.url) - fileId(a.url));
}

@Injectable()
export class AssetsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Every asset with its readiness. Vehicles (the client's trucks) are left out unless `vehicles` is set.
   * With `code` (upper case) only that asset's records are read, so its page follows the same rule without loading the list.
   */
  async catalog(opts: { vehicles?: boolean; code?: string } = {}) {
    await ensureUnaccountedTable(this.prisma);
    const { code } = opts;
    const only = code ? Prisma.sql`AND upper(trim("assetCode")) = ${code}` : Prisma.empty;
    const onlyWhere = code ? { assetCode: { equals: code, mode: 'insensitive' as const } } : {};
    const [calibrations, inspections, repairs, missing, registerConditions] = await Promise.all([
      this.prisma.$queryRaw<
        Array<{
          id: string;
          code: string;
          assetCode: string;
          assetLabel: string | null;
          model: string;
          parentTruck: string | null;
          status: string;
          result: string;
          serial: string | null;
          lastCalAt: Date | null;
          nextDueAt: Date | null;
        }>
      >`
        SELECT DISTINCT ON ("assetCode")
          id, code, "assetCode", "assetLabel", model, "parentTruck", status::text AS status, result::text AS result, serial, "lastCalAt", "nextDueAt"
        FROM "FleetCalibration"
        WHERE "archivedAt" IS NULL ${only}
        -- A replaced calibration never counts as the latest, even when the replacing touched both rows at once.
        ORDER BY "assetCode", ${LATEST_FIRST_SQL}
      `.then((rows) => calibrationsNow(this.prisma, rows)),
      this.prisma.$queryRaw<
        Array<{
          id: string;
          assetCode: string;
          assetLabel: string;
          parentTruck: string | null;
          result: string;
          inspectedAt: Date | null;
          flags: { outOfService?: boolean } | null;
        }>
      >`
        SELECT DISTINCT ON ("assetCode")
          id, "assetCode", "assetLabel", "parentTruck", result::text AS result, "inspectedAt", flags
        FROM "FleetInspection"
        WHERE "archivedAt" IS NULL ${only}
        -- Two forms on one day: the higher form number is the later one, so every screen picks the same latest.
        ORDER BY "assetCode", "inspectedAt" DESC NULLS LAST, "submissionNumber" DESC NULLS LAST, id
      `,
      this.prisma.fleetRepairRequest.findMany({
        where: { ...onlyWhere, archivedAt: null, status: { notIn: ['CLOSED', 'CANCELLED'] } },
        orderBy: { reportedAt: 'desc' },
      }),
      this.prisma.unaccountedAsset.findMany({
        where: { ...onlyWhere, archivedAt: null, status: { not: 'RECOVERED' } },
      }),
      // Client asset register: the last condition the techs recorded (the asset detail's Condition) and the serial.
      this.prisma.$queryRaw<Array<{ code: string; condition: string | null; serial: string | null }>>`
        SELECT DISTINCT ON (upper(payload->'fields'->>'Asset #'))
          upper(payload->'fields'->>'Asset #') AS code, NULLIF(upper(trim(payload->'fields'->>'Last Condition')), '') AS condition,
          NULLIF(trim(payload->'fields'->>'Serial #'), '') AS serial
        FROM "HandoffRecord"
        WHERE dataset = 'supp_ref_register_asset_register'
          ${code ? Prisma.sql`AND upper(payload->'fields'->>'Asset #') = ${code}` : Prisma.empty}
      `,
    ]);
    const conditionByCode = new Map(
      registerConditions.filter((r) => r.condition).map((r) => [r.code, r.condition as string]),
    );
    const registerSerial = new Map(registerConditions.map((r) => [r.code, r.serial ?? '']));
    const calSerial = new Map<string, string>();
    const vehicles = new Set<string>();

    const byCode = new Map<string, FleetAssetRow>();
    const touch = (code: string, label: string) => {
      const key = asciiSafe(code.trim().toUpperCase());
      let row = byCode.get(key);
      if (!row) {
        row = {
          id: slug(key),
          assetCode: key,
          assetLabel: asciiSafe(label.trim().toUpperCase()) || key,
          name: '',
          equipmentType: '',
          serial: '',
          model: '',
          parentTruck: null,
          location: null,
          holder: null,
          readiness: 100,
          calibration: 'N/A',
          calibrationTone: 'neutral',
          repair: 'NONE',
          repairTone: 'neutral',
          status: 'READY',
          statusLabel: 'READY',
          statusTone: 'success',
          replacementValue: null,
          valueLabel: null,
          blockingDispatch: false,
          checkoutLabel: 'Yes',
          calibrationDueOn: null,
          lastInspectedOn: null,
          condition: '',
          exception: null,
          exceptionLabel: null,
          exceptionTone: null,
          exceptions: [],
          inspectionId: null,
          calibrationId: null,
          repairId: null,
          unaccountedId: null,
          markedOn: null,
          lastSeenBy: null,
          checkoutDue: null,
          checkedOutAt: null,
          checkoutRef: null,
          lastCheckInAt: null,
          dailyRate: null,
          rentalVendor: null,
        };
        byCode.set(key, row);
      }
      return row;
    };

    for (const cal of calibrations) {
      const row = touch(cal.assetCode, cal.assetLabel || cal.model || cal.assetCode);
      if (!row.parentTruck && cal.parentTruck) row.parentTruck = asciiSafe(cal.parentTruck.toUpperCase());
      row.calibrationId = row.calibrationId ?? cal.id;
      calSerial.set(row.assetCode, cal.serial ?? '');
      // From the due date's yard day at read time (the stored status is set once). No due date = interval unknown:
      // not expired, no readiness penalty. A failed latest calibration is never ready.
      const days = daysUntil(cal.nextDueAt);
      // A calibration record marked out of service can't be used either, as on the Calibration screen.
      const failed = cal.result === 'FAILED' || cal.status === 'OUT_OF_SERVICE';
      if (failed) row.exceptions.push('CALIBRATION_FAILED');
      row.calibrationDueOn = cal.nextDueAt ? yardYmd(cal.nextDueAt) : null;
      [row.calibration, row.calibrationTone] =
        days != null && days < 0
          ? ['EXPIRED', 'danger']
          : failed
            ? ['FAILED', 'danger']
            : days == null
              ? ['DUE DATE UNKNOWN', 'neutral']
              : days <= 30
                ? ['DUE SOON', 'warning']
                : ['CURRENT', 'success'];
    }

    for (const inspection of inspections) {
      const row = touch(inspection.assetCode, inspection.assetLabel);
      if (!row.parentTruck && inspection.parentTruck) {
        row.parentTruck = asciiSafe(inspection.parentTruck.toUpperCase());
      }
      row.inspectionId = row.inspectionId ?? inspection.id;
      row.lastInspectedOn = inspection.inspectedAt ? yardYmd(inspection.inspectedAt) : null;
      const flags = (inspection.flags ?? {});
      if (flags.outOfService) row.status = 'OUT_OF_SERVICE';
      if (inspection.result === 'FAILED' && !row.exceptions.includes('FAILED_INSPECTION')) {
        row.exceptions.push('FAILED_INSPECTION');
      }
    }

    for (const repair of repairs) {
      const row = touch(repair.assetCode, repair.assetLabel);
      if (!row.parentTruck && repair.parentTruck) row.parentTruck = asciiSafe(repair.parentTruck.toUpperCase());
      row.repairId = repair.id;
      row.repair = 'OPEN';
      row.repairTone = 'danger';
    }

    for (const item of missing) {
      const row = touch(item.assetCode, item.assetLabel);
      row.unaccountedId = item.id;
      row.markedOn = fmtShortDate(item.markedMissingAt);
      row.lastSeenBy = item.lastSeenBy;
      // No value on file stays "—", not $0.
      row.replacementValue = item.replacementValue == null ? null : Number(item.replacementValue);
      row.valueLabel = money(row.replacementValue);
      row.holder = item.lastHolder;
      if (!row.parentTruck && item.lastTruck) row.parentTruck = asciiSafe(item.lastTruck.toUpperCase());
      // The register's "Unconfirmed" is not a loss: nobody has reported it missing.
      row.exceptions.push(isUnconfirmed(item) ? 'UNCONFIRMED' : 'MISSING');
    }

    for (const saved of await this.savedProfiles(code)) {
      const row = touch(saved.code, saved.profile.name || saved.profile.model || saved.profile.category || saved.code);
      // Profiles from the client register have no name; title by model or type rather than repeating the code.
      if (row.assetLabel === row.assetCode) row.assetLabel = asciiSafe((saved.profile.model || saved.profile.category || row.assetCode).trim().toUpperCase());
      // A name given in the app is the asset's name; its records keep the one written on them.
      const named = asciiSafe(saved.profile.name.trim().toUpperCase());
      if (named && named !== row.assetCode) row.assetLabel = named;
      row.equipmentType = equipmentType(saved.profile.category);
      row.name = saved.profile.name || asciiSafe(saved.profile.model);
      row.model = saved.profile.model;
      row.serial = saved.profile.serial;
      if (VEHICLE_TYPES.has(row.equipmentType)) vehicles.add(row.assetCode);
      if (saved.profile.home) row.parentTruck = asciiSafe(saved.profile.home.toUpperCase());
      if (saved.profile.replacementValue != null) {
        row.replacementValue = saved.profile.replacementValue;
        row.valueLabel = money(saved.profile.replacementValue);
      }
      if (saved.profile.checkedOutTo) {
        row.holder = saved.profile.checkedOutTo;
        row.status = 'CHECKED_OUT';
      }
      row.checkoutDue = saved.profile.checkoutDue || null;
      row.checkedOutAt = saved.profile.checkedOutAt || null;
      row.checkoutRef = saved.profile.checkoutRef || null;
      row.lastCheckInAt = saved.profile.lastCheckInAt || null;
      row.dailyRate = saved.profile.dailyRate;
      row.rentalVendor = saved.profile.rentalVendor || null;
      if (isOutOfUse(saved.profile.status)) {
        row.status = 'OUT_OF_SERVICE';
      }
      if (saved.profile.condition) conditionByCode.set(row.assetCode, saved.profile.condition.toUpperCase());
      const kind = inferKind(saved.code, saved.profile.name || saved.profile.category, saved.profile.kind);
      if (
        kind === 'CONSUMABLE' &&
        saved.profile.quantity != null &&
        saved.profile.minimum != null &&
        saved.profile.quantity < saved.profile.minimum &&
        !row.exceptions.includes('LOW_STOCK')
      ) {
        row.exceptions.push('LOW_STOCK');
      }
    }

    // Same condition field the asset detail shows, so its "Out of service" is counted here too.
    for (const [code, condition] of conditionByCode) {
      const row = byCode.get(code);
      if (row) row.condition = asciiSafe(condition);
      if (row && condition === 'OUT OF SERVICE' && row.status !== 'CHECKED_OUT') row.status = 'OUT_OF_SERVICE';
    }

    for (const row of byCode.values()) {
      row.serial = assetSerial(row.assetCode, row.serial, registerSerial.get(row.assetCode), calSerial.get(row.assetCode));
    }
    const rows = [...byCode.values()]
      .filter((row) => opts.vehicles || !vehicles.has(row.assetCode))
      .map((row) => this.score(row));
    // Unique tie-break so the list and the detail's Prev/Next keep one order.
    rows.sort((a, b) => (a.readiness ?? 101) - (b.readiness ?? 101) || a.assetCode.localeCompare(b.assetCode));
    return rows;
  }

  private score(row: FleetAssetRow): FleetAssetRow {
    const failed = row.exceptions.includes('FAILED_INSPECTION');
    const missing = row.exceptions.includes('MISSING');
    const unconfirmed = !missing && row.exceptions.includes('UNCONFIRMED');
    const expired = row.calibration === 'EXPIRED';
    const calFailed = row.exceptions.includes('CALIBRATION_FAILED');
    const open = row.repair === 'OPEN';
    const out = row.status === 'OUT_OF_SERVICE';
    const low = row.exceptions.includes('LOW_STOCK');
    const checked = row.status === 'CHECKED_OUT';
    // Nobody can say how ready it is while nobody knows where it is.
    const readiness = missing || unconfirmed
      ? null
      : assetReadiness({ calibration: row.calibration, failed, open, out }).readiness;

    const exceptions: string[] = [];
    if (missing) exceptions.push('MISSING');
    if (out) exceptions.push('OUT_OF_SERVICE');
    if (failed) exceptions.push('FAILED_INSPECTION');
    if (calFailed) exceptions.push('CALIBRATION_FAILED');
    if (unconfirmed) exceptions.push('UNCONFIRMED');
    if (expired) exceptions.push('CALIBRATION_EXPIRED');
    if (open) exceptions.push('OPEN_REPAIR');
    if (low) exceptions.push('LOW_STOCK');
    const exception = exceptions[0] ?? null;

    const blocks = checkoutBlocks(exceptions);

    let status = 'READY';
    if (row.status === 'OUT_OF_SERVICE') status = 'OUT_OF_SERVICE';
    else if (missing || checked) status = 'CHECKED_OUT';
    else if (exception || (readiness != null && readiness < 85)) status = 'NEEDS_REVIEW';

    const tone =
      status === 'READY' ? 'success' : status === 'OUT_OF_SERVICE' || status === 'CHECKED_OUT' ? 'danger' : 'warning';
    const exceptionTone = exception ? (AMBER.has(exception) ? 'warning' : 'danger') : null;

    return {
      ...row,
      name: row.name || row.assetLabel,
      readiness,
      location: isPlace(row.parentTruck) ? row.parentTruck : row.holder ? `CHECKED OUT · ${row.holder}` : null,
      parentTruck: isPlace(row.parentTruck) ? null : row.parentTruck,
      exception,
      exceptionLabel: exception ? exceptionWords(exception) : null,
      exceptionTone,
      exceptions,
      status,
      statusLabel:
        status === 'CHECKED_OUT' && missing ? 'MISSING' : status === 'NEEDS_REVIEW' && exception === 'UNCONFIRMED' ? 'NOT CONFIRMED' : status.replace(/_/g, ' '),
      statusTone: tone,
      blockingDispatch: blocks.length > 0,
      checkoutLabel: blocks.length ? `No: ${blocks.join(', ')}` : expired ? 'Yes, with a warning: calibration overdue' : 'Yes',
      valueLabel: row.valueLabel,
    };
  }

  async list() {
    return { data: { items: await this.catalog() } };
  }

  /** One page of the Assets list, with the number behind every filter; readiness stays the one rule of `catalog`. */
  async page({ page = 1, pageSize = 25, sort, ...view }: AssetView & { page?: number; pageSize?: number; sort?: string }) {
    const items = await this.catalog();
    const { rows, choices } = assetList(items, view, sort);
    return { data: { ...paginate(rows.slice((page - 1) * pageSize, page * pageSize), rows.length, page, pageSize), all: items.length, choices } };
  }

  /** The client's own types, for the filter and the forms; what the app adds joins them. */
  async types() {
    return { data: [...new Set((await this.catalog()).map((row) => row.equipmentType).filter(Boolean))].sort() };
  }

  labelDate(date: Date | null) {
    return fmtShortDate(date);
  }

  /** Hydro test dates the crews wrote on the client's forms: done before the form date, else the due date on the tag. */
  async reportedHydro(assetCode: string) {
    const rows = await this.prisma.$queryRaw<{ date: string; formDate: string }[]>`
      SELECT payload->>'date_parsed' AS date, payload->>'submission_date' AS "formDate"
      FROM "HandoffRecord"
      WHERE dataset = 'supp_asset_hydro_6yr_dates' AND payload->>'asset_number' = ${assetCode}
        AND COALESCE(payload->>'date_parsed', '') <> ''
      ORDER BY payload->>'submission_date' DESC, payload->>'date_parsed' DESC`;
    const due = rows.find((row) => row.date > row.formDate);
    const done = rows.find((row) => row.date <= row.formDate);
    return { lastDone: done?.date ?? '', nextDue: due && (!done || due.formDate >= done.formDate) ? due.date : '' };
  }

  async detail(code: string) {
    // Vehicles too, so a truck's asset page still opens; Prev/Next walks the Assets list only.
    const items = await this.catalog({ vehicles: true });
    const key = this.resolveCode(code, items);
    const row = items.find((item) => item.assetCode === key);
    const stored = await this.readProfile(key);
    // Unknown codes used to render as a healthy, check-out-able asset.
    if (!row && !stored.name) throw new NotFoundException(`Asset ${key} not found`);
    const [calibration, repair, snap, photos, rawProfile, [register]] = await Promise.all([
      latestCalibrationOf(this.prisma, key),
      this.prisma.fleetRepairRequest.findFirst({
        where: { assetCode: key, archivedAt: null, status: { notIn: ['CLOSED', 'CANCELLED'] } },
        orderBy: { reportedAt: 'desc' },
      }),
      loadFleetPlaces(this.prisma),
      linkedRecordPhotos(this.prisma, 'dhs_fleet_seed', key).then((list) => list.filter(notSignature)),
      this.prisma.fleetAssetProfile.findUnique({ where: { assetCode: key }, select: { profile: true } }),
      // Client asset register (supplement): last condition the techs recorded for the asset, and its other columns.
      this.prisma.$queryRaw<Array<{ condition: string | null; fields: Record<string, unknown> | null }>>`
        SELECT payload->'fields'->>'Last Condition' AS condition, payload->'fields' AS fields FROM "HandoffRecord"
        WHERE dataset = 'supp_ref_register_asset_register' AND upper(payload->'fields'->>'Asset #') = ${key}
        LIMIT 1`,
    ]);
    // Handoff history kept in the asset profile: vehicle maintenance reports and rental lines.
    const handoffProfile = (rawProfile?.profile ?? {}) as Record<string, unknown>;
    const maintenance = (Array.isArray(handoffProfile.maintenance_history) ? handoffProfile.maintenance_history : [])
      .map((entry) => (entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : {}))
      .map((entry) => ({
        date: typeof entry.date === 'string' ? entry.date.slice(0, 10) : '',
        description: typeof entry.description === 'string' ? entry.description : '',
        cost: typeof entry.cost === 'number' ? entry.cost : null,
        mileage: typeof entry.mileage === 'number' && entry.mileage > 0 ? entry.mileage : null,
        submittedBy: typeof entry.submitted_by === 'string' ? entry.submitted_by : '',
        submission: typeof entry.submission_number === 'string' ? entry.submission_number : '',
      }))
      .sort((a, b) => b.date.localeCompare(a.date));
    const rentals = (Array.isArray(handoffProfile.rental_usage) ? handoffProfile.rental_usage : [])
      .map((entry) => (entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : {}))
      .map((entry) => ({
        date: typeof entry.date === 'string' ? entry.date.slice(0, 10) : '',
        direction: typeof entry.direction === 'string' ? entry.direction : '',
        customer: typeof entry.customer_name === 'string' ? entry.customer_name : '',
        workOrder: typeof entry.wo_number === 'string' ? entry.wo_number : '',
        condition: typeof entry.condition === 'string' ? entry.condition : '',
        submission: typeof entry.submission_number === 'string' ? entry.submission_number : '',
      }))
      .sort((a, b) => b.date.localeCompare(a.date) || b.submission.localeCompare(a.submission));
    // The jobs' own links, not the profile's copied list: jobs made in the app count too.
    const linkedRows = await this.prisma.workOrder.findMany({
      where: VEHICLE_TYPES.has(row?.equipmentType ?? '') ? truckJobs(key) : { archivedAt: null, assets: { some: { assetCode: key } } },
      select: { id: true, code: true, serviceDate: true, customer: { select: { name: true } } },
      orderBy: [{ serviceDate: { sort: 'desc', nulls: 'last' } }, { id: 'asc' }],
    });
    const linkedWorkOrders = linkedRows.map((wo) => ({
      id: wo.id,
      code: wo.code,
      date: wo.serviceDate?.toISOString().slice(0, 10) ?? '',
      customer: wo.customer?.name ?? '',
    }));
    const latestPhotos = newestPhotos(photos).slice(0, 48);
    const home = stored.home || row?.parentTruck || (row?.location && !row.location.startsWith('CHECKED OUT') ? row.location : '') || '';
    const from = snap.cards.find((card) => card.name === home) ?? null;
    const kind = inferKind(key, stored.name || row?.assetLabel || key, stored.kind);
    // The calibration's own dates; the ones typed on the asset only where no calibration record follows them.
    const followed = kind !== 'CONSUMABLE' && stored.calibrationRequired !== 'NO' ? calibration : null;
    const ymd = (value: Date | null | undefined) => (value ? value.toISOString().slice(0, 10) : '');
    const asset = {
      assetCode: key,
      kind,
      name: stored.name || row?.assetLabel || key,
      category: stored.category || row?.equipmentType || '',
      serial: row?.serial ?? assetSerial(key, stored.serial, calibration?.serial),
      manufacturer: stored.manufacturer || '',
      model: stored.model || calibration?.model || '',
      home,
      technician: stored.technician || from?.driver || row?.holder || '',
      // The shared list/readiness rule; an asset with no fleet record has no status, not READY.
      status: stored.status || (!row ? '' : kind === 'CONSUMABLE' && row.status === 'READY' ? 'STOCKED' : row.statusLabel),
      replacementValue: stored.replacementValue ?? row?.replacementValue ?? null,
      purchaseDate: stored.purchaseDate || '',
      purchaseOrder: stored.purchaseOrder || '',
      vendor: stored.vendor || '',
      warrantyExpires: stored.warrantyExpires || '',
      rentalAgreement: stored.rentalAgreement || '',
      rentalVendor: stored.rentalVendor || '',
      dailyRate: stored.dailyRate,
      rentalStart: stored.rentalStart || '',
      contractedReturn: stored.contractedReturn || '',
      quantity: stored.quantity,
      minimum: stored.minimum,
      unit: stored.unit || 'EACH',
      unitCost: stored.unitCost,
      preferredVendor: stored.preferredVendor || '',
      lastPurchaseOrder: stored.lastPurchaseOrder || '',
      condition: stored.condition || asciiSafe((register?.condition ?? '').trim().toUpperCase()),
      sizeClass: stored.sizeClass || '',
      agent: stored.agent || '',
      clocks: stored.clocks.length
        ? stored.clocks
        : withReportedHydro(clocksFor(kind, stored.category || row?.equipmentType || ''), await this.reportedHydro(key)),
      photoUrl: stored.photoUrl,
      documents: stored.documents,
      notes: stored.notes,
      checkedOutTo: stored.checkedOutTo,
      calibrationRequired: stored.calibrationRequired || (kind === 'CONSUMABLE' ? 'NO' : 'YES'),
      calibrationDate: ymd(followed?.lastCalAt) || stored.calibrationDate || ymd(calibration?.lastCalAt),
      calibrationInterval:
        (followed?.frequencyDays && followed.frequencyDays !== intervalDays(stored.calibrationInterval) ? `${followed.frequencyDays} DAYS` : stored.calibrationInterval) ||
        (calibration?.frequencyDays ? `${calibration.frequencyDays} DAYS` : ''),
      nextCalibrationDue: ymd(followed?.nextDueAt) || stored.nextCalibrationDue || ymd(calibration?.nextDueAt),
      bumpTestDate: stored.bumpTestDate,
      bumpResult: stored.bumpResult,
      sensors: stored.sensors,
      cylinderSize: stored.cylinderSize || stored.sizeClass,
      cylinderMaterial: stored.cylinderMaterial,
      noteLog: stored.noteLog,
      calibration: row?.calibration ?? 'N/A',
      repairCode: repair?.code ?? null,
      repairId: repair?.id ?? null,
      holder: row?.holder ?? stored.checkedOutTo ?? null,
      equipmentType: row?.equipmentType ?? kind,
      readiness: row?.readiness ?? null,
      exists: true,
    };
    const record = await this.recordFor(key, asset, row);
    return {
      data: {
        asset,
        from: from ? placeView(from) : home ? { id: slug(home), name: home, kind: 'TRUCK', unit: '', driver: null, assets: 0, readiness: null } : null,
        places: snap.cards.map(placeView),
        employees: snap.employees.map((employee) => ({
          id: employee.id,
          name: employee.displayName?.trim() || shortName(employee.firstName, employee.lastName),
        })),
        peers: items.filter((item) => !VEHICLE_TYPES.has(item.equipmentType)).map((item) => item.assetCode),
        clientRecord: clientRecord(register?.fields ?? null, handoffProfile),
        record,
        photos: latestPhotos,
        photoTotal: photos.length,
        maintenance,
        rentals,
        linkedWorkOrders,
      },
    };
  }

  async save(code: string, body: AssetProfileInput, by?: string) {
    const items = await this.catalog();
    const key = this.resolveCode(code, items);
    const current = await this.readProfile(key);
    const next = normalizeProfile(current, body);
    // Only what was sent can be wrong: an asset on no truck, or known by the register's name only, must still save.
    if (body.name !== undefined && !next.name.trim()) throw new BadRequestException('Asset name is required');
    if (body.home !== undefined && !next.home.trim()) throw new BadRequestException('Home location is required');
    // Only a newly typed serial: some client assets share one, and must still save.
    const known = [current.serial, items.find((item) => item.assetCode === key)?.serial].map((one) => (one ?? '').trim().toUpperCase());
    if (!known.includes(next.serial.trim().toUpperCase())) {
      const owner = await this.serialOwner(key, next.serial);
      if (owner) {
        const serial = [`Serial already registered to ${owner}`];
        throw new BadRequestException({ code: 'VALIDATION_ERROR', message: serial[0], details: { serial } });
      }
    }
    await this.writeProfile(key, next);
    const label = asciiSafe(next.name.trim().toUpperCase());
    const names = label ? { assetLabel: label } : {};
    const home = asciiSafe(next.home.trim().toUpperCase());
    const place = home ? { parentTruck: home } : {};
    // The profile above holds the truck, the name and the serial now; a client's record keeps what is written on it.
    await Promise.all([
      this.prisma.fleetCalibration.updateMany({
        where: { ...NOT_CLIENT.CALIBRATION, assetCode: key, archivedAt: null },
        data: {
          ...place,
          ...names,
          ...(next.model ? { model: asciiSafe(next.model) } : {}),
          ...(next.serial ? { serial: asciiSafe(next.serial) } : {}),
        },
      }),
      this.prisma.fleetInspection.updateMany({
        where: { ...NOT_CLIENT.INSPECTION, assetCode: key, archivedAt: null },
        data: { ...place, ...names },
      }),
      this.prisma.fleetRepairRequest.updateMany({
        where: { ...NOT_CLIENT.REPAIR, assetCode: key, archivedAt: null, status: { notIn: ['CLOSED', 'CANCELLED'] } },
        data: place,
      }),
    ]);
    const backInService = isOutOfUse(current.status) && !isOutOfUse(next.status);
    // A new name or note is no calibration: it must not start a calibration record for a hose.
    if (backInService || CALIBRATION_FIELDS.some((field) => body[field] !== undefined)) await this.syncCalibration(key, next, { by, backInService });
    return this.detail(key);
  }

  /** Another asset that already has this serial number. */
  private async serialOwner(key: string, value?: string | null) {
    const serial = asciiSafe(value ?? '').trim();
    if (!serial) return undefined;
    const taken = await this.prisma.fleetCalibration.findFirst({
      where: { serial: { equals: serial, mode: 'insensitive' }, assetCode: { not: key, mode: 'insensitive' }, archivedAt: null },
      select: { assetCode: true },
    });
    if (taken) return taken.assetCode;
    return (await this.savedProfiles()).find((row) => row.code !== key && row.profile.serial.trim().toUpperCase() === serial.toUpperCase())?.code;
  }

  async create(body: AssetProfileInput & { assetCode?: string }) {
    const items = await this.catalog();
    const requested = asciiSafe(body.assetCode ?? '').trim().toUpperCase();
    const key = requested || (await this.nextCode(items, body.category || body.name || ''));
    const errors: Record<string, string[]> = {};
    if (items.some((item) => item.assetCode === key)) {
      errors.assetCode = [`${key} already exists. Asset ids must be unique.`];
    }
    const owner = await this.serialOwner(key, body.serial);
    if (owner) errors.serial = [`Serial already registered to ${owner}`];
    if (body.calibrationDate && body.nextCalibrationDue && body.nextCalibrationDue <= body.calibrationDate) {
      errors.nextCalibrationDue = ['Must be after the calibration date'];
    }
    const kind = inferKind(key, `${body.name ?? ''} ${body.category ?? ''}`, body.kind ?? '');
    if (!asciiSafe(body.name ?? '').trim()) errors.name = ['Asset name is required'];
    if (!asciiSafe(body.home ?? '').trim()) errors.home = ['Pick the truck or yard it belongs to'];
    const count = Object.keys(errors).length;
    if (count) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: `${count} field${count === 1 ? '' : 's'} need${count === 1 ? 's' : ''} attention`,
        details: errors,
      });
    }
    const next = normalizeProfile(emptyProfile(), { ...body, kind });
    await this.writeProfile(key, next);
    await this.syncCalibration(key, next);
    return this.detail(key);
  }

  /** The signed-in user as movement rows show people ("R. CRAWFORD"). */
  async actorName(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { firstName: true, lastName: true, email: true },
    });
    return asciiSafe(actorLabel(user?.firstName, user?.lastName, user?.email));
  }

  async bulk(codes: string[], action: string, to?: string, movedBy?: string, why?: string) {
    const unique = [...new Set(codes.map((code) => asciiSafe(code).trim().toUpperCase()).filter(Boolean))];
    if (!unique.length) throw new BadRequestException('Select at least one asset');
    if ((action === 'MOVE' || action === 'ASSIGN') && !asciiSafe(to ?? '').trim()) {
      throw new BadRequestException('Choose a truck or location');
    }
    const reason = asciiSafe(why ?? '').trim();
    if (action === 'OUT_OF_SERVICE' && !reason) throw new BadRequestException('Write why it is out of service');
    // One wrong code is refused before anything moves, not halfway through the list.
    const items = await this.catalog();
    for (const code of unique) {
      const key = this.resolveCode(code, items);
      // Its page answers 404 for an asset nobody has.
      if (!items.some((item) => item.assetCode === key)) await this.detail(key);
    }
    for (const code of unique) {
      if (action === 'MOVE') {
        await this.move(code, { to: to ?? '', reason: reason || 'JOB ASSIGNMENT', newParentTruck: 'N/A', movedBy });
      } else if (action === 'ASSIGN') {
        await this.move(code, { to: to ?? '', reason: reason || 'JOB ASSIGNMENT', newParentTruck: to, movedBy });
      } else if (action === 'OUT_OF_SERVICE') {
        const key = this.resolveCode(code, items);
        await this.markOut(key, movedBy);
        await this.addNote(key, `OUT OF SERVICE: ${reason}`);
      }
    }
    return { data: { updated: unique.length, message: asciiSafe(`${unique.length} ASSET${unique.length === 1 ? '' : 'S'} UPDATED`) } };
  }

  async checkout(
    code: string,
    technician: string,
    due?: string,
    reference?: string,
  ) {
    const items = await this.catalog();
    const key = this.resolveCode(code, items);
    const name = asciiSafe(technician.trim());
    if (!name) throw new BadRequestException('Technician is required');
    const profile = await this.readProfile(key);
    const row = items.find((item) => item.assetCode === key);
    // A new checkout (not an extend) of an asset that may not be issued, is missing or not confirmed, is refused.
    if (!profile.checkedOutTo && row?.blockingDispatch) {
      throw new BadRequestException(`${key} can't be checked out: ${checkoutBlocks(row.exceptions).join(', ')}`);
    }
    // The same person again is an extension; somebody else would take it over without a check-in.
    if (profile.checkedOutTo && profile.checkedOutTo.trim().toUpperCase() !== name.toUpperCase()) {
      throw new ConflictException(`${key} is checked out to ${profile.checkedOutTo}. Check it in first.`);
    }
    if (due?.trim() && due.trim().slice(0, 10) < yardTodayYmd()) throw new BadRequestException('The return date is already past');
    if (!profile.checkedOutTo) {
      profile.checkedOutAt = new Date().toISOString();
      // Allowed, and kept: the asset's notes say it went out with an overdue calibration.
      if (row?.exceptions.includes('CALIBRATION_EXPIRED')) {
        profile.noteLog.unshift({
          id: randomUUID(),
          text: `Checked out to ${name} with its calibration overdue${row.calibrationDueOn ? ` (was due ${row.calibrationDueOn})` : ''}`,
          at: profile.checkedOutAt,
        });
      }
    }
    profile.checkedOutTo = name;
    profile.checkoutDue = due?.trim() ? due.trim().slice(0, 10) : profile.checkoutDue || '';
    profile.checkoutRef = reference?.trim()
      ? asciiSafe(reference.trim())
      : profile.checkoutRef || '';
    profile.lastCheckInAt = '';
    if (!profile.name) profile.name = key;
    await this.writeProfile(key, profile);
    return this.detail(key);
  }

  async checkIn(code: string) {
    const items = await this.catalog();
    const key = this.resolveCode(code, items);
    const profile = await this.readProfile(key);
    // A second click (or a stale board) must not log a second check-in.
    if (!profile.checkedOutTo) throw new BadRequestException(`${key} is not checked out in the app`);
    profile.lastCheckInAt = new Date().toISOString();
    profile.lastCheckInBy = profile.checkedOutTo || '';
    profile.checkedOutTo = '';
    profile.checkedOutAt = '';
    profile.checkoutDue = '';
    if (!profile.name) profile.name = key;
    await this.writeProfile(key, profile);
    return this.detail(key);
  }

  /** The client's rental check in/out reports: assets the last report left out, and the latest check-ins. */
  async rentalReports(q?: string) {
    // The board's search reaches every check-in, not only the latest page: code, customer, WO, or the asset's label.
    const like = q?.trim() ? `%${q.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
    const search = like
      ? Prisma.sql`AND (e."assetCode" ILIKE ${like} OR e.customer ILIKE ${like} OR e."workOrder" ILIKE ${like}
          OR e."assetCode" IN (SELECT upper("assetCode") FROM "FleetCalibration" WHERE "assetLabel" ILIKE ${like} OR model ILIKE ${like}
            UNION SELECT upper("assetCode") FROM "FleetInspection" WHERE "assetLabel" ILIKE ${like}))`
      : Prisma.empty;
    // Directional entries only: a blank direction is a rental equipment report (usage on a job), not a move.
    // DISTINCT: the client's file repeats one line word for word.
    const entries = Prisma.sql`
      SELECT DISTINCT upper(h.payload->>'asset_number') AS "assetCode",
             r->>'date' AS date,
             r->>'direction' AS direction,
             COALESCE(r->>'customer_name', '') AS customer,
             NULLIF(r->>'wo_number', '') AS "workOrder",
             COALESCE(r->>'condition', '') AS condition,
             COALESCE(r->>'submission_number', '') AS submission
      FROM "HandoffRecord" h
      CROSS JOIN LATERAL jsonb_array_elements(
        CASE WHEN jsonb_typeof(h.payload->'rental_usage') = 'array' THEN h.payload->'rental_usage' ELSE '[]'::jsonb END
      ) AS r
      WHERE h.dataset = 'fleet_asset'
        AND r->>'direction' IN ('CHECKING OUT', 'CHECKING IN')
        AND COALESCE(r->>'date', '') <> ''
        -- Assets kept out of the register (DHS-4055, unknown per the handoff) have no profile and no page to open.
        AND EXISTS (SELECT 1 FROM "FleetAssetProfile" p WHERE upper(p."assetCode") = upper(h.payload->>'asset_number'))`;
    const [latest, returns] = await Promise.all([
      // Same-day in and out lines sit on different forms; the higher form number is the later one.
      this.prisma.$queryRaw<Array<RentalReport & { appHolder: string | null; appCheckInAt: string | null }>>`
        WITH e AS (${entries})
        SELECT last.*, NULLIF(p.profile->>'checkedOutTo', '') AS "appHolder",
               NULLIF(p.profile->>'lastCheckInAt', '') AS "appCheckInAt"
        FROM (SELECT DISTINCT ON ("assetCode") * FROM e ORDER BY "assetCode", date DESC, submission DESC) last
        LEFT JOIN "FleetAssetProfile" p ON upper(p."assetCode") = last."assetCode"
        WHERE last.direction = 'CHECKING OUT'
        ORDER BY last.date DESC, last.submission DESC, last."assetCode"`,
      this.prisma.$queryRaw<Array<RentalReport & { total: number }>>`
        WITH e AS (${entries})
        SELECT *, count(*) OVER ()::int AS total FROM e
        WHERE direction = 'CHECKING IN' ${search}
        ORDER BY date DESC, submission DESC, "assetCode"
        LIMIT ${RETURNS_SHOWN}`,
    ]);
    return {
      data: {
        out: openRentalCheckouts(latest),
        returns: returns.map(({ total: _total, ...report }) => report),
        returnsTotal: returns[0]?.total ?? 0,
      },
    };
  }

  async retire(code: string) {
    const items = await this.catalog();
    const key = this.resolveCode(code, items);
    await this.markOut(key);
    const profile = await this.readProfile(key);
    profile.status = 'RETIRED';
    if (!profile.name) profile.name = key;
    await this.writeProfile(key, profile);
    return this.detail(key);
  }

  async addNote(code: string, textValue: string) {
    const items = await this.catalog();
    const key = this.resolveCode(code, items);
    const note = asciiSafe(textValue.trim());
    if (!note) throw new BadRequestException('Note is required');
    const profile = await this.readProfile(key);
    if (!profile.name) profile.name = items.find((item) => item.assetCode === key)?.assetLabel || key;
    profile.noteLog.unshift({ id: randomUUID(), text: note, at: new Date().toISOString() });
    profile.notes = note;
    await this.writeProfile(key, profile);
    return this.detail(key);
  }

  async move(
    code: string,
    body: {
      to: string;
      reason: string;
      newParentTruck?: string;
      checkedOutTo?: string;
      movedBy?: string;
      notes?: string;
    },
  ) {
    const items = await this.catalog();
    const key = this.resolveCode(code, items);
    const current = await this.detail(key);
    const fromName = current.data.from?.name || current.data.asset.home;
    const destination = asciiSafe((body.to ?? '').trim().toUpperCase());
    const reason = asciiSafe((body.reason ?? '').trim());
    if (!destination) throw new BadRequestException('Destination is required');
    if (!reason) throw new BadRequestException('Reason is required');
    const known = current.data.places.some((place) => place.name === destination);
    if (!known) throw new BadRequestException('Destination is not a truck or location');
    const parentChoice = asciiSafe((body.newParentTruck ?? '').trim().toUpperCase());
    const parent = !parentChoice || parentChoice === 'N/A' ? destination : parentChoice;
    if (!current.data.places.some((place) => place.name === parent)) throw new BadRequestException(`${parent} is not a truck or location`);
    const before = current.data.from?.readiness ?? null;
    await Promise.all([
      this.prisma.fleetCalibration.updateMany({
        where: { ...NOT_CLIENT.CALIBRATION, assetCode: key, archivedAt: null },
        data: { parentTruck: parent },
      }),
      this.prisma.fleetInspection.updateMany({
        where: { ...NOT_CLIENT.INSPECTION, assetCode: key, archivedAt: null },
        data: { parentTruck: parent },
      }),
      this.prisma.fleetRepairRequest.updateMany({
        where: { ...NOT_CLIENT.REPAIR, assetCode: key, archivedAt: null, status: { notIn: ['CLOSED', 'CANCELLED'] } },
        data: { parentTruck: parent },
      }),
    ]);
    const profile = await this.readProfile(key);
    profile.home = parent;
    // A move says where it is kept, not who has it: a check-out ends with its check-in.
    if (body.checkedOutTo !== undefined) profile.checkedOutTo = asciiSafe(body.checkedOutTo.trim());
    await this.writeProfile(key, profile);
    const who = asciiSafe(body.movedBy?.trim() || 'DISPATCH');
    const why = [reason, asciiSafe((body.notes ?? '').trim())].filter(Boolean).join(': ');
    await this.appendMovement(fromName, { asset: key, from: fromName || 'UNASSIGNED', to: parent, who, why });
    if (parent && parent !== fromName) {
      await this.appendMovement(parent, { asset: key, from: fromName || 'UNASSIGNED', to: parent, who, why });
    }
    const afterSnap = await loadFleetPlaces(this.prisma);
    const afterCard = afterSnap.cards.find((card) => card.name === (fromName || ''));
    const repairCode = current.data.asset.repairCode;
    return {
      data: {
        message: asciiSafe(`${current.data.asset.name} ${key} MOVED TO ${parent}`),
        assetCode: key,
        assetLabel: current.data.asset.name,
        from: fromName,
        fromId: current.data.from?.id ?? null,
        to: parent,
        toId: afterSnap.cards.find((card) => card.name === parent)?.id ?? slug(parent),
        readinessBefore: before,
        readinessAfter: afterCard?.readiness ?? null,
        repairCode,
      },
    };
  }

  async undoMove(code: string, from: string, to: string, by: string) {
    const items = await this.catalog();
    const key = this.resolveCode(code, items);
    const origin = asciiSafe(from.trim().toUpperCase());
    const destination = asciiSafe(to.trim().toUpperCase());
    // Only the move that was just made can be undone: a typo, or an older one, must not send the asset somewhere new.
    const { cards } = await loadFleetPlaces(this.prisma);
    // Empty: it was on no truck before.
    if (origin && !cards.some((card) => card.name === origin)) throw new BadRequestException(`${origin} is not a truck or location`);
    if ((await this.readProfile(key)).home.trim().toUpperCase() !== destination) {
      throw new ConflictException(`${key} is no longer at ${destination || 'that place'}. Reload and move it again.`);
    }
    await Promise.all([
      this.prisma.fleetCalibration.updateMany({
        where: { ...NOT_CLIENT.CALIBRATION, assetCode: key, archivedAt: null, parentTruck: { equals: destination, mode: 'insensitive' } },
        data: { parentTruck: origin || null },
      }),
      this.prisma.fleetInspection.updateMany({
        where: { ...NOT_CLIENT.INSPECTION, assetCode: key, archivedAt: null, parentTruck: { equals: destination, mode: 'insensitive' } },
        data: { parentTruck: origin || null },
      }),
      this.prisma.fleetRepairRequest.updateMany({
        where: { ...NOT_CLIENT.REPAIR, assetCode: key, archivedAt: null, parentTruck: { equals: destination, mode: 'insensitive' } },
        data: { parentTruck: origin || null },
      }),
    ]);
    const profile = await this.readProfile(key);
    profile.home = origin;
    await this.writeProfile(key, profile);
    await this.appendMovement(origin || destination, {
      asset: key,
      from: destination,
      to: origin || 'UNASSIGNED',
      who: by,
      why: 'MOVE UNDONE',
    });
    return { data: { message: asciiSafe(`${key} RETURNED TO ${origin || 'NO TRUCK'}`) } };
  }

  private async savedProfiles(code?: string) {
    try {
      const rows = await this.prisma.$queryRawUnsafe<Array<{ assetCode: string; profile: unknown }>>(
        // The client's history arrays are read by the asset detail only; leave them out of the every-asset read.
        `SELECT "assetCode", profile - ARRAY['inspection_history', 'calibration_history', 'repair_requests', 'rental_usage',
           'maintenance_history', 'linked_work_orders', 'sources', 'inspectionNotes'] AS profile FROM "FleetAssetProfile"
         ${code ? 'WHERE upper(trim("assetCode")) = $1' : ''}`,
        ...(code ? [code] : []),
      );
      return rows.map((row) => ({
        code: asciiSafe(row.assetCode).trim().toUpperCase(),
        profile: normalizeProfile(emptyProfile(), asProfile(row.profile)),
      }));
    } catch {
      return [];
    }
  }

  private async nextCode(items: FleetAssetRow[], hint: string) {
    const blob = hint.toUpperCase();
    const prefix = blob.includes('MONITOR') || blob.includes('DETECT')
      ? 'GM'
      : blob.includes('SCBA') || blob.includes('RESPIR')
        ? 'SC'
        : blob.includes('EXTING') || blob.includes('FIRE')
          ? 'FE'
          : blob.includes('TRAILER') || blob.includes('RENTAL')
            ? 'AT'
            : blob.includes('FILTER') || blob.includes('CONSUM')
              ? 'SF'
              : 'AS';
    // The catalog also has assets known only from the client's calibrations, inspections and repairs.
    for (;;) {
      const code = await nextCode(this.prisma, `asset${prefix}`);
      if (!items.some((item) => item.assetCode === code)) return code;
    }
  }

  private async markOut(code: string, by?: string) {
    const profile = await this.readProfile(code);
    profile.status = 'OUT OF SERVICE';
    if (!profile.name) profile.name = code;
    await this.writeProfile(code, profile);
    await this.prisma.fleetCalibration.updateMany({
      where: { ...NOT_CLIENT.CALIBRATION, assetCode: code, archivedAt: null },
      data: { status: 'OUT_OF_SERVICE' },
    });
    const latest = await this.prisma.fleetCalibration.findFirst({ where: { assetCode: code, archivedAt: null }, orderBy: LATEST_FIRST });
    if (latest && isClientRecord('CALIBRATION', latest)) {
      await setCalibrationNow(this.prisma, latest.id, { status: 'OUT_OF_SERVICE' }, 'MARKED OUT OF SERVICE', by);
    }
  }

  private async syncCalibration(code: string, profile: AssetProfile, edit: { by?: string; backInService?: boolean } = {}) {
    const kind = inferKind(code, `${profile.name} ${profile.category}`, profile.kind);
    if (kind === 'CONSUMABLE' || profile.calibrationRequired === 'NO') return;
    const last = dateOrNull(profile.calibrationDate);
    const next = dateOrNull(profile.nextCalibrationDue);
    const frequency = intervalDays(profile.calibrationInterval);
    // Same rule as the Calibration screen (Texas days; the screen recomputes it on read).
    const status = storedCalStatus(undefined, next);
    const existing = await this.prisma.fleetCalibration.findFirst({
      where: { assetCode: code, archivedAt: null },
      orderBy: LATEST_FIRST,
    });
    if (existing && isClientRecord('CALIBRATION', existing)) {
      // A date put right here is kept beside the client's form, which still says what it said.
      const [now] = await calibrationsNow(this.prisma, [existing]);
      // Out of service ends with another calibration date, or when the asset itself is put back; not with every save.
      const back = edit.backInService || (last && now.lastCalAt && yardYmd(last) !== yardYmd(now.lastCalAt));
      const change = {
        ...(last ? { lastCalAt: last } : {}),
        ...(next ? { nextDueAt: next } : {}),
        ...(frequency ? { frequencyDays: frequency } : {}),
        ...(back ? { status } : {}),
      };
      await setCalibrationNow(this.prisma, existing.id, change, 'CHANGED ON THE ASSET PAGE', edit.by);
      return;
    }
    if (existing) {
      await this.prisma.fleetCalibration.update({
        where: { id: existing.id },
        data: {
          parentTruck: profile.home || existing.parentTruck,
          assetLabel: asciiSafe(profile.name || code),
          ...(profile.model ? { model: asciiSafe(profile.model) } : {}),
          ...(profile.serial ? { serial: asciiSafe(profile.serial) } : {}),
          ...(last ? { lastCalAt: last } : {}),
          ...(next ? { nextDueAt: next, status } : {}),
          ...(frequency ? { frequencyDays: frequency } : {}),
        },
      });
      return;
    }
    // Put back in service, with nothing known about a calibration: no empty record.
    if (edit.backInService && !last && !next && !frequency) return;
    await this.prisma.fleetCalibration.create({
      data: {
        code: await nextCode(this.prisma, 'calibration'),
        assetCode: code,
        assetLabel: asciiSafe(profile.name || code),
        model: asciiSafe(profile.model || profile.name || code),
        serial: profile.serial ? asciiSafe(profile.serial) : null,
        parentTruck: profile.home || null,
        lastCalAt: last,
        nextDueAt: next,
        // The asset form records dates only, not a calibration outcome.
        result: 'NOT_DONE',
        status,
        frequencyDays: frequency || null,
      },
    });
  }

  private async recordFor(
    code: string,
    asset: {
      condition: string;
      calibration: string;
      repairCode: string | null;
      documents: AssetDocument[];
      notes: string;
      noteLog: Array<{ id: string; text: string; at: string }>;
      bumpTestDate: string;
      bumpResult: string;
      calibrationDate: string;
      nextCalibrationDue: string;
      calibrationInterval: string;
      clocks: AssetClock[];
    },
    row: FleetAssetRow | undefined,
  ) {
    const [inspections, calibrations, repairs, historyTotal] = await Promise.all([
      this.prisma.fleetInspection.findMany({
        where: { assetCode: code, archivedAt: null },
        orderBy: [{ inspectedAt: 'desc' }, { id: 'asc' }],
        take: 12,
      }),
      this.prisma.fleetCalibration.findMany({
        where: { assetCode: code, archivedAt: null },
        orderBy: { lastCalAt: 'desc' },
        take: 6,
      }),
      this.prisma.fleetRepairRequest.findMany({
        where: { assetCode: code, archivedAt: null },
        orderBy: { reportedAt: 'desc' },
        take: 8,
      }),
      // The History tab shows the latest rows; the count is every record on file.
      Promise.all([
        this.prisma.fleetInspection.count({ where: { assetCode: code, archivedAt: null } }),
        this.prisma.fleetCalibration.count({ where: { assetCode: code, archivedAt: null } }),
        this.prisma.fleetRepairRequest.count({ where: { assetCode: code, archivedAt: null } }),
      ]).then((counts) => counts.reduce((sum, n) => sum + n, 0)),
    ]);
    let movements: Array<{ from: string; to: string; who: string; when: string; why: string }> = [];
    try {
      const rows = await this.prisma.$queryRawUnsafe<Array<{ movements: unknown }>>(
        `SELECT movements FROM "FleetTruckProfile"`,
      );
      movements = rows.flatMap((row) => (Array.isArray(row.movements) ? row.movements : []))
        .filter((entry) => String((entry as { asset?: string }).asset ?? '').toUpperCase() === code)
        .map((entry) => {
          const row = entry as { from?: string; to?: string; who?: string; when?: string; why?: string };
          return {
            from: asciiSafe(row.from ?? ''),
            to: asciiSafe(row.to ?? ''),
            who: asciiSafe(row.who ?? ''),
            when: row.when ?? '',
            why: asciiSafe(row.why ?? ''),
          };
        })
        .sort((a, b) => b.when.localeCompare(a.when));
    } catch {
      movements = [];
    }
    // Then the moves seen in the client's records (asset inspected on one truck, next on another).
    movements.push(...(await clientMovements(this.prisma, { asset: code })));
    // Same rule and inputs as the Assets list row, so list, readiness page and detail agree.
    const parts = assetReadiness({
      calibration: row?.calibration ?? asset.calibration,
      failed: row ? row.exceptions.includes('FAILED_INSPECTION') : false,
      open: row ? row.repair === 'OPEN' : Boolean(asset.repairCode),
      out: row?.status === 'OUT_OF_SERVICE',
    });
    const weighted = row ? row.readiness : parts.readiness;
    const out = row?.status === 'OUT_OF_SERVICE';
    return {
      readiness: weighted,
      // How the total comes from the parts shown: 100 minus each part's shortfall, or 0 when out of service.
      readinessNote:
        weighted == null
          ? null
          : out
            ? 'Out of service = 0%'
            : `100 − ${100 - parts.calibration} − ${100 - parts.inspection} − ${100 - parts.repair} = ${weighted}%`,
      health: [
        { label: 'Calibration', value: parts.calibration },
        { label: 'Inspection', value: parts.inspection },
        { label: 'Repair', value: parts.repair },
      ],
      weighted,
      history: [
        ...inspections.map((row) => ({
          id: row.id,
          kind: 'INSPECTION',
          code: row.code,
          label: row.type || 'INSPECTION',
          date: row.inspectedAt?.toISOString() ?? '',
          result: row.result,
          href: `/fleet/inspections/${row.id}`,
        })),
        ...calibrations.map((row) => ({
          id: row.id,
          kind: 'CALIBRATION',
          code: row.code,
          label: 'CALIBRATION',
          date: row.lastCalAt?.toISOString() ?? '',
          result: row.result,
          href: `/fleet/calibration/${encodeURIComponent(row.code)}`,
        })),
        ...repairs.map((row) => ({
          id: row.id,
          kind: 'REPAIR',
          code: row.code,
          label: row.issue,
          date: row.reportedAt.toISOString(),
          result: row.status,
          href: `/fleet/repair-requests/${row.id}`,
        })),
      ].sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id)),
      historyTotal,
      movements,
      incidents: [
        ...inspections
          .filter((row) => row.result === 'FAILED')
          .map((row) => ({
            id: row.id,
            code: row.code,
            severity: 'HIGH',
            summary: row.findingsSummary || row.assetLabel,
            date: row.inspectedAt?.toISOString() ?? '',
            status: 'FAILED',
            href: `/fleet/inspections/${row.id}`,
          })),
        ...repairs.map((row) => ({
          id: row.id,
          code: row.code,
          severity: row.priority,
          summary: row.issue,
          date: row.reportedAt.toISOString(),
          status: row.status,
          href: `/fleet/repair-requests/${row.id}`,
        })),
      ],
      clocks: asset.clocks,
      bumpTestDate: asset.bumpTestDate,
      bumpResult: asset.bumpResult,
      calibrationDate: asset.calibrationDate,
      nextCalibrationDue: asset.nextCalibrationDue,
      calibrationInterval: asset.calibrationInterval,
      documents: asset.documents,
      notes: asset.noteLog.length ? asset.noteLog : asset.notes ? [{ id: 'note', text: asset.notes, at: '' }] : [],
    };
  }

  resolveCode(code: string, items: Array<Pick<FleetAssetRow, 'id' | 'assetCode'>>) {
    // The route has decoded the code once; a code with its own "%" must not fail (or change) in a second decode.
    const raw = assetKey(code);
    const hit = items.find((item) => item.assetCode === raw || item.id === code.trim().toLowerCase());
    if (hit) return hit.assetCode;
    let decoded = raw;
    try {
      decoded = assetKey(decodeURIComponent(code));
    } catch {
      return raw;
    }
    return items.some((item) => item.assetCode === decoded) ? decoded : raw;
  }

  async readProfile(assetCode: string): Promise<AssetProfile> {
    try {
      const rows = await this.prisma.$queryRawUnsafe<Array<{ profile: unknown }>>(
        `SELECT profile FROM "FleetAssetProfile" WHERE "assetCode" = $1 LIMIT 1`,
        assetCode,
      );
      return normalizeProfile(emptyProfile(), asProfile(rows[0]?.profile));
    } catch {
      return emptyProfile();
    }
  }

  /** Merges into the stored JSON so the client's raw handoff keys survive every app write. */
  private async writeProfile(assetCode: string, profile: AssetProfile) {
    // shortcut: read-then-write, so two writes at the same moment can race; move the merge into SQL (jsonb ||) if that shows up.
    const rows = await this.prisma.$queryRawUnsafe<Array<{ profile: unknown }>>(
      `SELECT profile FROM "FleetAssetProfile" WHERE "assetCode" = $1 LIMIT 1`,
      assetCode,
    );
    await this.prisma.$executeRawUnsafe(
      `INSERT INTO "FleetAssetProfile" (id, "assetCode", profile, "updatedAt")
       VALUES ($1, $2, $3::jsonb, NOW())
       ON CONFLICT ("assetCode") DO UPDATE SET profile = EXCLUDED.profile, "updatedAt" = NOW()`,
      randomUUID(),
      assetCode,
      JSON.stringify(mergeStoredProfile(rows[0]?.profile, profile)),
    );
  }

  private async appendMovement(
    place: string,
    entry: { asset: string; from: string; to: string; who: string; why: string },
  ) {
    if (!place) return;
    try {
      const rows = await this.prisma.$queryRawUnsafe<Array<{ movements: unknown }>>(
        `SELECT movements FROM "FleetTruckProfile" WHERE name = $1 LIMIT 1`,
        place,
      );
      const movements = Array.isArray(rows[0]?.movements) ? [...rows[0].movements] : [];
      movements.unshift({ id: randomUUID(), ...entry, when: new Date().toISOString() });
      await this.prisma.$executeRawUnsafe(
        `INSERT INTO "FleetTruckProfile" (id, name, documents, inventory, audit, movements, "updatedAt")
         VALUES ($1, $2, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, $3::jsonb, NOW())
         ON CONFLICT (name) DO UPDATE SET movements = EXCLUDED.movements, "updatedAt" = NOW()`,
        randomUUID(),
        place,
        JSON.stringify(movements),
      );
    } catch {
      return;
    }
  }
}

type AssetKind = 'ASSET' | 'RENTAL' | 'CONSUMABLE' | 'EXTINGUISHER';

type AssetClock = { test: string; lastDone: string; interval: string; nextDue: string; result: string };

type AssetDocument = { id: string; type: string; name: string; url: string; expiry: string; status: string };

export type AssetProfile = {
  kind: AssetKind | '';
  name: string;
  category: string;
  serial: string;
  manufacturer: string;
  model: string;
  home: string;
  technician: string;
  status: string;
  replacementValue: number | null;
  purchaseDate: string;
  purchaseOrder: string;
  vendor: string;
  warrantyExpires: string;
  rentalAgreement: string;
  rentalVendor: string;
  dailyRate: number | null;
  rentalStart: string;
  contractedReturn: string;
  quantity: number | null;
  minimum: number | null;
  unit: string;
  unitCost: number | null;
  preferredVendor: string;
  lastPurchaseOrder: string;
  condition: string;
  sizeClass: string;
  agent: string;
  clocks: AssetClock[];
  photoUrl: string | null;
  documents: AssetDocument[];
  notes: string;
  checkedOutTo: string;
  checkedOutAt: string;
  checkoutDue: string;
  checkoutRef: string;
  lastCheckInAt: string;
  lastCheckInBy: string;
  calibrationRequired: string;
  calibrationDate: string;
  calibrationInterval: string;
  nextCalibrationDue: string;
  bumpTestDate: string;
  bumpResult: string;
  sensors: AssetSensor[];
  cylinderSize: string;
  cylinderMaterial: string;
  noteLog: Array<{ id: string; text: string; at: string }>;
};

type AssetSensor = { gas: string; range: string; alarmLow: string; alarmHigh: string };

type AssetProfileInput = Partial<AssetProfile>;

function emptyProfile(): AssetProfile {
  return {
    kind: '',
    name: '',
    category: '',
    serial: '',
    manufacturer: '',
    model: '',
    home: '',
    technician: '',
    status: '',
    replacementValue: null,
    purchaseDate: '',
    purchaseOrder: '',
    vendor: '',
    warrantyExpires: '',
    rentalAgreement: '',
    rentalVendor: '',
    dailyRate: null,
    rentalStart: '',
    contractedReturn: '',
    quantity: null,
    minimum: null,
    unit: '',
    unitCost: null,
    preferredVendor: '',
    lastPurchaseOrder: '',
    condition: '',
    sizeClass: '',
    agent: '',
    clocks: [],
    photoUrl: null,
    documents: [],
    notes: '',
    checkedOutTo: '',
    checkedOutAt: '',
    checkoutDue: '',
    checkoutRef: '',
    lastCheckInAt: '',
    lastCheckInBy: '',
    calibrationRequired: '',
    calibrationDate: '',
    calibrationInterval: '',
    nextCalibrationDue: '',
    bumpTestDate: '',
    bumpResult: '',
    sensors: [],
    cylinderSize: '',
    cylinderMaterial: '',
    noteLog: [],
  };
}

/**
 * Hydro dates crews wrote on the client's inspection and truck inventory forms (supplement v7.11).
 * A tag date before the form date is the last test; a later one is the due date stamped on the tag.
 * The forms ask for "hydro / posi" in one field, so posi checks stay empty.
 */
function withReportedHydro(clocks: AssetClock[], reported: { lastDone: string; nextDue: string }): AssetClock[] {
  if (!reported.lastDone && !reported.nextDue) return clocks;
  return clocks.map((clock) => {
    if (clock.test !== 'HYDRO TEST' || clock.lastDone || clock.nextDue) return clock;
    const nextDue = reported.nextDue || addInterval(reported.lastDone, clock.interval);
    return { ...clock, lastDone: reported.lastDone, nextDue, result: 'REPORTED ON FORM' };
  });
}

function addInterval(date: string, interval: string) {
  const match = /^(\d+)\s*(YEAR|MONTH)/i.exec(interval);
  if (!date || !match) return '';
  const next = new Date(`${date}T00:00:00Z`);
  if (match[2].toUpperCase() === 'YEAR') next.setUTCFullYear(next.getUTCFullYear() + Number(match[1]));
  else next.setUTCMonth(next.getUTCMonth() + Number(match[1]));
  return next.toISOString().slice(0, 10);
}

function clocksFor(kind: string, category: string): AssetClock[] {
  const blob = `${kind} ${category}`.toUpperCase();
  if (blob.includes('EXTING') || blob.includes('FIRE')) return defaultClocks();
  if (blob.includes('SCBA') || blob.includes('CYL') || blob.includes('RESPIRATORY')) return scbaClocks();
  // Cascade and breathing air cylinders carry a hydro test date too.
  if (blob.includes('BREATHING AIR')) return [{ test: 'HYDRO TEST', lastDone: '', interval: '5 YEARS', nextDue: '', result: '' }];
  return [];
}

function scbaClocks(): AssetClock[] {
  return [
    { test: 'HYDRO TEST', lastDone: '', interval: '5 YEARS', nextDue: '', result: '' },
    { test: 'POSI CHECK', lastDone: '', interval: '6 MONTHS', nextDue: '', result: '' },
    { test: 'FLOW TEST', lastDone: '', interval: '12 MONTHS', nextDue: '', result: '' },
  ];
}

function defaultClocks(): AssetClock[] {
  return [
    { test: 'ANNUAL INSPECTION', lastDone: '', interval: '12 MONTHS', nextDue: '', result: '' },
    { test: '6-YEAR MAINTENANCE', lastDone: '', interval: '6 YEARS', nextDue: '', result: '' },
    { test: 'HYDRO TEST', lastDone: '', interval: '12 YEARS', nextDue: '', result: '' },
  ];
}

function kindOf(value: unknown): AssetKind | '' {
  const kind = text(value).toUpperCase();
  if (kind === 'RENTAL' || kind === 'CONSUMABLE' || kind === 'EXTINGUISHER' || kind === 'ASSET') return kind;
  return '';
}

function inferKind(code: string, label: string, stored: string): AssetKind {
  if (stored === 'RENTAL' || stored === 'CONSUMABLE' || stored === 'EXTINGUISHER' || stored === 'ASSET') return stored;
  const value = `${code} ${label}`.toUpperCase();
  if (value.includes('EXTING')) return 'EXTINGUISHER';
  if (value.includes('RENTAL') || value.includes('TRAILER')) return 'RENTAL';
  if (/FILTER|GLOVE|CARTRIDGE|CONSUM/.test(value)) return 'CONSUMABLE';
  return 'ASSET';
}

function num(value: unknown): number | null {
  if (value == null || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function text(value: unknown) {
  return typeof value === 'string' ? asciiSafe(value) : '';
}

function asProfile(value: unknown): AssetProfileInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return value;
}

/** App keys overwrite; keys the app doesn't know (raw handoff data) are kept. */
export function mergeStoredProfile(stored: unknown, next: object): Record<string, unknown> {
  const base = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
  return { ...(base as Record<string, unknown>), ...next };
}

/** From the document's expiry (re-read on every load); no expiry or an unreadable one: no status. */
export function documentStatus(expiry: string, now = new Date()) {
  const at = expiry ? Date.parse(expiry) : NaN;
  if (Number.isNaN(at)) return '';
  return (daysUntil(new Date(at), now) ?? 0) < 0 ? 'EXPIRED' : 'CURRENT';
}

function normalizeProfile(base: AssetProfile, patch: AssetProfileInput): AssetProfile {
  // Raw handoff keys (serial_number, asset_type, current_truck) fill app fields left empty.
  const raw = patch as Record<string, unknown>;
  const clocks = Array.isArray(patch.clocks)
    ? patch.clocks.map((clock) => ({
        test: text(clock?.test),
        lastDone: text(clock?.lastDone),
        interval: text(clock?.interval),
        nextDue: text(clock?.nextDue),
        result: text(clock?.result),
      }))
    : base.clocks;
  const documents = Array.isArray(patch.documents)
    ? patch.documents.map((doc) => ({
        id: text(doc?.id) || randomUUID(),
        type: text(doc?.type),
        name: text(doc?.name),
        url: text(doc?.url),
        expiry: text(doc?.expiry),
        status: documentStatus(text(doc?.expiry)),
      }))
    : base.documents;
  return {
    ...base,
    kind: kindOf(patch.kind ?? base.kind),
    name: text(patch.name ?? base.name),
    category: text(patch.category ?? base.category) || text(raw.asset_type),
    serial: text(patch.serial ?? base.serial) || text(raw.serial_number),
    manufacturer: text(patch.manufacturer ?? base.manufacturer),
    model: text(patch.model ?? base.model),
    home: (text(patch.home ?? base.home) || text(raw.current_truck)).toUpperCase(),
    technician: text(patch.technician ?? base.technician),
    status: text(patch.status ?? base.status).toUpperCase(),
    replacementValue: patch.replacementValue !== undefined ? num(patch.replacementValue) : base.replacementValue,
    purchaseDate: text(patch.purchaseDate ?? base.purchaseDate),
    purchaseOrder: text(patch.purchaseOrder ?? base.purchaseOrder),
    vendor: text(patch.vendor ?? base.vendor),
    warrantyExpires: text(patch.warrantyExpires ?? base.warrantyExpires),
    rentalAgreement: text(patch.rentalAgreement ?? base.rentalAgreement),
    rentalVendor: text(patch.rentalVendor ?? base.rentalVendor),
    dailyRate: patch.dailyRate !== undefined ? num(patch.dailyRate) : base.dailyRate,
    rentalStart: text(patch.rentalStart ?? base.rentalStart),
    contractedReturn: text(patch.contractedReturn ?? base.contractedReturn),
    quantity: patch.quantity !== undefined ? num(patch.quantity) : base.quantity,
    minimum: patch.minimum !== undefined ? num(patch.minimum) : base.minimum,
    unit: text(patch.unit ?? base.unit).toUpperCase(),
    unitCost: patch.unitCost !== undefined ? num(patch.unitCost) : base.unitCost,
    preferredVendor: text(patch.preferredVendor ?? base.preferredVendor),
    lastPurchaseOrder: text(patch.lastPurchaseOrder ?? base.lastPurchaseOrder),
    condition: text(patch.condition ?? base.condition).toUpperCase(),
    sizeClass: text(patch.sizeClass ?? base.sizeClass),
    agent: text(patch.agent ?? base.agent),
    clocks,
    photoUrl: patch.photoUrl === undefined ? base.photoUrl : text(patch.photoUrl) || null,
    documents,
    notes: text(patch.notes ?? base.notes),
    checkedOutTo: text(patch.checkedOutTo ?? base.checkedOutTo),
    checkedOutAt: text(patch.checkedOutAt ?? base.checkedOutAt),
    checkoutDue: text(patch.checkoutDue ?? base.checkoutDue),
    checkoutRef: text(patch.checkoutRef ?? base.checkoutRef),
    lastCheckInAt: text(patch.lastCheckInAt ?? base.lastCheckInAt),
    lastCheckInBy: text(patch.lastCheckInBy ?? base.lastCheckInBy),
    calibrationRequired: text(patch.calibrationRequired ?? base.calibrationRequired).toUpperCase(),
    calibrationDate: text(patch.calibrationDate ?? base.calibrationDate),
    calibrationInterval: text(patch.calibrationInterval ?? base.calibrationInterval),
    nextCalibrationDue: text(patch.nextCalibrationDue ?? base.nextCalibrationDue),
    bumpTestDate: text(patch.bumpTestDate ?? base.bumpTestDate),
    bumpResult: text(patch.bumpResult ?? base.bumpResult).toUpperCase(),
    sensors: Array.isArray(patch.sensors)
      ? patch.sensors.map((sensor) => ({
          gas: text(sensor?.gas),
          range: text(sensor?.range),
          alarmLow: text(sensor?.alarmLow),
          alarmHigh: text(sensor?.alarmHigh),
        }))
      : base.sensors,
    cylinderSize: text(patch.cylinderSize ?? base.cylinderSize),
    cylinderMaterial: text(patch.cylinderMaterial ?? base.cylinderMaterial),
    noteLog: Array.isArray(patch.noteLog)
      ? patch.noteLog.map((note) => ({
          id: text(note?.id) || randomUUID(),
          text: text(note?.text),
          at: text(note?.at) || new Date().toISOString(),
        }))
      : base.noteLog,
  };
}

function dateOrNull(value: string) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function intervalDays(value: string) {
  const textValue = value.toUpperCase();
  const amount = Number(textValue.match(/\d+/)?.[0] ?? 0);
  if (!amount) {
    if (textValue.includes('QUARTER')) return 90;
    if (textValue.includes('DAILY')) return 1;
    return 0;
  }
  if (textValue.includes('YEAR')) return amount * 365;
  if (textValue.includes('MONTH')) return amount * 30;
  return amount;
}

/**
 * Client fields the other asset panels don't show: the asset register's review columns, a vehicle's details and
 * mileage, and the gas expiry on the latest calibration form. Empty values are left out; dates stay "YYYY-MM-DD".
 * The vehicle's driver login (an email) is not shown.
 */
export function clientRecord(register: Record<string, unknown> | null, profile: Record<string, unknown>) {
  const str = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? asciiSafe(String(v).trim()) : '');
  const day = (v: unknown) => str(v).slice(0, 10);
  const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
  const fields = obj(register);
  const vehicle = obj(profile.vehicle_details);
  const mileage = obj(profile.latest_mileage);
  const latestCal = (Array.isArray(profile.calibration_history) ? profile.calibration_history : [])
    .map(obj)
    .sort((a, b) => str(b.date).localeCompare(str(a.date)))[0];
  const plate = str(vehicle.license_plate);
  const hydro = str(fields['Hydro / Posi (last reported)']);
  const serials = [...new Map(str(fields['All Serials Reported']).split('|').map((s) => s.trim()).filter((s) => isSerial(s)).map((s) => [s.toUpperCase(), s])).values()];
  const rows: Array<[string, string]> = [
    ['Register status', str(fields['Status'])],
    ['Needs review', str(fields['Needs Review'])],
    ['Review notes', str(fields['Review Notes'])],
    ['History notes', str(fields['History Notes'])],
    ['Times reported', str(fields['Times Reported'])],
    // The register's own date; the newest inspection form is often later.
    ['Last inspected (register)', day(fields['Last Inspected'])],
    ['Last inspected by (register)', str(fields['Last Inspected By'])],
    ['Trucks seen on', str(fields['Trucks Seen On'])],
    ['All serials reported', serials.length > 1 ? serials.join(' | ') : ''],
    ['Hydro / posi (last reported)', /\d/.test(hydro) ? hydro : ''],
    // "Dirty", "Needs replaced": written where the date belongs. Marks such as "/" and "Ok" say nothing.
    ['Written in the hydro date box', !/\d/.test(hydro) && hydro.length > 3 ? hydro : ''],
    ['VIN', str(vehicle.vin)],
    ['Model year', str(vehicle.model_year)],
    // The export fills unknown plates with zeros.
    ['License plate', /^0+$/.test(plate) ? '' : plate],
    ['Telematics status', str(vehicle.status)],
    ['Latest mileage', str(mileage.value) ? `${Number(mileage.value).toLocaleString('en-US')}${day(mileage.date) ? ` (${day(mileage.date)})` : ''}` : ''],
    ['Cal gas expiry (latest calibration form)', day(latestCal?.cal_gas_expiry_date)],
  ];
  return rows.filter(([, value]) => value).map(([label, value]) => ({ label, value }));
}

function placeView(card: FleetPlaceCard) {
  return {
    id: card.id,
    name: card.name,
    kind: card.kind,
    unit: card.unit,
    driver: card.driver,
    assets: card.assets,
    readiness: card.readiness,
  };
}
