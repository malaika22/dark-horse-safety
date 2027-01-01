import { randomUUID } from 'crypto';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { FleetRepairPriority, FleetRepairStatus, Prisma } from '@prisma/client';
import { paginate, parsePage } from '../../common/utils/pagination.util';
import {
  assertNotClientRecord,
  isClientRecord,
  NOT_CLIENT,
} from '../../common/client-record';
import { PrismaService } from '../../prisma/prisma.service';
import {
  assetKey,
  assetNow,
  assetsNow,
  setAssetHome,
} from '../common/asset-now';
import {
  asciiSafe,
  buildDueLabel,
  cmpField,
  DAY_MS,
  daysUntil,
  fmtShortDate,
  labelOf,
  parseDate,
} from '../common/fleet.util';
import {
  CreateRepairDto,
  RepairListQueryDto,
  RepairNoteDto,
  RepairPartDto,
  ResolveRepairDto,
  UpdateRepairDto,
} from './dto/repair-request.dto';
import { recordPages } from '../common/record-pages';
import { pickSerial, registerSerials } from '../inspections/serial.util';
import { yardRangeWhere } from '../inspections/date-range.util';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { actorLabel } from '../../safety/records/safety-input';
import { yardTodayYmd } from '../../common/utils/yard-time.util';
import { nextCode } from '../../common/services/next-code';

type RepairExtra = {
  serial?: string;
  category?: string;
  location?: string;
  notes?: string;
  photos?: Array<{ id: string; url: string; name: string }>;
  parts?: Array<{
    id: string;
    name: string;
    sku?: string;
    orderedAt?: string;
    vendor?: string;
    cost?: number | null;
    po?: string;
    expectedAt?: string;
    workOrder?: string;
    customer?: string;
    billable?: boolean;
  }>;
  timeline?: Array<{ id: string; label: string; at: string; by?: string }>;
  /** The client's "Repairs made" text (handoff) or what the tech wrote; never overwritten by Resolve. */
  resolution?: string;
  /** The Resolve dialog's outcome pick (REPAIRED, REPLACED ...). */
  outcome?: string;
  issueType?: string;
  resolvedBy?: string;
  actualCost?: number | null;
  partsUsed?: string;
  returnTo?: string;
  requiresReinspection?: boolean;
  closeFollowUp?: boolean;
  estimatedCost?: number | null;
  partsNeeded?: string;
  expectedDowntime?: string;
  reportedBy?: string;
  /** Set once someone picks a priority in the app; handoff repairs came with none. */
  prioritySet?: boolean;
};

/** Still to be done: open, in repair or awaiting parts. */
export const NOT_CLOSED = { status: { notIn: ['CLOSED', 'CANCELLED'] } } satisfies Prisma.FleetRepairRequestWhereInput;

export type RepairInfo = {
  reportedBy: string | null;
  priorityUnset: boolean;
  closedAt: Date | null;
  /** Where the asset went when the repair was resolved in the app. */
  returnedTo: string | null;
};

/** Who reported it, whether its priority is real, and when it was closed (from the app timeline). */
export function repairInfo(
  row: { code: string; status: FleetRepairStatus },
  extra: RepairExtra,
  handoffReporter: string | null,
): RepairInfo {
  const closing = (extra.timeline ?? []).find((event) =>
    /^(RESOLVED|CLOSED|CANCELLED)/.test(event.label),
  );
  return {
    reportedBy: extra.reportedBy || handoffReporter || null,
    // The handoff has no priority; the loader stored MEDIUM on every row.
    priorityUnset:
      (isClientRecord('REPAIR', row) && !extra.prioritySet) ||
      extra.prioritySet === false,
    closedAt:
      (row.status === 'CLOSED' || row.status === 'CANCELLED') && closing
        ? new Date(closing.at)
        : null,
    returnedTo: extra.returnTo || null,
  };
}

// Handoff repair id -> reporter name; the handoff does not change while the API runs.
let handoffReporters: Promise<Map<string, string>> | null = null;

function repairPriorityTone(priority: FleetRepairPriority) {
  if (priority === 'URGENT') return 'danger';
  if (priority === 'HIGH') return 'warning';
  return 'muted';
}

function repairStatusTone(status: FleetRepairStatus) {
  if (status === 'OPEN') return 'warning';
  if (status === 'AWAITING_PARTS') return 'warning';
  if (status === 'IN_REPAIR') return 'info';
  if (status === 'CLOSED') return 'success';
  return 'muted';
}

/** Past its ETA: the ETA's yard day is before today in Texas (an ETA of today is not late yet). */
function etaOverdue(etaAt: Date | null) {
  const days = daysUntil(etaAt);
  return days != null && days < 0;
}

