import { randomUUID } from 'crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { asciiSafe, shortName } from '../common/fleet.util';
import { ensureFleetTables } from '../ensure-fleet-tables';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { actorLabel } from '../../safety/records/safety-input';
import { yardTodayYmd } from '../../common/utils/yard-time.util';
import { fleetDetail, inventoryStatus, loadFleetPlaces, locationData, slug } from './trucks.snapshot';
import { linkedRecordPhotos, type LinkedPhoto } from '../../common/r2-media';
import { clientMovements } from '../common/client-movements';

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

@Injectable()
export class TrucksService {
  constructor(private readonly prisma: PrismaService) {}

  private async ensureLocations() {
    await ensureFleetTables(this.prisma);
    return;
    const count = await this.prisma.fleetLocation.count();
    if (count > 0) return;
    await this.prisma.fleetLocation.createMany({
      data: [
        {
          name: 'MAIN YARD',
          type: 'YARD',
          address: '2201 W INDUSTRIAL AVE',
          city: 'MIDLAND',
          state: 'TX',
          latitude: new Prisma.Decimal('31.997300'),
          longitude: new Prisma.Decimal('-102.077900'),
          accessHours: '24-HOUR YARD',
          maxCapacity: 20,
          status: 'ACTIVE',
          notes: 'MAX 20 ASSETS',
        },
        {
          name: 'REPAIR BAY',
          type: 'REPAIR_BAY',
          address: '2201 W INDUSTRIAL AVE',
          city: 'MIDLAND',
          state: 'TX',
          latitude: new Prisma.Decimal('31.997300'),
          longitude: new Prisma.Decimal('-102.077900'),
          accessHours: 'SHOP HOURS',
          maxCapacity: 8,
          bayCount: 2,
          status: 'ACTIVE',
          notes: '2 BAYS',
        },
      ],
    });
  }

