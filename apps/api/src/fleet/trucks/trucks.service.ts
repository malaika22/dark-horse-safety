import { randomUUID } from 'crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { NOT_CLIENT } from '../../common/client-record';
import { setAssetHome } from '../common/asset-now';
import { asciiSafe, shortName } from '../common/fleet.util';
import { ensureFleetTables } from '../ensure-fleet-tables';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { actorLabel } from '../../safety/records/safety-input';
import { yardTodayYmd } from '../../common/utils/yard-time.util';
import { currentTrucks, equipmentOn, fleetDetail, inventoryStatus, loadFleetPlaces, loadTruckForms, locationData, slug, truckCards, truckKey } from './trucks.snapshot';
import { linkedRecordPhotos, linkedRecordPhotosFor, type LinkedPhoto } from '../../common/r2-media';
import { clientMovements } from '../common/client-movements';
import { employeeIdsByName, linked } from '../common/record-links';
import { repairLines } from '../common/repair-lines';
import { AssetsService } from '../assets/assets.service';
import { holdsText, listView } from '../common/list-view';
import { recordFormId } from '../../forms/form-records';
import { containsCi, paginate, parsePage } from '../../common/utils/pagination.util';
import { reportOpenCase } from '../unaccounted/unaccounted.service';
import { shownStatuses } from '../../crm/work-orders/job-shown';
import { truckJobs, truckJobWhere } from '../../crm/work-orders/job-trucks';

const fileId = (url: string) => Number(/(\d+)\.\w+$/.exec(url)?.[1] ?? 0);

/** The truck's latest front picture from the client's truck inspections (full front, else a front side). */
export function truckPhoto(photos: LinkedPhoto[]) {
  const sides = ['FULL FRONT', 'DRIVER SIDE FRONT', 'PASSENGER SIDE FRONT'];
  for (const side of sides) {
    const latest = photos
      .filter((photo) => (photo.columnName ?? '').toUpperCase().replace(/\.\d+$/, '') === side)
      .sort((a, b) => fileId(b.url) - fileId(a.url))[0];
    if (latest) return latest.url;
  }
  return null;
}

/**
 * The form asks "Date of last oil change". A few forms give a day after the form itself: that one is passed on as typed,
 * apart from the last change an inspection could know of. Newest form first.
 */
export function lastOilChange(forms: Array<Record<string, string | null | undefined>>) {
  const read = forms.map((form) => ({ on: (form.submission_date ?? '').slice(0, 10), changed: (form.last_oil_change_date ?? '').trim().slice(0, 10) || (form.last_oil_change_raw ?? '').trim() }));
  const isDay = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);
  const later = (form: { on: string; changed: string }) => isDay(form.changed) && isDay(form.on) && form.changed > form.on;
  const known = read.find((form) => form.changed && !later(form));
  const [latest] = read;
  return {
    lastOilChange: known?.changed ?? null,
    /** The inspection that says so, when it is not the latest one. */
    lastOilChangeFrom: known && known !== latest ? known.on : null,
    /** What the latest form says, when that day is after the form. */
    lastOilChangeTyped: latest && later(latest) ? latest.changed : null,
  };
}

