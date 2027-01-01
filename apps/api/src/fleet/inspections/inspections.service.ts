import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  FleetInspectionResult,
  FleetInspectionStatus,
  Prisma,
} from '@prisma/client';
import { paginate, parsePage } from '../../common/utils/pagination.util';
import { isFilingName } from '../../forms/filing-facts';
import { PrismaService } from '../../prisma/prisma.service';
import {
  DAY_MS,
  asciiSafe,
  buildDueLabel,
  countFailedItems,
  findingsOf,
  fmtShortDate,
  labelOf,
  shortName,
  parseDate,
} from '../common/fleet.util';
import {
  BulkReviewDto,
  CreateCorrectiveActionDto,
  CreateInspectionRecordDto,
  CreateRepairFromInspectionDto,
  EditInspectionDto,
  InspectionListQueryDto,
  ReinspectDto,
} from './dto/inspection.dto';
import { pickSerial, registerSerials } from './serial.util';
import { linkedRecordPhotos, notSignature, type LinkedPhoto } from '../../common/r2-media';
import { assertNotClientRecord, isClientRecord, NOT_CLIENT } from '../../common/client-record';
import { customerIdsByName, employeeIdsByName, linked } from '../common/record-links';
import { assetNow, assetsKeptOn, assetsNow } from '../common/asset-now';
import { slug } from '../trucks/trucks.snapshot';
import { addNoteBeside, clientStatus, followUps, marksBeside, notesBeside, statusWhere, type FollowUp, type InspectionNote, type Marks } from './inspection-beside';
import { nextLine, rowOfAsset, splitRow, type FormRow } from './form-row';
import { yardRangeWhere } from './date-range.util';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { actorLabel } from '../../safety/records/safety-input';
import { nextCode, previewCode } from '../../common/services/next-code';

type ChecklistItem = {
  label: string;
  detail: string;
  result: 'PASS' | 'FAIL' | 'N/A';
  note?: string;
  tag?: string;
};

/** A recorded answer, or null when the item was left blank or holds an unknown value (never read as PASS). */
export function checklistResult(value: unknown): ChecklistItem['result'] | null {
  const raw = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (raw === 'PASS' || raw === 'FAIL') return raw;
  return raw === 'N/A' || raw === 'NA' ? 'N/A' : null;
}

function checklistOf(value: Prisma.JsonValue | null): ChecklistItem[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((x) => x && typeof x === 'object')
    .map((x): ChecklistItem | null => {
      const row = x as Record<string, unknown>;
      const label = String(row.label ?? '');
      if (!label) return null;
      // Unanswered: not recorded, so it is not counted as a pass.
      const result = checklistResult(row.result) ?? 'N/A';
      return {
        label,
        detail: String(row.detail ?? ''),
        result,
        note: row.note != null ? String(row.note) : undefined,
        tag: row.tag != null ? String(row.tag) : undefined,
      };
    })
    .filter((r): r is ChecklistItem => r != null);
}

/** The checklist after an edit. `resultChanged` is true only when a recorded item's result actually changed. */
export function editedChecklist(
  before: ChecklistItem[],
  patches?: Array<{ label: string; result?: string; note?: string }>,
) {
  const items = before.map((item): ChecklistItem => {
    const patch = patches?.find(
      (p) => p.label.toUpperCase() === item.label.toUpperCase(),
    );
    if (!patch) return item;
    const result = checklistResult(patch.result) ?? item.result;
    const note = patch.note?.trim() ? asciiSafe(patch.note.trim()) : item.note;
    return { ...item, result, note, detail: note || item.detail };
  });
  const changed = items.some(
    (c, i) => c.result !== before[i].result || c.note !== before[i].note,
  );
  const resultChanged = items.some((c, i) => c.result !== before[i].result);
  return { items, changed, resultChanged };
}

const RESULTS: FleetInspectionResult[] = [
  'PASS',
  'FAILED',
  'NOT_DONE',
  'PASS_WITH_FINDINGS',
];

/**
 * Result after an edit: an explicit pick wins; otherwise it is recomputed only when the checklist results changed.
 * A client inspection with no checklist keeps the client's result (an edit or note must never turn it into PASS).
 */
export function editedResult(
  current: FleetInspectionResult,
  next: { items: ChecklistItem[]; resultChanged: boolean },
  picked?: string,
): FleetInspectionResult {
  const r = picked?.toUpperCase() as FleetInspectionResult | undefined;
  if (r && RESULTS.includes(r)) return r;
  if (!next.resultChanged) return current;
  return next.items.some((c) => c.result === 'FAIL') ? 'FAILED' : 'PASS';
}

/** Extra fields kept in `flags`: the client's own result text and mileage (handoff rows), and appended notes. */
export function flagsOf(value: Prisma.JsonValue | null | undefined) {
  const f =
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  return {
    clientResult:
      typeof f.clientResult === 'string' && f.clientResult.trim()
        ? f.clientResult
        : null,
    mileage: typeof f.mileage === 'number' && f.mileage > 0 ? f.mileage : null,
    notes: Array.isArray(f.notes) ? (f.notes as InspectionNote[]) : [],
  };
}

