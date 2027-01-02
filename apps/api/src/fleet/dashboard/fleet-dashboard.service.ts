import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { yardDaySql } from '../../crm/common/job-billing';
import { PrismaService } from '../../prisma/prisma.service';
import { assetKey, assetsNow } from '../common/asset-now';
import { asciiSafe, buildDueLabel, daysUntil, FLEET_TZ } from '../common/fleet.util';
import { addDays, addMonths } from '../../common/utils/period.util';
import { yardYmd } from '../../common/utils/yard-time.util';
import { AssetsService } from '../assets/assets.service';
import { latestCalibrations } from '../calibration/calibration-now';
import { CalStatus, calStatusOf } from '../calibration/calibration-status';
import { coStatusWhere, latestChecks } from '../customer-owned/customer-owned-status';
import { inspectionListWhere, inspectionOrder, InspectionsService } from '../inspections/inspections.service';
import { NOT_CLOSED, RepairRequestsService } from '../repair-requests/repair-requests.service';
import { TrucksService } from '../trucks/trucks.service';
import { currentTrucks, equipmentOn, loadFleetPlaces, loadTruckForms, truckCards, truckStatus } from '../trucks/trucks.snapshot';
import { isUnconfirmed } from '../unaccounted/unaccounted.service';
import { byType, calibrationClock, inspectionMonths, SHORT, unusable, type InspectionMonth } from './fleet-summary';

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
    private readonly inspections: InspectionsService,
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
      latestCalibrations(this.prisma),
      this.inspections.openCount(),
      latestChecks(this.prisma).then((where) => this.prisma.customerOwnedEquipment.count({ where })),
      latestChecks(this.prisma).then((where) => this.prisma.customerOwnedEquipment.count({ where: { AND: [where, coStatusWhere('NEEDS_REVIEW')] } })),
      this.prisma.fleetInspection.findMany({
        where: { archivedAt: null, result: 'FAILED' },
        orderBy: { updatedAt: 'desc' },
        take: 30,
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

    const dueSoonCalib = calibGroups
      .filter((row) => ['DUE_SOON', 'OVERDUE'].includes(calStatusOf(row)))
      .sort((a, b) => a.nextDueAt!.getTime() - b.nextDueAt!.getTime());
    // Where each of these assets is today, as its own page says.
    const now = await assetsNow(this.prisma, [...failedInsp.slice(0, 5), ...openRepairs.slice(0, 5), ...dueSoonCalib.slice(0, 5)].map((row) => row.assetCode));

    const oosCalibCount = calibCount('OUT_OF_SERVICE');
    const assetsReady = calibCount('CURRENT');
    const calibTotal = calibGroups.length;
    const assetsNeedReview = needsReviewInspCount + customerNeedsReview;
    // Same sources as the Trucks, Assets and Inventory pages, so the numbers agree.
    const trucks = currentTrucks(places.cards);
    const trucksReady = trucks.filter((card) => truckStatus(card, equipmentOn(assetCatalog, card.name)).key === 'READY').length;
    const assetsReadyCount = assetCatalog.filter((row) => row.status === 'READY').length;
    // Counted the way the Assets screen's Needs Review cell counts.
    const assetsNeedReviewCount = assetCatalog.filter((row) => row.status === 'NEEDS_REVIEW').length;
    const calibrationDueCount = assetCatalog.filter((row) => ['EXPIRED', 'FAILED', 'DUE SOON'].includes(row.calibration)).length;
    const checkedOut = assetCatalog.filter((row) => row.status === 'CHECKED_OUT').length;
    const lowConsumables = inventory.data.items.filter((row) => row.status !== 'STOCKED').length;

    const stats = [
      {
        title: 'Total Trucks',
        value: String(trucks.length),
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

    const repairInfo = await this.repairs.infoFor([...openRepairs.slice(0, 5), ...closedRepairs.slice(0, 2)]);
    const openRepairItems = openRepairs.slice(0, 5).map((r) => ({
      id: r.id,
      code: r.code,
      assetLabel: r.assetLabel,
      truck: now.get(r.assetCode)?.truck ?? r.parentTruck ?? '—',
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
        assetLabel: now.get(c.assetCode)?.name ?? c.assetLabel ?? c.model,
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
        truck: now.get(i.assetCode)?.truck ?? i.parentTruck ?? '—',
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
    const truckReadiness = trucks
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
      const back = repairInfo.get(c.id)?.returnedTo ?? c.parentTruck;
      movement.push({
        id: `mv-c-${c.id}`,
        text: asciiSafe(`${c.assetLabel} → ${back ? `TRUCK ${back}` : '—'}`),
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

  /** The Fleet dashboard. `month` (YYYY-MM) picks the inspections and truck forms; everything else is as of now. */
  async cockpit(month?: string) {
    const [all, places, forms, monthRows, repairs, unplaced, calibrations] = await Promise.all([
      this.assets.catalog(),
      loadFleetPlaces(this.prisma),
      loadTruckForms(this.prisma),
      this.inspectionMonthRows(),
      this.prisma.fleetRepairRequest.findMany({
        where: { archivedAt: null, ...NOT_CLOSED },
        orderBy: [{ reportedAt: 'desc' }, { id: 'asc' }],
        select: { id: true, code: true, assetCode: true, assetLabel: true, parentTruck: true, issue: true, reportedAt: true },
      }),
      // The rows and the order the Missing or not confirmed tab of Assets opens with.
      this.prisma.unaccountedAsset.findMany({
        where: { archivedAt: null, status: { not: 'RECOVERED' } },
        orderBy: [{ markedMissingAt: 'asc' }, { id: 'asc' }],
        select: { id: true, assetCode: true, assetLabel: true, lastTruck: true, markedMissingAt: true, status: true, history: true },
      }),
      latestCalibrations(this.prisma),
    ]);
    const { picked, latest, months, chart } = inspectionMonths(monthRows, month);
    const assetOf = new Map(all.map((row) => [row.assetCode, row] as const));
    const shown = picked && { ...picked, from: `${picked.id}-01`, to: addDays(addMonths(`${picked.id}-01`, 1), -1) };
    /** An asset as the lists name it, with the truck it is kept on now. */
    const asset = (code: string, label: string | null, truck: string | null) => {
      const row = assetOf.get(assetKey(code));
      return { code, name: row?.name ?? label ?? code, truck: row?.parentTruck ?? row?.location ?? truck };
    };
    const stopped = unusable(all);
    const missing = unplaced.filter((row) => !isUnconfirmed(row));
    const clock = calibrationClock(calibrations);
    return {
      data: {
        month: shown,
        latestMonth: latest && { id: latest.id, lastDay: latest.lastDay },
        months,
        chart,
        didNotPass: shown ? await this.didNotPass(shown) : [],
        unusable: {
          total: stopped.rows.length,
          counts: stopped.counts,
          rows: stopped.rows.slice(0, SHORT).map((row) => ({ ...asset(row.assetCode, null, null), problems: row.exceptions })),
        },
        repairs: {
          total: repairs.length,
          rows: repairs.slice(0, SHORT).map((row) => ({ id: row.id, number: row.code, ...asset(row.assetCode, row.assetLabel, row.parentTruck), issue: row.issue, day: yardYmd(row.reportedAt) })),
        },
        unplaced: {
          total: unplaced.length,
          missing: missing.length,
          // Reported missing first: somebody is looking for it.
          rows: [...missing, ...unplaced.filter(isUnconfirmed)]
            .slice(0, SHORT)
            .map((row) => ({ id: row.id, ...asset(row.assetCode, row.assetLabel, row.lastTruck), missing: !isUnconfirmed(row), day: yardYmd(row.markedMissingAt) })),
        },
        trucks: currentTrucks(truckCards(places, all, forms, picked?.id)),
        calibration: {
          ...clock,
          overdue: clock.overdue.slice(0, SHORT).map((row) => ({ id: row.id, number: row.code, ...asset(row.assetCode, row.assetLabel, row.parentTruck), due: yardYmd(row.nextDueAt!) })),
        },
        equipment: { total: all.length, ready: all.filter((row) => row.status === 'READY').length, types: byType(all) },
      },
    };
  }

  /** Rows of the inspections list per month, by the date its filter uses: when it was done, else when it is due. */
  private inspectionMonthRows() {
    return this.prisma.$queryRaw<InspectionMonth[]>`
      SELECT left(day, 7) AS id, count(*)::int AS n,
             count(*) FILTER (WHERE result = 'FAILED')::int AS failed,
             count(*) FILTER (WHERE result = 'PASS_WITH_FINDINGS')::int AS findings,
             count(*) FILTER (WHERE result = 'NOT_DONE')::int AS "noResult",
             count("inspectedAt")::int AS done,
             max(day) FILTER (WHERE "inspectedAt" IS NOT NULL) AS "lastDay"
      FROM (SELECT ${yardDaySql(Prisma.sql`COALESCE("inspectedAt", "dueAt")`)} AS day, result, "inspectedAt" FROM "FleetInspection" WHERE "archivedAt" IS NULL) rows
      WHERE day IS NOT NULL GROUP BY 1`;
  }

  /** The month's latest inspections that failed or had findings, as the inspections list shows them. */
  private async didNotPass({ from, to }: { from: string; to: string }) {
    const rows = await this.prisma.fleetInspection.findMany({
      where: inspectionListWhere({ result: 'FAILED_OR_FINDINGS', from, to }),
      orderBy: inspectionOrder(),
      take: SHORT,
      select: { id: true, assetCode: true, assetLabel: true, parentTruck: true, inspectedAt: true, inspectorName: true, result: true },
    });
    return rows.map((row) => ({
      id: row.id,
      code: row.assetCode,
      name: row.assetLabel,
      truck: row.parentTruck,
      day: row.inspectedAt && yardYmd(row.inspectedAt),
      inspector: row.inspectorName,
      failed: row.result === 'FAILED',
    }));
  }
}
