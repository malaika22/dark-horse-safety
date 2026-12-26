import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  FleetInspectionResult,
  FleetInspectionStatus,
  Prisma,
} from '@prisma/client';
import { paginate, parsePage } from '../../common/utils/pagination.util';
import { PrismaService } from '../../prisma/prisma.service';
import {
  asciiSafe,
  buildDueLabel,
  cmpField,
  countFailedItems,
  dateRangeWhere,
  DAY_MS,
  findingsOf,
  fmtShortDate,
  labelOf,
  shortName,
  parseDate,
  type FindingRow,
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

type ChecklistItem = {
  label: string;
  detail: string;
  result: 'PASS' | 'FAIL' | 'N/A';
  note?: string;
  tag?: string;
};

const PRE_JOB_CHECKS: Array<{ label: string; tag?: string }> = [
  { label: 'SENSOR RESPONSE' },
  { label: 'ALARM TEST' },
  { label: 'BATTERY LEVEL' },
  { label: 'CALIBRATION CURRENT' },
  { label: 'PHYSICAL CONDITION' },
  { label: 'DISPLAY / SCREEN LEGIBLE', tag: 'PRE-JOB' },
  { label: 'BUMP TEST CURRENT', tag: 'PRE-JOB' },
  { label: 'CARRYING CASE / HOLSTER PRESENT', tag: 'PRE-JOB' },
];

const MONTHLY_CHECKS: Array<{ label: string; tag?: string }> = [
  ...PRE_JOB_CHECKS,
  { label: 'ZERO CALIBRATION CHECK', tag: 'MONTHLY' },
  { label: 'SENSOR CROSS-SENSITIVITY', tag: 'MONTHLY' },
];

const ANNUAL_CHECKS: Array<{ label: string; tag?: string }> = [
  ...MONTHLY_CHECKS,
  { label: 'FULL SENSOR REPLACEMENT CHECK', tag: 'ANNUAL' },
  { label: 'HOUSING INTEGRITY TEST', tag: 'ANNUAL' },
];

const POST_INCIDENT_CHECKS: Array<{ label: string; tag?: string }> = [
  ...ANNUAL_CHECKS,
  { label: 'DATALOG / EVENT LOG DOWNLOADED', tag: 'POST-INCIDENT' },
  { label: 'PEAK EXPOSURE READING REVIEWED', tag: 'POST-INCIDENT' },
];

const FORM_CHECKLISTS: Record<string, Array<{ label: string; tag?: string }>> = {
  'PRE-JOB': PRE_JOB_CHECKS,
  MONTHLY: MONTHLY_CHECKS,
  ANNUAL: ANNUAL_CHECKS,
  'POST-INCIDENT': POST_INCIDENT_CHECKS,
  'RE-INSPECTION': PRE_JOB_CHECKS,
};

const INSPECTION_TYPES = [
  'MONTHLY',
  'PRE-JOB',
  'ANNUAL',
  'POST-INCIDENT',
  'RE-INSPECTION',
];

const DEFAULT_CHECKLIST: Array<{ label: string; passDetail: string; failDetail: string }> = [
  {
    label: 'SENSOR RESPONSE',
    passDetail: 'SENSOR RESPONDED WITHIN RANGE TO TEST GAS.',
    failDetail: 'H2S SENSOR SHOWED NO RESPONSE. READING 0 PPM VS 25 PPM CAL GAS.',
  },
  {
    label: 'CALIBRATION CURRENT',
    passDetail: 'CALIBRATION CERTIFICATE IS WITHIN SCHEDULE.',
    failDetail: 'LAST CERTIFICATION EXPIRED. SENSOR MODULE FLAGGED FOR REPLACEMENT.',
  },
  {
    label: 'ALARM TEST',
    passDetail: 'BOTH AUDIO AND VISUAL ALARMS ACTIVATED WITHIN 2 SECS.',
    failDetail: 'ALARM DID NOT ACTIVATE WITHIN REQUIRED WINDOW.',
  },
  {
    label: 'BATTERY LEVEL',
    passDetail: '87%. ESTIMATED 4+ DAYS AT CURRENT USAGE.',
    failDetail: 'BATTERY BELOW MINIMUM OPERATING THRESHOLD.',
  },
  {
    label: 'PHYSICAL CONDITION',
    passDetail: 'NO CRACKS, CORROSION OR DAMAGE. HOUSING INTACT.',
    failDetail: 'HOUSING DAMAGE OR LOOSE CLIPS DETECTED.',
  },
];

function buildChecklist(failedLabels: string[]): ChecklistItem[] {
  const failed = new Set(failedLabels.map((l) => l.toUpperCase()));
  return DEFAULT_CHECKLIST.map((item) => {
    const isFail = failed.has(item.label);
    return {
      label: item.label,
      detail: isFail ? item.failDetail : item.passDetail,
      result: isFail ? 'FAIL' : 'PASS',
    };
  });
}

function checklistOf(value: Prisma.JsonValue | null): ChecklistItem[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((x) => x && typeof x === 'object')
    .map((x): ChecklistItem | null => {
      const row = x as Record<string, unknown>;
      const label = String(row.label ?? '');
      if (!label) return null;
      const raw = String(row.result ?? 'PASS').toUpperCase();
      const result: ChecklistItem['result'] =
        raw === 'FAIL' ? 'FAIL' : raw === 'N/A' || raw === 'NA' ? 'N/A' : 'PASS';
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

const norm = (value: unknown) => String(value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** The answers on one form line, minus signatures, photos and links. */
function answersOf(fields: Record<string, unknown>) {
  return Object.entries(fields)
    .map(([label, value]) => ({ label: asciiSafe(label.toUpperCase()), value: asciiSafe(String(value ?? '').trim()) }))
    .filter(
      (row) =>
        row.value &&
        !/SIGNATURE|PICTURE|PHOTO/.test(row.label) &&
        !/^https?:\/\//i.test(row.value),
    );
}

export function answersForAsset(lines: Array<Record<string, unknown>>, assetLabel: string) {
  const label = norm(assetLabel);
  const description = (fields: Record<string, unknown>) => norm(fields['ASSET DESCRIPTION'] ?? fields.DESCRIPTION);
  // One set of answers shared by every given line, else null.
  const shared = (rows: Array<Record<string, unknown>>, drop: string[] = []) => {
    const sets = new Map(
      rows.map((fields) => {
        const answers = answersOf(fields).filter((row) => !drop.includes(row.label));
        return [JSON.stringify(answers), answers] as const;
      }),
    );
    return sets.size === 1 ? [...sets.values()][0] : null;
  };
  if (lines.length <= 1) return shared(lines) ?? [];
  const described = lines.filter((fields) => {
    const value = description(fields);
    return value !== '' && (value === label || value.replace(/S$/, '') === label);
  });
  // Otherwise only answers every line of the form shares (the descriptions differ per line).
  return (
    (described.length ? shared(described) : null) ??
    shared(lines, ['ASSET DESCRIPTION', 'DESCRIPTION']) ??
    []
  );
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

@Injectable()
export class InspectionsService {
  constructor(private readonly prisma: PrismaService) {}

  private async ensureDetailFields() {
    const stale = await this.prisma.fleetInspection.findMany({
      where: { archivedAt: null, serial: null },
      take: 50,
    });
    for (const row of stale) {
      const findings = findingsOf(row.failedItems);
      const failLabels = findings
        .filter((f) => f.failed !== false)
        .map((f) => f.label);
      const checklist = buildChecklist(failLabels);
      await this.prisma.fleetInspection.update({
        where: { id: row.id },
        data: {
          checklistItems: checklist as unknown as Prisma.InputJsonValue,
          serial: row.serial ?? `SN-${row.assetCode}`,
          source: row.source ?? 'MOBILE_APP',
          findingsSummary:
            row.findingsSummary ??
            (failLabels.length
              ? asciiSafe(
                  checklist
                    .filter((c) => c.result === 'FAIL')
                    .map((c) => c.detail)
                    .join(' '),
                )
              : null),
        },
      });
    }
  }

  private async ensureSeed() {
    return;
    const count = await this.prisma.fleetInspection.count();
    if (count > 0) {
      await this.ensureDetailFields();
      return;
    }

    const [workOrders, customers, employees] = await Promise.all([
      this.prisma.workOrder.findMany({
        where: { archivedAt: null },
        orderBy: { updatedAt: 'desc' },
        take: 12,
        include: {
          customer: { select: { id: true, name: true } },
          location: { select: { name: true, county: true } },
        },
      }),
      this.prisma.customer.findMany({
        where: { archivedAt: null },
        orderBy: { updatedAt: 'desc' },
        take: 8,
        select: { id: true, name: true },
      }),
      this.prisma.employee.findMany({
        where: {
          archivedAt: null,
          status: 'ACTIVE',
          assignedTruck: { not: null },
        },
        orderBy: { updatedAt: 'desc' },
        take: 10,
        select: { firstName: true, lastName: true, assignedTruck: true },
      }),
    ]);

    const trucks =
      employees.length > 0
        ? employees.map((e) =>
            asciiSafe((e.assignedTruck ?? 'TRUCK').toUpperCase()),
          )
        : ['TRUCK 101', 'TRUCK 204', 'TRUCK 318', 'TRUCK 422'];
    const inspectors =
      employees.length > 0
        ? employees.map((e) => shortName(e.firstName, e.lastName))
        : ['J. SMITH', 'M. JOHNSON', 'R. DAVIS', 'K. WILSON'];
    const customerNames =
      customers.length > 0
        ? customers.map((c) => asciiSafe(c.name.toUpperCase()))
        : ['PIONEER NATURAL RESOURCES', 'EOG RESOURCES', 'DEVON ENERGY'];

    const now = new Date();
    const day = (offset: number) => new Date(now.getTime() + offset * DAY_MS);

    const inspectionDefs: Array<{
      result: FleetInspectionResult;
      status: FleetInspectionStatus;
      type: string;
      assetCode: string;
      assetLabel: string;
      itemsFailed: number;
      payrollBlocking: boolean;
      hasLinkedRepair: boolean;
      inspectedOffset?: number;
      dueOffset: number;
    }> = [
      {
        result: 'FAILED',
        status: 'NEEDS_REVIEW',
        type: 'UNIT INSPECTION',
        assetCode: 'GAS-001',
        assetLabel: '4-GAS MONITOR - TRUCK 101',
        itemsFailed: 3,
        payrollBlocking: true,
        hasLinkedRepair: false,
        inspectedOffset: -2,
        dueOffset: -5,
      },
      {
        result: 'FAILED',
        status: 'REPAIR_RAISED',
        type: 'TRUCK SAFETY',
        assetCode: 'SCBA-002',
        assetLabel: 'SCBA SET - TRUCK 204',
        itemsFailed: 2,
        payrollBlocking: false,
        hasLinkedRepair: true,
        inspectedOffset: -1,
        dueOffset: -3,
      },
      {
        result: 'PASS',
        status: 'COMPLETE',
        type: 'UNIT INSPECTION',
        assetCode: 'TRP-003',
        assetLabel: 'TRIPOD AND WINCH',
        itemsFailed: 0,
        payrollBlocking: false,
        hasLinkedRepair: false,
        inspectedOffset: -7,
        dueOffset: 30,
      },
      {
        result: 'PASS_WITH_FINDINGS',
        status: 'NEEDS_REVIEW',
        type: 'EQUIPMENT CHECK',
        assetCode: 'HAR-004',
        assetLabel: 'RETRIEVAL HARNESS',
        itemsFailed: 1,
        payrollBlocking: false,
        hasLinkedRepair: false,
        inspectedOffset: -4,
        dueOffset: 14,
      },
      {
        result: 'NOT_DONE',
        status: 'MISSING',
        type: 'ANNUAL DOT',
        assetCode: 'TRK-318',
        assetLabel: 'TRUCK 318',
        itemsFailed: 0,
        payrollBlocking: true,
        hasLinkedRepair: false,
        dueOffset: -10,
      },
      {
        result: 'NOT_DONE',
        status: 'EXPIRED',
        type: 'UNIT INSPECTION',
        assetCode: 'FEX-006',
        assetLabel: 'FIRE EXTINGUISHER 20LB',
        itemsFailed: 0,
        payrollBlocking: false,
        hasLinkedRepair: false,
        dueOffset: -21,
      },
      {
        result: 'PASS',
        status: 'REVIEWED',
        type: 'UNIT INSPECTION',
        assetCode: 'FAK-007',
        assetLabel: 'FIRST AID KIT',
        itemsFailed: 0,
        payrollBlocking: false,
        hasLinkedRepair: false,
        inspectedOffset: -14,
        dueOffset: 60,
      },
      {
        result: 'FAILED',
        status: 'NEEDS_REVIEW',
        type: 'EQUIPMENT CHECK',
        assetCode: 'H2S-008',
        assetLabel: 'PERSONAL H2S MONITOR',
        itemsFailed: 4,
        payrollBlocking: true,
        hasLinkedRepair: false,
        inspectedOffset: -1,
        dueOffset: 7,
      },
      {
        result: 'PASS',
        status: 'COMPLETE',
        type: 'TRUCK SAFETY',
        assetCode: 'TRK-422',
        assetLabel: 'TRUCK 422',
        itemsFailed: 0,
        payrollBlocking: false,
        hasLinkedRepair: false,
        inspectedOffset: -3,
        dueOffset: 45,
      },
      {
        result: 'NOT_DONE',
        status: 'NEEDS_REVIEW',
        type: 'ANNUAL DOT',
        assetCode: 'TRK-101',
        assetLabel: 'TRUCK 101',
        itemsFailed: 0,
        payrollBlocking: false,
        hasLinkedRepair: false,
        dueOffset: 5,
      },
      {
        result: 'PASS_WITH_FINDINGS',
        status: 'COMPLETE',
        type: 'UNIT INSPECTION',
        assetCode: 'MGD-011',
        assetLabel: 'MULTI-GAS DETECTOR',
        itemsFailed: 1,
        payrollBlocking: false,
        hasLinkedRepair: false,
        inspectedOffset: -6,
        dueOffset: 90,
      },
      {
        result: 'FAILED',
        status: 'EXPIRED',
        type: 'EQUIPMENT CHECK',
        assetCode: 'CAL-012',
        assetLabel: 'CALIBRATION KIT',
        itemsFailed: 2,
        payrollBlocking: false,
        hasLinkedRepair: false,
        inspectedOffset: -30,
        dueOffset: -15,
      },
    ];

    await this.prisma.fleetInspection.createMany({
      data: inspectionDefs.map((def, i) => {
        const wo = workOrders[i % Math.max(workOrders.length, 1)];
        const truck = trucks[i % trucks.length]!;
        const inspector = inspectors[i % inspectors.length]!;
        const failLabels =
          def.itemsFailed > 0
            ? DEFAULT_CHECKLIST.slice(0, Math.min(def.itemsFailed, 3)).map(
                (c) => c.label,
              )
            : def.result === 'PASS_WITH_FINDINGS'
              ? []
              : [];
        const checklist = buildChecklist(failLabels);
        const failedItems: FindingRow[] | undefined =
          failLabels.length > 0
            ? checklist
                .filter((c) => c.result === 'FAIL')
                .map((c) => ({
                  label: c.label,
                  detail: c.detail,
                  failed: true,
                }))
            : def.result === 'PASS_WITH_FINDINGS'
              ? [
                  {
                    label: 'LABEL FADED',
                    detail: 'REPLACE ASSET TAG',
                    failed: false,
                  },
                ]
              : undefined;
        const findingsSummary =
          failLabels.length > 0
            ? asciiSafe(
                checklist
                  .filter((c) => c.result === 'FAIL')
                  .map((c) => c.detail)
                  .join(' '),
              )
            : null;
        return {
          code: `INS-${String(i + 1).padStart(4, '0')}`,
          assetCode: def.assetCode,
          assetLabel: asciiSafe(def.assetLabel),
          parentTruck: truck,
          inspectorName: inspector,
          inspectedAt:
            def.inspectedOffset != null ? day(def.inspectedOffset) : null,
          dueAt: day(def.dueOffset),
          result: def.result,
          status: def.status,
          type: def.type,
          failedItems: failedItems
            ? (failedItems as unknown as Prisma.InputJsonValue)
            : Prisma.JsonNull,
          checklistItems: checklist as unknown as Prisma.InputJsonValue,
          findingsSummary,
          serial: `MA219-${String(4000 + i).padStart(6, '0')}`,
          source: i % 3 === 0 ? 'WEB' : 'MOBILE_APP',
          photos:
            failLabels.length > 0
              ? ([
                  {
                    caption: 'SENSOR DISPLAY - 0 PPM READING',
                    takenAt: 'JUN 12, 06:38',
                    gps: '32.7801, -96.8000',
                  },
                  {
                    caption: 'UNIT LABEL SHOWING CALIBRATION DATE',
                    takenAt: 'JUN 12, 06:39',
                    gps: '32.7801, -96.8000',
                  },
                ] as unknown as Prisma.InputJsonValue)
              : Prisma.JsonNull,
          actionsTaken:
            failLabels.length > 0
              ? ([
                  `UNIT REMOVED FROM ${truck}`,
                  def.hasLinkedRepair
                    ? `REPAIR REQUEST CREATED - REP-${String(i + 1).padStart(4, '0')}`
                    : 'AWAITING REPAIR REQUEST',
                ] as unknown as Prisma.InputJsonValue)
              : Prisma.JsonNull,
          payrollBlocking: def.payrollBlocking,
          hasLinkedRepair: def.hasLinkedRepair,
          repairCode: def.hasLinkedRepair
            ? `REP-${String(i + 1).padStart(4, '0')}`
            : null,
          workOrderId: wo?.id ?? null,
          workOrderCode: wo?.code ?? null,
          customerName: wo?.customer?.name
            ? asciiSafe(wo.customer.name.toUpperCase())
            : customerNames[i % customerNames.length]!,
          locationLabel: wo?.location?.name
            ? asciiSafe(wo.location.name.toUpperCase())
            : null,
          reviewedAt: def.status === 'REVIEWED' ? day(-1) : null,
          reviewedBy: def.status === 'REVIEWED' ? 'FLEET ADMIN' : null,
          version: 1,
        };
      }),
    });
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
  }) {
    const findings = findingsOf(row.failedItems);
    // Handoff inspections have no checklist: never fill one in from the built-in list.
    const checklist = checklistOf(row.checklistItems ?? null);
    const itemsFailed = checklist.filter((c) => c.result === 'FAIL').length;
    const itemsPassed = checklist.filter((c) => c.result === 'PASS').length;
    return {
      id: row.id,
      code: row.code,
      assetCode: row.assetCode,
      assetLabel: row.assetLabel,
      parentTruck: row.parentTruck,
      inspectorName: row.inspectorName,
      inspectedAt: row.inspectedAt,
      dueAt: row.dueAt,
      dateLabel: fmtShortDate(row.inspectedAt) ?? fmtShortDate(row.dueAt),
      dueLabel: buildDueLabel(row.dueAt),
      result: row.result,
      resultLabel: labelOf(row.result),
      resultTone: inspectionResultTone(row.result),
      status: row.status,
      statusLabel: labelOf(row.status),
      statusTone: inspectionStatusTone(row.status),
      type: row.type,
      itemsFailed: itemsFailed || countFailedItems(row.failedItems),
      itemsPassed,
      checklistTotal: checklist.length,
      failedItems: findings,
      findings,
      checklistItems: checklist,
      payrollBlocking: row.payrollBlocking,
      hasLinkedRepair: row.hasLinkedRepair,
      repairCode: row.repairCode,
      workOrderId: row.workOrderId,
      workOrderCode: row.workOrderCode,
      customerName: row.customerName,
      locationLabel: row.locationLabel,
      reviewedAt: row.reviewedAt,
      reviewedBy: row.reviewedBy,
      serial: row.serial ?? null,
      source: row.source ?? 'MOBILE_APP',
      sourceLabel: labelOf(row.source ?? 'MOBILE_APP'),
      findingsSummary: row.findingsSummary ?? null,
      photos: Array.isArray(row.photos) ? row.photos : [],
      actionsTaken: Array.isArray(row.actionsTaken)
        ? row.actionsTaken.map((x) => String(x))
        : [],
      version: row.version ?? 1,
      parentInspectionId: row.parentInspectionId ?? null,
      reInspectionId: row.reInspectionId ?? null,
      reInspectionDueAt: row.reInspectionDueAt ?? null,
      reInspectionDueLabel: buildDueLabel(row.reInspectionDueAt),
      editReason: row.editReason ?? null,
      editDetails: row.editDetails ?? null,
      editedBy: row.editedBy ?? null,
      editedAt: row.editedAt ?? null,
    };
  }

  async list(query: InspectionListQueryDto) {
    await this.ensureSeed();
    const { page, pageSize } = parsePage(query.page, query.pageSize);
    const dir = query.direction === 'asc' ? 'asc' : 'desc';
    const q = query.q?.trim();
    const dateRange = dateRangeWhere(query.from, query.to);
    const where: Prisma.FleetInspectionWhereInput = {
      archivedAt: null,
      ...(query.status ? { status: query.status } : {}),
      ...(query.result ? { result: query.result } : {}),
      ...(query.type?.trim() ? { type: query.type.trim() } : {}),
      ...(query.asset?.trim()
        ? {
            OR: [
              {
                assetLabel: {
                  contains: query.asset.trim(),
                  mode: 'insensitive',
                },
              },
              {
                assetCode: { contains: query.asset.trim(), mode: 'insensitive' },
              },
            ],
          }
        : {}),
      ...(query.parentTruck?.trim()
        ? {
            parentTruck: {
              contains: query.parentTruck.trim(),
              mode: 'insensitive',
            },
          }
        : {}),
      ...(query.inspector?.trim()
        ? {
            inspectorName: {
              contains: query.inspector.trim(),
              mode: 'insensitive',
            },
          }
        : {}),
      ...(query.hasLinkedRepair != null
        ? { hasLinkedRepair: query.hasLinkedRepair }
        : {}),
      ...(query.payrollBlocking != null
        ? { payrollBlocking: query.payrollBlocking }
        : {}),
      // Matches the Date column: inspectedAt, falling back to dueAt when not yet inspected.
      ...(dateRange
        ? {
            AND: [
              {
                OR: [
                  { inspectedAt: dateRange },
                  { inspectedAt: null, dueAt: dateRange },
                ],
              },
            ],
          }
        : {}),
      ...(q
        ? {
            OR: [
              { code: { contains: q, mode: 'insensitive' } },
              { assetLabel: { contains: q, mode: 'insensitive' } },
              { assetCode: { contains: q, mode: 'insensitive' } },
              { parentTruck: { contains: q, mode: 'insensitive' } },
              { inspectorName: { contains: q, mode: 'insensitive' } },
              { customerName: { contains: q, mode: 'insensitive' } },
              { workOrderCode: { contains: q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const sort = (query.sort ?? 'dueAt').toLowerCase();
    const orderBy: Prisma.FleetInspectionOrderByWithRelationInput =
      sort === 'asset' ? { assetLabel: dir }
      : sort === 'inspector' ? { inspectorName: dir }
      : sort === 'result' ? { result: dir }
      : sort === 'status' ? { status: dir }
      : sort === 'inspected' ? { inspectedAt: dir }
      : { dueAt: dir };
    const skip = (page - 1) * pageSize;
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.fleetInspection.count({ where }),
      this.prisma.fleetInspection.findMany({ where, orderBy, skip, take: pageSize }),
    ]);
    return { data: paginate(rows.map((r) => this.mapRow(r)), total, page, pageSize) };
  }

  async kpi() {
    await this.ensureSeed();
    const where = { archivedAt: null, parentInspectionId: null };
    const [groups, typeGroups] = await Promise.all([
      this.prisma.fleetInspection.groupBy({
        by: ['status'],
        where,
        _count: { _all: true },
      }),
      this.prisma.fleetInspection.groupBy({
        by: ['type'],
        where: { archivedAt: null, type: { not: null } },
        orderBy: { type: 'asc' },
      }),
    ]);
    const countOf = (status: FleetInspectionStatus) =>
      groups.find((row) => row.status === status)?._count._all ?? 0;
    const complete = countOf('COMPLETE');
    const needsReview = countOf('NEEDS_REVIEW');
    const missing = countOf('MISSING');
    const rowCount = groups.reduce((sum, row) => sum + row._count._all, 0);
    const total = Math.max(rowCount, 1);

    return {
      data: {
        types: typeGroups.map((row) => row.type as string),
        cells: [
          {
            title: 'Complete',
            value: String(complete),
            meta: `${Math.round((complete / total) * 100)}% OF ${rowCount} TOTAL`,
            filterKey: 'COMPLETE',
          },
          {
            title: 'Needs Review',
            value: String(needsReview),
            meta: 'FLAGS RAISED',
            filterKey: 'NEEDS_REVIEW',
          },

          {
            title: 'Missing',
            value: String(missing),
            meta: missing > 0 ? `${Math.round((missing / total) * 100)}% OF ${rowCount} TOTAL` : 'NONE MISSING',
            filterKey: 'MISSING',
          },
        ],
        emptyHints: {
          MISSING: {
            title: 'NO MISSING INSPECTIONS',
            subtitle: 'ALL REQUIRED INSPECTIONS HAVE BEEN SUBMITTED.',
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

  async bulkMarkReviewed(dto: BulkReviewDto) {
    await this.ensureSeed();
    if (!dto.ids?.length) throw new BadRequestException('ids required');
    const now = new Date();
    const reviewer = dto.reviewedBy?.trim()
      ? asciiSafe(dto.reviewedBy.trim().toUpperCase())
      : 'FLEET ADMIN';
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
        items: rows.map((r) => this.mapRow(r)),
      },
    };
  }

  async createCorrectiveAction(id: string, dto: CreateCorrectiveActionDto) {
    await this.ensureSeed();
    const inspection = await this.prisma.fleetInspection.findFirst({
      where: {
        archivedAt: null,
        OR: [{ id }, { code: { equals: id, mode: 'insensitive' } }],
      },
    });
    if (!inspection) throw new NotFoundException('Inspection not found');

    const count = await this.prisma.fleetCorrectiveAction.count();
    const code = `CA-${String(count + 1).padStart(4, '0')}`;
    const dueAt = parseDate(dto.dueAt);
    const action = await this.prisma.fleetCorrectiveAction.create({
      data: {
        code,
        inspectionId: inspection.id,
        inspectionCode: inspection.code,
        assetLabel: inspection.assetLabel,
        parentTruck: inspection.parentTruck,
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

    await this.prisma.fleetInspection.update({
      where: { id: inspection.id },
      data: { status: 'REPAIR_RAISED' },
    });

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
    await this.ensureSeed();
    const row = await this.findInspection(id);
    const mapped = this.mapRow(row);

    const navWhere = { archivedAt: null, parentInspectionId: null };
    const [correctiveActions, linkedRepair, reInspection, navTotal, navPrev, navNext] =
      await Promise.all([
        this.prisma.fleetCorrectiveAction.findMany({
          where: { inspectionId: row.id },
          orderBy: { createdAt: 'desc' },
        }),
        row.repairCode
          ? this.prisma.fleetRepairRequest.findFirst({
              where: {
                archivedAt: null,
                OR: [
                  { code: row.repairCode },
                  { inspectionCode: row.code },
                ],
              },
            })
          : this.prisma.fleetRepairRequest.findFirst({
              where: { archivedAt: null, inspectionCode: row.code },
            }),
        row.reInspectionId
          ? this.prisma.fleetInspection.findFirst({
              where: { id: row.reInspectionId, archivedAt: null },
            })
          : Promise.resolve(null),
        this.prisma.fleetInspection.count({ where: navWhere }),
        row.inspectedAt
          ? this.prisma.fleetInspection.findFirst({
              where: { ...navWhere, inspectedAt: { gt: row.inspectedAt } },
              orderBy: { inspectedAt: 'asc' },
              select: { id: true },
            })
          : Promise.resolve(null),
        row.inspectedAt
          ? this.prisma.fleetInspection.findFirst({
              where: { ...navWhere, inspectedAt: { lt: row.inspectedAt } },
              orderBy: { inspectedAt: 'desc' },
              select: { id: true },
            })
          : Promise.resolve(null),
      ]);

    const prevId = navPrev?.id ?? null;
    const nextId = navNext?.id ?? null;
    const recordedAnswers = mapped.checklistItems.length
      ? []
      : await this.recordedAnswers(row.submissionNumber, row.assetLabel);

    return {
      data: {
        ...mapped,
        recordedAnswers,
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
              dueLabel: buildDueLabel(reInspection.dueAt),
              status: reInspection.status,
              inspectorName: reInspection.inspectorName,
            }
          : null,
        correctiveActionRaised: correctiveActions.length > 0,
        nav: {
          index: 1,
          total: navTotal,
          prevId,
          nextId,
          orderLabel: 'ORDERED BY DATE',
        },
        nextCode: `INS-${String((await this.prisma.fleetInspection.count()) + 1).padStart(4, '0')}`,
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
   * What the tech wrote on the handoff form (supplement fleet_inspection_details), for an inspection with no
   * checklist. A form lists several assets with no asset number per line, so lines are matched by description;
   * when they still differ the answers can't be tied to this asset and none are shown.
   */
  private async recordedAnswers(submission: string | null, assetLabel: string) {
    if (!submission) return [];
    const rows = await this.prisma.$queryRaw<Array<{ fields: Record<string, unknown> | null }>>`
      SELECT payload->'fields' AS fields FROM "HandoffRecord"
      WHERE dataset = 'supp_fleet_inspection_details' AND payload->>'submission_number' = ${submission}
      LIMIT 200`;
    return answersForAsset(rows.map((row) => row.fields ?? {}), assetLabel);
  }

  async reinspect(id: string, dto: ReinspectDto) {
    await this.ensureSeed();
    const parent = await this.findInspection(id);
    const mapped = this.mapRow(parent);
    const failLabels = mapped.checklistItems
      .filter((c) => c.result === 'FAIL')
      .map((c) => c.label);
    // A handoff inspection has no checklist, so its re-inspection gets the full app checklist.
    const includeAll = dto.includeAll || !mapped.checklistItems.length;
    const selected = includeAll
      ? (mapped.checklistItems.length ? mapped.checklistItems : buildChecklist([])).map((c) => c.label)
      : (dto.recheckLabels?.length ? dto.recheckLabels : failLabels).map((l) =>
          l.toUpperCase(),
        );
    if (!selected.length) {
      throw new BadRequestException('Select at least one item to re-check');
    }

    const count = await this.prisma.fleetInspection.count();
    const code = `INS-${String(count + 1).padStart(4, '0')}`;
    const dueAt =
      parseDate(dto.dueAt) ?? new Date(Date.now() + 7 * DAY_MS);
    const inspector =
      dto.inspectorName?.trim()
        ? asciiSafe(dto.inspectorName.trim().toUpperCase())
        : parent.inspectorName;
    const source = dto.source?.trim()
      ? asciiSafe(dto.source.trim().toUpperCase())
      : parent.source ?? 'MOBILE_APP';
    const checklist = buildChecklist(
      selected.filter((l) => failLabels.includes(l) || includeAll),
    ).map((item) =>
      selected.includes(item.label)
        ? item
        : { ...item, result: 'PASS' as const, detail: item.detail },
    );
    const recheckChecklist = includeAll
      ? buildChecklist([])
      : buildChecklist(selected);

    const created = await this.prisma.fleetInspection.create({
      data: {
        code,
        assetCode: parent.assetCode,
        assetLabel: parent.assetLabel,
        parentTruck: parent.parentTruck,
        inspectorName: inspector,
        inspectedAt: null,
        dueAt,
        result: 'NOT_DONE',
        status: 'MISSING',
        type: 'RE-INSPECTION',
        serial: parent.serial,
        source,
        parentInspectionId: parent.id,
        findingsSummary: dto.notes?.trim()
          ? asciiSafe(dto.notes.trim())
          : asciiSafe(`RE-CHECK BASED ON ${parent.code}`),
        checklistItems: (includeAll
          ? buildChecklist([])
          : recheckChecklist) as unknown as Prisma.InputJsonValue,
        failedItems: Prisma.JsonNull,
        flags: {
          basedOn: parent.code,
          recheckLabels: selected,
          draft: true,
        } as unknown as Prisma.InputJsonValue,
        version: 1,
      },
    });

    await this.prisma.fleetInspection.update({
      where: { id: parent.id },
      data: {
        reInspectionId: created.id,
        reInspectionDueAt: dueAt,
      },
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
          `RE-INSPECTION ${code} CREATED FOR ${parent.assetCode}. DUE ${fmtShortDate(dueAt)} - ASSIGNED TO ${inspector}.`,
        ),
        checklistPreview: checklist,
      },
    };
  }

  async edit(id: string, dto: EditInspectionDto) {
    await this.ensureSeed();
    if (!dto.reason?.trim() || !dto.details?.trim()) {
      throw new BadRequestException('Reason and details are required');
    }
    const row = await this.findInspection(id);
    const before = this.mapRow(row);
    const nextChecklist = dto.checklistItems?.length
      ? before.checklistItems.map((item) => {
          const patch = dto.checklistItems!.find(
            (p) => p.label.toUpperCase() === item.label.toUpperCase(),
          );
          if (!patch) return item;
          const result =
            String(patch.result ?? item.result).toUpperCase() === 'FAIL'
              ? 'FAIL'
              : 'PASS';
          return {
            ...item,
            result,
            note: patch.note ?? item.note,
            detail: patch.note?.trim() || item.detail,
          };
        })
      : before.checklistItems;

    const failed = nextChecklist.filter((c) => c.result === 'FAIL');
    let nextResult: FleetInspectionResult = row.result;
    if (dto.result) {
      const r = dto.result.toUpperCase();
      if (
        r === 'PASS' ||
        r === 'FAILED' ||
        r === 'NOT_DONE' ||
        r === 'PASS_WITH_FINDINGS'
      ) {
        nextResult = r as FleetInspectionResult;
      }
    } else if (failed.length === 0) {
      nextResult = 'PASS';
    } else {
      nextResult = 'FAILED';
    }

    const editor = dto.editedBy?.trim()
      ? asciiSafe(dto.editedBy.trim().toUpperCase())
      : 'FLEET ADMIN';
    const now = new Date();
    const updated = await this.prisma.fleetInspection.update({
      where: { id: row.id },
      data: {
        result: nextResult,
        findingsSummary: dto.findingsSummary?.trim()
          ? asciiSafe(dto.findingsSummary.trim())
          : row.findingsSummary,
        checklistItems: nextChecklist as unknown as Prisma.InputJsonValue,
        failedItems: failed.map((f) => ({
          label: f.label,
          detail: f.detail,
          failed: true,
        })) as unknown as Prisma.InputJsonValue,
        version: (row.version ?? 1) + 1,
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
            findingsSummary: row.findingsSummary,
            inspectedAt: row.inspectedAt,
          } as unknown as Prisma.InputJsonValue),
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

  async createRepair(id: string, dto: CreateRepairFromInspectionDto) {
    await this.ensureSeed();
    const inspection = await this.findInspection(id);
    const count = await this.prisma.fleetRepairRequest.count();
    const code = `RR-${String(2000 + count + 1).padStart(4, '0')}`;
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
        parentTruck: inspection.parentTruck,
        inspectionCode: inspection.code,
      },
    });
    await this.prisma.fleetInspection.update({
      where: { id: inspection.id },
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

  async formOptions() {
    await this.ensureSeed();
    const [inspections, failed, employees] = await Promise.all([
      this.prisma.fleetInspection.findMany({
        where: { archivedAt: null },
        select: {
          assetCode: true,
          assetLabel: true,
          serial: true,
          parentTruck: true,
          inspectorName: true,
        },
        orderBy: { updatedAt: 'desc' },
        take: 200,
      }),
      this.prisma.fleetInspection.findMany({
        where: { archivedAt: null, result: 'FAILED' },
        orderBy: { inspectedAt: 'desc' },
        take: 40,
      }),
      this.prisma.employee.findMany({
        where: { archivedAt: null, status: 'ACTIVE' },
        select: { firstName: true, lastName: true, displayName: true },
        orderBy: { lastName: 'asc' },
        take: 80,
      }),
    ]);

    const assets = new Map<
      string,
      { assetCode: string; assetLabel: string; serial: string | null; parentTruck: string | null }
    >();
    const inspectors = new Set<string>();
    for (const row of inspections) {
      if (!assets.has(row.assetCode)) {
        assets.set(row.assetCode, {
          assetCode: row.assetCode,
          assetLabel: row.assetLabel,
          serial: row.serial,
          parentTruck: row.parentTruck,
        });
      }
      if (row.inspectorName) inspectors.add(row.inspectorName);
    }
    for (const employee of employees) {
      inspectors.add(
        employee.displayName?.trim() ||
          shortName(employee.firstName, employee.lastName),
      );
    }

    return {
      data: {
        assets: [...assets.values()],
        inspectors: [...inspectors].sort(),
        types: INSPECTION_TYPES,
        sources: ['MOBILE_APP', 'WEB'],
        checklists: FORM_CHECKLISTS,
        failedInspections: failed.map((row) => {
          const mapped = this.mapRow(row);
          return {
            id: row.id,
            code: row.code,
            assetCode: row.assetCode,
            assetLabel: row.assetLabel,
            serial: row.serial,
            parentTruck: row.parentTruck,
            inspectorName: row.inspectorName,
            dateLabel: mapped.dateLabel,
            resultLabel: mapped.resultLabel,
            failedItems: mapped.checklistItems
              .filter((item) => item.result === 'FAIL')
              .map((item) => item.label),
          };
        }),
      },
    };
  }

  async createRecord(dto: CreateInspectionRecordDto) {
    await this.ensureSeed();
    const inspectedAt = parseDate(dto.inspectedAt);
    if (!inspectedAt) throw new BadRequestException('Date and time are required');
    if (!dto.checklistItems?.length) {
      throw new BadRequestException('Checklist is required');
    }

    const parent = dto.parentInspectionId
      ? await this.prisma.fleetInspection.findFirst({
          where: { id: dto.parentInspectionId, archivedAt: null },
        })
      : null;
    if (dto.parentInspectionId && !parent) {
      throw new NotFoundException('Parent inspection not found');
    }

    const known =
      parent ??
      (await this.prisma.fleetInspection.findFirst({
        where: { assetCode: dto.assetCode.trim(), archivedAt: null },
        orderBy: { updatedAt: 'desc' },
      }));

    const checklist = dto.checklistItems.map((item) => {
      const raw = item.result.toUpperCase();
      const result: ChecklistItem['result'] =
        raw === 'FAIL' ? 'FAIL' : raw === 'N/A' || raw === 'NA' ? 'N/A' : 'PASS';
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
    const result: FleetInspectionResult = failed.length ? 'FAILED' : 'PASS';
    const status: FleetInspectionStatus = failed.length ? 'NEEDS_REVIEW' : 'COMPLETE';
    const count = await this.prisma.fleetInspection.count();
    const code = `INS-${String(count + 1).padStart(4, '0')}`;
    const dueAt =
      dto.reinspectionRequired && dto.reinspectionDueAt
        ? parseDate(dto.reinspectionDueAt)
        : null;

    const created = await this.prisma.fleetInspection.create({
      data: {
        code,
        assetCode: asciiSafe((known?.assetCode ?? dto.assetCode).trim().toUpperCase()),
        assetLabel: asciiSafe(
          (known?.assetLabel ?? dto.assetLabel ?? dto.assetCode).trim().toUpperCase(),
        ),
        parentTruck: known?.parentTruck ?? (dto.parentTruck ? asciiSafe(dto.parentTruck.trim()) : null),
        serial: known?.serial ?? (dto.serial ? asciiSafe(dto.serial.trim()) : null),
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
        checklistItems: checklist as unknown as Prisma.InputJsonValue,
        failedItems: failed.map((item) => ({
          label: item.label,
          detail: item.detail,
          failed: true,
        })) as unknown as Prisma.InputJsonValue,
        photos: (dto.photoUrls ?? []).map((url) => ({ url })) as unknown as Prisma.InputJsonValue,
        flags: {
          outOfService: Boolean(dto.markOutOfService),
          reinspectionRequired: Boolean(dto.reinspectionRequired),
          incidentReference: dto.incidentReference
            ? asciiSafe(dto.incidentReference.trim().toUpperCase())
            : null,
          basedOn: parent?.code ?? null,
        } as unknown as Prisma.InputJsonValue,
        actionsTaken: [
          ...(dto.markOutOfService ? ['MARKED OUT OF SERVICE'] : []),
          ...(dto.reinspectionRequired ? ['RE-INSPECTION REQUIRED'] : []),
        ] as unknown as Prisma.InputJsonValue,
        version: 1,
      },
    });

    if (parent) {
      await this.prisma.fleetInspection.update({
        where: { id: parent.id },
        data: { reInspectionId: created.id },
      });
    }

    let repair: { id: string; code: string } | null = null;
    if (dto.createRepair && failed.length) {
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
