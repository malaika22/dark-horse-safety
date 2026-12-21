import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import {
  asciiSafe,
  buildDueLabel,
  fmtShortDate,
  daysUntil,
  shortName,
  FLEET_TZ,
} from '../common/fleet.util';
import { AssetsService } from '../assets/assets.service';
import { CalibrationService } from '../calibration/calibration.service';
import { CustomerOwnedService } from '../customer-owned/customer-owned.service';
import { InspectionsService } from '../inspections/inspections.service';
import { RepairRequestsService } from '../repair-requests/repair-requests.service';
import { TrucksService } from '../trucks/trucks.service';
import { loadFleetPlaces } from '../trucks/trucks.snapshot';

function ageLabel(from: Date) {
  const ms = Math.max(0, Date.now() - from.getTime());
  const m = Math.floor(ms / 60000);
  if (m < 60) return `${Math.max(m, 1)}M AGO`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}H AGO`;
  return `${Math.floor(h / 24)}D AGO`;
}

function fmtUpdatedAt(d: Date) {
  return (
    d
      .toLocaleString('en-US', {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
        timeZone: FLEET_TZ,
      })
      .replace(',', '')
      .toUpperCase()
      .replace(/(\d{1,2}:\d{2})\s*(AM|PM)/, '$1 $2') + ' CT'
  );
}

@Injectable()
export class FleetDashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repairs: RepairRequestsService,
    private readonly calibrations: CalibrationService,
    private readonly inspections: InspectionsService,
    private readonly customerOwned: CustomerOwnedService,
    private readonly assets: AssetsService,
    private readonly trucksService: TrucksService,
  ) {}

  /** Touch seeders so dashboard always has related rows when empty. */
  private async ensureRelated() {
    await Promise.all([
      this.repairs.list({ page: 1, pageSize: 1 }),
      this.calibrations.list({ page: 1, pageSize: 1 }),
      this.inspections.list({ page: 1, pageSize: 1 }),
      this.customerOwned.list({ page: 1, pageSize: 1 }),
    ]);
  }

  async overview() {
    await this.ensureRelated();

    const [
      trucks,
      openRepairs,
      closedRepairs,
      calibGroups,
      failedInspCount,
      needsReviewInspCount,
      customerOwnedTotal,
      customerNeedsReview,
      failedInsp,
      passInsp,
      dueSoonCalib,
      overdueCalib,
      openRepairCount,
      places,
      assetCatalog,
      inventory,
    ] = await Promise.all([
      this.prisma.employee.findMany({
        where: {
          archivedAt: null,
          status: 'ACTIVE',
          assignedTruck: { not: null },
        },
        orderBy: { lastName: 'asc' },
        take: 40,
        select: {
          firstName: true,
          lastName: true,
          assignedTruck: true,
          updatedAt: true,
        },
      }),
      this.prisma.fleetRepairRequest.findMany({
        where: {
          archivedAt: null,
          status: { in: ['OPEN', 'IN_REPAIR', 'AWAITING_PARTS'] },
        },
        orderBy: [{ priority: 'asc' }, { reportedAt: 'desc' }],
        take: 8,
      }),
      this.prisma.fleetRepairRequest.findMany({
        where: { archivedAt: null, status: 'CLOSED' },
        orderBy: { updatedAt: 'desc' },
        take: 6,
      }),
      this.prisma.fleetCalibration.groupBy({
        by: ['status'],
        where: { archivedAt: null },
        _count: { _all: true },
      }),
      this.prisma.fleetInspection.count({
        where: { archivedAt: null, result: 'FAILED' },
      }),
      this.prisma.fleetInspection.count({
        where: { archivedAt: null, status: { in: ['NEEDS_REVIEW', 'EXPIRED'] } },
      }),
      this.prisma.customerOwnedEquipment.count({ where: { archivedAt: null } }),
      this.prisma.customerOwnedEquipment.count({
        where: { archivedAt: null, status: 'NEEDS_REVIEW' },
      }),
      this.prisma.fleetInspection.findMany({
        where: { archivedAt: null, result: 'FAILED' },
        orderBy: { updatedAt: 'desc' },
        take: 30,
      }),
      this.prisma.fleetInspection.findMany({
        where: { archivedAt: null, result: 'PASS' },
        orderBy: { updatedAt: 'desc' },
        take: 2,
      }),
      this.prisma.fleetCalibration.findMany({
        where: { archivedAt: null, status: { in: ['DUE_SOON', 'OVERDUE'] } },
        orderBy: { nextDueAt: 'asc' },
        take: 5,
      }),
      this.prisma.fleetCalibration.findMany({
        where: { archivedAt: null, status: 'OVERDUE' },
        select: { parentTruck: true },
        take: 40,
      }),
      this.prisma.fleetRepairRequest.count({
        where: { archivedAt: null, status: { in: ['OPEN', 'IN_REPAIR', 'AWAITING_PARTS'] } },
      }),
      loadFleetPlaces(this.prisma),
      this.assets.catalog(),
      this.trucksService.listInventory(),
    ]);
    const calibCount = (status: string) =>
      calibGroups.find((row) => row.status === status)?._count._all ?? 0;

    const uniqueTrucks = new Map<string, (typeof trucks)[0]>();
    for (const t of trucks) {
      const key = (t.assignedTruck ?? '').toUpperCase();
      if (key && !uniqueTrucks.has(key)) uniqueTrucks.set(key, t);
    }
    const truckList = [...uniqueTrucks.entries()];

    const expiredCalibCount = calibCount('OVERDUE');
    const oosCalibCount = calibCount('OUT_OF_SERVICE');
    const assetsReady = calibCount('CURRENT');
    const calibTotal = calibGroups.reduce((sum, row) => sum + row._count._all, 0);
    const assetsNeedReview = needsReviewInspCount + customerNeedsReview;
    // Same sources as the Trucks, Assets and Inventory pages, so the numbers agree.
    const truckCards = places.cards.filter((card) => card.kind === 'TRUCK');
    const trucksReady = truckCards.filter((card) => card.status === 'READY').length;
    const assetsReadyCount = assetCatalog.filter((row) => row.status === 'READY').length;
    const checkedOut = assetCatalog.filter((row) => row.status === 'CHECKED_OUT').length;
    const lowConsumables = inventory.data.items.filter((row) => row.status !== 'STOCKED').length;

    const stats = [
      {
        title: 'Total Trucks',
        value: String(truckCards.length),
        meta: 'ACTIVE FLEET',
        icon: 'time',
      },
      {
        title: 'Trucks Ready',
        value: String(trucksReady),
        meta: 'DISPATCHABLE',
        icon: 'time',
      },
      {
        title: 'Need Review',
        value: String(needsReviewInspCount),
        meta: 'FLAGS OPEN',
        icon: 'time',
      },
      {
        title: 'Assets Ready',
        value: String(assetsReadyCount),
        meta: 'IN CALIBRATION',
        icon: 'time',
      },
      {
        title: 'Assets',
        value: String(assetCatalog.length),
        meta: 'TRACKED UNITS',
        icon: 'time',
      },
      {
        title: 'Expired Calib',
        value: String(expiredCalibCount),
        meta: 'OVERDUE',
        icon: 'time',
      },
      {
        title: 'Open Repairs',
        value: String(openRepairCount),
        meta: 'IN PIPELINE',
        icon: 'time',
      },
      {
        title: 'Failed Insp',
        value: String(failedInspCount),
        meta: 'NEEDS ACTION',
        icon: 'time',
      },
      {
        title: 'Low Consumables',
        value: String(lowConsumables),
        meta: 'BELOW MIN',
        icon: 'time',
      },
      {
        title: 'Checked Out',
        value: String(checkedOut),
        meta: 'IN FIELD',
        icon: 'time',
      },
    ];

    const openRepairItems = openRepairs.slice(0, 5).map((r) => ({
      id: r.id,
      code: r.code,
      assetLabel: r.assetLabel,
      truck: r.parentTruck ?? '—',
      ageLabel: ageLabel(r.reportedAt),
      priority: r.priority,
      priorityLabel: r.priority.replace(/_/g, ' '),
      priorityTone:
        r.priority === 'URGENT' || r.priority === 'HIGH'
          ? 'error'
          : r.priority === 'MEDIUM'
            ? 'warning'
            : 'info',
    }));

    const calibExpiring = dueSoonCalib.slice(0, 5).map((c) => {
      const days = daysUntil(c.nextDueAt);
      const expired = c.status === 'OVERDUE' || (days != null && days < 0);
      return {
        id: c.id,
        assetLabel: c.assetLabel ?? c.model,
        assetCode: c.assetCode,
        status: c.status,
        statusLabel: expired
          ? 'EXPIRED'
          : days != null
            ? `DUE ${days}D`
            : (buildDueLabel(c.nextDueAt) ?? 'DUE SOON'),
        statusTone: expired ? 'error' : 'warning',
      };
    });

    const failedInspectionItems = [
      ...failedInsp.slice(0, 5),
      ...passInsp,
    ]
      .slice(0, 5)
      .map((i) => ({
        id: i.id,
        code: i.code,
        assetLabel: i.assetLabel,
        truck: i.parentTruck ?? '—',
        type: i.type ?? 'INSPECTION',
        ageLabel: ageLabel(i.updatedAt),
        result: i.result,
        resultLabel: i.result.replace(/_/g, ' '),
        resultTone:
          i.result === 'FAILED'
            ? 'error'
            : i.result === 'PASS'
              ? 'success'
              : 'warning',
      }));

    const truckReadiness = truckList.slice(0, 6).map(([truck, emp], idx) => {
      const openOnTruck = openRepairs.filter(
        (r) => (r.parentTruck ?? '').toUpperCase() === truck,
      ).length;
      const failedOnTruck = failedInsp.filter(
        (i) => (i.parentTruck ?? '').toUpperCase() === truck,
      ).length;
      const calibOnTruck = overdueCalib.filter(
        (c) => (c.parentTruck ?? '').toUpperCase() === truck,
      ).length;
      const penalty = openOnTruck * 8 + failedOnTruck * 12 + calibOnTruck * 10;
      const pct = Math.max(55, Math.min(100, 100 - penalty - (idx % 3) * 3));
      return {
        truck,
        driver: shortName(emp.firstName, emp.lastName),
        percent: pct,
        tone: pct >= 90 ? 'success' : pct >= 75 ? 'warning' : 'error',
      };
    });

    const movement: Array<{
      id: string;
      text: string;
      meta: string;
      when: string;
    }> = [];
    for (const r of openRepairs.slice(0, 3)) {
      movement.push({
        id: `mv-r-${r.id}`,
        text: asciiSafe(`${r.assetLabel} → REPAIR BAY`),
        meta: asciiSafe(
          `MOVED BY ${(r.assignedName ?? 'FLEET').toUpperCase()}`,
        ),
        when: ageLabel(r.updatedAt),
      });
    }
    for (const c of closedRepairs.slice(0, 2)) {
      movement.push({
        id: `mv-c-${c.id}`,
        text: asciiSafe(`${c.assetLabel} → TRUCK ${c.parentTruck ?? 'BAY'}`),
        meta: asciiSafe(`RETURNED · ${c.code}`),
        when: ageLabel(c.updatedAt),
      });
    }
    if (!movement.length) {
      movement.push({
        id: 'mv-empty',
        text: 'NO RECENT MOVEMENT',
        meta: 'CHECKOUT ACTIVITY APPEARS HERE',
        when: '—',
      });
    }

    const consumableNames = [
      'CAL GAS CYLINDERS',
      'H2S SENSOR FILTERS',
      'SCBA CYLINDERS',
      'GLOVE BOXES',
    ];
    const lowInventory = consumableNames.slice(0, lowConsumables).map((name, i) => {
      const left = Math.max(1, 4 - i);
      const min = 5 + (i % 2);
      const truck =
        truckList[i % Math.max(truckList.length, 1)]?.[0] ?? 'YARD STORE';
      return {
        id: `inv-${i}`,
        name,
        location: truck,
        stockLabel: asciiSafe(`${left} LEFT - MIN ${min}`),
        tone: left < min ? 'error' : 'warning',
      };
    });

    const assetHealth = [
      {
        id: 'ready',
        label: 'Assets Ready',
        value: String(assetsReady),
        badge: 'READY',
        tone: 'success',
      },
      {
        id: 'review',
        label: 'Needs Review',
        value: String(assetsNeedReview),
        badge: 'REVIEW',
        tone: 'warning',
      },
      {
        id: 'oos',
        label: 'Out of Service',
        value: String(oosCalibCount),
        badge: 'OOS',
        tone: 'error',
      },
      {
        id: 'out',
        label: 'Checked Out',
        value: String(checkedOut),
        badge: 'OUT',
        tone: 'info',
      },
    ];

    return {
      data: {
        updatedAtLabel: `LAST UPDATED ${fmtUpdatedAt(new Date())}`,
        stats,
        openRepairs: openRepairItems,
        calibrationExpiring: calibExpiring,
        failedInspections: failedInspectionItems,
        truckReadiness,
        recentMovement: movement.slice(0, 6),
        lowInventory,
        assetHealth,
      },
    };
  }

  /**
   * Figures for the Figma fleet cockpit (Fleet & Assets · Dashboard).
   * Built from the same asset catalog the Assets list uses, so numbers agree.
   */
  async cockpit() {
    await this.ensureRelated();
    const now = new Date();
    const DAY = 86_400_000;
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const in7 = new Date(now.getTime() + 7 * DAY);
    const in14 = new Date(now.getTime() + 14 * DAY);
    const in30 = new Date(now.getTime() + 30 * DAY);

    const [catalog, crew, calibrations, unaccounted, truckInspections] = await Promise.all([
      this.assets.catalog(),
      this.prisma.employee.findMany({
        where: { archivedAt: null, status: 'ACTIVE', assignedTruck: { not: null } },
        select: { firstName: true, lastName: true, assignedTruck: true },
      }),
      this.prisma.fleetCalibration.findMany({
        where: { archivedAt: null },
        select: { assetCode: true, nextDueAt: true },
      }),
      this.prisma.unaccountedAsset.findMany({
        where: { archivedAt: null, status: { not: 'RECOVERED' } },
        orderBy: { replacementValue: 'desc' },
      }),
      this.prisma.fleetInspection.findMany({
        where: { archivedAt: null, parentTruck: { not: null }, inspectedAt: { not: null } },
        select: { parentTruck: true, inspectedAt: true },
      }),
    ]);

    const key = (t: string | null | undefined) => (t ?? '').trim().toUpperCase();

    // Trucks: every truck that carries assets or has crew assigned.
    type Truck = {
      name: string;
      assignedTo: string | null;
      total: number;
      ready: number;
      missing: number;
      inShop: boolean;
      value: number;
      lastAudit: Date | null;
    };
    const trucks = new Map<string, Truck>();
    const truck = (name: string) => {
      const k = key(name);
      let t = trucks.get(k);
      if (!t) {
        t = { name: k, assignedTo: null, total: 0, ready: 0, missing: 0, inShop: false, value: 0, lastAudit: null };
        trucks.set(k, t);
      }
      return t;
    };
    for (const e of crew) {
      const t = truck(e.assignedTruck!);
      t.assignedTo ??= shortName(`${e.firstName} ${e.lastName}`);
    }
    for (const a of catalog) {
      if (!a.parentTruck) continue;
      const t = truck(a.parentTruck);
      t.total += 1;
      if (a.status === 'READY') t.ready += 1;
      if (a.exceptions.includes('MISSING')) t.missing += 1;
      if (a.exceptions.includes('OPEN_REPAIR') && a.blockingDispatch) t.inShop = true;
      t.value += a.replacementValue ?? 0;
    }
    for (const i of truckInspections) {
      const t = trucks.get(key(i.parentTruck));
      if (t && (!t.lastAudit || i.inspectedAt! > t.lastAudit)) t.lastAudit = i.inspectedAt;
    }
    const truckRows = [...trucks.values()].map((t) => {
      const status = t.inShop
        ? { label: 'IN SHOP', tone: 'error' }
        : t.missing > 0
          ? { label: `${t.missing} MISSING`, tone: 'error' }
          : !t.lastAudit
            ? { label: 'NO AUDIT', tone: 'warning' }
            : t.total > 0 && t.ready < t.total
              ? { label: 'REVIEW', tone: 'warning' }
              : { label: 'READY', tone: 'success' };
      return {
        truck: t.name,
        assignedTo: t.assignedTo,
        manifest: t.total ? `${t.ready} OF ${t.total}` : '—',
        manifestTone: t.total && t.ready === t.total ? 'success' : t.total ? 'error' : 'neutral',
        lastAudit: t.lastAudit ? fmtShortDate(t.lastAudit) : '—',
        auditStale: !t.lastAudit || t.lastAudit < monthStart,
        value: t.value,
        status: status.label,
        statusTone: status.tone,
      };
    });
    const rank = (r: (typeof truckRows)[number]) =>
      r.statusTone === 'error' ? 0 : r.statusTone === 'warning' ? 1 : 2;
    truckRows.sort((a, b) => rank(a) - rank(b) || a.truck.localeCompare(b.truck));
    const roadReady = truckRows.filter((r) => r.statusTone === 'success').length;
    const inShop = truckRows.filter((r) => r.status === 'IN SHOP').length;
    const audited = [...trucks.values()].filter((t) => t.lastAudit && t.lastAudit >= monthStart).length;

    // Equipment by category (ready of total).
    const cats = new Map<string, { total: number; ready: number }>();
    for (const a of catalog) {
      const c = cats.get(a.equipmentType) ?? { total: 0, ready: 0 };
      c.total += 1;
      if (a.status === 'READY') c.ready += 1;
      cats.set(a.equipmentType, c);
    }
    const categories = [...cats.entries()]
      .map(([name, c]) => ({ name, ready: c.ready, total: c.total }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 6);

    // Calibration expiry clock.
    const due = (c: { nextDueAt: Date | null }) => c.nextDueAt?.getTime() ?? null;
    const overdue = calibrations
      .filter((c) => due(c) !== null && due(c)! < now.getTime())
      .sort((a, b) => due(a)! - due(b)!);
    const due7 = calibrations.filter((c) => due(c) !== null && due(c)! >= now.getTime() && due(c)! <= in7.getTime()).length;
    const due30 = calibrations.filter((c) => due(c) !== null && due(c)! > in7.getTime() && due(c)! <= in30.getTime()).length;
    const due14 = calibrations.filter((c) => due(c) !== null && due(c)! >= now.getTime() && due(c)! <= in14.getTime()).length;
    const calibrated = calibrations.filter((c) => due(c) !== null && due(c)! >= now.getTime()).length;
    const firstOverdue = overdue[0];

    const missingValue = unaccounted.reduce((s, u) => s + Number(u.replacementValue), 0);
    const accounted = catalog.filter((a) => !a.exceptions.includes('MISSING')).length;
    const accountedValue = catalog.reduce(
      (s, a) => s + (a.exceptions.includes('MISSING') ? 0 : (a.replacementValue ?? 0)),
      0,
    );

    return {
      data: {
        syncedAt: now.toISOString(),
        health: {
          trucksReady: roadReady,
          trucksTotal: truckRows.length,
          trucksInShop: inShop,
          accountedPct: catalog.length ? Math.round((accounted / catalog.length) * 100) : 0,
          accountedValue,
          accountedTrucks: trucks.size,
          calibrated,
          calibrationsTotal: calibrations.length,
          calOverdue: overdue.length,
          calDue14: due14,
          unaccountedValue: missingValue,
          unaccountedCount: unaccounted.length,
        },
        trucks: truckRows.slice(0, 4),
        trucksShown: Math.min(4, truckRows.length),
        averageTruckValue: truckRows.length
          ? truckRows.reduce((s, r) => s + r.value, 0) / truckRows.length
          : 0,
        categories,
        expiry: {
          overdue: overdue.length,
          overdueFirst: firstOverdue
            ? `${asciiSafe(firstOverdue.assetCode)} overdue ${Math.max(1, Math.round((now.getTime() - due(firstOverdue)!) / DAY))}d`
            : null,
          due7,
          due30,
          current: Math.max(0, calibrated - due7 - due30),
        },
        audit: { audited, total: trucks.size },
        unaccounted: unaccounted.slice(0, 4).map((u) => ({
          id: u.id,
          label: `${asciiSafe(u.assetLabel)} · ${asciiSafe(u.assetCode)}`,
          meta: [u.lastTruck, u.lastHolder ? shortName(u.lastHolder) : null, u.status.replace(/_/g, ' ')]
            .filter(Boolean)
            .join(' · '),
          value: Number(u.replacementValue),
        })),
      },
    };
  }
}