const norm = (value: unknown) =>
  String(value ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');

/** The answers on one form line, minus signatures, photos and links. */
function answersOf(fields: Record<string, unknown>) {
  return Object.entries(fields)
    .map(([label, value]) => ({
      label: asciiSafe(label.toUpperCase()),
      value: asciiSafe(String(value ?? '').trim()),
    }))
    .filter(
      (row) =>
        row.value &&
        // Restricted (phones, places, people) and form housekeeping never show as answers.
        !/SIGNATURE|PICTURE|PHOTO|PHONE|EMAIL|ADDRESS|LOCATION|GPS|ASSET NUMBER/.test(
          row.label,
        ) &&
        !isFilingName(row.label) &&
        !/^https?:\/\//i.test(row.value),
    );
}

export function answersForAsset(
  lines: Array<Record<string, unknown>>,
  assetLabel: string,
) {
  const label = norm(assetLabel);
  const description = (fields: Record<string, unknown>) =>
    norm(fields['ASSET DESCRIPTION'] ?? fields.DESCRIPTION);
  // One set of answers shared by every given line, else null.
  const shared = (
    rows: Array<Record<string, unknown>>,
    drop: string[] = [],
  ) => {
    const sets = new Map(
      rows.map((fields) => {
        const answers = answersOf(fields).filter(
          (row) => !drop.includes(row.label),
        );
        return [JSON.stringify(answers), answers] as const;
      }),
    );
    return sets.size === 1 ? [...sets.values()][0] : null;
  };
  if (lines.length <= 1) return shared(lines) ?? [];
  const described = lines.filter((fields) => {
    const value = description(fields);
    return (
      value !== '' && (value === label || value.replace(/S$/, '') === label)
    );
  });
  // Otherwise only answers every line of the form shares (the descriptions differ per line).
  return (
    (described.length ? shared(described) : null) ??
    shared(lines, ['ASSET DESCRIPTION', 'DESCRIPTION']) ??
    []
  );
}

const pictureId = (value: unknown) =>
  typeof value === 'string' ? (/^https?:\/\/(?:www\.)?gocanvas\.com\/values\/(\d+)$/i.exec(value.trim())?.[1] ?? null) : null;

/**
 * The pictures on a submitted form, in line order, signatures left out. A picture on every line (the cylinder
 * gauges) is captioned by its question; a line's own picture also names that line's item.
 */
export function formPhotos(lines: Array<Record<string, unknown>>, media: LinkedPhoto[]) {
  const urls = new Map(media.filter(notSignature).map((photo) => [/\/(\d+)\.\w+$/.exec(photo.url)?.[1] ?? '', photo.url]));
  const lineCount = new Map<string, number>();
  for (const fields of lines) {
    for (const id of new Set(Object.values(fields).map(pictureId))) if (id) lineCount.set(id, (lineCount.get(id) ?? 0) + 1);
  }
  const shown = new Set<string>();
  const photos: Array<{ url: string; caption: string }> = [];
  for (const fields of lines) {
    const description = fields['ASSET DESCRIPTION'] ?? fields.DESCRIPTION;
    const item = typeof description === 'string' ? asciiSafe(description.trim().toUpperCase()) : '';
    for (const [label, value] of Object.entries(fields)) {
      const id = pictureId(value);
      const url = id ? urls.get(id) : undefined;
      if (!id || !url || shown.has(id) || /SIGNATURE/i.test(label)) continue;
      shown.add(id);
      const own = lines.length > 1 && lineCount.get(id) !== lines.length;
      photos.push({ url, caption: [asciiSafe(label.toUpperCase()), own ? item : ''].filter(Boolean).join(' · ') });
    }
  }
  return photos;
}

function inspectionResultTone(result: FleetInspectionResult) {
  if (result === 'FAILED') return 'danger';
  if (result === 'PASS') return 'success';
  if (result === 'PASS_WITH_FINDINGS') return 'warning';
  return 'muted';
}

function inspectionStatusTone(status: FleetInspectionStatus) {
  if (status === 'EXPIRED' || status === 'MISSING') return 'danger';
  if (status === 'NEEDS_REVIEW' || status === 'REPAIR_RAISED') return 'warning';
  if (status === 'COMPLETE' || status === 'REVIEWED') return 'success';
  return 'muted';
}

const contains = (value: string) => ({
  contains: value,
  mode: 'insensitive' as const,
});

/**
 * List filters. Search narrows the filters (each OR group sits in its own AND entry, so none overwrites another).
 * What the rows alone don't say comes in `beside`: `open`, what happened after a client's inspection that did not pass;
 * `linked`, the inspections a repair names; `keptOn`, the assets on the asked truck today.
 */
export function inspectionListWhere(
  query: InspectionListQueryDto,
  { open = new Map(), linked = [], keptOn = [] }: { open?: Map<string, FollowUp>; linked?: string[]; keptOn?: string[] } = {},
): Prisma.FleetInspectionWhereInput {
  const q = query.q?.trim();
  const asset = query.asset?.trim();
  const and: Prisma.FleetInspectionWhereInput[] = [];
  if (query.status) and.push(statusWhere(query.status, open));
  if (query.hasLinkedRepair != null) {
    const withRepair = { OR: [{ hasLinkedRepair: true }, { code: { in: linked } }] };
    and.push(query.hasLinkedRepair ? withRepair : { NOT: withRepair });
  }
  const truck = query.parentTruck?.trim();
  if (truck)
    and.push(
      keptOn.length
        ? { OR: [{ parentTruck: contains(truck) }, { assetCode: { in: keptOn } }] }
        : { parentTruck: contains(truck) },
    );
  if (asset)
    and.push({
      OR: [{ assetLabel: contains(asset) }, { assetCode: contains(asset) }],
    });
  // Matches the Date column: inspectedAt, falling back to dueAt when not yet inspected.
  const inspectedIn = yardRangeWhere('inspectedAt', query.from, query.to);
  const dueIn = yardRangeWhere('dueAt', query.from, query.to);
  if (inspectedIn && dueIn)
    and.push({ OR: [inspectedIn, { AND: [{ inspectedAt: null }, dueIn] }] });
  if (q) {
    and.push({
      OR: [
        { code: contains(q) },
        { assetLabel: contains(q) },
        { assetCode: contains(q) },
        { parentTruck: contains(q) },
        { inspectorName: contains(q) },
        { customerName: contains(q) },
        { workOrderCode: contains(q) },
      ],
    });
  }
  return {
    archivedAt: null,
    ...(query.result ? { result: query.result === 'FAILED_OR_FINDINGS' ? { in: ['FAILED' as const, 'PASS_WITH_FINDINGS' as const] } : query.result } : {}),
    ...(query.type?.trim() ? { type: query.type.trim() } : {}),
    ...(query.inspector?.trim()
      ? { inspectorName: contains(query.inspector.trim()) }
      : {}),
    ...(query.payrollBlocking != null
      ? { payrollBlocking: query.payrollBlocking }
      : {}),
    ...(and.length ? { AND: and } : {}),
  };
}

/** List order; `id` breaks ties so paging never repeats or skips rows. The detail page's Prev/Next uses the date order. */
export function inspectionOrder(
  sort?: string,
  direction?: string,
): Prisma.FleetInspectionOrderByWithRelationInput[] {
  const dir = direction === 'asc' ? 'asc' : 'desc';
  const key = (sort ?? 'inspected').toLowerCase();
  const first: Prisma.FleetInspectionOrderByWithRelationInput =
    key === 'asset'
      ? { assetLabel: dir }
      : key === 'inspector'
        ? { inspectorName: dir }
        : key === 'result'
          ? { result: dir }
          : key === 'status'
            ? { status: dir }
            : key === 'type'
              ? { type: { sort: dir, nulls: 'last' } }
              : key === 'due' || key === 'dueat'
                ? { dueAt: { sort: dir, nulls: 'last' } }
                : { inspectedAt: { sort: dir, nulls: 'last' } };
  return [first, { id: 'asc' }];
}

type ListStatus = NonNullable<InspectionListQueryDto['status']>;
/** The figures above the list. */
const TILES: Array<{ status: ListStatus; title: string; meta?: string }> = [
  { status: 'COMPLETE', title: 'Complete' },
  { status: 'NEEDS_REVIEW', title: 'Needs review', meta: 'MADE IN THE APP' },
  { status: 'NO_NEWER_PASS', title: 'No newer pass', meta: 'FAILED OR WITH FINDINGS' },
  { status: 'REPAIR_RAISED', title: 'Repair raised', meta: 'FAILED OR WITH FINDINGS' },
  { status: 'PASSED_SINCE', title: 'Passed since', meta: 'A NEWER INSPECTION PASSED' },
  { status: 'REVIEWED', title: 'Reviewed', meta: 'BY A SUPERVISOR' },
  { status: 'EXPIRED', title: 'Expired', meta: 'MADE IN THE APP' },
  // Client forms submitted with a blank result (Truck Inventory Reports), plus re-inspections not done yet.
  { status: 'MISSING', title: 'No result', meta: 'SUBMITTED WITHOUT A RESULT' },
];

@Injectable()
export class InspectionsService {
  constructor(private readonly prisma: PrismaService) {}

  /** The signed-in user as audit fields show people ("R. CRAWFORD"). */
  async actorName(user: AuthUser) {
    const row = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: { firstName: true, lastName: true },
    });
    return asciiSafe(actorLabel(row?.firstName, row?.lastName, user.email));
  }

  /** With what the app keeps beside each client's inspection. */
  private async mapRows<T extends Parameters<InspectionsService['mapRow']>[0]>(rows: T[], open?: Map<string, FollowUp>) {
    const [marks, followed] = await Promise.all([
      marksBeside(this.prisma, rows),
      open ?? (rows.some((row) => isClientRecord('INSPECTION', row) && !['PASS', 'NOT_DONE'].includes(row.result)) ? followUps(this.prisma) : new Map<string, FollowUp>()),
    ]);
    return rows.map((row) => this.mapRow(row, { ...marks.get(row.id), followUp: followed.get(row.id) }));
  }

  private mapRow(row: {
    id: string;
    code: string;
    assetCode: string;
    assetLabel: string;
    parentTruck: string | null;
    inspectorName: string;
    inspectedAt: Date | null;
    dueAt: Date | null;
    result: FleetInspectionResult;
    status: FleetInspectionStatus;
    type: string | null;
    failedItems: Prisma.JsonValue | null;
    payrollBlocking: boolean;
    hasLinkedRepair: boolean;
    repairCode: string | null;
    workOrderId: string | null;
    workOrderCode: string | null;
    customerName: string | null;
    locationLabel: string | null;
    reviewedAt: Date | null;
    reviewedBy: string | null;
    serial?: string | null;
    source?: string | null;
    findingsSummary?: string | null;
    checklistItems?: Prisma.JsonValue | null;
    photos?: Prisma.JsonValue | null;
    actionsTaken?: Prisma.JsonValue | null;
    version?: number | null;
    parentInspectionId?: string | null;
    reInspectionId?: string | null;
    reInspectionDueAt?: Date | null;
    editReason?: string | null;
    editDetails?: string | null;
    editedBy?: string | null;
    editedAt?: Date | null;
    flags?: Prisma.JsonValue | null;
    formName?: string | null;
    submissionNumber?: string | null;
  }, beside: Partial<Marks> & { followUp?: FollowUp; notes?: InspectionNote[] } = {}) {
    const flags = flagsOf(row.flags);
    const client = clientStatus(row, beside.followUp);
    const findings = findingsOf(row.failedItems);
    // Handoff inspections have no checklist: never fill one in from the built-in list.
    const checklist = checklistOf(row.checklistItems ?? null);
    const itemsFailed = checklist.filter((c) => c.result === 'FAIL').length;
    const itemsPassed = checklist.filter((c) => c.result === 'PASS').length;
    return {
      id: row.id,
      code: row.code,
      /** The client's forms are read-only; only what the app adds beside them can change. */
      clientRecord: isClientRecord('INSPECTION', row),
      assetCode: row.assetCode,
      assetLabel: row.assetLabel,
      parentTruck: row.parentTruck,
      inspectorName: row.inspectorName,
      inspectedAt: row.inspectedAt,
      dueAt: row.dueAt,
      dateLabel: fmtShortDate(row.inspectedAt) ?? fmtShortDate(row.dueAt),
      dueLabel: buildDueLabel(row.dueAt),
      result: row.result,
      // A submitted client form with a blank result is not a missing inspection.
      resultLabel:
        row.result === 'NOT_DONE' && row.inspectedAt
          ? 'NO RESULT'
          : labelOf(row.result),
      resultTone: inspectionResultTone(row.result),
      status: row.status,
      // Nobody reviews a client's inspection: it never says "needs review".
      statusLabel:
        client?.label ??
        (row.status === 'MISSING' && row.inspectedAt
          ? 'NO RESULT'
          : labelOf(row.status)),
      statusTone: client?.tone ?? inspectionStatusTone(row.status),
      /** What came after a client's inspection that did not simply pass. */
      followUp: beside.followUp ?? null,
      type: row.type,
      itemsFailed: itemsFailed || countFailedItems(row.failedItems),
      itemsPassed,
      checklistTotal: checklist.length,
      failedItems: findings,
      findings,
      checklistItems: checklist,
      payrollBlocking: row.payrollBlocking,
      hasLinkedRepair: row.hasLinkedRepair || Boolean(beside.repairCode),
      repairCode: row.repairCode ?? beside.repairCode ?? null,
      workOrderId: row.workOrderId,
      workOrderCode: row.workOrderCode,
      customerName: row.customerName,
      locationLabel: row.locationLabel,
      reviewedAt: row.reviewedAt,
      reviewedBy: row.reviewedBy,
      ...pickSerial(row.assetCode, row.serial),
      source: row.source ?? null,
      sourceLabel: row.source ? labelOf(row.source) : null,
      findingsSummary: row.findingsSummary ?? null,
      clientResult: flags.clientResult,
      mileage: flags.mileage,
      notes: [...flags.notes, ...(beside.notes ?? [])],
      formName: row.formName ?? null,
      submissionNumber: row.submissionNumber ?? null,
      photos: Array.isArray(row.photos) ? row.photos : [],
      actionsTaken: Array.isArray(row.actionsTaken)
        ? row.actionsTaken.map((x) => String(x))
        : [],
      version: row.version ?? 1,
      parentInspectionId: row.parentInspectionId ?? null,
      reInspectionId: beside.reInspectionId ?? row.reInspectionId ?? null,
      reInspectionDueAt: beside.reInspectionDueAt ?? row.reInspectionDueAt ?? null,
      reInspectionDueLabel: buildDueLabel(beside.reInspectionDueAt ?? row.reInspectionDueAt),
      editReason: row.editReason ?? null,
      editDetails: row.editDetails ?? null,
      editedBy: row.editedBy ?? null,
      editedAt: row.editedAt ?? null,
    };
  }

  /** `truckNow`: the truck filter also finds the inspections of assets kept on that truck today (the driver's phone). */
  async list(query: InspectionListQueryDto, { truckNow = false } = {}) {
    const { page, pageSize } = parsePage(query.page, query.pageSize);
    const [open, repairs, keptOn] = await Promise.all([
      followUps(this.prisma),
      query.hasLinkedRepair != null
        ? this.prisma.fleetRepairRequest.findMany({ where: { archivedAt: null, inspectionCode: { not: null } }, select: { inspectionCode: true } })
        : [],
      truckNow && query.parentTruck?.trim() ? assetsKeptOn(this.prisma, query.parentTruck) : ([] as string[]),
    ]);
    const where = inspectionListWhere(query, { open, keptOn, linked: repairs.map((row) => row.inspectionCode!) });
    const orderBy = inspectionOrder(query.sort, query.direction);
    const skip = (page - 1) * pageSize;
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.fleetInspection.count({ where }),
      this.prisma.fleetInspection.findMany({
        where,
        orderBy,
        skip,
        take: pageSize,
      }),
    ]);
    return {
      data: paginate(
        (await this.mapRows(rows, open)).map((row) => ({ ...row, onTruckNow: keptOn.includes(row.assetCode) })),
        total,
        page,
        pageSize,
      ),
    };
  }

  /** Inspections somebody still has to look at: an app-made one to review, a client's one that did not pass and has no newer pass. */
  async openCount() {
    const open = await followUps(this.prisma);
    return this.prisma.fleetInspection.count({
      where: { archivedAt: null, OR: (['NEEDS_REVIEW', 'EXPIRED', 'NO_NEWER_PASS'] as const).map((status) => statusWhere(status, open)) },
    });
  }

  async kpi() {
    const open = await followUps(this.prisma);
    // Each figure is counted with the filter it opens, so it always equals the number of rows below it.
    const count = (status?: ListStatus) =>
      this.prisma.fleetInspection.count({ where: inspectionListWhere(status ? { status } : {}, { open }) });
    const [rowCount, typeGroups, ...counts] = await Promise.all([
      count(),
      this.prisma.fleetInspection.groupBy({
        by: ['type'],
        where: { archivedAt: null, type: { not: null } },
        orderBy: { type: 'asc' },
      }),
      ...TILES.map((tile) => count(tile.status)),
    ]);

    return {
      data: {
        types: typeGroups.map((row) => row.type as string),
        // A status no inspection has is not offered, as a figure or as a filter.
        cells: TILES.flatMap((tile, i) =>
          counts[i] || tile.status === 'COMPLETE'
            ? [
                {
                  title: tile.title,
                  value: String(counts[i]),
                  meta: tile.meta ?? `${Math.round((counts[i] / Math.max(rowCount, 1)) * 100)}% OF ${rowCount} TOTAL`,
                  filterKey: tile.status,
                },
              ]
            : [],
        ),
        emptyHints: {
          MISSING: {
            title: 'NOTHING WITHOUT A RESULT',
            subtitle: 'EVERY SUBMITTED INSPECTION HAS A RESULT.',
            actionLabel: 'VIEW ALL INSPECTIONS',
          },
          NO_NEWER_PASS: {
            title: 'NOTHING IS WAITING FOR A PASS',
            subtitle: 'EVERY ITEM THAT DID NOT PASS HAS PASSED SINCE, OR HAS A REPAIR.',
            actionLabel: 'VIEW ALL INSPECTIONS',
          },
          NEEDS_REVIEW: {
            title: 'NOTHING NEEDS REVIEW',
            subtitle: 'ALL SUBMITTED INSPECTIONS ARE CLEARED.',
            actionLabel: 'VIEW ALL INSPECTIONS',
          },
          COMPLETE: {
            title: 'NO COMPLETE INSPECTIONS',
            subtitle: 'COMPLETED INSPECTIONS WILL APPEAR HERE.',
            actionLabel: 'VIEW ALL INSPECTIONS',
          },
        },
      },
    };
  }

  async bulkMarkReviewed(dto: BulkReviewDto, reviewer: string) {
    if (!dto.ids?.length) throw new BadRequestException('ids required');
    const picked = await this.prisma.fleetInspection.findMany({
      where: { id: { in: dto.ids }, archivedAt: null },
      select: { code: true },
    });
    for (const row of picked) assertNotClientRecord('INSPECTION', row);
    const now = new Date();
    await this.prisma.fleetInspection.updateMany({
      where: { id: { in: dto.ids }, archivedAt: null },
      data: { status: 'REVIEWED', reviewedAt: now, reviewedBy: reviewer },
    });
    const rows = await this.prisma.fleetInspection.findMany({
      where: { id: { in: dto.ids } },
    });
    return {
      data: {
        updated: rows.length,
        items: await this.mapRows(rows),
      },
    };
  }

  /**
   * A manager has read an inspection made in the app that did not simply pass. `version`: the one on the screen; an edit
   * makes a new one. There is no return: an inspection keeps only its inspector's name, so nobody could be asked to correct it.
   */
  async approve(id: string, version: number, reviewer: string) {
    const row = await this.findInspection(id);
    assertNotClientRecord('INSPECTION', row);
    // Asked again in the write, so of two people at once only one is saved.
    const { count } = await this.prisma.fleetInspection.updateMany({
      where: { id: row.id, version, status: 'NEEDS_REVIEW' },
      data: { status: 'REVIEWED', reviewedAt: new Date(), reviewedBy: reviewer },
    });
    const now = await this.findInspection(row.id);
    if (!count) {
      throw now.status === 'REVIEWED'
        ? new ConflictException({ code: 'ALREADY_ACTIONED', message: `${now.reviewedBy ?? 'Someone'} already reviewed this inspection.` })
        : now.status !== 'NEEDS_REVIEW'
          ? new ConflictException({ code: 'INVALID_STATE', message: 'This inspection is not waiting for a review.' })
          : new ConflictException({ code: 'ALREADY_ACTIONED', message: 'This inspection was changed while you had it open. Check it again before you decide.' });
    }
    return { data: this.mapRow(now) };
  }

  async createCorrectiveAction(id: string, dto: CreateCorrectiveActionDto) {
    const inspection = await this.prisma.fleetInspection.findFirst({
      where: {
        archivedAt: null,
        OR: [{ id }, { code: { equals: id, mode: 'insensitive' } }],
      },
    });
    if (!inspection) throw new NotFoundException('Inspection not found');

    const { truck } = await assetNow(this.prisma, inspection.assetCode);
    const code = await nextCode(this.prisma, 'correctiveAction');
    const dueAt = parseDate(dto.dueAt);
    const action = await this.prisma.fleetCorrectiveAction.create({
      data: {
        code,
        inspectionId: inspection.id,
        inspectionCode: inspection.code,
        assetLabel: inspection.assetLabel,
        parentTruck: truck ?? inspection.parentTruck,
        rootCause: asciiSafe(dto.rootCause),
        description: asciiSafe(dto.description),
        assignedTo: asciiSafe(dto.assignedTo.toUpperCase()),
        dueAt,
        priority: dto.priority ? asciiSafe(dto.priority.toUpperCase()) : 'HIGH',
        findings: dto.findings?.length
          ? (dto.findings as unknown as Prisma.InputJsonValue)
          : Prisma.JsonNull,
      },
    });

    // A corrective action is not a repair: the inspection's status stays as it is.
    return {
      data: {
        message: `${code} saved`,
        code: action.code,
        id: action.id,
        inspectionId: action.inspectionId,
        inspectionCode: action.inspectionCode,
        assetLabel: action.assetLabel,
        rootCause: action.rootCause,
        description: action.description,
        assignedTo: action.assignedTo,
        dueAt: action.dueAt,
        dueLabel: buildDueLabel(action.dueAt),
        priority: action.priority,
      },
    };
  }

  private async findInspection(id: string) {
    const row = await this.prisma.fleetInspection.findFirst({
      where: {
        archivedAt: null,
        OR: [{ id }, { code: { equals: id, mode: 'insensitive' } }],
      },
    });
    if (!row) throw new NotFoundException('Inspection not found');
    return row;
  }

  async getById(id: string) {
    const row = await this.findInspection(id);
    const [mapped] = await this.mapRows([row]);
    if (mapped.clientRecord) mapped.notes.push(...(await notesBeside(this.prisma, row)));

    // Same order as the list's default (date newest first, then id), so Prev/Next and "N of M" match it.
    const t = row.inspectedAt;
    const above: Prisma.FleetInspectionWhereInput = t
      ? {
          OR: [
            { inspectedAt: { gt: t } },
            { inspectedAt: t, id: { lt: row.id } },
          ],
        }
      : {
          OR: [
            { inspectedAt: { not: null } },
            { inspectedAt: null, id: { lt: row.id } },
          ],
        };
    const below: Prisma.FleetInspectionWhereInput = t
      ? {
          OR: [
            { inspectedAt: { lt: t } },
            { inspectedAt: t, id: { gt: row.id } },
            { inspectedAt: null },
          ],
        }
      : { inspectedAt: null, id: { gt: row.id } };
    const live = { archivedAt: null };
    const [
      correctiveActions,
      linkedRepair,
      reInspection,
      navTotal,
      navAbove,
      navPrev,
      navNext,
      register,
    ] = await Promise.all([
      this.prisma.fleetCorrectiveAction.findMany({
        where: { inspectionId: row.id },
        orderBy: { createdAt: 'desc' },
      }),
      row.repairCode
        ? this.prisma.fleetRepairRequest.findFirst({
            where: {
              archivedAt: null,
              OR: [{ code: row.repairCode }, { inspectionCode: row.code }],
            },
          })
        : this.prisma.fleetRepairRequest.findFirst({
            where: { archivedAt: null, inspectionCode: row.code },
          }),
      mapped.reInspectionId
        ? this.prisma.fleetInspection.findFirst({
            where: { id: mapped.reInspectionId, archivedAt: null },
          })
        : Promise.resolve(null),
      this.prisma.fleetInspection.count({ where: live }),
      this.prisma.fleetInspection.count({ where: { ...live, ...above } }),
      this.prisma.fleetInspection.findFirst({
        where: { ...live, ...above },
        orderBy: [
          { inspectedAt: { sort: 'asc', nulls: 'first' } },
          { id: 'desc' },
        ],
        select: { id: true },
      }),
      this.prisma.fleetInspection.findFirst({
        where: { ...live, ...below },
        orderBy: inspectionOrder('inspected', 'desc'),
        select: { id: true },
      }),
      mapped.serial && !mapped.serialFlag
        ? Promise.resolve(null)
        : registerSerials(this.prisma, [row.assetCode]),
    ]);

    const prevId = navPrev?.id ?? null;
    const nextId = navNext?.id ?? null;
    const [item, truck, people, customers, job, later] = await Promise.all([
      row.submissionNumber ? this.itemOnForm(row.submissionNumber, row) : null,
      mapped.clientRecord && row.submissionNumber ? this.truckOnForm(row.submissionNumber, row.assetCode) : row.parentTruck,
      employeeIdsByName(this.prisma, [row.inspectorName]),
      customerIdsByName(this.prisma, [row.customerName]),
      row.workOrderId
        ? this.prisma.workOrder.findUnique({ where: { id: row.workOrderId }, select: { customer: { select: { id: true, name: true } } } })
        : null,
      // An item that did not pass may have passed since; without this the page would ask for work already done.
      row.inspectedAt && (row.result === 'FAILED' || row.result === 'PASS_WITH_FINDINGS')
        ? this.prisma.fleetInspection.findFirst({
            where: { assetCode: row.assetCode, archivedAt: null, inspectedAt: { gt: row.inspectedAt }, result: { not: 'NOT_DONE' } },
            orderBy: inspectionOrder('inspected', 'desc'),
            select: { id: true, inspectedAt: true, result: true },
          })
        : null,
    ]);

    return {
      data: {
        ...mapped,
        ...(register
          ? pickSerial(
              row.assetCode,
              row.serial,
              register.get(row.assetCode.toUpperCase()),
            )
          : {}),
        item,
        /** The asset's newest inspection, when it is newer than this one. */
        later,
        truck: truck ? { name: truck, href: `/fleet/trucks/${slug(truck)}` } : null,
        person: linked(people, row.inspectorName),
        customer: job?.customer ?? linked(customers, row.customerName),
        correctiveActions: correctiveActions.map((a) => ({
          id: a.id,
          code: a.code,
          rootCause: a.rootCause,
          description: a.description,
          assignedTo: a.assignedTo,
          dueAt: a.dueAt,
          dueLabel: buildDueLabel(a.dueAt),
          priority: a.priority,
        })),
        linkedRepair: linkedRepair
          ? {
              id: linkedRepair.id,
              code: linkedRepair.code,
              assetLabel: linkedRepair.assetLabel,
              issue: linkedRepair.issue,
              status: linkedRepair.status,
              statusLabel: labelOf(linkedRepair.status),
              priority: linkedRepair.priority,
              vendorName: linkedRepair.vendorName,
              etaLabel: linkedRepair.etaLabel,
            }
          : null,
        reInspection: reInspection
          ? {
              id: reInspection.id,
              code: reInspection.code,
              dueAt: reInspection.dueAt,
              dueLabel: buildDueLabel(reInspection.dueAt),
              status: reInspection.status,
              inspectorName: reInspection.inspectorName,
            }
          : null,
        correctiveActionRaised: correctiveActions.length > 0,
        nav: {
          index: navAbove + 1,
          total: navTotal,
          prevId,
          nextId,
          orderLabel: 'ORDERED BY DATE',
        },
        nextCode: await previewCode(this.prisma, 'inspection'),
        lockedFields: [
          'ASSET ID',
          'SERIAL NUMBER',
          'SOURCE',
          'ORIGINAL TIMESTAMP',
          'INSPECTOR',
        ],
        editReasons: [
          'DATA ENTRY ERROR',
          'WRONG ASSET',
          'DATE CORRECTION',
          'RESULT CORRECTION',
          'OTHER',
        ],
      },
    };
  }

  /**
   * What the filed form says about this one asset: its own row (name and pictures), when the form tells which row that is,
   * and the comment and picture count of the whole form. The page shows the rest from the form itself.
   */
  private async itemOnForm(submission: string, asset: { assetCode: string; assetLabel: string }) {
    const [vehicle, stored, numbered, assets] = await Promise.all([
      // Company vehicle inspections keep their answers (horn, lights, oil change, recalls ...) in their own file.
      this.prisma.$queryRaw<Array<{ fields: Record<string, unknown> | null }>>`
        SELECT payload->'fields' AS fields FROM "HandoffRecord"
        WHERE dataset = 'supp_vehicle_inspections' AND payload->>'submission_number' = ${submission}
        LIMIT 1`,
      this.prisma.$queryRaw<Array<{ key: string; fields: Record<string, unknown> | null }>>`
        SELECT "recordKey" AS key, payload->'fields' AS fields FROM "HandoffRecord"
        WHERE dataset = 'supp_fleet_inspection_details' AND payload->>'submission_number' = ${submission}
        ORDER BY payload->'source_row'
        LIMIT 200`,
      this.prisma.$queryRaw<Array<{ key: string; asset: string }>>`
        SELECT "recordKey" AS key, upper(payload->>'asset_number') AS asset FROM "HandoffRecord"
        WHERE dataset = 'supp_asset_hydro_6yr_dates' AND payload->>'submission_number' = ${submission} AND "recordKey" LIKE '%TRUCK\\_INVENTORY.csv|%'`,
      this.prisma.fleetInspection.findMany({
        where: { submissionNumber: submission, archivedAt: null },
        select: { assetCode: true, assetLabel: true },
      }),
    ]);
    const rows: FormRow[] = vehicle[0]?.fields
      ? [{ key: '', fields: vehicle[0].fields }]
      : stored.map(({ key, fields }) => ({ key, fields: fields ?? {} }));
    const row = rowOfAsset(rows, assets, new Map(numbered.map((line) => [nextLine(line.key), line.asset])), asset);
    // A form with one row is about this asset only: all of it is the item's.
    const whole = row !== null && rows.length === 1;
    const { shared, own } = splitRow(rows, row);
    const fields = rows.map((line) => line.fields);
    // The form's pictures come from the asset's photo index (the client ties a whole form's pictures to each asset on it).
    const media = fields.some((line) => Object.values(line).some(pictureId))
      ? await linkedRecordPhotos(this.prisma, 'dhs_fleet_seed', asset.assetCode)
      : [];
    const text = (value: unknown) => (typeof value === 'string' && value.trim() ? asciiSafe(value.trim()) : null);
    return {
      match: row ? (whole ? 'FORM' : 'ROW') : null,
      description: text(own['ASSET DESCRIPTION'] ?? own.DESCRIPTION),
      photos: whole ? formPhotos(fields, media) : formPhotos([own], media),
      comment: text(shared.COMMENTS),
      formPhotoCount: formPhotos(fields, media).length,
    };
  }

  /** The truck the form names. The stored one falls back to the truck the asset was on when the files came in. */
  private async truckOnForm(submission: string, assetCode: string) {
    const [line] = await this.prisma.$queryRaw<Array<{ truck: string | null }>>`
      SELECT min(upper(trim(e->>'on_truck'))) AS truck FROM "FleetAssetProfile"
      CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(profile->'inspection_history') = 'array' THEN profile->'inspection_history' ELSE '[]'::jsonb END) e
      WHERE "assetCode" = ${assetCode} AND e->>'submission_number' = ${submission} AND COALESCE(trim(e->>'on_truck'), '') <> ''`;
    return line?.truck ?? null;
  }

  async reinspect(id: string, dto: ReinspectDto, actor: string) {
    const parent = await this.findInspection(id);
    const mapped = this.mapRow(parent);
    const labels = mapped.checklistItems.map((c) => c.label);
    const failLabels = mapped.checklistItems
      .filter((c) => c.result === 'FAIL')
      .map((c) => c.label);
    // Only the parent's own checklist is re-checked; a handoff inspection has none, so nothing is made up.
    const selected = dto.includeAll
      ? labels
      : (dto.recheckLabels?.length
          ? dto.recheckLabels.map((l) => l.toUpperCase())
          : failLabels
        ).filter((l) => labels.includes(l));
    if (labels.length && !selected.length) {
      throw new BadRequestException('Select at least one item to re-check');
    }

    const { truck } = await assetNow(this.prisma, parent.assetCode);
    const code = await nextCode(this.prisma, 'inspection');
    const dueAt = parseDate(dto.dueAt);
    const inspector = dto.inspectorName?.trim()
      ? asciiSafe(dto.inspectorName.trim().toUpperCase())
      : parent.inspectorName;
    const source = dto.source?.trim()
      ? asciiSafe(dto.source.trim().toUpperCase())
      : 'WEB';
    const recheck = selected.length ? ` RE-CHECK: ${selected.join(', ')}.` : '';

    const created = await this.prisma.fleetInspection.create({
      data: {
        code,
        assetCode: parent.assetCode,
        assetLabel: parent.assetLabel,
        parentTruck: truck ?? parent.parentTruck,
        inspectorName: inspector,
        inspectedAt: null,
        dueAt,
        result: 'NOT_DONE',
        status: 'MISSING',
        type: 'RE-INSPECTION',
        serial: parent.serial,
        source,
        parentInspectionId: parent.id,
        findingsSummary: asciiSafe(
          (dto.notes?.trim()
            ? dto.notes.trim()
            : `RE-CHECK BASED ON ${parent.code}.`) + recheck,
        ),
        checklistItems: Prisma.JsonNull,
        failedItems: Prisma.JsonNull,
        flags: {
          basedOn: parent.code,
          recheckLabels: selected,
          draft: true,
          createdBy: actor,
        },
        version: 1,
      },
    });

    // The new row names its parent; a client's form is not written.
    await this.prisma.fleetInspection.updateMany({
      where: { ...NOT_CLIENT.INSPECTION, id: parent.id },
      data: { reInspectionId: created.id, reInspectionDueAt: dueAt },
    });

    return {
      data: {
        ...this.mapRow(created),
        basedOn: {
          id: parent.id,
          code: parent.code,
          result: parent.result,
          dateLabel: fmtShortDate(parent.inspectedAt),
        },
        recheckLabels: selected,
        message: asciiSafe(
          `RE-INSPECTION ${code} CREATED FOR ${parent.assetCode}.${dueAt ? ` DUE ${fmtShortDate(dueAt)}.` : ''} ASSIGNED TO ${inspector}.`,
        ),
      },
    };
  }

  async edit(id: string, dto: EditInspectionDto, editor: string) {
    if (!dto.reason?.trim() || !dto.details?.trim()) {
      throw new BadRequestException('Reason and details are required');
    }
    const row = await this.findInspection(id);
    assertNotClientRecord('INSPECTION', row);
    const before = this.mapRow(row);
    const next = editedChecklist(before.checklistItems, dto.checklistItems);
    const nextResult = editedResult(row.result, next, dto.result);

    // Left out keeps the findings; emptied clears them, but only on a pass.
    const findings = dto.findingsSummary == null ? row.findingsSummary : asciiSafe(dto.findingsSummary.trim()) || null;
    if (!findings && row.findingsSummary && nextResult !== 'PASS') throw new BadRequestException('Describe the findings');

    const now = new Date();
    const updated = await this.prisma.fleetInspection.update({
      where: { id: row.id },
      data: {
        result: nextResult,
        findingsSummary: findings,
        // No checklist on file (handoff rows): checklist and failed items stay exactly as they were.
        ...(next.changed
          ? {
              checklistItems: next.items,
              failedItems: next.items
                .filter((c) => c.result === 'FAIL')
                .map((f) => ({
                  label: f.label,
                  detail: f.detail,
                  failed: true,
                })),
            }
          : {}),
        version: (row.version ?? 1) + 1,
        // Nobody has read the changed one yet.
        ...(row.status === 'REVIEWED' || (row.status === 'COMPLETE' && nextResult !== 'PASS')
          ? { status: 'NEEDS_REVIEW', reviewedAt: null, reviewedBy: null }
          : {}),
        editReason: asciiSafe(dto.reason.trim().toUpperCase()),
        editDetails: asciiSafe(dto.details.trim()),
        editedBy: editor,
        editedAt: now,
        originalSnapshot:
          row.originalSnapshot ??
          ({
            version: row.version ?? 1,
            result: row.result,
            checklistItems: before.checklistItems,
            failedItems: row.failedItems,
            findingsSummary: row.findingsSummary,
            inspectedAt: row.inspectedAt,
          }),
      },
    });

    return {
      data: {
        ...this.mapRow(updated),
        message: asciiSafe(
          `${updated.code} UPDATED. V${row.version ?? 1} ARCHIVED.`,
        ),
      },
    };
  }

  /** Append-only note: never touches the result, checklist or edit history. */
  async addNote(id: string, text: string, by: string) {
    const note = asciiSafe(String(text ?? '').trim());
    if (!note) throw new BadRequestException('Note is required');
    const row = await this.findInspection(id);
    if (isClientRecord('INSPECTION', row)) {
      await addNoteBeside(this.prisma, row, { text: note, by, at: new Date().toISOString() });
      const [mapped] = await this.mapRows([row]);
      return { data: { ...mapped, notes: [...mapped.notes, ...(await notesBeside(this.prisma, row))], message: 'Note saved' } };
    }
    const flags = flagsOf(row.flags);
    const notes = [
      ...flags.notes,
      { text: note, by, at: new Date().toISOString() },
    ];
    const updated = await this.prisma.fleetInspection.update({
      where: { id: row.id },
      data: {
        flags: {
          ...(row.flags as Record<string, unknown> | null),
          notes,
        },
      },
    });
    return { data: { ...this.mapRow(updated), message: 'Note saved' } };
  }

  async createRepair(id: string, dto: CreateRepairFromInspectionDto) {
    const inspection = await this.findInspection(id);
    if (
      inspection.result !== 'FAILED' &&
      inspection.result !== 'PASS_WITH_FINDINGS'
    ) {
      throw new BadRequestException(
        'Only a failed inspection or one with findings raises a repair request',
      );
    }
    // A double click must not raise two.
    const open = await this.prisma.fleetRepairRequest.findFirst({
      where: {
        archivedAt: null,
        inspectionCode: inspection.code,
        status: { notIn: ['CLOSED', 'CANCELLED'] },
      },
      select: { code: true },
    });
    if (open)
      throw new BadRequestException(
        `${open.code} is already open for ${inspection.code}`,
      );
    const { truck } = await assetNow(this.prisma, inspection.assetCode);
    const code = await nextCode(this.prisma, 'inspectionRepair');
    const issue =
      dto.issue?.trim() ||
      inspection.findingsSummary ||
      `${inspection.assetLabel} FAILED INSPECTION ${inspection.code}`;
    const repair = await this.prisma.fleetRepairRequest.create({
      data: {
        code,
        assetCode: inspection.assetCode,
        assetLabel: inspection.assetLabel,
        issue: asciiSafe(issue),
        priority: dto.priority ?? 'HIGH',
        vendorName: dto.vendorName
          ? asciiSafe(dto.vendorName.toUpperCase())
          : null,
        assignedName: dto.assignedName
          ? asciiSafe(dto.assignedName.toUpperCase())
          : inspection.inspectorName,
        status: 'OPEN',
        parentTruck: truck ?? inspection.parentTruck,
        inspectionCode: inspection.code,
      },
    });
    // The repair names the inspection; a client's form is not written.
    await this.prisma.fleetInspection.updateMany({
      where: { ...NOT_CLIENT.INSPECTION, id: inspection.id },
      data: {
        hasLinkedRepair: true,
        repairCode: repair.code,
        status: 'REPAIR_RAISED',
      },
    });
    return {
      data: {
        id: repair.id,
        code: repair.code,
        message: asciiSafe(`${repair.code} CREATED FROM ${inspection.code}`),
      },
    };
  }

  /** The client's form names (from the data) plus RE-INSPECTION; new web records use these. */
  private async inspectionTypes() {
    const rows = await this.prisma.fleetInspection.groupBy({
      by: ['type'],
      where: { archivedAt: null, type: { not: null } },
      orderBy: { type: 'asc' },
    });
    return [
      ...new Set([...rows.map((row) => row.type as string), 'RE-INSPECTION']),
    ];
  }

  /** Inspectors, types and re-inspection parents for a new record. Assets come from the asset register (assets API). */
  async formOptions() {
    const [inspectorRows, failed, employees, types] = await Promise.all([
      this.prisma.fleetInspection.findMany({
        where: { archivedAt: null },
        distinct: ['inspectorName'],
        select: { inspectorName: true },
      }),
      this.prisma.fleetInspection.findMany({
        where: { archivedAt: null, result: 'FAILED' },
        orderBy: inspectionOrder('inspected', 'desc'),
        take: 500,
      }),
      this.prisma.employee.findMany({
        where: { archivedAt: null, status: 'ACTIVE' },
        select: { firstName: true, lastName: true, displayName: true },
      }),
      this.inspectionTypes(),
    ]);

    const trucks = await assetsNow(this.prisma, failed.map((row) => row.assetCode));
    const inspectors = new Set(
      inspectorRows
        .map((row) => row.inspectorName)
        .filter((n) => n && n !== 'UNKNOWN'),
    );
    for (const employee of employees) {
      inspectors.add(
        employee.displayName?.trim() ||
          shortName(employee.firstName, employee.lastName),
      );
    }

    return {
      data: {
        inspectors: [...inspectors].sort(),
        types,
        sources: ['WEB', 'MOBILE_APP'],
        failedInspections: failed.map((row) => {
          const mapped = this.mapRow(row);
          return {
            id: row.id,
            code: row.code,
            assetCode: row.assetCode,
            assetLabel: row.assetLabel,
            serial: mapped.serial,
            parentTruck: trucks.get(row.assetCode)?.truck ?? row.parentTruck,
            inspectorName: row.inspectorName,
            dateLabel: mapped.dateLabel,
            resultLabel: mapped.clientResult ?? mapped.resultLabel,
            failedItems: mapped.checklistItems
              .filter((item) => item.result === 'FAIL')
              .map((item) => item.label),
          };
        }),
      },
    };
  }

  async createRecord(dto: CreateInspectionRecordDto) {
    const inspectedAt = parseDate(dto.inspectedAt);
    if (!inspectedAt)
      throw new BadRequestException('Date and time are required');
    if (inspectedAt.getTime() > Date.now() + DAY_MS) throw new BadRequestException('The inspection date is in the future');
    // No checklist for the asset type: the inspector records the result and the findings in words.
    const picked = dto.checklistItems?.length ? null : dto.result;
    if (!dto.checklistItems?.length && !picked) {
      throw new BadRequestException(
        'Mark the checklist, or pick the overall result',
      );
    }
    if (picked && picked !== 'PASS' && !dto.findingsSummary?.trim()) {
      throw new BadRequestException('Describe the findings');
    }

    const parent = dto.parentInspectionId
      ? await this.prisma.fleetInspection.findFirst({
          where: { id: dto.parentInspectionId, archivedAt: null },
        })
      : null;
    if (dto.parentInspectionId && !parent) {
      throw new NotFoundException('Parent inspection not found');
    }

    const assetCode = asciiSafe(
      (parent?.assetCode ?? dto.assetCode).trim().toUpperCase(),
    );
    const [profile, register] = await Promise.all([
      this.prisma.$queryRaw<Array<{ serial: string | null }>>`
        SELECT COALESCE(NULLIF(profile->>'serial', ''), profile->>'serial_number') AS serial
        FROM "FleetAssetProfile" WHERE "assetCode" = ${assetCode} LIMIT 1`,
      registerSerials(this.prisma, [assetCode]),
    ]);
    // Keep the real serial when there is one; a phone-shaped or code-only value is not stored.
    const serial = pickSerial(
      assetCode,
      parent?.serial,
      profile[0]?.serial,
      register.get(assetCode),
      dto.serial,
    );

    const checklist = (dto.checklistItems ?? []).map((item) => {
      const result = checklistResult(item.result);
      if (!result) {
        throw new BadRequestException('Mark every checklist item Pass, Fail, or N/A');
      }
      const note = item.note?.trim() ? asciiSafe(item.note.trim()) : undefined;
      return {
        label: asciiSafe(item.label.trim().toUpperCase()),
        result,
        note,
        tag: item.tag ? asciiSafe(item.tag.trim().toUpperCase()) : undefined,
        detail: note
          ? note.toUpperCase()
          : result === 'FAIL'
            ? 'FAILED'
            : result === 'N/A'
              ? 'NOT APPLICABLE'
              : 'PASSED',
      };
    });
    const failed = checklist.filter((item) => item.result === 'FAIL');
    const result: FleetInspectionResult =
      picked ?? (failed.length ? 'FAILED' : 'PASS');
    const status: FleetInspectionStatus =
      result === 'PASS' ? 'COMPLETE' : 'NEEDS_REVIEW';
    const code = await nextCode(this.prisma, 'inspection');
    const dueAt =
      dto.reinspectionRequired && dto.reinspectionDueAt
        ? parseDate(dto.reinspectionDueAt)
        : null;

    const created = await this.prisma.fleetInspection.create({
      data: {
        code,
        assetCode,
        assetLabel: asciiSafe(
          (parent?.assetLabel ?? dto.assetLabel ?? assetCode)
            .trim()
            .toUpperCase(),
        ),
        // The truck the asset is on now (from the asset register), not the truck on an old inspection.
        parentTruck: dto.parentTruck?.trim()
          ? asciiSafe(dto.parentTruck.trim())
          : ((await assetNow(this.prisma, assetCode)).truck ?? parent?.parentTruck ?? null),
        serial: serial.serialFlag
          ? null
          : serial.serial
            ? asciiSafe(serial.serial)
            : null,
        inspectorName: asciiSafe(dto.inspectorName.trim().toUpperCase()),
        inspectedAt,
        dueAt,
        reInspectionDueAt: dueAt,
        parentInspectionId: parent?.id ?? null,
        result,
        status,
        type: dto.type,
        source: dto.source,
        findingsSummary: dto.findingsSummary?.trim()
          ? asciiSafe(dto.findingsSummary.trim())
          : null,
        checklistItems: checklist.length
          ? (checklist as unknown as Prisma.InputJsonValue)
          : Prisma.JsonNull,
        failedItems: failed.map((item) => ({
          label: item.label,
          detail: item.detail,
          failed: true,
        })),
        photos: (dto.photoUrls ?? []).map((url) => ({
          url,
        })),
        flags: {
          outOfService: Boolean(dto.markOutOfService),
          reinspectionRequired: Boolean(dto.reinspectionRequired),
          incidentReference: dto.incidentReference
            ? asciiSafe(dto.incidentReference.trim().toUpperCase())
            : null,
          basedOn: parent?.code ?? null,
        },
        actionsTaken: [
          ...(dto.markOutOfService ? ['MARKED OUT OF SERVICE'] : []),
          ...(dto.reinspectionRequired ? ['RE-INSPECTION REQUIRED'] : []),
        ],
        version: 1,
      },
    });

    if (parent) {
      await this.prisma.fleetInspection.updateMany({
        where: { ...NOT_CLIENT.INSPECTION, id: parent.id },
        data: { reInspectionId: created.id },
      });
    }

    let repair: { id: string; code: string } | null = null;
    if (dto.createRepair && result !== 'PASS') {
      const raised = await this.createRepair(created.id, {
        issue: dto.findingsSummary?.trim() || undefined,
        priority: 'HIGH',
        assignedName: dto.inspectorName,
      });
      repair = { id: raised.data.id, code: raised.data.code };
    }

    const fresh = await this.findInspection(created.id);
    return {
      data: {
        ...this.mapRow(fresh),
        repair,
        message: asciiSafe(`${code} SAVED.`),
      },
    };
  }
}