  async overview() {
    await this.ensureLocations();
    const snap = await loadFleetPlaces(this.prisma);
    const trucks = snap.cards.filter((card) => card.kind === 'TRUCK');
    const locations = snap.cards.filter((card) => card.kind === 'LOCATION');
    const needsReview = trucks.filter((card) => card.status === 'NEED_REVIEW').length;
    const ready = trucks.filter((card) => card.status === 'READY').length;
    const expiredCalib = trucks.reduce((sum, card) => sum + card.calibExpired, 0);
    // In the shop = an open repair request here, or one the client's truck register marks open.
    const registerOpen = await this.prisma.$queryRaw<Array<{ truck: string }>>`
      SELECT DISTINCT upper(payload->>'asset_number') AS truck FROM "HandoffRecord"
      WHERE dataset = 'supp_register_truck_summary' AND upper(trim(payload->>'Open Repair Request?')) = 'YES'`;
    const inShop = trucks.filter((card) => card.repairs > 0 || registerOpen.some((r) => r.truck === card.name.toUpperCase())).length;
    return {
      data: {
        cells: [
          { title: 'Total Trucks', value: String(trucks.length), meta: 'IN FLEET' },
          { title: 'Ready', value: String(ready), meta: 'NO OPEN ISSUES', filterKey: 'READY' },
          {
            title: 'Needs Review',
            value: String(needsReview),
            meta: 'LOWEST READINESS',
            filterKey: 'NEEDS_REVIEW',
          },
          {
            title: 'On the Road',
            value: String(trucks.length - inShop),
            meta: `${inShop} IN THE SHOP`,
          },
          {
            title: 'Open Repairs',
            value: String(snap.repairs.length),
            meta: 'ACROSS FLEET',
            filterKey: 'REPAIRS',
          },
          {
            title: 'Expired Calib',
            value: String(expiredCalib),
            meta: 'ASSETS',
            filterKey: 'CALIB',
          },
        ],
        cards: snap.cards,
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

  async detail(id: string) {
    const base = await fleetDetail(this.prisma, id);
    const profile = await this.readProfile(base.data.card.name);
    const [register, photos, seen] = await Promise.all([
      this.registerSummary(base.data.card.name),
      linkedRecordPhotos(this.prisma, 'dhs_fleet_seed', base.data.card.name.toUpperCase()),
      clientMovements(this.prisma, { truck: base.data.card.name }),
    ]);
    return {
      data: {
        ...base.data,
        register,
        photoUrl: truckPhoto(photos),
        documents: profile.documents,
        inventory: profile.inventory,
        audit: profile.audit,
        // Moves made in the app first, then the moves seen in the client's records.
        movements: [...profile.movements, ...seen],
      },
    };
  }

  /**
   * From the client's supplement (v7.11): the truck register summary (the last truck inventory as the client tallied it)
   * and the latest company vehicle inspection.
   */
  private async registerSummary(truck: string) {
    const [[row], [vehicle]] = await Promise.all([
      this.prisma.$queryRaw<Array<{ p: Record<string, string> }>>`
        SELECT payload AS p FROM "HandoffRecord"
        WHERE dataset = 'supp_register_truck_summary' AND upper(payload->>'asset_number') = upper(${truck})
        LIMIT 1`,
      this.prisma.$queryRaw<Array<{ p: Record<string, string> }>>`
        SELECT payload AS p FROM "HandoffRecord"
        WHERE dataset = 'supp_vehicle_inspections' AND upper(payload->>'asset_number') = upper(${truck})
        ORDER BY payload->>'submission_date' DESC LIMIT 1`,
    ]);
    if (!row && !vehicle) return null;
    const value = (key: string) => (row?.p[key] ?? '').toString().trim();
    const count = (key: string) => (value(key) === '' ? null : Number(value(key)) || 0);
    const inspected = (key: string) => (vehicle?.p[key] ?? '').toString().trim() || null;
    return {
      vehicleInspection: inspected('submission_date'),
      vehicleMileage: inspected('current_mileage'),
      lastOilChange: inspected('last_oil_change_date') ?? inspected('last_oil_change_raw'),
      registrationCurrent: inspected('inspection_registration_current'),
      maintenanceDone: inspected('scheduled_maintenance_performed'),
      serviceRecalls: inspected('service_recalls'),
      lastInventory: value('Last Inventory').slice(0, 10) || null,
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
    const snap = await loadFleetPlaces(this.prisma);
    return {
      data: {
        items: rows.map((row) => {
          const card = snap.cards.find(
            (item) => item.name === asciiSafe(row.name).toUpperCase(),
          );
          return {
            ...locationData(row),
            assets: card?.assets ?? 0,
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
    if (!id) return { data: locationData(await this.prisma.fleetLocation.create({ data })) };
    // The edit URL may carry the slug (andrews-hq) instead of the id.
    const current = (await this.getLocation(id)).data;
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
      purchaseQty?: number;
    },
    actor: string,
  ) {
    const place = await this.placeName(id);
    const profile = await this.readProfile(place);
    const row = profile.inventory.find((item) => item.id === itemId);
    if (!row) throw new NotFoundException('Inventory item not found');
    const was = { qty: row.qty, minimum: row.minimum ?? null, tracked: row.tracked !== false };
    if (patch.qty != null) {
      row.qty = Math.max(0, Math.round(patch.qty));
      // A count typed in the app is a new check of this line.
      row.countedAt = yardTodayYmd();
      row.countNote = undefined;
    }
    if (patch.minimum !== undefined) row.minimum = patch.minimum == null ? null : Math.max(0, Math.round(patch.minimum));
    if (patch.sku !== undefined) row.sku = patch.sku ? asciiSafe(patch.sku.trim()) : undefined;
    if (patch.unit !== undefined) row.unit = patch.unit ? asciiSafe(patch.unit.trim()) : undefined;
    if (patch.preferredVendor !== undefined) {
      row.preferredVendor = patch.preferredVendor ? asciiSafe(patch.preferredVendor.trim()) : undefined;
    }
    if (patch.tracked != null) row.tracked = patch.tracked;
    if (patch.purchaseQty != null) {
      const needed = Math.max(1, Math.round(patch.purchaseQty));
      row.purchaseRequest = {
        qty: needed,
        vendor: row.preferredVendor ?? '',
        sku: row.sku ?? row.item,
        at: new Date().toISOString(),
      };
    }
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
    row.qty -= amount;
    this.audit(source, { field: `${row.item} MOVED OUT`, from: String(row.qty + amount), to: `${row.qty} (${amount} TO ${destination})`, who: actor });
    await this.writeProfile(from, source);
    const target = await this.readProfile(destination);
    const match = target.inventory.find((item) => item.item === row.item);
    if (match) match.qty += amount;
    else {
      target.inventory.unshift({
        ...row,
        id: randomUUID(),
        qty: amount,
        countedAt: yardTodayYmd(),
        countNote: undefined,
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
    row.qty = Math.max(0, row.qty - Math.max(1, Math.round(qty || 1)));
    this.audit(profile, { field: `${row.item} ISSUED`, from: String(was), to: String(row.qty), who: actor });
    await this.writeProfile(place, profile);
    return { data: row };
  }

  async moveAsset(id: string, assetCode: string, to: string, why: string, who: string) {
    const from = await this.placeName(id);
    const destination = asciiSafe(to.trim().toUpperCase());
    const code = asciiSafe(assetCode.trim().toUpperCase());
    if (!destination || !code) throw new BadRequestException('Asset and destination are required');
    await Promise.all([
      this.prisma.fleetCalibration.updateMany({
        where: { assetCode: code, archivedAt: null, parentTruck: { equals: from, mode: 'insensitive' } },
        data: { parentTruck: destination },
      }),
      this.prisma.fleetInspection.updateMany({
        where: { assetCode: code, archivedAt: null, parentTruck: { equals: from, mode: 'insensitive' } },
        data: { parentTruck: destination },
      }),
      this.prisma.fleetRepairRequest.updateMany({
        where: { assetCode: code, archivedAt: null, parentTruck: { equals: from, mode: 'insensitive' } },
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
    // A second click must not log a second loss.
    if (existing) throw new ConflictException(`${code} is already on the unaccounted list`);
    await this.prisma.unaccountedAsset.create({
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
    const card = snap.cards.find((row) => row.id === id);
    if (card) return card.name;
    const profiles = await this.profileNames();
    const name = profiles.find((row) => slug(row) === id);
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

  async listInventory() {
    await this.ensureLocations();
    const snap = await loadFleetPlaces(this.prisma);
    let rows: Array<{ name: string; inventory: unknown }> = [];
    try {
      rows = await this.prisma.$queryRawUnsafe(`SELECT name, inventory FROM "FleetTruckProfile"`);
    } catch {
      rows = [];
    }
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
      const items = asList<InventoryItem>(row.inventory).filter((item) => item.tracked !== false);
      if (!card && items.length) places.push({ id: placeId, name: row.name, kind });
      for (const item of items) {
        const qty = Number(item.qty) || 0;
        const minimum = item.minimum == null ? null : Number(item.minimum) || 0;
        const status = inventoryStatus(qty, minimum);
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
        });
      }
    }
    lines.sort((a, b) => a.item.localeCompare(b.item) || a.place.localeCompare(b.place) || a.id.localeCompare(b.id));
    return {
      data: {
        items: lines,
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
  purchaseRequest?: { qty: number; vendor: string; sku: string; at: string } | null;
};

function asList<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}
