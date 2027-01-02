import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  EquipmentEnforcement,
  EquipmentPerUnit,
  EquipmentRuleStatus,
  Prisma,
} from '@prisma/client';
import { paginate, parsePage } from '../../common/utils/pagination.util';
import { PrismaService } from '../../prisma/prisma.service';
import { ReadinessService } from '../readiness/readiness.service';
import { overridesOf, ruleAppliesTo, typeOfJob, type OverrideRow } from './rule-applies';

export { ruleAppliesTo };
import {
  AddCustomerOverrideDto,
  CopyEquipmentRuleDto,
  CreateEquipmentRuleDto,
  EquipmentRuleListQueryDto,
  UpdateEquipmentRuleDto,
} from './dto/equipment-rule.dto';
import { nextCode } from '../../common/services/next-code';

function asciiSafe(s: string) {
  return s
    .replace(/\uFFFD/g, '')
    .replace(/[·•]/g, ' - ')
    .replace(/[—–−]/g, '-')
    .replace(/[^\x09\x0A\x0D\x20-\x7E]/g, '');
}

function enforcementLabel(e: EquipmentEnforcement) {
  if (e === 'BLOCKS_DISPATCH') return 'Blocks Dispatch';
  if (e === 'WARNING') return 'Warning';
  return 'Informational';
}

function enforcementTone(e: EquipmentEnforcement) {
  if (e === 'BLOCKS_DISPATCH') return 'danger';
  if (e === 'WARNING') return 'warning';
  return 'muted';
}