@Injectable()
export class TrucksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly assets: AssetsService,
  ) {}

  private async ensureLocations() {
    await ensureFleetTables(this.prisma);
  }

  /** `noFormIn` (YYYY-MM) also says which trucks filed no truck form that month. */
  async overview(noFormIn?: string) {
    await this.ensureLocations();
    const [snap, catalog, forms] = await Promise.all([loadFleetPlaces(this.prisma), this.assets.catalog(), loadTruckForms(this.prisma)]);
    const all = truckCards(snap, catalog, forms, noFormIn);
    const trucks = currentTrucks(all);
    const withStatus = (key: string) => trucks.filter((card) => card.truck.key === key).length;
    const withProblem = (key: string) => trucks.reduce((sum, card) => sum + (card.truck.problems[key] ?? 0), 0);
    const truckOf = new Map(all.map((card) => [card.id, card] as const));
    const photos = await linkedRecordPhotosFor(this.prisma, 'dhs_fleet_seed', all.map((card) => card.name.toUpperCase()));
    return {
      data: {
        cells: [
          { title: 'Trucks', value: String(trucks.length), meta: 'In the fleet' },
          { title: 'Ready', value: String(withStatus('READY')), meta: 'Nothing to look at', filterKey: 'READY' },
          { title: 'Needs review', value: String(withStatus('NEED_REVIEW')), meta: 'Something to look at', filterKey: 'NEED_REVIEW' },
          { title: 'In the shop', value: String(withStatus('IN_SHOP')), meta: 'The truck itself is in repair', filterKey: 'IN_SHOP' },
          { title: 'Calibration overdue', value: String(withProblem('CALIBRATION_EXPIRED')), meta: 'Pieces of equipment', filterKey: 'CALIBRATION_EXPIRED' },
          { title: 'Not confirmed', value: String(withProblem('UNCONFIRMED')), meta: 'Pieces of equipment', filterKey: 'UNCONFIRMED' },
        ],
        cards: snap.cards.map((card) => ({ ...card, truck: truckOf.get(card.id)?.truck ?? null, photoUrl: card.kind === 'TRUCK' ? truckPhoto(photos.get(card.name.toUpperCase()) ?? []) : null })),
        employees: snap.employees.map((employee) => ({
          id: employee.id,
          name:
            employee.displayName?.trim() ||
            shortName(employee.firstName, employee.lastName),
          assignedTruck: employee.assignedTruck,
        })),
      },
    };
  }

  /** The trucks a job can be given: the current ones, each with what somebody should look at first. None is left out for it. */
  async choices() {
    const [snap, catalog] = await Promise.all([loadFleetPlaces(this.prisma), this.assets.catalog()]);
    const items = currentTrucks(truckCards(snap, catalog, [])).map(({ name, driver, truck }) => ({
      name,
      model: snap.vehicleByName.get(name)?.model ?? null,
      driver,
      status: { key: truck.key, label: truck.label, tone: truck.tone },
      problems: truck.problems,
      shortStock: truck.shortStock,
    }));
    return { data: { items } };
  }

  async detail(id: string) {
    const base = await fleetDetail(this.prisma, id, await this.assets.catalog());
    const { name } = base.data.card;
    const nameOf = new Map(base.data.children.map((row) => [row.assetCode, row.name] as const));
    const codes = [...nameOf.keys()];
    const [profile, register, photos, seen, equipmentRepairs, equipmentJobs, jobs, overrides] = await Promise.all([
      this.readProfile(name),
      this.registerSummary(name),
      linkedRecordPhotos(this.prisma, 'dhs_fleet_seed', name.toUpperCase()),
      clientMovements(this.prisma, { truck: name }),
      // Repairs of the truck itself are read with its own record.
      repairLines(this.prisma, { assetCode: { in: codes } }),
      codes.length ? this.prisma.workOrder.count({ where: this.equipmentJobWhere(name, codes) }) : 0,
      // The jobs the truck itself was on: listed by GET /fleet/assets/:code/jobs, with the same rule.
      this.prisma.workOrder.count({ where: truckJobs(name) }),
      // Dispatch rules a manager let past for this truck (dispatch: noteOverride).
      this.prisma.recordEvent.findMany({ where: { recordType: 'TRUCK', recordId: truckKey(name)! }, orderBy: { createdAt: 'desc' }, take: 200, select: { id: true, old: true, new: true, reason: true, userName: true, createdAt: true } }),
    ]);
    // Moves made in the app first, then the moves seen in the client's records.
    const moves = [...profile.movements.map((move) => ({ ...move, source: 'app' as const })), ...seen.map((move) => ({ ...move, source: 'client' as const }))];
    const people = await employeeIdsByName(this.prisma, [register?.submittedBy, register?.inspectedBy, ...moves.map((move) => move.who), ...base.data.children.map((row) => row.lastInspection?.person)]);
    return {
      data: {
        ...base.data,
        children: base.data.children.map((row) => ({ ...row, lastInspection: row.lastInspection && { ...row.lastInspection, by: linked(people, row.lastInspection.person) } })),
        register: register && { ...register, submittedByLink: linked(people, register.submittedBy), inspectedByLink: linked(people, register.inspectedBy) },
        equipmentRepairs: equipmentRepairs.map((repair) => ({ ...repair, assetName: nameOf.get(repair.asset) ?? repair.assetName })),
        counts: { equipmentJobs, jobs },
        photoUrl: truckPhoto(photos),
        documents: profile.documents,
        inventory: profile.inventory,
        audit: profile.audit,
        overrides: overrides.map((event) => {
          const { job, jobId, day } = event.new as { job: string; jobId: string; day: string };
          return { id: event.id, passed: (event.old as { conflict: string }).conflict, job: { id: jobId, code: job }, day, reason: event.reason, who: event.userName, when: event.createdAt.toISOString() };
        }),
        movements: moves.map((move) => ({ ...move, person: linked(people, move.who) })),
      },
    };
  }

  /** Jobs that used equipment kept on the truck and do not name the truck itself: those are listed on their own. */
  private equipmentJobWhere(truck: string, codes: string[], q?: string): Prisma.WorkOrderWhereInput {
    const contains = containsCi(q);
    return {
      archivedAt: null,
      assets: { some: { assetCode: { in: codes } } },
      NOT: truckJobWhere(truck),
      ...(contains ? { OR: [{ code: contains }, { customer: { name: contains } }, { location: { name: contains } }] } : {}),
    };
  }

  /** Newest first, with the pieces of this truck's equipment each job names. */
  async equipmentJobs(id: string, query: { page?: number; pageSize?: number; q?: string }) {
    const { page, pageSize, skip, take } = parsePage(query.page, query.pageSize);
    const name = await this.placeName(id);
    const codes = equipmentOn(await this.assets.catalog(), name).map((row) => row.assetCode);
    if (!codes.length) return { data: paginate([], 0, page, pageSize) };
    const where = this.equipmentJobWhere(name, codes, query.q);
    const [total, jobs] = await Promise.all([
      this.prisma.workOrder.count({ where }),
      this.prisma.workOrder.findMany({
        where,
        orderBy: [{ serviceDate: { sort: 'desc', nulls: 'last' } }, { id: 'asc' }],
        skip,
        take,
        select: {
          id: true, code: true, status: true, serviceDate: true,
          customer: { select: { id: true, name: true } }, location: { select: { id: true, name: true } },
          assets: { where: { assetCode: { in: codes } }, select: { assetCode: true }, orderBy: { assetCode: 'asc' } },
        },
      }),
    ]);
    const shown = await shownStatuses(this.prisma, jobs);
    const items = jobs.map(({ serviceDate, assets, ...job }) => ({ ...job, ...shown.get(job.id), date: serviceDate?.toISOString() ?? null, assets: assets.map((asset) => asset.assetCode) }));
    return { data: paginate(items, total, page, pageSize) };
  }

  /**
   * From the client's supplement (v7.11): the truck register summary (the last truck inventory as the client tallied it)
   * and the latest company vehicle inspection.
   */
  private async registerSummary(truck: string) {
    const [[row], vehicles] = await Promise.all([
      this.prisma.$queryRaw<Array<{ p: Record<string, string> }>>`
        SELECT payload AS p FROM "HandoffRecord"
        WHERE dataset = 'supp_register_truck_summary' AND upper(payload->>'asset_number') = upper(${truck})
        LIMIT 1`,
      this.prisma.$queryRaw<Array<{ p: Record<string, string> }>>`
        SELECT payload AS p FROM "HandoffRecord"
        WHERE dataset = 'supp_vehicle_inspections' AND upper(payload->>'asset_number') = upper(${truck})
        ORDER BY payload->>'submission_date' DESC`,
    ]);
    const vehicle = vehicles[0];
    if (!row && !vehicle) return null;
    // The forms' own records, for the links.
    const lastInventory = (row?.p['Last Inventory'] ?? '').toString().trim().slice(0, 10) || null;
    const forms = await this.prisma.fleetInspection.findMany({
      where: {
        assetCode: { equals: truck, mode: 'insensitive' },
        archivedAt: null,
        OR: [
          ...(vehicle?.p.submission_number ? [{ submissionNumber: vehicle.p.submission_number }] : []),
          ...(lastInventory ? [{ formName: { startsWith: 'TRUCK INVENTORY' }, inspectedAt: { gte: new Date(`${lastInventory}T00:00:00Z`), lt: new Date(`${lastInventory}T23:59:59Z`) } }] : []),
        ],
      },
      select: { id: true, submissionNumber: true, formName: true },
    });
    const value = (key: string) => (row?.p[key] ?? '').toString().trim();
    const count = (key: string) => (value(key) === '' ? null : Number(value(key)) || 0);
    const inspected = (key: string) => (vehicle?.p[key] ?? '').toString().trim() || null;
    return {
      vehicleInspection: inspected('submission_date'),
      vehicleInspectionId: forms.find((form) => form.submissionNumber === vehicle?.p.submission_number)?.id ?? null,
      inspectedBy: inspected('employee_name'),
      vehicleMileage: inspected('current_mileage'),
      ...lastOilChange(vehicles.map(({ p }) => p)),
      registrationCurrent: inspected('inspection_registration_current'),
      maintenanceDone: inspected('scheduled_maintenance_performed'),
      serviceRecalls: inspected('service_recalls'),
      lastInventory,
      lastInventoryId: forms.find((form) => form.formName?.startsWith('TRUCK INVENTORY'))?.id ?? null,
      submittedBy: value('Submitted By') || null,
      mileage: count('Mileage'),
      assetsConfirmed: count('Assets Confirmed on Truck'),
      assetsUnconfirmed: count('Assets Last Seen Here, Unconfirmed'),
      inventoriesThisYear: count('Inventories This Year'),
      assetsIdentified: count('Assets Identified'),
      linesOnLastInventory: count('Lines on Last Inventory'),
      linesWithoutAsset: count('Lines w/o Valid Asset #'),
      extraEquipment: value('Extra Equipment Listed') || null,
      missingEquipment: value('Missing Equipment?') || null,
      outOfService: count('Out of Service / Needs Service'),
      openRepair: value('Open Repair Request?') || null,
    };
  }

  /** The signed-in user as audit rows show people ("R. CRAWFORD"). */
  async actorName(user: AuthUser) {
    const row = await this.prisma.user.findUnique({ where: { id: user.id }, select: { firstName: true, lastName: true } });
    return actorLabel(row?.firstName, row?.lastName, user.email);
  }

  /** Makes the employee the truck's one driver: anyone else on that truck is moved off it in the same transaction. */
  async assign(employeeId: string, truckName: string, actor: string) {
    const name = asciiSafe(truckName.trim().toUpperCase());
    if (!name) throw new BadRequestException('Truck name is required');
    // Only a truck the fleet already knows (client vehicle list or records): a typo must not create a phantom truck.
    const snap = await loadFleetPlaces(this.prisma);
    if (!snap.cards.some((card) => card.kind === 'TRUCK' && card.name === name)) {
      throw new BadRequestException(`${name} is not a truck in the fleet`);
    }
    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId, archivedAt: null },
    });
    if (!employee) throw new NotFoundException('Employee not found');
    const sameTruck = { assignedTruck: { equals: name, mode: 'insensitive' as const }, archivedAt: null };
    const before = await this.prisma.employee.findMany({
      where: { ...sameTruck, id: { not: employee.id } },
      select: { firstName: true, lastName: true },
    });
    await this.prisma.$transaction([
      this.prisma.employee.updateMany({ where: { ...sameTruck, id: { not: employee.id } }, data: { assignedTruck: null } }),
      this.prisma.employee.update({ where: { id: employee.id }, data: { assignedTruck: name } }),
    ]);
    await this.pushAudit(name, {
      field: 'ASSIGNED TECHNICIAN',
      from: before.map((row) => shortName(row.firstName, row.lastName)).join(', ') || 'UNASSIGNED',
      to: shortName(employee.firstName, employee.lastName),
      who: actor,
    });
    return {
      data: {
        id: employee.id,
        truck: name,
        message: asciiSafe(
          `${name} ASSIGNED TO ${shortName(employee.firstName, employee.lastName)}`,
        ),
      },
    };
  }

  async unassign(truckName: string, actor: string) {
    const name = asciiSafe(truckName.trim().toUpperCase());
    const where = { assignedTruck: { equals: name, mode: 'insensitive' as const }, archivedAt: null };
    const before = await this.prisma.employee.findMany({ where, select: { firstName: true, lastName: true } });
    const result = await this.prisma.employee.updateMany({ where, data: { assignedTruck: null } });
    if (result.count) {
      await this.pushAudit(name, {
        field: 'ASSIGNED TECHNICIAN',
        from: before.map((row) => shortName(row.firstName, row.lastName)).join(', '),
        to: 'UNASSIGNED',
        who: actor,
      });
    }
    return {
      data: {
        updated: result.count,
        message: asciiSafe(`${name} UNASSIGNED FROM ${result.count} TECHNICIAN${result.count === 1 ? '' : 'S'}`),
      },
    };
  }

  async listLocations() {
    await this.ensureLocations();
    const rows = await this.prisma.fleetLocation.findMany({
      where: { archivedAt: null },
      orderBy: { name: 'asc' },
    });
    const [snap, catalog] = await Promise.all([loadFleetPlaces(this.prisma), this.assets.catalog()]);
    return {
      data: {
        items: rows.map((row) => {
          const name = asciiSafe(row.name).toUpperCase();
          const card = snap.cards.find((item) => item.name === name);
          return {
            ...locationData(row),
            // The assets its own page lists.
            assets: equipmentOn(catalog, name).length,
            repairs: card?.repairs ?? 0,
            lastAudit: card?.lastAudit ?? null,
            cardStatus: card?.status ?? row.status,
          };
        }),
      },
    };
  }

  async getLocation(id: string) {
    await ensureFleetTables(this.prisma);
    const name = asciiSafe(id.replace(/-/g, ' ').toUpperCase());
    const row = await this.prisma.fleetLocation.findFirst({
      where: {
        archivedAt: null,
        OR: [{ id }, { name: { equals: name, mode: 'insensitive' } }],
      },
    });
    if (!row) throw new NotFoundException('Location not found');
    return { data: locationData(row) };
  }

  async saveLocation(
    dto: {
      name: string;
      type: string;
      address?: string;
      city?: string;
      state?: string;
      latitude?: number;
      longitude?: number;
      responsibleName?: string;
      accessHours?: string;
      maxCapacity?: number;
      bayCount?: number;
      emergencyContact?: string;
      status?: string;
      notes?: string;
    },
    id?: string,
  ) {
    await ensureFleetTables(this.prisma);
    const data = {
      name: asciiSafe(dto.name.trim().toUpperCase()),
      type: asciiSafe(dto.type.trim().toUpperCase()).replace(/\s+/g, '_'),
      address: dto.address ? asciiSafe(dto.address.trim().toUpperCase()) : null,
      city: dto.city ? asciiSafe(dto.city.trim().toUpperCase()) : null,
      state: dto.state ? asciiSafe(dto.state.trim().toUpperCase()) : null,
      latitude: dto.latitude == null ? null : new Prisma.Decimal(dto.latitude.toFixed(6)),
      longitude: dto.longitude == null ? null : new Prisma.Decimal(dto.longitude.toFixed(6)),
      responsibleName: dto.responsibleName
        ? asciiSafe(dto.responsibleName.trim().toUpperCase())
        : null,
      accessHours: dto.accessHours ? asciiSafe(dto.accessHours.trim().toUpperCase()) : null,
      maxCapacity: dto.maxCapacity ?? null,
      bayCount: dto.bayCount ?? null,
      emergencyContact: dto.emergencyContact
        ? asciiSafe(dto.emergencyContact.trim().toUpperCase())
        : null,
      status: dto.status ? asciiSafe(dto.status.trim().toUpperCase()) : 'ACTIVE',
      notes: dto.notes ? asciiSafe(dto.notes.trim()) : null,
    };
    // The edit URL may carry the slug (andrews-hq) instead of the id.
    const current = id ? (await this.getLocation(id)).data : null;
    // Assets, trucks and links know a location by its name.
    const twin = await this.prisma.fleetLocation.findFirst({
      where: { archivedAt: null, name: { equals: data.name, mode: 'insensitive' }, ...(current ? { id: { not: current.id } } : {}) },
      select: { id: true },
    });
    if (twin) throw new ConflictException(`${data.name} already exists`);
    if (!current) return { data: locationData(await this.prisma.fleetLocation.create({ data })) };
    const activeYard = (row: { type: string; status: string }) => row.type === 'YARD' && row.status !== 'INACTIVE';
    if (activeYard(current) && !activeYard(data)) {
      const yards = await this.prisma.fleetLocation.count({
        where: { archivedAt: null, type: 'YARD', status: { not: 'INACTIVE' }, id: { not: current.id } },
      });
      // Trucks take their base location from the one active yard.
      if (!yards) throw new BadRequestException(`${current.name} is the only active yard; add another before deactivating it`);
    }
    const row = await this.prisma.fleetLocation.update({ where: { id: current.id }, data });
    return { data: locationData(row) };
  }

  async addDocument(id: string, name: string, url: string) {
    const place = await this.placeName(id);
    const profile = await this.readProfile(place);
    profile.documents.unshift({
      id: randomUUID(),
      name: asciiSafe(name.trim()),
      url,
      at: new Date().toISOString(),
    });
    await this.writeProfile(place, profile);
    return { data: profile.documents[0] };
  }

  async addInventory(
    id: string,
    item: string,
    qty: number,
    minimum: number | null,
    actor: string,
    extra?: { sku?: string; unit?: string; preferredVendor?: string },
  ) {
    if (!item.trim()) throw new BadRequestException('Item name is required');
    const place = await this.placeName(id);
    const profile = await this.readProfile(place);
    const row: InventoryItem = {
      id: randomUUID(),
      item: asciiSafe(item.trim().toUpperCase()),
      qty: Math.max(0, Math.round(qty)),
      // Left out = no par level set (the client's forms have none).
      minimum: minimum == null ? null : Math.max(0, Math.round(minimum)),
      sku: extra?.sku ? asciiSafe(extra.sku.trim()) : undefined,
      unit: extra?.unit ? asciiSafe(extra.unit.trim()) : undefined,
      preferredVendor: extra?.preferredVendor ? asciiSafe(extra.preferredVendor.trim()) : undefined,
      tracked: true,
      countedAt: yardTodayYmd(),
      countedBy: actor,
      documents: [],
    };
    profile.inventory.unshift(row);
    this.audit(profile, { field: `${row.item} ADDED`, from: '-', to: `QTY ${row.qty}`, who: actor });
    await this.writeProfile(place, profile);
    return { data: row };
  }

  async updateInventory(
    id: string,
    itemId: string,
    patch: {
      qty?: number;
      minimum?: number | null;
      sku?: string;
      unit?: string;
      preferredVendor?: string;
      tracked?: boolean;
    },
    actor: string,
  ) {
    const place = await this.placeName(id);
    const profile = await this.readProfile(place);
    const row = profile.inventory.find((item) => item.id === itemId);
    if (!row) throw new NotFoundException('Inventory item not found');
    const was = { qty: row.qty, minimum: row.minimum ?? null, tracked: row.tracked !== false };
    if (patch.qty != null) {
      keepFormCount(row);
      row.qty = Math.max(0, Math.round(patch.qty));
      // A count typed in the app is a new check of this line.
      row.countedAt = yardTodayYmd();
      row.countedBy = actor;
      row.countNote = undefined;
    }
    if (patch.minimum !== undefined) row.minimum = patch.minimum == null ? null : Math.max(0, Math.round(patch.minimum));
    if (patch.sku !== undefined) row.sku = patch.sku ? asciiSafe(patch.sku.trim()) : undefined;
    if (patch.unit !== undefined) row.unit = patch.unit ? asciiSafe(patch.unit.trim()) : undefined;
    if (patch.preferredVendor !== undefined) {
      row.preferredVendor = patch.preferredVendor ? asciiSafe(patch.preferredVendor.trim()) : undefined;
    }
    if (patch.tracked != null) row.tracked = patch.tracked;
    const show = (value: number | null) => (value == null ? 'NOT SET' : String(value));
    if (row.qty !== was.qty) this.audit(profile, { field: `${row.item} COUNT`, from: String(was.qty), to: String(row.qty), who: actor });
    if ((row.minimum ?? null) !== was.minimum) {
      this.audit(profile, { field: `${row.item} MINIMUM`, from: show(was.minimum), to: show(row.minimum ?? null), who: actor });
    }
    if ((row.tracked !== false) !== was.tracked) {
      this.audit(profile, { field: `${row.item} TRACKING`, from: was.tracked ? 'TRACKED' : 'NOT TRACKED', to: was.tracked ? 'NOT TRACKED' : 'TRACKED', who: actor });
    }
    await this.writeProfile(place, profile);
    return { data: row };
  }

  async moveInventory(id: string, itemId: string, to: string, qty: number, actor: string) {
    const from = await this.placeName(id);
    const amount = Math.max(1, Math.round(qty || 1));
    if (!to.trim()) throw new BadRequestException('Destination is required');
    // Only to a truck or location the fleet knows: a typo must not start a new stock list.
    const destination = await this.placeByName(to);
    if (destination === from) throw new BadRequestException('Pick a different truck or location');
    const source = await this.readProfile(from);
    const row = source.inventory.find((item) => item.id === itemId);
    if (!row) throw new NotFoundException('Inventory item not found');
    if (row.qty < amount) throw new BadRequestException('Not enough quantity to move');
    keepFormCount(row);
    row.qty -= amount;
    this.audit(source, { field: `${row.item} MOVED OUT`, from: String(row.qty + amount), to: `${row.qty} (${amount} TO ${destination})`, who: actor });
    await this.writeProfile(from, source);
    const target = await this.readProfile(destination);
    const match = target.inventory.find((item) => item.item === row.item);
    if (match) {
      keepFormCount(match);
      match.qty += amount;
    } else {
      target.inventory.unshift({
        ...row,
        id: randomUUID(),
        qty: amount,
        countedAt: yardTodayYmd(),
        countedBy: actor,
        countNote: undefined,
        formCount: undefined,
      });
    }
    this.audit(target, { field: `${row.item} MOVED IN`, from: from, to: `+${amount}`, who: actor });
    await this.writeProfile(destination, target);
    return { data: { from, to: destination, item: row.item, qty: amount } };
  }

  async addInventoryDocument(
    id: string,
    itemId: string,
    doc: { type?: string; name: string; url?: string },
  ) {
    const place = await this.placeName(id);
    const profile = await this.readProfile(place);
    const row = profile.inventory.find((item) => item.id === itemId);
    if (!row) throw new NotFoundException('Inventory item not found');
    row.documents = row.documents ?? [];
    row.documents.unshift({
      id: randomUUID(),
      type: asciiSafe((doc.type || 'DOCUMENT').trim()),
      name: asciiSafe(doc.name.trim()),
      url: doc.url,
    });
    await this.writeProfile(place, profile);
    return { data: row };
  }

  async issueInventory(id: string, itemId: string, qty: number, actor: string) {
    const place = await this.placeName(id);
    const profile = await this.readProfile(place);
    const row = profile.inventory.find((item) => item.id === itemId);
    if (!row) throw new NotFoundException('Inventory item not found');
    const was = row.qty;
    const amount = Math.max(1, Math.round(qty || 1));
    if (was < amount) throw new BadRequestException(`Only ${was} ${row.item} left to issue`);
    keepFormCount(row);
    row.qty = was - amount;
    this.audit(profile, { field: `${row.item} ISSUED`, from: String(was), to: String(row.qty), who: actor });
    await this.writeProfile(place, profile);
    return { data: row };
  }

  async moveAsset(id: string, assetCode: string, to: string, why: string, who: string) {
    const from = await this.placeName(id);
    if (!to.trim() || !assetCode.trim()) throw new BadRequestException('Asset and destination are required');
    // Only to a place, and of an asset, the fleet knows: a typo made up a new one.
    const destination = await this.placeByName(to);
    if (destination === from) throw new BadRequestException('Pick a different truck or location');
    const code = this.assets.resolveCode(assetCode, await this.assets.catalog());
    // The asset itself says where it is; a client's record keeps the truck written on it.
    await Promise.all([
      setAssetHome(this.prisma, code, destination),
      this.prisma.fleetCalibration.updateMany({
        where: { ...NOT_CLIENT.CALIBRATION, assetCode: code, archivedAt: null, parentTruck: { equals: from, mode: 'insensitive' } },
        data: { parentTruck: destination },
      }),
      this.prisma.fleetInspection.updateMany({
        where: { ...NOT_CLIENT.INSPECTION, assetCode: code, archivedAt: null, parentTruck: { equals: from, mode: 'insensitive' } },
        data: { parentTruck: destination },
      }),
      this.prisma.fleetRepairRequest.updateMany({
        where: { ...NOT_CLIENT.REPAIR, assetCode: code, archivedAt: null, parentTruck: { equals: from, mode: 'insensitive' } },
        data: { parentTruck: destination },
      }),
    ]);
    const profile = await this.readProfile(from);
    profile.movements.unshift({
      id: randomUUID(),
      asset: code,
      from,
      to: destination,
      who: asciiSafe(who),
      when: new Date().toISOString(),
      why: asciiSafe(why.trim() || 'MOVED'),
    });
    await this.writeProfile(from, profile);
    return { data: { message: asciiSafe(`${code} MOVED TO ${destination}`) } };
  }

  async markMissing(id: string, assetCode: string, assetLabel: string, value: number | null, holder: string | null, actor: string) {
    const from = await this.placeName(id);
    const code = asciiSafe(assetCode.trim().toUpperCase());
    if (!code) throw new BadRequestException('Asset is required');
    const existing = await this.prisma.unaccountedAsset.findFirst({
      where: { assetCode: code, archivedAt: null, status: { not: 'RECOVERED' } },
    });
    // A second click must not log a second loss; a case the register only calls unconfirmed becomes a reported one.
    if (existing) {
      await reportOpenCase(this.prisma, existing, { by: ` FROM ${from} BY ${actor}`, truck: from, holder: holder && asciiSafe(holder), value: value != null && value > 0 ? value : null });
    } else await this.prisma.unaccountedAsset.create({
      data: {
        assetLabel: asciiSafe((assetLabel || code).trim().toUpperCase()),
        assetCode: code,
        // No value given = unknown (not $0).
        replacementValue: value != null && value > 0 ? new Prisma.Decimal(value) : null,
        lastTruck: from,
        lastHolder: holder ? asciiSafe(holder) : null,
        markedMissingAt: new Date(),
        locateDays: 14,
        status: 'LOCATING',
        history: [{ at: new Date().toISOString(), entry: `REPORTED MISSING FROM ${from} BY ${asciiSafe(actor)}` }],
      },
    });
    const profile = await this.readProfile(from);
    profile.movements.unshift({
      id: randomUUID(),
      asset: code,
      from,
      to: 'UNACCOUNTED',
      who: asciiSafe(actor),
      when: new Date().toISOString(),
      why: 'MARKED MISSING',
    });
    await this.writeProfile(from, profile);
    return { data: { message: asciiSafe(`${code} REPORTED MISSING FROM ${from}`) } };
  }

  /**
   * The place's name from its card id (slug). Trucks with an inventory form but not on the vehicle list (DHS-1002 ...)
   * have no card; their stock stays editable through their profile.
   */
  private async placeName(id: string) {
    const snap = await loadFleetPlaces(this.prisma);
    const key = slug(id);
    const card = snap.cards.find((row) => row.id === key);
    if (card) return card.name;
    const profiles = await this.profileNames();
    const name = profiles.find((row) => slug(row) === key);
    if (!name) throw new NotFoundException('Truck or location not found');
    return name;
  }

  /** A typed truck or location name, as the fleet spells it; refused when the fleet has no such place. */
  private async placeByName(value: string) {
    const name = asciiSafe(value.trim().toUpperCase());
    const snap = await loadFleetPlaces(this.prisma);
    const hit = snap.cards.find((card) => card.name === name) ?? (await this.profileNames()).find((row) => row === name);
    const found = typeof hit === 'string' ? hit : hit?.name;
    if (!found) throw new BadRequestException(`${name} is not a truck or location in the fleet`);
    return found;
  }

  private async profileNames() {
    const rows = await this.prisma.$queryRaw<Array<{ name: string }>>`SELECT name FROM "FleetTruckProfile"`.catch(
      () => [] as Array<{ name: string }>,
    );
    return rows.map((row) => asciiSafe(row.name.toUpperCase()));
  }

  private audit(
    profile: TruckProfile,
    entry: { field: string; from: string; to: string; who: string },
  ) {
    profile.audit.unshift({
      id: randomUUID(),
      field: asciiSafe(entry.field),
      from: asciiSafe(entry.from),
      to: asciiSafe(entry.to),
      who: asciiSafe(entry.who),
      when: new Date().toISOString(),
    });
  }

  private async pushAudit(
    name: string,
    entry: { field: string; from: string; to: string; who: string },
  ) {
    const profile = await this.readProfile(name);
    this.audit(profile, entry);
    await this.writeProfile(name, profile);
  }

  /** Every line of every truck, with who counted it and the filed form it was counted on. */
  async stockLines() {
    await this.ensureLocations();
    const snap = await loadFleetPlaces(this.prisma);
    const [rows, forms] = await Promise.all([
      this.prisma.$queryRaw<Array<{ name: string; inventory: unknown }>>`SELECT name, inventory FROM "FleetTruckProfile"`,
      // The loader takes a line's count from its truck's form of that day, so the truck and the day find the form again.
      this.prisma.$queryRaw<Array<{ key: string; number: string; person: string | null }>>`
        SELECT DISTINCT ON (key) key, number, person FROM (
          SELECT COALESCE(NULLIF(payload->>'truck_asset_number', ''), 'DHS-' || substring(payload->>'truck_raw' from '(\\d{4})')) || '|' || left(payload->>'submission_date', 10) AS key,
                 payload->>'submission_number' AS number, NULLIF(trim(payload->>'employee_name'), '') AS person, payload->>'submission_date' AS at
          FROM "HandoffRecord" WHERE dataset = 'supp_truck_consumables') form
        WHERE key IS NOT NULL
        ORDER BY key, at DESC, number DESC`,
    ]);
    const formOf = new Map(forms.map((form) => [form.key, form]));
    const lines: Array<{
      id: string;
      placeId: string;
      place: string;
      kind: string;
      item: string;
      sku: string;
      unit: string;
      qty: number;
      minimum: number | null;
      status: string;
      statusTone: string;
      vendor: string;
      docs: number;
      countedAt: string | null;
      countNote: string | null;
      tracked: boolean;
      countedBy: string | null;
      formNumber: string | null;
      /** The filed form's page. */
      formHref: string | null;
      /** What the form said, once the app holds another number. */
      formCount: InventoryItem['formCount'] | null;
    }> = [];
    const places = snap.cards.map((card) => ({ id: card.id, name: card.name, kind: card.kind }));
    for (const row of rows) {
      const card = snap.cards.find(
        (entry) => entry.name.toUpperCase() === String(row.name).toUpperCase(),
      );
      const kind =
        card?.kind ??
        (/YARD|BAY|SHOP|STORAGE|HQ|LOCATION/i.test(row.name) ? 'LOCATION' : 'TRUCK');
      const placeId = card?.id ?? slug(asciiSafe(row.name.toUpperCase()));
      const items = asList<InventoryItem>(row.inventory);
      if (!card && items.length) places.push({ id: placeId, name: row.name, kind });
      for (const item of items) {
        const qty = Number(item.qty) || 0;
        const minimum = item.minimum == null ? null : Number(item.minimum) || 0;
        const status = inventoryStatus(qty, minimum);
        const formDay = item.formCount ? item.formCount.countedAt : item.countedBy ? null : item.countedAt;
        const form = formDay ? formOf.get(`${row.name}|${formDay}`) : undefined;
        lines.push({
          id: item.id,
          placeId,
          place: row.name,
          kind,
          item: item.item,
          sku: item.sku ?? '',
          unit: item.unit ?? '',
          qty,
          minimum,
          status,
          statusTone: status === 'OUT' || status === 'CRITICAL' ? 'danger' : status === 'LOW' ? 'warning' : 'success',
          vendor: item.preferredVendor ?? '',
          docs: item.documents?.length ?? 0,
          // The day this line was last counted (client form or app count), not the profile's last write.
          countedAt: item.countedAt ?? null,
          countNote: item.countNote ?? null,
          tracked: item.tracked !== false,
          countedBy: item.countedBy ?? form?.person ?? null,
          formNumber: form?.number ?? null,
          formHref: form ? `/forms/${encodeURIComponent(recordFormId('asset', form.number))}` : null,
          formCount: item.formCount ?? null,
        });
      }
    }
    lines.sort((a, b) => a.item.localeCompare(b.item) || a.place.localeCompare(b.place) || a.id.localeCompare(b.id));
    return { lines, places };
  }

  async listInventory() {
    const { lines, places } = await this.stockLines();
    return { data: { items: lines.filter((line) => line.tracked), places } };
  }

  /** One page of Truck stock, with the number behind every filter. */
  async stock({ page = 1, pageSize = 25, ...view }: StockView & { page?: number; pageSize?: number }) {
    const { lines, places } = await this.stockLines();
    const { rows, choices } = stockView(lines, view);
    const shown = rows.slice((page - 1) * pageSize, page * pageSize);
    const people = await employeeIdsByName(this.prisma, shown.map((line) => line.countedBy));
    return {
      data: {
        ...paginate(shown.map((line) => ({ ...line, person: linked(people, line.countedBy) })), rows.length, page, pageSize),
        choices,
        places,
      },
    };
  }

  private async readProfile(name: string): Promise<TruckProfile> {
    const empty = (): TruckProfile => ({
      documents: [],
      inventory: [],
      audit: [],
      movements: [],
    });
    try {
      const rows = await this.prisma.$queryRawUnsafe<
        Array<{ documents: unknown; inventory: unknown; audit: unknown; movements: unknown }>
      >(`SELECT documents, inventory, audit, movements FROM "FleetTruckProfile" WHERE name = $1 LIMIT 1`, name);
      const row = rows[0];
      if (!row) return empty();
      return {
        documents: asList(row.documents),
        inventory: asList(row.inventory),
        audit: asList(row.audit),
        movements: asList(row.movements),
      };
    } catch {
      return empty();
    }
  }

  private async writeProfile(name: string, profile: TruckProfile) {
    await this.prisma.$executeRawUnsafe(
      `INSERT INTO "FleetTruckProfile" (id, name, documents, inventory, audit, movements, "updatedAt")
       VALUES ($1, $2, $3::jsonb, $4::jsonb, $5::jsonb, $6::jsonb, NOW() AT TIME ZONE 'UTC')
       ON CONFLICT (name) DO UPDATE SET
         documents = EXCLUDED.documents,
         inventory = EXCLUDED.inventory,
         audit = EXCLUDED.audit,
         movements = EXCLUDED.movements,
         "updatedAt" = NOW() AT TIME ZONE 'UTC'`,
      randomUUID(),
      name,
      JSON.stringify(profile.documents),
      JSON.stringify(profile.inventory),
      JSON.stringify(profile.audit),
      JSON.stringify(profile.movements),
    );
  }
}

