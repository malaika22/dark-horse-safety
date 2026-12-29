import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { containsCi, paginate, parsePage } from '../../common/utils/pagination.util';
import { yardTodayYmd } from '../../common/utils/yard-time.util';
import { linkedRecordPhotos, notSignature, type LinkedPhoto } from '../../common/r2-media';
import { NOT_STAFF } from '../../hr/employees/staff';
import { PrismaService } from '../../prisma/prisma.service';
import { calStatusOf } from '../calibration/calibration-status';
import { clientMovements } from '../common/client-movements';
import { asciiSafe, shortName } from '../common/fleet.util';
import { customerIdsByName, employeeIdsByName, linked } from '../common/record-links';
import { latestCalibrationOf } from '../calibration/calibration-now';
import { nextLine } from '../inspections/form-row';
import { notesBeside } from '../inspections/inspection-beside';
import { repairLines } from '../common/repair-lines';
import { answersForAsset, flagsOf } from '../inspections/inspections.service';
import { slug } from '../trucks/trucks.snapshot';
import { isUnconfirmed } from '../unaccounted/unaccounted.service';
import { truckPhoto } from '../trucks/trucks.service';
import {
  appMoves,
  assetChecks,
  assetReasons,
  assetStatus,
  calibrationOverdue,
  checkoutOff,
  dueBasis,
  inspectionAnswer,
  inspectionHistory,
  latestEvents,
  mergeCalibrations,
  notRecorded,
  resultState,
  rows,
  sightings,
  str,
  whereabouts,
  type AppMove,
  type AssetEvent,
  type AssetFacts,
} from './asset-record';
import { shownStatuses } from '../../crm/work-orders/job-shown';
import { truckJobs, truckNames } from '../../crm/work-orders/job-trucks';
import { AssetsService, assetKey, clientRecord, equipmentType, newestPhotos, openRentalCheckouts, VEHICLE_TYPES } from './assets.service';

type PageQuery = { page?: number; pageSize?: number; q?: string };

const NEWEST_INSPECTION: Prisma.FleetInspectionOrderByWithRelationInput[] = [
  { inspectedAt: { sort: 'desc', nulls: 'last' } },
  { submissionNumber: { sort: 'desc', nulls: 'last' } },
  { id: 'asc' },
];
const iso = (date: Date | null | undefined) => date?.toISOString() ?? null;
const jobHref = (id: string) => `/operations/work-orders/${id}`;
const customerHref = (id: string | null | undefined) => (id ? `/crm/accounts/${id}` : null);
const inspectionForm = (row: { formName: string | null; type: string | null }) => row.formName || row.type || 'Inspection';

/** One rental form line of the client's asset record. */
const rentalLine = (line: Record<string, unknown>) => ({
  date: str(line.date).slice(0, 10),
  direction: str(line.direction).toUpperCase(),
  condition: str(line.condition),
  customer: str(line.customer_name),
  workOrder: str(line.wo_number),
  form: str(line.source_form),
  number: str(line.submission_number),
});
type RentalLine = ReturnType<typeof rentalLine>;

/** The number both the form's link and the stored file carry. */
const fileNumber = (url: string | null) => /(\d+)(?:\.\w+)?$/.exec(url ?? '')?.[1] ?? '';

/** The client's rental lines, newest first; the file repeats a line word for word. */
function rentalLines(profile: Record<string, unknown>): RentalLine[] {
  const unique = new Map(rows(profile.rental_usage).map(rentalLine).map((line) => [JSON.stringify(line), line]));
  return [...unique.values()].sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number));
}

const rentalTitle = (direction: string) =>
  direction === 'CHECKING OUT' ? 'Checked out to a job' : direction === 'CHECKING IN' ? 'Checked in from a job' : 'Rental equipment report';

const othersThan = (own: Array<{ url: string }>, photos: LinkedPhoto[]) => {
  const urls = new Set(own.map((picture) => picture.url));
  return photos.filter((photo) => !urls.has(photo.url));
};

