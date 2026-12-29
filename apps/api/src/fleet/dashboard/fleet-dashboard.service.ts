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
import { yardTodayYmd, yardYmd } from '../../common/utils/yard-time.util';
import { AssetsService } from '../assets/assets.service';
import { CalibrationService } from '../calibration/calibration.service';
import { CalStatus, calStatusOf, calStatusWhere } from '../calibration/calibration-status';
import { coStatusWhere } from '../customer-owned/customer-owned-status';
import { CustomerOwnedService } from '../customer-owned/customer-owned.service';
import { InspectionsService } from '../inspections/inspections.service';
import { RepairRequestsService } from '../repair-requests/repair-requests.service';
import { TrucksService } from '../trucks/trucks.service';
import { loadFleetPlaces } from '../trucks/trucks.snapshot';
import { effectiveStatus, isUnconfirmed, locateDaysLeft } from '../unaccounted/unaccounted.service';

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

/** The client's truck inventory and truck inspection forms: the monthly truck audit. */
const TRUCK_AUDIT_TYPES = ['TRUCK INVENTORY', 'TRUCK INVENTORY REPORT', 'TRUCK INSPECTION'];

/** "First Last" (or "LAST, FIRST") as "F. LAST". */
function holderName(name: string) {
  const [last, first] = name.includes(',') ? name.split(',') : [name.split(' ').slice(1).join(' '), name.split(' ')[0]];
  return shortName(first, last);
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

  async overview() {

    const [
      openRepairs,
      closedRepairs,
      calibGroups,
      needsReviewInspCount,
      customerOwnedTotal,
      customerNeedsReview,
      failedInsp,
      dueSoonCalib,
      openRepairCount,
      places,
      assetCatalog,
      inventory,
    ] = await Promise.all([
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
      // Latest calibration per asset, status worked out from Texas today (same rule as the Calibration screen).
      this.prisma.fleetCalibration.findMany({
        where: { archivedAt: null, supersededAt: null },
        select: { status: true, result: true, nextDueAt: true },
      }),
      this.prisma.fleetInspection.count({
        where: { archivedAt: null, status: { in: ['NEEDS_REVIEW', 'EXPIRED'] } },
      }),
      this.prisma.customerOwnedEquipment.count({ where: { archivedAt: null } }),
      this.prisma.customerOwnedEquipment.count({
        where: { AND: [{ archivedAt: null }, coStatusWhere('NEEDS_REVIEW')] },
      }),
      this.prisma.fleetInspection.findMany({
        where: { archivedAt: null, result: 'FAILED' },
        orderBy: { updatedAt: 'desc' },
        take: 30,
      }),
      this.prisma.fleetCalibration.findMany({
        where: {
          archivedAt: null,
          supersededAt: null,
          OR: [calStatusWhere('DUE_SOON'), calStatusWhere('OVERDUE')],
        },
        orderBy: { nextDueAt: 'asc' },
        take: 5,
      }),
      this.prisma.fleetRepairRequest.count({
        where: { archivedAt: null, status: { in: ['OPEN', 'IN_REPAIR', 'AWAITING_PARTS'] } },
      }),
      loadFleetPlaces(this.prisma),
      this.assets.catalog(),
      this.trucksService.listInventory(),
    ]);
    const calibCount = (status: CalStatus) =>
      calibGroups.filter((row) => calStatusOf(row) === status).length;

    const oosCalibCount = calibCount('OUT_OF_SERVICE');
    const assetsReady = calibCount('CURRENT');
    const calibTotal = calibGroups.length;
    const assetsNeedReview = needsReviewInspCount + customerNeedsReview;
    // Same sources as the Trucks, Assets and Inventory pages, so the numbers agree.
    const truckCards = places.cards.filter((card) => card.kind === 'TRUCK');
    const trucksReady = truckCards.filter((card) => card.status === 'READY').length;
    const assetsReadyCount = assetCatalog.filter((row) => row.status === 'READY').length;
    // Counted the way the Assets screen's Needs Review cell counts.
    const assetsNeedReviewCount = assetCatalog.filter((row) => row.status === 'NEEDS_REVIEW').length;
    const calibrationDueCount = assetCatalog.filter((row) => ['EXPIRED', 'FAILED', 'DUE SOON'].includes(row.calibration)).length;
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
        value: String(assetsNeedReviewCount),
        meta: 'ASSETS',
        icon: 'time',
      },
      {
        title: 'Assets Ready',
        value: String(assetsReadyCount),
        meta: 'NO EXCEPTION',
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
        // Assets whose latest calibration has expired, as on Asset Readiness.
        value: String(assetCatalog.filter((row) => row.exceptions.includes('CALIBRATION_EXPIRED')).length),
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
        // Assets whose latest inspection failed (not every failed form in history), as on Asset Readiness.
        value: String(assetCatalog.filter((row) => row.exceptions.includes('FAILED_INSPECTION')).length),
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

    const repairInfo = await this.repairs.infoFor(openRepairs.slice(0, 5));
    const openRepairItems = openRepairs.slice(0, 5).map((r) => ({
      id: r.id,
      code: r.code,
      assetLabel: r.assetLabel,
      truck: r.parentTruck ?? '—',
      ageLabel: ageLabel(r.reportedAt),
      priority: r.priority,
      priorityLabel: repairInfo.get(r.id)?.priorityUnset ? '—' : r.priority.replace(/_/g, ' '),
      priorityTone: repairInfo.get(r.id)?.priorityUnset
        ? 'info'
        : r.priority === 'URGENT' || r.priority === 'HIGH'
          ? 'error'
          : r.priority === 'MEDIUM'
            ? 'warning'
            : 'info',
    }));

    const calibExpiring = dueSoonCalib.slice(0, 5).map((c) => {
      const days = daysUntil(c.nextDueAt);
      const expired = days != null && days < 0;
      return {
        id: c.id,
        assetLabel: c.assetLabel ?? c.model,
        assetCode: c.assetCode,
        status: expired ? 'OVERDUE' : 'DUE_SOON',
        statusLabel: expired
          ? 'EXPIRED'
          : days != null
            ? `DUE ${days}D`
            : (buildDueLabel(c.nextDueAt) ?? 'DUE SOON'),
        statusTone: expired ? 'error' : 'warning',
      };
    });

    const failedInspectionItems = failedInsp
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

    // Same readiness the Trucks page shows (trucks.snapshot), lowest first.
    const truckReadiness = truckCards
      .filter((card) => card.readiness != null)
      .sort((a, b) => a.readiness! - b.readiness!)
      .slice(0, 6)
      .map((card) => {
        const pct = card.readiness!;
        return {
          truck: card.name,
          driver: card.driver ?? '—',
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
          r.assignedName ? `MOVED BY ${r.assignedName.toUpperCase()}` : `REPAIR ${r.code}`,
        ),
        when: ageLabel(r.updatedAt),
      });
    }
    for (const c of closedRepairs.slice(0, 2)) {
      movement.push({
        id: `mv-c-${c.id}`,
        text: asciiSafe(`${c.assetLabel} → ${c.parentTruck ? `TRUCK ${c.parentTruck}` : '—'}`),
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

    const lowInventory = inventory.data.items
      .filter((row) => row.status !== 'STOCKED')
      .slice(0, 4)
      .map((row) => ({
        id: row.id,
        name: asciiSafe(row.item.toUpperCase()),
        location: row.place,
        // No minimum in the client data: only show one someone set.
        stockLabel: asciiSafe(`${row.qty} LEFT${row.minimum != null ? ` - MIN ${row.minimum}` : ''}`),
        tone: row.status === 'CRITICAL' || row.status === 'OUT' ? 'error' : 'warning',
      }));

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
        calibrationDueCount,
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
    const now = new Date();
    // Yard (Texas) month, so the last evening of a month doesn't count as the next one.
    const thisMonth = yardTodayYmd(now).slice(0, 7);

    const [catalog, crew, calibrations, unaccounted, truckAudits, places] = await Promise.all([
      this.assets.catalog(),
      this.prisma.employee.findMany({
        where: { archivedAt: null, status: 'ACTIVE', assignedTruck: { not: null } },
        select: { firstName: true, lastName: true, assignedTruck: true },
      }),
      this.prisma.fleetCalibration.findMany({
        where: { archivedAt: null, supersededAt: null },
        select: { assetCode: true, nextDueAt: true, status: true, result: true },
      }),
      this.prisma.unaccountedAsset.findMany({
        where: { archivedAt: null, status: { not: 'RECOVERED' } },
        orderBy: [{ replacementValue: { sort: 'desc', nulls: 'last' } }, { markedMissingAt: 'desc' }, { id: 'asc' }],
      }),
      // Truck audits: the client's truck inventory and truck inspection forms (latest per truck).
      this.prisma.fleetInspection.groupBy({
        by: ['parentTruck'],
        where: { archivedAt: null, parentTruck: { not: null }, type: { in: TRUCK_AUDIT_TYPES } },
        _max: { inspectedAt: true },
      }),
      loadFleetPlaces(this.prisma),
    ]);

    const key = (t: string | null | undefined) => (t ?? '').trim().toUpperCase();

    // Trucks: the Trucks page's truck list, so counts here match it.
    const truckCards = places.cards.filter((card) => card.kind === 'TRUCK');
    type Truck = {
      id: string;
      status: string;
      name: string;
      assignedTo: string | null;
      total: number;
      ready: number;
      missing: number;
      unconfirmed: number;
      inShop: boolean;
      value: number;
      lastAudit: Date | null;
    };
    const trucks = new Map<string, Truck>(
      truckCards.map((card) => [
        key(card.name),
        { id: card.id, status: card.status, name: key(card.name), assignedTo: null, total: 0, ready: 0, missing: 0, unconfirmed: 0, inShop: false, value: 0, lastAudit: null },
      ]),
    );
    for (const e of crew) {
      const t = trucks.get(key(e.assignedTruck));
      if (t) t.assignedTo ??= shortName(e.firstName, e.lastName);
    }
    for (const a of catalog) {
      const t = trucks.get(key(a.parentTruck));
      if (!t) continue;
      t.total += 1;
      if (a.status === 'READY') t.ready += 1;
      if (a.exceptions.includes('MISSING')) t.missing += 1;
      if (a.exceptions.includes('UNCONFIRMED')) t.unconfirmed += 1;
      // Not placed is not in the shop.
      if (a.exceptions.includes('OPEN_REPAIR') && ['OUT_OF_SERVICE', 'FAILED_INSPECTION', 'CALIBRATION_FAILED'].some((key) => a.exceptions.includes(key))) t.inShop = true;
      t.value += a.replacementValue ?? 0;
    }
    for (const i of truckAudits) {
      const t = trucks.get(key(i.parentTruck));
      const at = i._max.inspectedAt;
      if (t && at && (!t.lastAudit || at > t.lastAudit)) t.lastAudit = at;
    }
    const audited = (t: Truck) => Boolean(t.lastAudit && yardYmd(t.lastAudit).slice(0, 7) === thisMonth);
    const truckRows = [...trucks.values()].map((t) => {
      // Same READY / NEED REVIEW as the Trucks page; in shop and missing come first.
      const status = t.inShop
        ? { label: 'IN SHOP', tone: 'error' }
        : t.missing > 0
          ? { label: `${t.missing} MISSING`, tone: 'error' }
          : t.unconfirmed > 0
          ? { label: `${t.unconfirmed} NOT CONFIRMED`, tone: 'warning' }
          : t.status === 'READY'
            ? { label: 'READY', tone: 'success' }
            : { label: t.status.replace(/_/g, ' '), tone: 'warning' };
      return {
        id: t.id,
        truck: t.name,
        assignedTo: t.assignedTo,
        manifest: t.total ? `${t.ready} OF ${t.total}` : '—',
        manifestTone: t.total && t.ready === t.total ? 'success' : t.total ? 'error' : 'neutral',
        lastAudit: t.lastAudit ? fmtShortDate(t.lastAudit) : '—',
        auditStale: !audited(t),
        value: t.value,
        status: status.label,
        statusTone: status.tone,
      };
    });
    const rank = (r: (typeof truckRows)[number]) =>
      r.statusTone === 'error' ? 0 : r.statusTone === 'warning' ? 1 : 2;
    truckRows.sort((a, b) => rank(a) - rank(b) || a.truck.localeCompare(b.truck));
    // Same truck cards and READY rule as the Trucks page.
    const roadReady = truckCards.filter((card) => card.status === 'READY').length;
    const inShop = truckRows.filter((r) => r.status === 'IN SHOP').length;
    const auditedCount = [...trucks.values()].filter(audited).length;

    // Equipment by category (ready of total).
    const cats = new Map<string, { total: number; ready: number }>();
    for (const a of catalog) {
      const name = a.equipmentType || 'TYPE NOT SET';
      const c = cats.get(name) ?? { total: 0, ready: 0 };
      c.total += 1;
      if (a.status === 'READY') c.ready += 1;
      cats.set(name, c);
    }
    const categories = [...cats.entries()]
      .map(([name, c]) => ({ name, ready: c.ready, total: c.total }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 6);

    // Calibration expiry clock, in yard days. Calibrated = a known due date not passed; no due date = no interval set.
    const live = calibrations
      .filter((c) => c.status !== 'OUT_OF_SERVICE' && c.result !== 'FAILED')
      .map((c) => ({ ...c, days: daysUntil(c.nextDueAt, now) }));
    const overdue = live.filter((c) => c.days != null && c.days < 0).sort((a, b) => a.days! - b.days!);
    const inWindow = (from: number, to: number) => live.filter((c) => c.days != null && c.days >= from && c.days <= to).length;
    const due7 = inWindow(0, 7);
    const due30 = inWindow(8, 30);
    const due14 = inWindow(0, 14);
    const calibrated = live.filter((c) => c.days != null && c.days >= 0).length;
    const noInterval = live.filter((c) => c.days == null).length;
    const firstOverdue = overdue[0];

    const reported = unaccounted.filter((u) => !isUnconfirmed(u));
    // Values the client never gave stay out of the sum; null when no item has one.
    const valued = reported.filter((u) => u.replacementValue != null);
    const missingValue = valued.length ? valued.reduce((s, u) => s + Number(u.replacementValue), 0) : null;
    // Same read-time rule as the Unaccounted screen: overdue once the locate window has passed (yard days).
    const unaccountedOverdue = reported.filter(
      (u) => effectiveStatus(u.status, locateDaysLeft(u.markedMissingAt, u.locateDays)) === 'OVERDUE',
    ).length;
    const placed = (a: { exceptions: string[] }) => !a.exceptions.includes('MISSING') && !a.exceptions.includes('UNCONFIRMED');
    const accounted = catalog.filter(placed).length;
    const accountedValue = catalog.reduce(
      (s, a) => s + (!placed(a) ? 0 : (a.replacementValue ?? 0)),
      0,
    );

    return {
      data: {
        syncedAt: now.toISOString(),
        health: {
          trucksReady: roadReady,
          trucksTotal: truckCards.length,
          trucksInShop: inShop,
          accountedPct: catalog.length ? Math.round((accounted / catalog.length) * 100) : 0,
          accountedValue,
          // Trucks that carry equipment.
          accountedTrucks: [...trucks.values()].filter((t) => t.total > 0).length,
          calibrated,
          calNoInterval: noInterval,
          calibrationsTotal: calibrations.length,
          calOverdue: overdue.length,
          calDue14: due14,
          unaccountedValue: missingValue,
          // Reported missing by somebody; the others are only not confirmed by the client's register.
          unaccountedCount: reported.length,
          unconfirmedCount: unaccounted.length - reported.length,
          unaccountedOverdue,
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
            ? `${asciiSafe(firstOverdue.assetCode)} due ${fmtShortDate(firstOverdue.nextDueAt)} · overdue ${-firstOverdue.days!}d`
            : null,
          due7,
          due30,
          current: live.filter((c) => c.days != null && c.days > 30).length,
          noInterval,
        },
        audit: { audited: auditedCount, total: trucks.size },
        // Reported missing first.
        unaccounted: [...reported, ...unaccounted.filter(isUnconfirmed)].slice(0, 4).map((u) => ({
          id: u.id,
          assetCode: asciiSafe(u.assetCode),
          label: `${asciiSafe(u.assetLabel)} · ${asciiSafe(u.assetCode)}`,
          meta: [
            u.lastTruck,
            u.lastHolder ? holderName(u.lastHolder) : null,
            isUnconfirmed(u) ? `NOT CONFIRMED · LAST SEEN ${fmtShortDate(u.markedMissingAt)}` : effectiveStatus(u.status, locateDaysLeft(u.markedMissingAt, u.locateDays)).replace(/_/g, ' '),
          ]
            .filter(Boolean)
            .join(' · '),
          value: u.replacementValue == null ? null : Number(u.replacementValue),
          unconfirmed: isUnconfirmed(u),
        })),
      },
    };
  }
}