type TruckProfile = {
  documents: Array<{ id: string; name: string; url: string; at: string }>;
  inventory: InventoryItem[];
  audit: Array<{ id: string; field: string; from: string; to: string; who: string; when: string }>;
  movements: Array<{ id: string; asset: string; from: string; to: string; who: string; when: string; why: string }>;
};

type InventoryItem = {
  id: string;
  item: string;
  qty: number;
  /** null / missing = no par level set. */
  minimum?: number | null;
  /** "YYYY-MM-DD": the day this line was last counted (the client's form date, or an app count). */
  countedAt?: string;
  /** The client's free-text "how many" answer when it isn't a plain number ("1/2 a roll"). */
  countNote?: string;
  sku?: string;
  unit?: string;
  preferredVendor?: string;
  tracked?: boolean;
  documents?: Array<{ id: string; type: string; name: string; url?: string }>;
  /** Who counted it in the app. The client's forms name their own person. */
  countedBy?: string;
  /** What the technician's form said, kept once the app changes the number. */
  formCount?: { qty: number; note?: string; countedAt?: string };
};

/** The form's own answer stays beside a number changed in the app. */
function keepFormCount(row: InventoryItem) {
  if (!row.countedBy) row.formCount ??= { qty: row.qty, note: row.countNote, countedAt: row.countedAt };
}