function repairPinScore(row: {
  priority: FleetRepairPriority;
  status: FleetRepairStatus;
  etaAt: Date | null;
}) {
  const overdue =
    etaOverdue(row.etaAt) &&
    row.status !== 'CLOSED' &&
    row.status !== 'CANCELLED';
  if (row.priority === 'URGENT' && row.status !== 'CLOSED') return 0;
  if (overdue) return 1;
  if (row.status === 'OPEN') return 2;
  return 99;
}

const PRIORITY_RANK: Record<string, number> = {
  URGENT: 0,
  HIGH: 1,
  MEDIUM: 2,
  LOW: 3,
};
const STATUS_RANK: Record<string, number> = {
  OPEN: 0,
  IN_REPAIR: 1,
  AWAITING_PARTS: 2,
  CLOSED: 3,
  CANCELLED: 4,
};

type Sortable = {
  code: string;
  priority: FleetRepairPriority;
  priorityLabel: string;
  status: FleetRepairStatus;
  etaAt: Date | null;
  reportedAt: Date;
  assetLabel: string;
};

/** List order: pinned rows first, then the chosen sort; code breaks ties so paging and Prev/Next are stable. */
export function sortRepairs<T extends Sortable>(
  rows: T[],
  sort?: string | null,
  dir: 'asc' | 'desc' = 'desc',
) {
  const key = (sort ?? 'priority').toLowerCase();
  const sign = dir === 'asc' ? 1 : -1;
  // Unset priority (handoff rows) sorts after LOW.
  const rank = (r: T) =>
    r.priorityLabel === '—' ? 9 : (PRIORITY_RANK[r.priority] ?? 9);
  return [...rows].sort((a, b) => {
    const pin = repairPinScore(a) - repairPinScore(b);
    if (pin !== 0) return pin;
    let d = 0;
    if (key === 'asset') d = sign * cmpField(a.assetLabel, b.assetLabel, 'asc');
    else if (key === 'status')
      d = sign * (STATUS_RANK[a.status] - STATUS_RANK[b.status]);
    else if (key === 'eta') d = sign * cmpField(a.etaAt, b.etaAt, 'asc');
    else if (key === 'reportedat' || key === 'reported')
      d = sign * (a.reportedAt.getTime() - b.reportedAt.getTime());
    // "Priority then age": most severe first (desc), then the oldest request first.
    else
      d =
        -sign * (rank(a) - rank(b)) ||
        a.reportedAt.getTime() - b.reportedAt.getTime();
    return d || a.code.localeCompare(b.code);
  });
}

@Injectable()
export class RepairRequestsService {
  constructor(private readonly prisma: PrismaService) {}

  private mapRow(
    row: {
      id: string;
      code: string;
      assetCode: string;
      assetLabel: string;
      issue: string;
      parentTruck: string | null;
      priority: FleetRepairPriority;
      status: FleetRepairStatus;
      vendorName: string | null;
      assignedName: string | null;
      etaAt: Date | null;
      etaLabel: string | null;
      purchaseOrder: string | null;
      contactPhone: string | null;
      reportedAt: Date;
      inspectionCode: string | null;
    },
    info?: RepairInfo,
  ) {
    const closed = row.status === 'CLOSED' || row.status === 'CANCELLED';
    // Downtime stops when the repair closes; handoff repairs have no close date, so none is shown.
    const endAt = closed ? (info?.closedAt ?? null) : new Date();
    const overdue =
      etaOverdue(row.etaAt) &&
      row.status !== 'CLOSED' &&
      row.status !== 'CANCELLED';
    return {
      id: row.id,
      code: row.code,
      /** The client's own answers are read-only; status, parts and notes are kept beside them. */
      clientRecord: isClientRecord('REPAIR', row),
      assetCode: row.assetCode,
      assetLabel: row.assetLabel,
      issue: row.issue,
      parentTruck: row.parentTruck,
      priority: row.priority,
      priorityLabel: info?.priorityUnset ? '—' : labelOf(row.priority),
      priorityTone: info?.priorityUnset
        ? 'muted'
        : repairPriorityTone(row.priority),
      status: row.status,
      statusLabel: labelOf(row.status),
      statusTone: repairStatusTone(row.status),
      vendorName: row.vendorName,
      vendor: row.vendorName,
      assignedName: row.assignedName,
      etaAt: row.etaAt,
      // Worked out from today when there is a real ETA date; older free-text ETAs show as typed.
      etaLabel: row.etaAt ? buildDueLabel(row.etaAt, 'ETA') : row.etaLabel,
      dateLabel: fmtShortDate(row.reportedAt),
      overdueVsEta: Boolean(overdue),
      purchaseOrder: row.purchaseOrder,
      contactPhone: row.contactPhone,
      reportedAt: row.reportedAt,
      inspectionCode: row.inspectionCode,
      daysOpen: endAt
        ? Math.max(
            0,
            Math.floor((endAt.getTime() - row.reportedAt.getTime()) / DAY_MS),
          )
        : null,
      reportedBy: info?.reportedBy ?? null,
    };
  }