/** Reads for the asset page: the header and Overview together, then each tab when it is opened. */
@Injectable()
export class AssetRecordService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly assets: AssetsService,
  ) {}

  /** The asset's own row from the shared readiness rule, read for this asset alone. */
  private async rowOf(code: string) {
    const key = assetKey(code);
    // Matched again here: the database reads "%" and "_" in a code as "anything".
    const own = (await this.assets.catalog({ vehicles: true, code: key })).find((item) => item.assetCode === key);
    if (own) return own;
    // An address with the lower-case id, or a code encoded twice.
    const items = await this.assets.catalog({ vehicles: true });
    const found = items.find((item) => item.assetCode === this.assets.resolveCode(code, items));
    if (!found) throw new NotFoundException(`Asset ${key} not found`);
    return found;
  }

  private async clientProfile(code: string) {
    const row = await this.prisma.fleetAssetProfile.findUnique({ where: { assetCode: code }, select: { profile: true } });
    const profile = row?.profile;
    return profile && typeof profile === 'object' && !Array.isArray(profile) ? (profile as Record<string, unknown>) : {};
  }

  /** Moves logged in the app, on whichever truck or yard they were written. */
  private async appMovesOf(code: string) {
    const entries = await this.prisma.$queryRaw<Array<{ place: string; e: Record<string, unknown> }>>`
      SELECT name AS place, e FROM "FleetTruckProfile"
      CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(movements) = 'array' THEN movements ELSE '[]'::jsonb END) e
      WHERE upper(e->>'asset') = ${code}`;
    return appMoves(entries.map(({ place, e }): AppMove => ({ place, from: str(e.from), to: str(e.to), who: str(e.who), when: str(e.when), why: str(e.why) })));
  }

  /** Every move: the ones made in the app, and the ones the client's forms show (seen on one truck, then on another). */
  private async movesOf(code: string) {
    const [app, client] = await Promise.all([this.appMovesOf(code), clientMovements(this.prisma, { asset: code })]);
    return [
      ...app.map((move, index) => ({ id: `app-${index}-${move.when}`, source: 'app' as const, from: move.from, to: move.to, person: move.who, date: move.when, why: move.why, submission: null })),
      ...client.map((move) => ({ id: move.id, source: 'client' as const, from: move.from, to: move.to, person: move.who, date: move.when, why: move.why, submission: move.submission })),
    ].sort((a, b) => b.date.localeCompare(a.date));
  }

  private async inspectionIds(code: string, submissions: Array<string | null>) {
    const numbers = [...new Set(submissions.filter((number): number is string => Boolean(number)))];
    if (!numbers.length) return new Map<string, string>();
    const found = await this.prisma.fleetInspection.findMany({
      where: { assetCode: code, archivedAt: null, submissionNumber: { in: numbers } },
      select: { id: true, submissionNumber: true },
    });
    return new Map(found.map((row) => [row.submissionNumber ?? '', row.id]));
  }

  private async jobsByCode(codes: string[]) {
    const wanted = [...new Set(codes.filter(Boolean))];
    if (!wanted.length) return new Map<string, { id: string; customer: { id: string; name: string } | null }>();
    const found = await this.prisma.workOrder.findMany({
      where: { code: { in: wanted }, archivedAt: null },
      select: { id: true, code: true, customer: { select: { id: true, name: true } } },
    });
    return new Map(found.map((job) => [job.code, job]));
  }

  /** What the tech wrote on a failed form (comments and notes), when the form's lines can be tied to this asset. */
  private async findingOn(submission: string | null, label: string) {
    if (!submission) return null;
    const lines = await this.prisma.$queryRaw<Array<{ fields: Record<string, unknown> | null }>>`
      SELECT payload->'fields' AS fields FROM "HandoffRecord"
      WHERE dataset IN ('supp_fleet_inspection_details', 'supp_vehicle_inspections') AND payload->>'submission_number' = ${submission}
      LIMIT 200`;
    const written = answersForAsset(lines.map((line) => line.fields ?? {}), label).filter((answer) => /^(COMMENTS|NOTES)/.test(answer.label));
    return written.map((answer) => answer.value).join('. ') || null;
  }

  /**
   * Pictures that show this asset and nothing else, newest first. A truck inventory has one line and one picture per
   * asset. The client's hydro-date file has the same lines with the asset number on each, one row number lower, so the
   * two together say whose picture it is. An asset written on two lines of one form is left out: one of them is wrong.
   */
  private async ownPictures(code: string, photos: LinkedPhoto[], vehicle: boolean) {
    const files = new Map(photos.map((photo) => [fileNumber(photo.url), photo.url]));
    if (vehicle) {
      const url = truckPhoto(photos);
      const number = fileNumber(url);
      if (!url || !number) return [];
      const [form] = await this.prisma.$queryRaw<Array<{ form: string; date: string; number: string }>>`
        SELECT payload->>'form_name' AS form, left(payload->>'submission_date', 10) AS date, payload->>'submission_number' AS number FROM "HandoffRecord"
        WHERE (dataset = 'supp_vehicle_inspections' OR (dataset = 'supp_fleet_inspection_details' AND payload->>'form_name' = 'TRUCK INSPECTION'))
          AND (payload->'fields')::text LIKE ${`%/${number}"%`}
        LIMIT 1`;
      return form ? [{ url, ...form }] : [];
    }
    const lines = await this.prisma.$queryRaw<Array<{ key: string; number: string }>>`
      SELECT "recordKey" AS key, payload->>'submission_number' AS number FROM "HandoffRecord"
      WHERE dataset = 'supp_asset_hydro_6yr_dates' AND upper(payload->>'asset_number') = ${code} AND "recordKey" LIKE '%TRUCK\\_INVENTORY.csv|%'`;
    const once = new Map(lines.filter((line) => lines.filter((other) => other.number === line.number).length === 1).map((line) => [nextLine(line.key), line.number]));
    if (!once.size) return [];
    const forms = await this.prisma.handoffRecord.findMany({ where: { dataset: 'supp_fleet_inspection_details', recordKey: { in: [...once.keys()] } }, select: { recordKey: true, payload: true } });
    return forms
      .flatMap((row) => {
        const form = (row.payload ?? {}) as { form_name?: string; submission_number?: string; submission_date?: string; fields?: Record<string, unknown> };
        const url = files.get(fileNumber(str(form.fields?.PHOTO)));
        // The two files must agree on the form, else the line is not this asset's.
        if (!url || form.submission_number !== once.get(row.recordKey)) return [];
        return [{ url, form: str(form.form_name), date: str(form.submission_date).slice(0, 10), number: str(form.submission_number) }];
      })
      .sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number));
  }

  /** A gas monitor's last calibration as somebody typed it on a permit to work. No calibration form backs it. */
  private async permitCalibration(code: string) {
    const digits = /^DHS-(\d{4})$/.exec(code)?.[1];
    if (!digits) return null;
    const found = await this.prisma.$queryRaw<Array<{ typed: string; date: string }>>`
      SELECT payload->'fields'->>'LAST CALIBRATION DATE' AS typed, left(payload->>'submission_date', 10) AS date FROM "HandoffRecord"
      WHERE dataset = 'supp_permit_to_work_details'
        AND concat_ws(' ', payload->'fields'->>'SERIAL NUMBER', payload->'fields'->>'SERIAL NUMBER.1') ~* ${`DHS\\W*${digits}(\\D|$)`}`;
    return found
      .flatMap(({ typed, date }) => {
        const [, month, dayOf, year] = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec((typed ?? '').trim()) ?? [];
        const last = year ? `${year}-${month}-${dayOf}` : '';
        return last && last <= date ? [{ last, date }] : [];
      })
      .sort((a, b) => b.last.localeCompare(a.last) || b.date.localeCompare(a.date))[0] ?? null;
  }

  async overview(code: string) {
    const row = await this.rowOf(code);
    const key = row.assetCode;
    const home = row.parentTruck || (row.location && !row.location.startsWith('CHECKED OUT') ? row.location : null);
    const [client, stored, registers, inspection, calibration, openRepairs, missing, drivers, hydro] = await Promise.all([
      this.clientProfile(key),
      this.assets.readProfile(key),
      this.prisma.$queryRaw<Array<{ fields: Record<string, unknown> | null }>>`
        SELECT payload->'fields' AS fields FROM "HandoffRecord"
        WHERE dataset = 'supp_ref_register_asset_register' AND upper(payload->'fields'->>'Asset #') = ${key}
        LIMIT 1`,
      row.inspectionId ? this.prisma.fleetInspection.findUnique({ where: { id: row.inspectionId } }) : null,
      row.calibrationId ? latestCalibrationOf(this.prisma, key) : null,
      this.prisma.fleetRepairRequest.findMany({
        where: { assetCode: key, archivedAt: null, status: { notIn: ['CLOSED', 'CANCELLED'] } },
        orderBy: { reportedAt: 'desc' },
        select: { id: true, code: true, issue: true, reportedAt: true },
      }),
      row.unaccountedId ? this.prisma.unaccountedAsset.findUnique({ where: { id: row.unaccountedId } }) : null,
      home
        ? this.prisma.employee.findMany({
            where: { archivedAt: null, status: 'ACTIVE', NOT: NOT_STAFF, assignedTruck: { equals: home, mode: 'insensitive' } },
            orderBy: { lastName: 'asc' },
            select: { id: true, firstName: true, lastName: true, displayName: true },
            take: 1,
          })
        : [],
      this.assets.reportedHydro(key),
    ]);
    const lastInventory = missing?.lastTruck ? await this.lastInventory(missing.lastTruck) : null;
    const vehicle = VEHICLE_TYPES.has(row.equipmentType);
    const jobWhere = this.jobWhere(key, vehicle);
    const calibrates = Boolean(calibration) || /DETECT|MONITOR/.test(`${row.equipmentType} ${row.assetLabel} ${stored.model.toUpperCase()}`);
    const [allInspections, latestInspections, jobDates, latestJobs, repairs, moves, photos, calibrations, purchases, permit] = await Promise.all([
      this.prisma.fleetInspection.findMany({ where: { assetCode: key, archivedAt: null }, orderBy: NEWEST_INSPECTION, select: { inspectedAt: true, result: true, inspectorName: true } }),
      this.prisma.fleetInspection.findMany({
        where: { assetCode: key, archivedAt: null },
        orderBy: NEWEST_INSPECTION,
        take: 5,
        select: { id: true, inspectedAt: true, formName: true, type: true, result: true, inspectorName: true, submissionNumber: true },
      }),
      this.prisma.workOrder.findMany({ where: jobWhere, select: { serviceDate: true } }),
      this.latestJobs(jobWhere, 0, 5),
      this.prisma.fleetRepairRequest.findMany({
        where: { assetCode: key, archivedAt: null },
        orderBy: { reportedAt: 'desc' },
        select: { id: true, code: true, issue: true, reportedAt: true, status: true },
      }),
      this.movesOf(key),
      this.photosOf(key),
      this.calibrationsOf(key, client),
      this.prisma.purchaseOrder.count({ where: { assetNumber: { equals: key, mode: 'insensitive' } } }),
      calibrates ? this.permitCalibration(key) : null,
    ]);
    const jobCount = jobDates.length;
    const inspected = inspectionHistory(allInspections);
    const lastMove = moves.find((move) => move.source === 'app');
    const where = vehicle ? null : whereabouts(home, sightings(client.inspection_history), lastMove ? { to: lastMove.to, date: lastMove.date } : null);

    const rentals = rentalLines(client);
    const maintenance = rows(client.maintenance_history);
    const register = registers[0]?.fields ?? null;
    const note = stored.noteLog.find((entry) => /^(OUT OF SERVICE|RETIRED)\b/i.test(entry.text));
    const lastRental = rentals.find((line) => line.direction && line.date);
    const [rentalOut] = lastRental
      ? openRentalCheckouts([{
          assetCode: key, date: lastRental.date, direction: lastRental.direction, customer: lastRental.customer, workOrder: lastRental.workOrder || null,
          condition: lastRental.condition, submission: lastRental.number, appHolder: stored.checkedOutTo || null, appCheckInAt: stored.lastCheckInAt || null,
        }])
      : [];
    const shownRentals = rentals.filter((line) => line.date).slice(0, 5);
    const seenMoves = moves.slice(0, 5);
    const [jobs, seenOn, pictures, finding] = await Promise.all([
      this.jobsByCode([...shownRentals.map((line) => line.workOrder), lastRental?.workOrder ?? '']),
      this.inspectionIds(key, [...seenMoves.map((move) => move.submission), where?.last?.number ?? null]),
      this.ownPictures(key, photos, vehicle),
      inspection?.result === 'FAILED' || (inspection && row.exceptions.includes('OUT_OF_SERVICE'))
        ? this.findingOn(inspection.submissionNumber, inspection.assetLabel)
        : null,
    ]);

    const facts: AssetFacts = {
      code: key,
      row,
      home,
      seen: where?.seenOn && where.last ? { truck: where.seenOn, date: where.last.date, form: where.last.form } : null,
      inspection: inspection
        ? {
            id: inspection.id,
            date: iso(inspection.inspectedAt),
            form: inspectionForm(inspection),
            result: inspection.result,
            clientResult: flagsOf(inspection.flags).clientResult,
            finding: inspection.findingsSummary || finding || [...flagsOf(inspection.flags).notes, ...(await notesBeside(this.prisma, inspection))][0]?.text || null,
            outOfService: Boolean((inspection.flags as { outOfService?: boolean } | null)?.outOfService),
            person: inspection.inspectorName,
          }
        : null,
      calibration: calibration
        ? {
            code: calibration.code,
            last: iso(calibration.lastCalAt),
            due: iso(calibration.nextDueAt),
            result: calibration.result,
            outOfService: calibration.status === 'OUT_OF_SERVICE',
            frequencyDays: calibration.frequencyDays,
            person: calibrations.find((line) => line.code === calibration.code)?.person ?? null,
          }
        : null,
      openRepairs: openRepairs.map((repair) => ({ ...repair, date: repair.reportedAt.toISOString() })),
      repairsOnFile: repairs.length,
      missing: missing
        ? { date: missing.markedMissingAt.toISOString(), truck: missing.lastTruck, person: missing.lastSeenBy ?? missing.lastHolder, unconfirmed: isUnconfirmed(missing), lastInventory }
        : null,
      register: register
        ? {
            condition: str(register['Last Condition']) || null,
            lastInspected: str(register['Last Inspected']).slice(0, 10) || null,
            reviewNotes: asciiSafe(str(register['Review Notes'])) || null,
            person: str(register['Last Inspected By']) || null,
          }
        : null,
      app: { status: stored.status, condition: stored.condition, note: note ?? null },
      checkout: { to: stored.checkedOutTo, since: stored.checkedOutAt, due: stored.checkoutDue },
      rentalOut: rentalOut
        ? { date: rentalOut.date, number: rentalOut.submission, href: jobs.has(rentalOut.workOrder ?? '') ? jobHref(jobs.get(rentalOut.workOrder ?? '')!.id) : null }
        : null,
      stock: stored.kind === 'CONSUMABLE' && stored.quantity != null && stored.minimum != null ? { quantity: stored.quantity, minimum: stored.minimum } : null,
    };

    const events = latestEvents(
      [
        ...latestInspections.map((line): AssetEvent => ({
          id: line.id, kind: 'INSPECTION', title: inspectionForm(line), detail: null, date: iso(line.inspectedAt) ?? '', person: line.inspectorName,
          result: { label: inspectionAnswer(line.result), state: resultState(line.result) }, href: `/fleet/inspections/${line.id}`,
        })),
        ...latestJobs.map((job): AssetEvent => ({ id: job.id, kind: 'JOB', title: `Job ${job.code}`, detail: job.customer?.name ?? null, date: job.date ?? '', person: null, result: null, href: jobHref(job.id) })),
        ...calibrations.slice(0, 5).map((line): AssetEvent => ({
          id: line.id, kind: 'CALIBRATION', title: 'Calibration', detail: line.customer, date: line.date, person: line.person,
          result: { label: line.result === 'NOT_DONE' ? 'No result recorded' : line.result === 'FAILED' ? 'Failed' : 'Passed', state: resultState(line.result) },
          href: line.code ? `/fleet/calibration/${encodeURIComponent(line.code)}` : null,
        })),
        ...repairs.slice(0, 5).map((repair): AssetEvent => ({
          id: repair.id, kind: 'REPAIR', title: 'Repair request', detail: repair.issue, date: repair.reportedAt.toISOString(), person: null,
          result: ['CLOSED', 'CANCELLED'].includes(repair.status) ? { label: repair.status.toLowerCase(), state: 'pass' } : { label: repair.status.replace(/_/g, ' ').toLowerCase(), state: 'warn' },
          href: `/fleet/repair-requests/${repair.id}`,
        })),
        ...seenMoves.map((move): AssetEvent => ({
          id: move.id, kind: 'MOVE', title: move.source === 'app' ? `Moved to ${move.to}` : `Seen on ${move.to}`, detail: move.from ? `Before: ${move.from}` : null, date: move.date, person: move.person, result: null,
          href: move.submission && seenOn.has(move.submission) ? `/fleet/inspections/${seenOn.get(move.submission)}` : `/fleet/trucks/${slug(move.to)}`,
        })),
        ...shownRentals.map((line, index): AssetEvent => ({
          id: `rental-${line.number}-${index}`, kind: 'CHECKOUT', title: rentalTitle(line.direction), detail: [line.customer, line.condition].filter(Boolean).join(' - ') || null, date: line.date, person: null, result: null,
          href: jobs.has(line.workOrder) ? jobHref(jobs.get(line.workOrder)!.id) : null,
        })),
        ...(stored.checkedOutTo && stored.checkedOutAt
          ? [{ id: 'app-out', kind: 'CHECKOUT' as const, title: 'Checked out', detail: null, date: stored.checkedOutAt, person: stored.checkedOutTo, result: null, href: '/fleet/checkout' }]
          : []),
        ...(stored.lastCheckInAt
          ? [{ id: 'app-in', kind: 'CHECKOUT' as const, title: 'Checked in', detail: null, date: stored.lastCheckInAt, person: stored.lastCheckInBy || null, result: null, href: '/fleet/checkout' }]
          : []),
      ],
      yardTodayYmd(),
    );

    const reasons = assetReasons(facts);
    const checks = assetChecks(facts);
    const people = await employeeIdsByName(this.prisma, [...reasons, ...checks, ...events].map((item) => item.person).concat(stored.checkedOutTo, facts.register?.person ?? null, ...inspected.people.map((item) => item.person)));
    const named = <T extends { person: string | null }>(item: T) => ({ ...item, person: linked(people, item.person) });

    const model = stored.model;
    const yearAgo = `${Number(yardTodayYmd().slice(0, 4)) - 1}${yardTodayYmd().slice(4)}`;
    const driver = drivers[0];
    const details = [
      { label: 'Category', value: row.equipmentType },
      { label: 'Model', value: model },
      { label: 'Manufacturer', value: stored.manufacturer },
      { label: 'Condition', value: stored.condition || facts.register?.condition || '' },
      { label: 'Vendor', value: stored.vendor || stored.preferredVendor },
      { label: 'Replacement value', value: row.replacementValue == null ? '' : row.replacementValue.toLocaleString('en-US', { style: 'currency', currency: 'USD' }) },
      { label: 'Purchase date', value: stored.purchaseDate },
      { label: 'Purchase order', value: stored.purchaseOrder },
      { label: 'Warranty until', value: stored.warrantyExpires },
      { label: 'Quantity', value: stored.quantity == null ? '' : `${stored.quantity} ${stored.unit}`.trim() },
      { label: 'Rental vendor', value: stored.rentalVendor },
      // Typed on the Edit form.
      { label: 'Technician (set on the asset)', value: stored.technician },
      { label: 'Calibration due (set on the asset)', value: stored.nextCalibrationDue },
      { label: 'Bump test', value: [stored.bumpTestDate, stored.bumpResult].filter(Boolean).join(', ') },
      ...stored.clocks
        .filter((clock) => clock.lastDone || clock.nextDue)
        .map((clock) => ({ label: clock.test, value: [clock.lastDone && `done ${clock.lastDone}`, clock.nextDue && `due ${clock.nextDue}`, clock.result].filter(Boolean).join(', ') })),
      { label: 'Last hydro test (from a form)', value: hydro.lastDone },
      { label: 'Hydro test due (from the tag)', value: hydro.nextDue },
      ...clientRecord(register, client),
      ...(permit && permit.last > (iso(calibration?.lastCalAt) ?? '').slice(0, 10)
        ? [{ label: 'Calibration date typed on a permit', value: `${permit.last}, on the permit of ${permit.date}. No calibration form backs it` }]
        : []),
      // The note typed on the Edit form; notes added on this page are dated and sit in History.
      { label: 'Notes', value: stored.noteLog.length ? '' : stored.notes },
    ].filter((item) => item.value);

    return {
      data: {
        code: key,
        name: row.name,
        category: row.equipmentType,
        serial: row.serial,
        model,
        photoUrl: stored.photoUrl,
        pictures,
        imported: Boolean(client.asset_number),
        status: assetStatus(facts),
        home: home ? { name: home, href: `/fleet/trucks/${slug(home)}` } : null,
        truckPage: vehicle ? `/fleet/trucks/${slug(key)}` : null,
        driver: driver ? { id: driver.id, name: driver.displayName?.trim() || shortName(driver.firstName, driver.lastName) } : null,
        checkedOut: stored.checkedOutTo ? { person: linked(people, stored.checkedOutTo), since: stored.checkedOutAt, due: stored.checkoutDue, reference: stored.checkoutRef } : null,
        checkoutOff: checkoutOff(facts),
        openRepairId: openRepairs[0]?.id ?? null,
        caseId: missing?.id ?? null,
        replacementValue: row.replacementValue,
        lastInspection: inspection ? { id: inspection.id, date: iso(inspection.inspectedAt), answer: inspectionAnswer(inspection.result), state: resultState(inspection.result) } : null,
        calibrationDue: calibrates ? { date: iso(calibration?.nextDueAt), overdue: calibrationOverdue(facts.calibration), basis: facts.calibration ? dueBasis(facts.calibration) : 'No calibration on file' } : null,
        where: where && {
          listed: where.listed ? { name: where.listed, href: `/fleet/trucks/${slug(where.listed)}` } : null,
          seenOn: where.seenOn ? { name: where.seenOn, href: `/fleet/trucks/${slug(where.seenOn)}` } : null,
          since: where.since,
          times: where.times,
          differs: where.differs,
          last: where.last && { date: where.last.date, form: where.last.form, href: seenOn.has(where.last.number) ? `/fleet/inspections/${seenOn.get(where.last.number)}` : null },
        },
        use: {
          lastYear: jobDates.filter((job) => (iso(job.serviceDate) ?? '').slice(0, 10) > yearAgo).length,
          lastJob: latestJobs[0] ? { code: latestJobs[0].code, href: jobHref(latestJobs[0].id), date: latestJobs[0].date, customer: latestJobs[0].customer?.name ?? null } : null,
          people: inspected.people.map(named),
        },
        inspectionYears: inspected.years,
        reasons: reasons.map(named),
        checks: checks.map(named),
        events: events.map(named),
        details: details.map((item) => (item.label === 'Last inspected by (register)' ? { ...item, href: people.get(item.value.toLowerCase()) ? `/hr/employees/${people.get(item.value.toLowerCase())}` : null } : { ...item, href: null })),
        notRecorded: notRecorded({
          category: row.equipmentType,
          model,
          ...(vehicle ? {} : { serial: row.serial, truck: home ?? where?.seenOn }),
          condition: stored.condition || facts.register?.condition,
          inspections: latestInspections.length,
          jobs: jobCount,
          photos: pictures.length || stored.photoUrl,
          ...(calibrates ? { calibration: calibrations.length, 'calibration due date': calibration?.nextDueAt } : {}),
          manufacturer: stored.manufacturer,
          vendor: stored.vendor || stored.preferredVendor,
          value: row.replacementValue,
          'purchase date': stored.purchaseDate,
          'purchase order': stored.purchaseOrder,
          warranty: stored.warrantyExpires,
        }),
        documents: stored.documents,
        notes: stored.noteLog,
        inspectionResults: inspected.results,
        counts: {
          inspections: allInspections.length,
          calibrations: calibrations.length,
          repairs: repairs.length,
          maintenance: maintenance.length,
          purchases,
          moves: moves.length,
          rentals: rentals.length,
          jobs: jobCount,
          photos: pictures.length,
          otherPhotos: othersThan(pictures, photos).length,
          notes: stored.noteLog.length,
        },
      },
    };
  }

  /** The day of a truck's latest inventory, from the client's register. */
  private async lastInventory(truck: string) {
    const [line] = await this.prisma.$queryRaw<Array<{ day: string | null }>>`
      SELECT left(payload->>'Last Inventory', 10) AS day FROM "HandoffRecord"
      WHERE dataset = 'supp_register_truck_summary' AND upper(payload->>'asset_number') = ${truck.toUpperCase()} LIMIT 1`;
    return line?.day || null;
  }

  /** Previous and next in the Assets list's order. Read after the page: it needs every asset. */
  async neighbors(code: string) {
    const items = await this.assets.catalog();
    const at = items.findIndex((item) => item.assetCode === this.assets.resolveCode(code, items));
    return {
      data: { prev: at > 0 ? items[at - 1].assetCode : null, next: at >= 0 ? (items[at + 1]?.assetCode ?? null) : null, position: at + 1, total: items.length },
    };
  }

  async inspections(code: string, query: PageQuery & { result?: string }) {
    const key = assetKey(code);
    const { page, pageSize, skip, take } = parsePage(query.page, query.pageSize);
    const where: Prisma.FleetInspectionWhereInput = {
      assetCode: key,
      archivedAt: null,
      ...(query.result === 'FAILED' || query.result === 'PASS' || query.result === 'PASS_WITH_FINDINGS' || query.result === 'NOT_DONE' ? { result: query.result } : {}),
    };
    const [total, found] = await Promise.all([
      this.prisma.fleetInspection.count({ where }),
      this.prisma.fleetInspection.findMany({
        where,
        orderBy: NEWEST_INSPECTION,
        skip,
        take,
        select: {
          id: true, code: true, inspectedAt: true, formName: true, type: true, result: true, flags: true, inspectorName: true, submissionNumber: true, findingsSummary: true,
          source: true, parentTruck: true, workOrderCode: true, workOrder: { select: { id: true, code: true, customer: { select: { id: true, name: true } } } },
        },
      }),
    ]);
    const numbers = found.map((line) => line.submissionNumber).filter((number): number is string => Boolean(number));
    const [people, trucks] = await Promise.all([
      employeeIdsByName(this.prisma, found.map((line) => line.inspectorName)),
      // The truck the form itself names. The stored one falls back to the asset's current truck, and a move rewrites it.
      numbers.length
        ? this.prisma.$queryRaw<Array<{ number: string; truck: string }>>`
            SELECT e->>'submission_number' AS number, min(upper(trim(e->>'on_truck'))) AS truck FROM "FleetAssetProfile"
            CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(profile->'inspection_history') = 'array' THEN profile->'inspection_history' ELSE '[]'::jsonb END) e
            WHERE "assetCode" = ${key} AND e->>'submission_number' = ANY(${numbers}::text[]) AND COALESCE(trim(e->>'on_truck'), '') <> ''
            GROUP BY 1`
        : ([] as Array<{ number: string; truck: string }>),
    ]);
    const truckOn = new Map(trucks.map((line) => [line.number, line.truck] as const));
    const items = found.map((line) => {
      const truck = line.source === 'HANDOFF' ? truckOn.get(line.submissionNumber ?? '') : line.parentTruck;
      return {
        id: line.id,
        number: line.submissionNumber ?? line.code,
        form: inspectionForm(line),
        date: iso(line.inspectedAt),
        answer: inspectionAnswer(line.result),
        state: resultState(line.result),
        marked: flagsOf(line.flags).clientResult,
        finding: line.findingsSummary,
        person: linked(people, line.inspectorName),
        truck: truck ? { name: truck, href: `/fleet/trucks/${slug(truck)}` } : null,
        job: line.workOrder
          ? { code: line.workOrder.code, href: jobHref(line.workOrder.id), customer: line.workOrder.customer.name, customerHref: customerHref(line.workOrder.customer.id) }
          : line.workOrderCode
            ? { code: line.workOrderCode, href: null, customer: null, customerHref: null }
            : null,
      };
    });
    return { data: paginate(items, total, page, pageSize) };
  }

  private async calibrationsOf(code: string, client: Record<string, unknown>) {
    const records = await this.prisma.fleetCalibration.findMany({
      where: { assetCode: code, archivedAt: null },
      orderBy: { lastCalAt: { sort: 'desc', nulls: 'last' } },
      select: { id: true, code: true, lastCalAt: true, result: true },
    });
    const extras = records.length
      ? await this.prisma.$queryRaw<Array<{ id: string; technician: string | null }>>`
          SELECT "calibrationId" AS id, NULLIF(extra->>'technician', '') AS technician FROM "FleetCalibrationExtra" WHERE "calibrationId" = ANY(${records.map((record) => record.id)}::text[])`
      : [];
    const technician = new Map(extras.map((extra) => [extra.id, extra.technician]));
    return mergeCalibrations(records.map((record) => ({ code: record.code, date: iso(record.lastCalAt) ?? '', result: record.result, person: technician.get(record.id) ?? null })), client.calibration_history);
  }

  /** The current calibration, then every one on file. */
  async calibrations(code: string, query: PageQuery) {
    const key = assetKey(code);
    const { page, pageSize, skip, take } = parsePage(query.page, query.pageSize);
    const [current, all] = await Promise.all([
      latestCalibrationOf(this.prisma, key),
      this.clientProfile(key).then((client) => this.calibrationsOf(key, client)),
    ]);
    const shown = all.slice(skip, skip + take);
    const numbers = shown.map((line) => line.number).filter((number): number is string => Boolean(number));
    const [people, customers, forms] = await Promise.all([
      employeeIdsByName(this.prisma, shown.map((line) => line.person)),
      customerIdsByName(this.prisma, shown.map((line) => line.customer)),
      // The calibration form names the job on some lines.
      numbers.length
        ? this.prisma.$queryRaw<Array<{ number: string; job: string }>>`
            SELECT payload->>'submission_number' AS number, min(payload->>'wo_number') AS job FROM "HandoffRecord"
            WHERE dataset = 'supp_calibration_gas_readings' AND payload->>'submission_number' = ANY(${numbers}::text[]) AND COALESCE(payload->>'wo_number', '') <> ''
            GROUP BY 1`
        : ([] as Array<{ number: string; job: string }>),
    ]);
    const jobs = await this.jobsByCode(forms.map((form) => form.job));
    const jobOn = new Map(
      forms.map((form) => {
        const job = jobs.get(form.job);
        return [form.number, job ? { code: form.job, href: jobHref(job.id) } : null] as const;
      }),
    );
    const latest = current && { code: current.code, last: iso(current.lastCalAt), due: iso(current.nextDueAt), result: current.result, outOfService: current.status === 'OUT_OF_SERVICE', frequencyDays: current.frequencyDays, person: null };
    return {
      data: {
        ...paginate(
          shown.map((line) => ({
            ...line,
            person: linked(people, line.person),
            customer: linked(customers, line.customer),
            job: jobOn.get(line.number ?? '') ?? null,
          })),
          all.length,
          page,
          pageSize,
        ),
        // The same status the Calibration screen gives.
        current: latest && { ...latest, status: calStatusOf(current), overdue: calibrationOverdue(latest), basis: dueBasis(latest) },
      },
    };
  }

  /** Repair requests with what was done, a vehicle's maintenance reports, and what was bought for the asset. */
  async repairs(code: string) {
    const key = assetKey(code);
    const [repairs, client, bought] = await Promise.all([
      repairLines(this.prisma, { assetCode: key }),
      this.clientProfile(key),
      this.prisma.purchaseOrder.findMany({
        where: { assetNumber: { equals: key, mode: 'insensitive' } },
        orderBy: [{ poDate: { sort: 'desc', nulls: 'last' } }, { code: 'asc' }],
        select: { id: true, poNumber: true, poDate: true, vendorName: true, itemDescription: true, lineTotal: true },
      }),
    ]);
    const maintenance = rows(client.maintenance_history)
      .map((line) => ({
        date: str(line.date).slice(0, 10),
        description: str(line.description),
        cost: Number(line.cost) > 0 ? Number(line.cost) : null,
        mileage: Number(line.mileage) > 0 ? Number(line.mileage) : null,
        person: str(line.submitted_by) || null,
        number: str(line.submission_number),
      }))
      .sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number));
    const people = await employeeIdsByName(this.prisma, maintenance.map((line) => line.person));
    return {
      data: {
        repairs,
        maintenance: maintenance.map((line) => ({ ...line, person: linked(people, line.person) })),
        purchases: bought.map((line) => ({
          id: line.id,
          number: line.poNumber,
          date: iso(line.poDate),
          vendor: line.vendorName,
          item: line.itemDescription,
          total: Number(line.lineTotal) || null,
        })),
      },
    };
  }

  async moves(code: string, query: PageQuery) {
    const key = assetKey(code);
    const { page, pageSize, skip, take } = parsePage(query.page, query.pageSize);
    const all = await this.movesOf(key);
    const shown = all.slice(skip, skip + take);
    const [people, seenOn] = await Promise.all([
      employeeIdsByName(this.prisma, shown.map((move) => move.person)),
      this.inspectionIds(key, shown.map((move) => move.submission)),
    ]);
    const place = (name: string) => (name && name !== 'UNASSIGNED' ? { name, href: `/fleet/trucks/${slug(name)}` } : null);
    return {
      data: paginate(
        shown.map((move) => ({
          id: move.id,
          source: move.source,
          from: place(move.from),
          to: place(move.to),
          date: move.date,
          person: linked(people, move.person),
          // The client's forms give no reason; what the API writes there only repeats the truck and the form number.
          why: move.source === 'app' ? move.why : null,
          number: move.submission,
          href: move.submission && seenOn.has(move.submission) ? `/fleet/inspections/${seenOn.get(move.submission)}` : null,
        })),
        all.length,
        page,
        pageSize,
      ),
    };
  }

  async rentals(code: string, query: PageQuery) {
    const key = assetKey(code);
    const { page, pageSize, skip, take } = parsePage(query.page, query.pageSize);
    const all = rentalLines(await this.clientProfile(key));
    const shown = all.slice(skip, skip + take);
    const [jobs, customers] = await Promise.all([this.jobsByCode(shown.map((line) => line.workOrder)), customerIdsByName(this.prisma, shown.map((line) => line.customer))]);
    return {
      data: paginate(
        shown.map((line, index) => {
          const job = jobs.get(line.workOrder);
          return {
            id: `${line.number}-${skip + index}`,
            title: rentalTitle(line.direction),
            date: line.date,
            condition: line.condition,
            number: line.number,
            job: line.workOrder ? { code: line.workOrder, href: job ? jobHref(job.id) : null } : null,
            // The job's customer when the job is known: the form only has a typed name.
            customer: job?.customer ?? linked(customers, line.customer),
          };
        }),
        all.length,
        page,
        pageSize,
      ),
    };
  }

  /** A truck's jobs by the rule of the work order list and the truck page; other equipment's from the job's assets. */
  private jobWhere(code: string, vehicle: boolean, q?: string): Prisma.WorkOrderWhereInput {
    const contains = containsCi(q);
    return {
      AND: [
        vehicle ? truckJobs(code) : { archivedAt: null, assets: { some: { assetCode: code } } },
        ...(contains ? [{ OR: [{ code: contains }, { customer: { name: contains } }, { location: { name: contains } }] }] : []),
      ],
    };
  }

  private async latestJobs(where: Prisma.WorkOrderWhereInput, skip: number, take: number) {
    const jobs = await this.prisma.workOrder.findMany({
      where,
      orderBy: [{ serviceDate: { sort: 'desc', nulls: 'last' } }, { id: 'asc' }],
      skip,
      take,
      select: { id: true, code: true, status: true, serviceDate: true, customer: { select: { id: true, name: true } }, location: { select: { id: true, name: true } } },
    });
    const shown = await shownStatuses(this.prisma, jobs);
    return jobs.map((workOrder) => ({ id: workOrder.id, code: workOrder.code, status: workOrder.status, ...shown.get(workOrder.id), date: iso(workOrder.serviceDate), customer: workOrder.customer, location: workOrder.location }));
  }

  /** The jobs that used the asset, newest first. `code` may be a truck that has no asset record of its own. */
  async jobs(code: string, query: PageQuery) {
    const { page, pageSize, skip, take } = parsePage(query.page, query.pageSize);
    const key = assetKey(code);
    const where = this.jobWhere(key, await this.isTruck(key), query.q);
    const [total, items] = await Promise.all([this.prisma.workOrder.count({ where }), this.latestJobs(where, skip, take)]);
    return { data: paginate(items, total, page, pageSize) };
  }

  private async isTruck(code: string) {
    if (await this.prisma.dispatchAssignment.count({ where: { truckName: code } })) return true;
    return (await truckNames(this.prisma)).names.has(code);
  }

  private async photosOf(code: string) {
    return newestPhotos((await linkedRecordPhotos(this.prisma, 'dhs_fleet_seed', code)).filter(notSignature));
  }

  /** The other pictures on the forms that name the asset: mostly the other assets on the same truck inventory. Its own are in the overview. */
  async photos(code: string, query: PageQuery) {
    const key = assetKey(code);
    const { page, pageSize, skip, take } = parsePage(query.page, query.pageSize);
    const [photos, stored] = await Promise.all([this.photosOf(key), this.assets.readProfile(key)]);
    const all = othersThan(await this.ownPictures(key, photos, VEHICLE_TYPES.has(equipmentType(stored.category))), photos);
    return { data: paginate(all.slice(skip, skip + take).map(({ url, formName, columnName }) => ({ url, formName, columnName })), all.length, page, pageSize) };
  }
}