/** The lines that fit the Truck stock filters, and the number behind every filter value. */
export function stockView(lines: StockLine[], view: StockView) {
  const { rows, choices } = listView(
    lines.filter((line) => holdsText(view.q, [line.item, line.place, line.countNote, line.countedBy, line.formNumber])),
    { ...view, show: view.show || 'TRACKED' },
    {
      truck: (line) => [line.place],
      item: (line) => [line.item],
      // The figures on top, one at a time. LOW only where somebody set a minimum.
      show: (line) =>
        line.tracked
          ? ['TRACKED', line.qty > 0 ? 'ON' : 'OFF', ...(line.minimum != null && line.qty < line.minimum ? ['LOW'] : [])]
          : ['UNTRACKED'],
      year: (line) => [line.countedAt?.slice(0, 4) || 'NONE'],
    },
  );
  // Lines are sorted by item, then truck.
  if (view.sort === 'truck') rows.sort((a, b) => a.place.localeCompare(b.place, 'en', { numeric: true }));
  if (view.sort === 'checked') rows.sort((a, b) => (a.countedAt ?? '').localeCompare(b.countedAt ?? ''));
  return { rows, choices };
}

export type StockView = { q?: string; truck?: string; item?: string; show?: string; year?: string; sort?: string };
type StockLine = Awaited<ReturnType<TrucksService['stockLines']>>['lines'][number];

function asList<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}