  /** An open repair is where its asset is now; a finished one keeps the truck it was reported on. */
  private async onTruckNow<
    T extends {
      assetCode: string;
      parentTruck: string | null;
      status: FleetRepairStatus;
    },
  >(rows: T[]): Promise<T[]> {
    const open = rows.filter(
      (row) => row.status !== 'CLOSED' && row.status !== 'CANCELLED',
    );
    const now = await assetsNow(
      this.prisma,
      open.map((row) => row.assetCode),
    );
    return rows.map((row) =>
      open.includes(row)
        ? {
            ...row,
            parentTruck:
              now.get(assetKey(row.assetCode))?.truck ?? row.parentTruck,
          }
        : row,
    );
  }

  /** repairInfo for many rows: one read of the detail table plus the cached handoff reporters. */
  async infoFor(
    rows: Array<{ id: string; code: string; status: FleetRepairStatus }>,
  ) {
    const result = new Map<string, RepairInfo>();
    if (!rows.length) return result;
    await this.ensureDetailTable();
    const [details, reporters] = await Promise.all([
      this.prisma.$queryRaw<Array<{ repairId: string; detail: RepairExtra }>>`
        SELECT "repairId", detail FROM "FleetRepairDetail" WHERE "repairId" = ANY(${rows.map((row) => row.id)})`,
      this.handoffReporters(),
    ]);
    const extras = new Map(
      details.map((row) => [row.repairId, row.detail ?? {}]),
    );
    for (const row of rows) {
      result.set(
        row.id,
        repairInfo(
          row,
          extras.get(row.id) ?? {},
          reporters.get(row.id) ?? null,
        ),
      );
    }
    return result;
  }

  /**
   * The tech on the client's REPAIR / REPLACE REQUEST form behind each handoff repair: the asset's repair entry
   * (same asset and date) gives the form's submission number.
   */
  private handoffReporters() {
    handoffReporters ??= this.prisma.$queryRaw<
      Array<{ id: string; name: string }>
    >`
      SELECT DISTINCT ON (r.id) r.id, f.payload->>'employee_name' AS name
      FROM "FleetRepairRequest" r
      JOIN "HandoffRecord" a ON a.dataset = 'fleet_asset' AND a."recordKey" = r."assetCode"
      CROSS JOIN LATERAL jsonb_array_elements(a.payload->'repair_requests') e
      JOIN "HandoffRecord" f ON f.dataset = 'supp_fleet_inspection_details'
        AND f.payload->>'form_name' = 'REPAIR / REPLACE REQUEST FORM'
        AND f.payload->>'submission_number' = e->>'submission_number'
      WHERE r.code LIKE 'REP-H-%' AND left(e->>'date', 10) = to_char(r."reportedAt", 'YYYY-MM-DD')
        AND COALESCE(f.payload->>'employee_name', '') <> ''
      ORDER BY r.id`
      .then(
        (rows) =>
          new Map(
            rows.map((row) => [
              row.id,
              asciiSafe(row.name.trim().toUpperCase()),
            ]),
          ),
      )
      .catch((err) => {
        handoffReporters = null;
        throw err;
      });
    return handoffReporters;
  }

  /**
   * Every matching repair, mapped and in list order. Search also matches the reporter and the parent truck (the
   * reporter is not a column, so the search runs after mapping).
   * shortcut: sorts in memory (45 client repairs, a few added a month); move the order into SQL if this grows past a few thousand.
   */
  private async ordered(query: RepairListQueryDto) {
    const where: Prisma.FleetRepairRequestWhereInput = {
      archivedAt: null,
      ...(query.status === 'NOT_CLOSED' ? NOT_CLOSED : query.status ? { status: query.status } : {}),
      ...(query.priority ? { priority: query.priority } : {}),
      ...(query.asset?.trim()
        ? {
            AND: [
              {
                OR: [
                  {
                    assetLabel: {
                      contains: query.asset.trim(),
                      mode: 'insensitive',
                    },
                  },
                  {
                    assetCode: {
                      contains: query.asset.trim(),
                      mode: 'insensitive',
                    },
                  },
                ],
              },
            ],
          }
        : {}),
    };
    const range = yardRangeWhere('reportedAt', query.from, query.to);
    if (range)
      where.AND = [
        ...((where.AND as Prisma.FleetRepairRequestWhereInput[]) ?? []),
        range,
      ];
    const truck = query.parentTruck?.trim().toUpperCase();
    const rows = (
      await this.onTruckNow(
        await this.prisma.fleetRepairRequest.findMany({
          where,
          orderBy: { code: 'asc' },
        }),
      )
    ).filter((row) => !truck || row.parentTruck?.toUpperCase().includes(truck));
    const info = await this.infoFor(rows);
    const q = query.q?.trim().toUpperCase();
    const mapped = rows
      .map((r) => this.mapRow(r, info.get(r.id)))
      .filter((r) => !query.overdueVsEta || r.overdueVsEta)
      // A handoff repair has no priority (the loader stored MEDIUM): it matches no priority filter.
      .filter((r) => !query.priority || r.priorityLabel !== '—')
      .filter(
        (r) =>
          !q ||
          [
            r.code,
            r.assetLabel,
            r.assetCode,
            r.issue,
            r.vendorName,
            r.assignedName,
            r.inspectionCode,
            r.parentTruck,
            r.reportedBy,
          ].some((v) => v?.toUpperCase().includes(q)),
      );
    return sortRepairs(
      mapped,
      query.sort,
      query.direction === 'asc' ? 'asc' : 'desc',
    );
  }