@Injectable()
export class EquipmentRulesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly readiness: ReadinessService,
  ) {}

  /**
   * The job types: WorkOrder.jobType split on ";" (combined jobs list several), or the type of a job made in the
   * app (`typeOfJob`), with how many work orders carry each.
   */
  async jobTypes() {
    const rows = await this.prisma.$queryRaw<
      Array<{ jobType: string; workOrders: number }>
    >`
      SELECT upper(btrim(t)) AS "jobType", count(*)::int AS "workOrders"
      FROM "WorkOrder" w, unnest(string_to_array(COALESCE(NULLIF(w."jobType", ''), CASE WHEN w."recordKind" IS NULL THEN w."category" END), ';')) t
      WHERE w."archivedAt" IS NULL AND btrim(t) <> ''
      GROUP BY 1 ORDER BY 2 DESC, 1`;
    return rows;
  }

  private mapRow(row: {
    id: string;
    code: string;
    equipment: string;
    qty: number;
    per: EquipmentPerUnit;
    enforcement: EquipmentEnforcement;
    substitutes: string | null;
    appliesTo: string;
    condition: string | null;
    jobType: string;
    status: EquipmentRuleStatus;
    overrides: Prisma.JsonValue | null;
  }) {
    const overrides = overridesOf(row.overrides);
    return {
      id: row.id,
      code: row.code,
      equipment: row.equipment,
      qty: row.qty,
      per: row.per,
      perLabel: row.per.charAt(0) + row.per.slice(1).toLowerCase(),
      enforcement: row.enforcement,
      enforcementLabel: enforcementLabel(row.enforcement),
      enforcementTone: enforcementTone(row.enforcement),
      substitutes: row.substitutes,
      appliesTo: row.appliesTo,
      condition: row.condition,
      jobType: row.jobType,
      status: row.status,
      statusLabel: row.status,
      hasOverride: overrides.length > 0,
      overrides,
    };
  }

  async list(query: EquipmentRuleListQueryDto) {
    const { page, pageSize, skip } = parsePage(query.page, query.pageSize);
    const q = query.q?.trim();
    const where: Prisma.EquipmentRuleWhereInput = {
      archivedAt: null,
      ...(query.jobType?.trim()
        ? { jobType: { equals: query.jobType.trim(), mode: 'insensitive' } }
        : {}),
      ...(query.enforcement ? { enforcement: query.enforcement } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(q
        ? {
            OR: [
              { equipment: { contains: q, mode: 'insensitive' } },
              { jobType: { contains: q, mode: 'insensitive' } },
              { substitutes: { contains: q, mode: 'insensitive' } },
              { appliesTo: { contains: q, mode: 'insensitive' } },
              { code: { contains: q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const sort = (query.sort ?? 'jobType').toLowerCase();
    const orderBy: Prisma.EquipmentRuleOrderByWithRelationInput[] =
      sort === 'equipment'
        ? [{ equipment: 'asc' }, { jobType: 'asc' }, { id: 'asc' }]
        : sort === 'enforcement'
          ? [{ enforcement: 'asc' }, { jobType: 'asc' }, { id: 'asc' }]
          : [{ jobType: 'asc' }, { equipment: 'asc' }, { id: 'asc' }];

    const [total, counts, rows] = await Promise.all([
      this.prisma.equipmentRule.count({ where }),
      // Group headers count every matching rule of the job type, not only this page's.
      this.prisma.equipmentRule.groupBy({
        by: ['jobType'],
        where,
        _count: { _all: true },
      }),
      this.prisma.equipmentRule.findMany({
        where,
        orderBy,
        skip,
        take: pageSize,
      }),
    ]);

    const items = rows.map((r) => this.mapRow(r));
    const groupsMap = new Map<string, typeof items>();
    for (const item of items) {
      const list = groupsMap.get(item.jobType) ?? [];
      list.push(item);
      groupsMap.set(item.jobType, list);
    }
    const countOf = new Map(counts.map((c) => [c.jobType, c._count._all]));
    const groups = [...groupsMap.entries()].map(([jobType, rules]) => ({
      jobType,
      count: countOf.get(jobType) ?? rules.length,
      rules,
    }));

    return {
      data: {
        ...paginate(items, total, page, pageSize),
        groups,
      },
    };
  }

  async kpi() {
    const [rows, jobTypes] = await Promise.all([
      this.prisma.equipmentRule.findMany({
        where: { archivedAt: null },
        select: {
          status: true,
          jobType: true,
          enforcement: true,
          overrides: true,
        },
      }),
      this.jobTypes(),
    ]);
    const active = rows.filter((r) => r.status === 'ACTIVE');
    const jobTypesWithRules = new Set(
      active.map((r) => r.jobType.toUpperCase()),
    );
    const allJobTypes = new Set([
      ...jobTypes.map((j) => j.jobType),
      ...jobTypesWithRules,
    ]);
    const uncovered = [...allJobTypes].filter((j) => !jobTypesWithRules.has(j));
    const blocking = active.filter(
      (r) => r.enforcement === 'BLOCKS_DISPATCH',
    ).length;
    const overrideCustomers = new Set<string>();
    let overrideCount = 0;
    for (const r of rows) {
      for (const o of overridesOf(r.overrides)) {
        overrideCount += 1;
        if (o.customerId) overrideCustomers.add(o.customerId);
      }
    }
    const plural = (n: number, one: string, many: string) =>
      `${n} ${n === 1 ? one : many}`;

    return {
      data: {
        cells: [
          {
            title: 'Active Rules',
            value: String(active.length),
            meta: `ACROSS ${plural(jobTypesWithRules.size, 'JOB TYPE', 'JOB TYPES')}`,
          },
          {
            title: 'Job Types Covered',
            value: `${jobTypesWithRules.size} OF ${allJobTypes.size}`,
            meta:
              uncovered.length > 0
                ? `${uncovered.length} ${uncovered.length === 1 ? 'HAS' : 'HAVE'} NO RULES`
                : 'ALL COVERED',
          },
          {
            title: 'Marked Blocks Dispatch',
            value: String(blocking),
            // The work order page shows the rules against its trucks; dispatch and checkout don't stop on them.
            meta: 'NOT ENFORCED YET',
          },
          {
            title: 'Customer Overrides',
            value: String(overrideCount),
            meta: `ACROSS ${plural(overrideCustomers.size, 'CUSTOMER', 'CUSTOMERS')}`,
          },
        ],
      },
    };
  }

  async insights() {
    const [rules, jobTypes] = await Promise.all([
      this.prisma.equipmentRule.findMany({
        where: { archivedAt: null, status: 'ACTIVE' },
        select: { jobType: true },
      }),
      this.jobTypes(),
    ]);

    // Nothing records which equipment a job or truck actually has, so no job
    // can be shown as blocked and no truck as missing items.
    const currentlyBlocking: Array<{
      id: string;
      code: string;
      customerName: string;
      missing: string;
      dateLabel: string;
    }> = [];
    const covered = new Set(rules.map((r) => r.jobType.toUpperCase()));
    const coverageGaps = jobTypes
      .filter((j) => !covered.has(j.jobType))
      .map((j) => ({
        jobType: j.jobType,
        message: `${j.workOrders.toLocaleString('en-US')} WORK ORDERS - NO RULES DEFINED`,
      }));

    // No per-truck equipment absence log exists yet, so nothing to rank.
    const mostMissed: Array<{
      truck: string;
      driver: string;
      items: Array<{ equipment: string; absences: number }>;
    }> = [];

    return {
      data: {
        currentlyBlocking: {
          count: currentlyBlocking.length,
          items: currentlyBlocking,
          inventoryNote: null,
        },
        coverageGaps: {
          count: coverageGaps.length,
          items: coverageGaps,
        },
        mostMissed: {
          title: 'MOST-MISSED BY TRUCK - LAST 30 DAYS',
          items: mostMissed,
        },
      },
    };
  }

  async getById(id: string) {
    const row = await this.prisma.equipmentRule.findFirst({
      where: {
        archivedAt: null,
        OR: [{ id }, { code: { equals: id, mode: 'insensitive' } }],
      },
    });
    if (!row) throw new NotFoundException('Equipment rule not found');
    return { data: this.mapRow(row) };
  }

  async create(dto: CreateEquipmentRuleDto) {
    if (!dto.equipment?.trim() || !dto.jobType?.trim()) {
      throw new BadRequestException('Equipment and job type are required');
    }
    const row = await this.prisma.equipmentRule.create({
      data: {
        code: await nextCode(this.prisma, 'equipmentRule'),
        equipment: asciiSafe(dto.equipment.trim().toUpperCase()),
        qty: dto.qty ?? 1,
        per: dto.per ?? 'JOB',
        enforcement: dto.enforcement ?? 'BLOCKS_DISPATCH',
        substitutes: dto.substitutes ? asciiSafe(dto.substitutes.trim()) : null,
        appliesTo: dto.appliesTo
          ? asciiSafe(dto.appliesTo.trim().toUpperCase())
          : 'ALL JOBS',
        condition: dto.condition ? asciiSafe(dto.condition.trim()) : null,
        jobType: dto.jobType.trim().toUpperCase(),
        status: dto.status ?? 'ACTIVE',
      },
    });
    return { data: this.mapRow(row) };
  }

  async update(id: string, dto: UpdateEquipmentRuleDto) {
    const existing = await this.prisma.equipmentRule.findFirst({
      where: { id, archivedAt: null },
    });
    if (!existing) throw new NotFoundException('Equipment rule not found');
    const row = await this.prisma.equipmentRule.update({
      where: { id },
      data: {
        ...(dto.equipment !== undefined
          ? { equipment: asciiSafe(dto.equipment.trim().toUpperCase()) }
          : {}),
        ...(dto.qty !== undefined ? { qty: dto.qty } : {}),
        ...(dto.per !== undefined ? { per: dto.per } : {}),
        ...(dto.enforcement !== undefined
          ? { enforcement: dto.enforcement }
          : {}),
        ...(dto.substitutes !== undefined
          ? {
              substitutes: dto.substitutes
                ? asciiSafe(dto.substitutes.trim())
                : null,
            }
          : {}),
        ...(dto.appliesTo !== undefined
          ? { appliesTo: asciiSafe(dto.appliesTo.trim().toUpperCase()) || 'ALL JOBS' }
          : {}),
        ...(dto.condition !== undefined
          ? {
              condition: dto.condition ? asciiSafe(dto.condition.trim()) : null,
            }
          : {}),
        ...(dto.jobType !== undefined
          ? { jobType: dto.jobType.trim().toUpperCase() }
          : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
      },
    });
    return { data: this.mapRow(row) };
  }

  async deactivate(id: string) {
    const existing = await this.prisma.equipmentRule.findFirst({
      where: { id, archivedAt: null },
    });
    if (!existing) throw new NotFoundException('Equipment rule not found');
    const row = await this.prisma.equipmentRule.update({
      where: { id },
      data: { status: 'INACTIVE' },
    });
    return { data: this.mapRow(row) };
  }

  async copy(id: string, dto: CopyEquipmentRuleDto) {
    const existing = await this.prisma.equipmentRule.findFirst({
      where: { id, archivedAt: null },
    });
    if (!existing) throw new NotFoundException('Equipment rule not found');
    if (!dto.jobType?.trim()) {
      throw new BadRequestException('Job type is required');
    }
    const row = await this.prisma.equipmentRule.create({
      data: {
        code: await nextCode(this.prisma, 'equipmentRule'),
        equipment: existing.equipment,
        qty: existing.qty,
        per: existing.per,
        enforcement: existing.enforcement,
        substitutes: existing.substitutes,
        appliesTo: existing.appliesTo,
        condition: existing.condition,
        jobType: dto.jobType.trim().toUpperCase(),
        status: 'ACTIVE',
        overrides: existing.overrides ?? Prisma.JsonNull,
      },
    });
    return { data: this.mapRow(row) };
  }

  async addOverride(id: string, dto: AddCustomerOverrideDto) {
    const existing = await this.prisma.equipmentRule.findFirst({
      where: { id, archivedAt: null },
    });
    if (!existing) throw new NotFoundException('Equipment rule not found');
    const customer = await this.prisma.customer.findFirst({
      where: { id: dto.customerId, archivedAt: null },
      select: { id: true, name: true },
    });
    if (!customer) throw new NotFoundException('Customer not found');

    const current = overridesOf(existing.overrides);
    const next: OverrideRow[] = [
      ...current.filter((o) => o.customerId !== customer.id),
      {
        customerId: customer.id,
        customerName: customer.name.toUpperCase(),
        qty: dto.qty,
        standardQty: existing.qty,
      },
    ];
    const row = await this.prisma.equipmentRule.update({
      where: { id },
      data: { overrides: next as unknown as Prisma.InputJsonValue },
    });
    return { data: this.mapRow(row) };
  }

  async affectedWorkOrders(id: string) {
    const rule = await this.prisma.equipmentRule.findFirst({
      where: { id, archivedAt: null },
    });
    if (!rule) throw new NotFoundException('Equipment rule not found');
    // Work orders whose job type (one of its ";" parts) is the rule's job type.
    const matches = await this.prisma.$queryRaw<
      Array<{ id: string; total: number }>
    >`
      SELECT w.id, count(*) OVER ()::int AS total
      FROM "WorkOrder" w
      WHERE w."archivedAt" IS NULL
        AND EXISTS (SELECT 1 FROM unnest(string_to_array(COALESCE(NULLIF(w."jobType", ''), CASE WHEN w."recordKind" IS NULL THEN w."category" END), ';')) t WHERE upper(btrim(t)) = upper(${rule.jobType}))
      ORDER BY w."updatedAt" DESC, w.id
      LIMIT 20`;
    const workOrders = await this.prisma.workOrder.findMany({
      where: { id: { in: matches.map((m) => m.id) } },
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      include: { customer: { select: { name: true } } },
    });
    const items = workOrders.map((wo) => ({
      id: wo.id,
      code: wo.code,
      customerName: wo.customer.name.toUpperCase(),
      title: (wo.title ?? wo.jobType ?? '—').toUpperCase(),
      status: wo.status,
    }));
    return {
      data: {
        ruleId: rule.id,
        equipment: rule.equipment,
        jobType: rule.jobType,
        total: matches[0]?.total ?? 0,
        items,
      },
    };
  }

  /**
   * Whether the rule applies to the work order (its job type), and if so whether the equipment is on its trucks or on
   * the job: the same answer as the work order page.
   */
  async testAgainstWorkOrder(id: string, workOrderId: string) {
    const rule = await this.prisma.equipmentRule.findFirst({
      where: { id, archivedAt: null },
    });
    if (!rule) throw new NotFoundException('Equipment rule not found');
    const key = workOrderId.trim();
    const wo = await this.prisma.workOrder.findFirst({
      where: {
        archivedAt: null,
        OR: [{ id: key }, { code: { equals: key, mode: 'insensitive' } }],
      },
      include: { customer: { select: { name: true } } },
    });
    if (!wo) throw new NotFoundException('Work order not found');
    const applies = ruleAppliesTo(rule.jobType, typeOfJob(wo));
    const found = applies ? (await this.readiness.job(wo.id)).data.required.find((row) => row.id === rule.id) : undefined;
    return {
      data: {
        ok: true,
        applies,
        workOrderCode: wo.code,
        customerName: wo.customer.name.toUpperCase(),
        equipment: rule.equipment,
        enforcement: enforcementLabel(rule.enforcement),
        result: !applies
          ? `RULE DOESN'T APPLY TO WO ${wo.code}: ITS JOB TYPE IS ${typeOfJob(wo)?.trim().toUpperCase() || 'NOT SET'}, THE RULE IS FOR ${rule.jobType}`
          : found
            ? `RULE APPLIES TO WO ${wo.code} (${rule.jobType}). ${rule.equipment}: ${found.label}${found.assets.length ? ` (${found.assets.join(', ')})` : ' ON ITS TRUCKS OR ON THE JOB'}`
            : `RULE APPLIES TO WO ${wo.code} (${rule.jobType}), BUT IT IS INACTIVE`,
      },
    };
  }
}