  async list(query: RepairListQueryDto) {
    const { page, pageSize } = parsePage(query.page, query.pageSize);
    const mapped = await this.ordered(query);
    const skip = (page - 1) * pageSize;
    return {
      data: paginate(
        mapped.slice(skip, skip + pageSize),
        mapped.length,
        page,
        pageSize,
      ),
    };
  }

  async kpi() {
    const [groups, overdue, closedRows] = await Promise.all([
      this.prisma.fleetRepairRequest.groupBy({
        by: ['status'],
        where: { archivedAt: null },
        _count: { _all: true },
      }),
      // ETAs are yard days stored at UTC midnight (date inputs): before today's is overdue.
      this.prisma.fleetRepairRequest.count({
        where: {
          archivedAt: null,
          etaAt: { lt: new Date(`${yardTodayYmd()}T00:00:00.000Z`) },
          ...NOT_CLOSED,
        },
      }),
      this.prisma.fleetRepairRequest.findMany({
        where: { archivedAt: null, status: 'CLOSED' },
        select: { id: true, code: true, status: true },
      }),
    ]);
    const countOf = (status: FleetRepairStatus) =>
      groups.find((g) => g.status === status)?._count._all ?? 0;
    const open = countOf('OPEN');
    const inRepair = countOf('IN_REPAIR');
    const awaitingParts = countOf('AWAITING_PARTS');
    const closed = countOf('CLOSED');
    // Close date from the app timeline; handoff repairs have none, so they never give a "last closed" date.
    const info = await this.infoFor(closedRows);
    const lastClosed = closedRows
      .map((r) => ({ code: r.code, at: info.get(r.id)?.closedAt ?? null }))
      .filter((r): r is { code: string; at: Date } => r.at != null)
      .sort((a, b) => b.at.getTime() - a.at.getTime())[0];
    const lastClosedHint = lastClosed
      ? asciiSafe(
          `LAST CLOSED: ${lastClosed.code} - ${fmtShortDate(lastClosed.at)}`,
        )
      : null;

    return {
      data: {
        cells: [
          {
            title: 'Open',
            value: String(open),
            meta: open === 0 ? 'NONE OPEN' : 'NEEDS TRIAGE',
            filterKey: 'OPEN',
          },
          {
            title: 'In Repair',
            value: String(inRepair),
            meta: 'AT SHOP',
            filterKey: 'IN_REPAIR',
          },
          {
            title: 'Awaiting Parts',
            value: String(awaitingParts),
            meta: 'PARTS PENDING',
            filterKey: 'AWAITING_PARTS',
          },
          {
            title: 'Overdue vs ETA',
            value: String(overdue),
            meta: 'PAST EXPECTED DATE',
            filterKey: 'OVERDUE',
          },
          {
            title: 'Closed',
            value: String(closed),
            meta: 'RESOLVED',
            filterKey: 'CLOSED',
          },
        ],
        emptyHints: {
          OPEN: {
            title: 'NO OPEN REPAIR REQUESTS',
            subtitle: lastClosedHint
              ? `EVERY ASSET IS IN SERVICE. ${lastClosedHint}.`
              : 'EVERY ASSET IS IN SERVICE.',
            actionLabel: 'VIEW ALL REPAIR REQUESTS',
          },
          IN_REPAIR: {
            title: 'NOTHING IN REPAIR',
            subtitle: 'NO ASSETS ARE CURRENTLY IN THE SHOP.',
            actionLabel: 'VIEW ALL REPAIR REQUESTS',
          },
          AWAITING_PARTS: {
            title: 'NO PARTS HOLDS',
            subtitle: 'NOTHING IS WAITING ON VENDOR PARTS.',
            actionLabel: 'VIEW ALL REPAIR REQUESTS',
          },
          OVERDUE: {
            title: 'NO OVERDUE REPAIRS',
            subtitle: 'NO OPEN REQUEST IS PAST ITS ETA DATE.',
            actionLabel: 'VIEW ALL REPAIR REQUESTS',
          },
          CLOSED: {
            title: 'NO CLOSED REPAIRS',
            subtitle: 'CLOSED REQUESTS APPEAR HERE.',
            actionLabel: 'VIEW ALL REPAIR REQUESTS',
          },
        },
      },
    };
  }

  async workflow() {
    const stages: FleetRepairStatus[] = [
      'OPEN',
      'IN_REPAIR',
      'AWAITING_PARTS',
      'CLOSED',
      'CANCELLED',
    ];
    const [groups, ...lists] = await Promise.all([
      this.prisma.fleetRepairRequest.groupBy({
        by: ['status'],
        where: { archivedAt: null },
        _count: { _all: true },
      }),
      ...stages.map((status) =>
        this.prisma.fleetRepairRequest.findMany({
          where: { archivedAt: null, status },
          orderBy: [{ reportedAt: 'desc' }, { code: 'asc' }],
          take: 8,
        }),
      ),
    ]);
    const [info, shown] = await Promise.all([
      this.infoFor(lists.flat()),
      Promise.all(lists.map((list) => this.onTruckNow(list))),
    ]);
    const columns = stages.map((status, i) => ({
      status,
      statusLabel: labelOf(status),
      count: groups.find((g) => g.status === status)?._count._all ?? 0,
      items: shown[i].map((r) => this.mapRow(r, info.get(r.id))),
    }));
    return { data: { columns } };
  }

  /** The signed-in user as timeline entries show people ("R. CRAWFORD"). */
  async actorName(user: AuthUser) {
    const row = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: { firstName: true, lastName: true },
    });
    return asciiSafe(actorLabel(row?.firstName, row?.lastName, user.email));
  }

  async update(id: string, dto: UpdateRepairDto, actor: string) {
    const existing = await this.findRow(id);
    const extra = await this.readExtra(existing.id);
    // What the client wrote stays; sending it back unchanged is no change.
    if (
      (dto.issue !== undefined &&
        asciiSafe(dto.issue.trim()) !== existing.issue) ||
      (dto.category !== undefined &&
        asciiSafe(dto.category.trim()) !== (extra.category ?? ''))
    )
      assertNotClientRecord('REPAIR', existing);
    // The edit form shows the truck when no location was set: only a real change is a move.
    const [{ parentTruck: truckNow }] = await this.onTruckNow([existing]);
    const currentLocation = extra.location || truckNow || '';
    const nextLocation =
      dto.location !== undefined
        ? asciiSafe((dto.location ?? '').trim())
        : currentLocation;
    if (nextLocation !== currentLocation) {
      extra.location = nextLocation;
      if (nextLocation)
        this.pushEvent(extra, `MOVED TO ${nextLocation}`, actor);
    }
    if (dto.notes !== undefined) extra.notes = asciiSafe((dto.notes ?? '').trim());
    if (dto.serial !== undefined) extra.serial = asciiSafe((dto.serial ?? '').trim());
    if (dto.category !== undefined)
      extra.category = asciiSafe((dto.category ?? '').trim());
    if (dto.status && dto.status !== existing.status)
      this.pushEvent(extra, labelOf(dto.status), actor);
    if (dto.notes?.trim()) this.pushEvent(extra, dto.notes, actor);
    // The edit form always sends a priority; only a changed one counts as picked.
    if (dto.priority !== undefined && dto.priority !== existing.priority)
      extra.prioritySet = true;
    await this.writeExtra(existing.id, extra);

    const etaAt = dto.etaAt !== undefined ? parseDate(dto.etaAt) : undefined;
    const row = await this.prisma.fleetRepairRequest.update({
      where: { id: existing.id },
      data: {
        ...(dto.vendorName !== undefined
          ? { vendorName: dto.vendorName ? asciiSafe(dto.vendorName) : null }
          : {}),
        ...(dto.assignedName !== undefined
          ? {
              assignedName: dto.assignedName
                ? asciiSafe(dto.assignedName)
                : null,
            }
          : {}),
        // A real ETA date replaces any free-text label; its label is worked out on read.
        ...(etaAt !== undefined
          ? { etaAt, etaLabel: null }
          : dto.etaLabel !== undefined
            ? { etaLabel: dto.etaLabel }
            : {}),
        ...(dto.purchaseOrder !== undefined
          ? {
              purchaseOrder: dto.purchaseOrder
                ? asciiSafe(dto.purchaseOrder)
                : null,
            }
          : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
        ...(dto.priority !== undefined ? { priority: dto.priority } : {}),
        ...(dto.issue !== undefined
          ? { issue: asciiSafe(dto.issue.trim()) }
          : {}),
      },
    });
    return { data: await this.present(row) };
  }

  async cancel(id: string, actor: string) {
    const existing = await this.findRow(id);
    if (existing.status === 'CLOSED' || existing.status === 'CANCELLED') {
      throw new BadRequestException(
        `${existing.code} is already ${labelOf(existing.status)}`,
      );
    }
    const extra = await this.readExtra(existing.id);
    this.pushEvent(extra, 'CANCELLED', actor);
    await this.writeExtra(existing.id, extra);
    const row = await this.prisma.fleetRepairRequest.update({
      where: { id: existing.id },
      data: { status: 'CANCELLED' },
    });
    return { data: await this.present(row) };
  }

  async resolve(
    id: string,
    dto: ResolveRepairDto = {},
    actor = 'UNKNOWN USER',
  ) {
    const existing = await this.findRow(id);
    if (existing.status === 'CLOSED' || existing.status === 'CANCELLED') {
      throw new BadRequestException(
        `${existing.code} is already ${labelOf(existing.status)}`,
      );
    }
    const extra = await this.readExtra(existing.id);
    // A cost on the client's form is the client's.
    if (
      dto.actualCost != null &&
      extra.actualCost != null &&
      dto.actualCost !== extra.actualCost
    )
      assertNotClientRecord('REPAIR', existing);
    // The outcome pick has its own field: the client's "Repairs made" text (resolution) is kept as it is.
    if (dto.resolution?.trim())
      extra.outcome = asciiSafe(dto.resolution.trim());
    // Who did the repair, as picked; the history line below says who saved it.
    extra.resolvedBy = dto.resolvedBy?.trim() ? asciiSafe(dto.resolvedBy.trim()) : actor;
    extra.actualCost = dto.actualCost ?? extra.actualCost ?? null;
    extra.partsUsed = dto.partsUsed
      ? asciiSafe(dto.partsUsed.trim())
      : extra.partsUsed;
    extra.returnTo = dto.returnTo
      ? asciiSafe(dto.returnTo.trim())
      : extra.returnTo;
    extra.requiresReinspection = Boolean(dto.requiresReinspection);
    extra.closeFollowUp = dto.closeFollowUp !== false;
    const destination =
      extra.returnTo || (await this.onTruckNow([existing]))[0].parentTruck;
    this.pushEvent(
      extra,
      destination ? `RESOLVED · RETURNED TO ${destination}` : 'RESOLVED',
      actor,
    );
    await this.writeExtra(existing.id, extra);
    // The asset itself says where it is now; a client's repair and calibration keep the truck written on them.
    if (dto.returnTo?.trim())
      await setAssetHome(this.prisma, existing.assetCode, dto.returnTo);
    if (destination) {
      await this.prisma.fleetRepairRequest.updateMany({
        where: { ...NOT_CLIENT.REPAIR, id: existing.id },
        data: { parentTruck: destination },
      });
      // Past inspections keep the truck they were done on; only the calibration record follows the asset.
      await this.prisma.fleetCalibration.updateMany({
        where: {
          ...NOT_CLIENT.CALIBRATION,
          assetCode: existing.assetCode,
          archivedAt: null,
        },
        data: { parentTruck: destination },
      });
    }
    const row = await this.prisma.fleetRepairRequest.update({
      where: { id: existing.id },
      data: { status: 'CLOSED' },
    });
    return { data: await this.present(row) };
  }

  async create(dto: CreateRepairDto, actor?: string) {
    if (!dto.issue?.trim())
      throw new BadRequestException('Issue description is required');
    const codeKey = asciiSafe(dto.assetCode.trim());
    const known = await this.prisma.fleetCalibration.findFirst({
      where: { assetCode: codeKey, archivedAt: null },
      orderBy: { updatedAt: 'desc' },
    });
    const inspection = dto.inspectionCode
      ? await this.prisma.fleetInspection.findFirst({
          where: { code: dto.inspectionCode, archivedAt: null },
        })
      : null;
    const now = await assetNow(this.prisma, codeKey);
    const reportedAt = parseDate(dto.reportedAt) ?? new Date();
    const etaAt = parseDate(dto.etaAt);
    const created = await this.prisma.fleetRepairRequest.create({
      data: {
        code: await nextCode(this.prisma, 'repair'),
        assetCode: known?.assetCode ?? codeKey,
        assetLabel: asciiSafe(
          (dto.assetLabel || now.name || known?.assetLabel || codeKey).trim(),
        ),
        issue: asciiSafe(dto.issue.trim()),
        parentTruck: dto.parentTruck
          ? asciiSafe(dto.parentTruck.trim())
          : (now.truck ??
            known?.parentTruck ??
            inspection?.parentTruck ??
            null),
        priority: dto.priority ?? 'MEDIUM',
        status: 'OPEN',
        reportedAt,
        vendorName: dto.vendorName ? asciiSafe(dto.vendorName.trim()) : null,
        assignedName: dto.assignedName
          ? asciiSafe(dto.assignedName.trim())
          : null,
        etaAt,
        etaLabel: etaAt ? null : dto.etaLabel?.trim() || null,
        inspectionCode: inspection?.code ?? dto.inspectionCode ?? null,
      },
    });
    const reporter = dto.reportedBy ? asciiSafe(dto.reportedBy.trim()) : actor;
    const extra: RepairExtra = {
      serial: dto.serial
        ? asciiSafe(dto.serial.trim())
        : (known?.serial ?? undefined),
      category: dto.category ? asciiSafe(dto.category.trim()) : undefined,
      issueType: dto.issueType ? asciiSafe(dto.issueType.trim()) : undefined,
      location: dto.location ? asciiSafe(dto.location.trim()) : undefined,
      notes: dto.notes ? asciiSafe(dto.notes.trim()) : undefined,
      estimatedCost: dto.estimatedCost ?? null,
      partsNeeded: dto.partsNeeded
        ? asciiSafe(dto.partsNeeded.trim())
        : undefined,
      expectedDowntime: dto.expectedDowntime
        ? asciiSafe(dto.expectedDowntime.trim())
        : undefined,
      reportedBy: reporter,
      // Only a priority someone picked counts; without one it shows as "—" like the handoff rows.
      prioritySet: dto.priority != null,
      photos: (dto.photoUrls ?? [])
        .filter(Boolean)
        .map((url) => ({ id: randomUUID(), url, name: 'ISSUE PHOTO' })),
      timeline: [
        {
          id: randomUUID(),
          label: 'REPORTED',
          at: new Date().toISOString(),
          by: actor ?? reporter,
        },
      ],
    };
    await this.writeExtra(created.id, extra);
    return { data: await this.present(created) };
  }

  async addPart(id: string, dto: RepairPartDto, actor: string) {
    const existing = await this.findRow(id);
    if (existing.status === 'CLOSED' || existing.status === 'CANCELLED') {
      throw new BadRequestException(
        `${existing.code} is ${labelOf(existing.status)}`,
      );
    }
    const extra = await this.readExtra(existing.id);
    const part = {
      id: randomUUID(),
      name: asciiSafe(dto.name.trim()),
      sku: dto.sku ? asciiSafe(dto.sku.trim()) : undefined,
      orderedAt: new Date().toISOString(),
      vendor: dto.vendor
        ? asciiSafe(dto.vendor.trim())
        : (existing.vendorName ?? undefined),
      cost: dto.cost ?? null,
      po: dto.po
        ? asciiSafe(dto.po.trim())
        : (existing.purchaseOrder ?? undefined),
      expectedAt: dto.expectedAt,
      workOrder: dto.workOrder ? asciiSafe(dto.workOrder.trim()) : undefined,
      customer: dto.customer ? asciiSafe(dto.customer.trim()) : undefined,
      billable: dto.billable ?? false,
    };
    extra.parts = [part, ...(extra.parts ?? [])];
    this.pushEvent(extra, `PART ORDERED · ${part.name}`, actor);
    if (part.po && !existing.purchaseOrder) {
      await this.prisma.fleetRepairRequest.update({
        where: { id: existing.id },
        data: {
          purchaseOrder: part.po,
          status:
            existing.status === 'OPEN' ? 'AWAITING_PARTS' : existing.status,
        },
      });
    } else if (existing.status === 'OPEN') {
      await this.prisma.fleetRepairRequest.update({
        where: { id: existing.id },
        data: { status: 'AWAITING_PARTS' },
      });
    }
    await this.writeExtra(existing.id, extra);
    const row = await this.findRow(existing.id);
    return { data: await this.present(row) };
  }

  async addNote(id: string, dto: RepairNoteDto, actor: string) {
    const existing = await this.findRow(id);
    const extra = await this.readExtra(existing.id);
    const text = asciiSafe(dto.text.trim());
    if (!text) throw new BadRequestException('Note is required');
    extra.notes = text;
    this.pushEvent(extra, text, actor);
    await this.writeExtra(existing.id, extra);
    return { data: await this.present(existing) };
  }

  async getById(id: string) {
    const row = await this.findRow(id);
    return { data: await this.present(row) };
  }

  private async findRow(id: string) {
    const row = await this.prisma.fleetRepairRequest.findFirst({
      where: {
        archivedAt: null,
        OR: [{ id }, { code: { equals: id, mode: 'insensitive' } }],
      },
    });
    if (!row) throw new NotFoundException('Repair request not found');
    return row;
  }

  private async ensureDetailTable() {
    await this.prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "FleetRepairDetail" (
        "repairId" TEXT PRIMARY KEY,
        detail JSONB NOT NULL DEFAULT '{}',
        "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);
  }

  private async readExtra(repairId: string): Promise<RepairExtra> {
    try {
      await this.ensureDetailTable();
      const rows = await this.prisma.$queryRawUnsafe<
        Array<{ detail: RepairExtra }>
      >(
        `SELECT detail FROM "FleetRepairDetail" WHERE "repairId" = $1 LIMIT 1`,
        repairId,
      );
      return rows[0]?.detail ?? {};
    } catch {
      return {};
    }
  }

  private async writeExtra(repairId: string, extra: RepairExtra) {
    await this.ensureDetailTable();
    await this.prisma.$executeRawUnsafe(
      `INSERT INTO "FleetRepairDetail" ("repairId", detail, "updatedAt")
       VALUES ($1, $2::jsonb, CURRENT_TIMESTAMP)
       ON CONFLICT ("repairId") DO UPDATE SET detail = EXCLUDED.detail, "updatedAt" = CURRENT_TIMESTAMP`,
      repairId,
      JSON.stringify(extra),
    );
  }

  private pushEvent(extra: RepairExtra, label: string, by?: string | null) {
    extra.timeline = [
      {
        id: randomUUID(),
        label: asciiSafe(label.trim()),
        at: new Date().toISOString(),
        by: by ? asciiSafe(by) : undefined,
      },
      ...(extra.timeline ?? []),
    ];
  }

  private async present(stored: {
    id: string;
    code: string;
    assetCode: string;
    assetLabel: string;
    issue: string;
    parentTruck: string | null;
    priority: FleetRepairPriority;
    status: FleetRepairStatus;
    vendorName: string | null;
    assignedName: string | null;
    etaAt: Date | null;
    etaLabel: string | null;
    purchaseOrder: string | null;
    contactPhone: string | null;
    reportedAt: Date;
    inspectionCode: string | null;
  }) {
    const [row] = await this.onTruckNow([stored]);
    const [
      extra,
      calibration,
      inspection,
      peers,
      reporters,
      profile,
      register,
    ] = await Promise.all([
      this.readExtra(row.id),
      this.prisma.fleetCalibration.findFirst({
        where: { assetCode: row.assetCode, archivedAt: null },
        orderBy: { updatedAt: 'desc' },
      }),
      row.inspectionCode
        ? this.prisma.fleetInspection.findFirst({
            where: { code: row.inspectionCode, archivedAt: null },
          })
        : Promise.resolve(null),
      // Prev/Next in the list's default order.
      this.ordered({}),
      isClientRecord('REPAIR', row)
        ? this.handoffReporters()
        : Promise.resolve(new Map<string, string>()),
      this.prisma.$queryRaw<Array<{ serial: string | null }>>`
        SELECT COALESCE(NULLIF(profile->>'serial', ''), profile->>'serial_number') AS serial
        FROM "FleetAssetProfile" WHERE "assetCode" = ${row.assetCode} LIMIT 1`,
      registerSerials(this.prisma, [row.assetCode]),
    ]);
    const info = repairInfo(
      { code: row.code, status: row.status },
      extra,
      reporters.get(row.id) ?? null,
    );
    const timeline = extra.timeline?.length
      ? extra.timeline
      : [
          {
            id: row.id,
            label: 'REPORTED',
            at: row.reportedAt.toISOString(),
            by: info.reportedBy ?? undefined,
          },
        ];
    const [links, parts] = await Promise.all([
      recordPages(this.prisma, {
        assets: [row.parentTruck, extra.location, extra.returnTo],
        people: [
          info.reportedBy,
          row.assignedName,
          extra.resolvedBy,
          ...timeline.map((event) => event.by),
        ],
      }),
      Promise.all(
        (extra.parts ?? []).map(async (part) => ({
          ...part,
          links:
            part.workOrder || part.customer
              ? await recordPages(this.prisma, {
                  job: part.workOrder,
                  customer: part.customer,
                })
              : null,
        })),
      ),
    ]);
    return {
      ...this.mapRow(row, info),
      links,
      ...pickSerial(
        row.assetCode,
        extra.serial,
        calibration?.serial,
        profile[0]?.serial,
        register.get(row.assetCode.toUpperCase()),
      ),
      category: extra.category || null,
      location: extra.location || extra.returnTo || row.parentTruck,
      notes: extra.notes ?? null,
      photos: extra.photos ?? [],
      parts,
      timeline,
      resolution: extra.resolution ?? null,
      outcome: extra.outcome ?? null,
      issueType: extra.issueType ?? null,
      resolvedBy: extra.resolvedBy ?? null,
      actualCost: extra.actualCost ?? null,
      partsUsed: extra.partsUsed ?? null,
      returnTo: extra.returnTo ?? row.parentTruck,
      /** The client's form gave the cost: it can't be changed when the repair is resolved. */
      clientCost: isClientRecord('REPAIR', row) && extra.actualCost != null,
      requiresReinspection: Boolean(extra.requiresReinspection),
      closeFollowUp: extra.closeFollowUp !== false,
      inspectionId: inspection?.id ?? null,
      peers: peers.map((peer) => peer.code),
    };
  }
}
