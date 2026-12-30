import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { CrmRecordStatus, Prisma } from '@prisma/client';
import { isManagerRole, refuseUnlessManager } from '../../auth/guards/admin.guard';
import { CodeGeneratorService } from '../../common/services/code-generator.service';
import {
  ExportService,
  isoDate,
  userLabel,
} from '../../common/services/export.service';
import {
  containsCi,
  orderByFrom,
  paginate,
  parsePage,
} from '../../common/utils/pagination.util';
import { parseCrmRecordStatus } from '../../common/utils/crm-status.util';
import { PrismaService } from '../../prisma/prisma.service';
import { priceKey } from '../price-list/price-list.join';
import {
  CreatePricingRuleDto,
  PricingRuleListQueryDto,
  UpdatePricingRuleDto,
} from './dto/pricing-rule.dto';

const SORT_MAP: Record<string, string> = {
  serviceItem: 'serviceItem',
  code: 'code',
  rate: 'rate',
  createdAt: 'createdAt',
  status: 'status',
  effectiveFrom: 'effectiveFrom',
};

function userShortLabel(
  user?: {
    firstName?: string | null;
    lastName?: string | null;
    email?: string | null;
  } | null,
) {
  if (!user) return '—';
  const first = user.firstName?.trim();
  const last = user.lastName?.trim();
  if (first && last) return `${first.charAt(0)}. ${last}`.toUpperCase();
  return (first || last || user.email || '—').toUpperCase();
}

function isoDay(value?: Date | null) {
  if (!value) return '—';
  return value.toISOString().slice(0, 10);
}

/** "$1,200.00"; "—" when empty. */
export function pricingMoney(value: Prisma.Decimal | number | null | undefined) {
  if (value == null) return '—';
  const n = Number(value);
  if (Number.isNaN(n)) return '—';
  return n.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

@Injectable()
export class PricingRulesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly codes: CodeGeneratorService,
    private readonly exportService: ExportService,
  ) {}

  private where(query: PricingRuleListQueryDto): Prisma.PricingRuleWhereInput {
    const and: Prisma.PricingRuleWhereInput[] = [];
    if (!query.includeArchived) and.push({ archivedAt: null });
    if (query.customerId) and.push({ customerId: query.customerId });
    // Exact match: options are the stored values, and contains would also pull in longer names.
    if (query.serviceItem)
      and.push({ serviceItem: { equals: query.serviceItem, mode: 'insensitive' } });
    if (query.rateType)
      and.push({ rateType: { equals: query.rateType, mode: 'insensitive' } });
    const status = parseCrmRecordStatus(query.status);
    if (status) and.push({ status });
    // Rules in effect at some point in the range; a rule with no start or end date is open on that side.
    if (query.effectiveTo)
      and.push({ OR: [{ effectiveFrom: null }, { effectiveFrom: { lte: new Date(query.effectiveTo) } }] });
    if (query.effectiveFrom)
      and.push({ OR: [{ effectiveTo: null }, { effectiveTo: { gte: new Date(query.effectiveFrom) } }] });
    if (query.q?.trim()) {
      const q = query.q.trim();
      and.push({
        OR: [
          { serviceItem: containsCi(q) },
          { code: containsCi(q) },
          { notes: containsCi(q) },
          { customer: { name: containsCi(q) } },
        ],
      });
    }
    return and.length ? { AND: and } : {};
  }

  private listOrderBy(
    sort?: string,
    direction?: 'asc' | 'desc',
  ): Prisma.PricingRuleOrderByWithRelationInput[] {
    const dir = direction === 'asc' ? 'asc' : 'desc';
    if (sort === 'customer') return [{ customer: { name: dir } }, { id: 'asc' }];
    return orderByFrom(sort, direction, SORT_MAP, {
      createdAt: 'desc',
    }) as Prisma.PricingRuleOrderByWithRelationInput[];
  }

  async list(query: PricingRuleListQueryDto) {
    const { page, pageSize, skip, take } = parsePage(query.page, query.pageSize);
    const where = this.where(query);
    const [total, items] = await this.prisma.$transaction([
      this.prisma.pricingRule.count({ where }),
      this.prisma.pricingRule.findMany({
        where,
        skip,
        take,
        orderBy: this.listOrderBy(query.sort, query.direction),
        include: {
          customer: { select: { id: true, name: true, code: true } },
          owner: {
            select: { id: true, firstName: true, lastName: true, email: true },
          },
        },
      }),
    ]);
    // The item on the price list, and what everybody else pays for it.
    const named = { archivedAt: null, name: { in: items.map((rule) => rule.serviceItem.trim()), mode: 'insensitive' as const } };
    const [listed, listPrices] = await Promise.all([
      this.prisma.netSuiteItemMapping.findMany({ where: named, select: { id: true, name: true } }),
      this.prisma.itemRateMapping.findMany({ where: named, select: { id: true, name: true, dhsRate: true } }),
    ]);
    const withItem = items.map((rule) => {
      const key = priceKey(rule.serviceItem);
      const price = listPrices.find((one) => priceKey(one.name) === key);
      return { ...rule, itemId: (listed.find((one) => priceKey(one.name) === key) ?? price)?.id ?? null, listPrice: price?.dhsRate ?? null };
    });
    return { data: paginate(withItem, total, page, pageSize) };
  }

  async kpi() {
    const now = new Date();
    const in30 = new Date();
    in30.setDate(in30.getDate() + 30);

    const [active, pricedGroups, unpricedActive, expiring] = await Promise.all([
      this.prisma.pricingRule.count({
        where: { archivedAt: null, status: CrmRecordStatus.ACTIVE },
      }),
      this.prisma.pricingRule.groupBy({
        by: ['customerId'],
        where: { archivedAt: null },
      }),
      // Same rule as the Customers page "Pricing rules missing": active customers with no live rule.
      this.prisma.customer.count({
        where: { archivedAt: null, status: CrmRecordStatus.ACTIVE, pricingRules: { none: { archivedAt: null } } },
      }),
      this.prisma.pricingRule.count({
        where: {
          archivedAt: null,
          effectiveTo: { gte: now, lte: in30 },
        },
      }),
    ]);

    const customersPriced = pricedGroups.length;
    const missing = unpricedActive;

    return {
      data: {
        active,
        customersPriced,
        missing,
        expiring,
      },
    };
  }

  /** Rule in use for the same customer + service; one still waiting for approval is not in use. */
  async findConflict(
    customerId: string,
    serviceItem: string,
    excludeId?: string,
  ) {
    const now = new Date();
    return this.prisma.pricingRule.findFirst({
      where: {
        customerId,
        serviceItem: { equals: serviceItem.trim(), mode: 'insensitive' },
        archivedAt: null,
        status: { not: CrmRecordStatus.ARCHIVED },
        // Spelled out for empty: in SQL, "not PENDING" alone drops the rows with no approval status.
        AND: { OR: [{ approvalStatus: null }, { approvalStatus: { not: 'PENDING' } }] },
        ...(excludeId ? { id: { not: excludeId } } : {}),
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: now } }],
      },
      orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
      include: {
        customer: { select: { id: true, name: true } },
      },
    });
  }

  async conflict(
    customerId?: string,
    serviceItem?: string,
    excludeId?: string,
  ) {
    if (!customerId?.trim() || !serviceItem?.trim()) {
      return { data: null };
    }
    const rule = await this.findConflict(
      customerId.trim(),
      serviceItem.trim(),
      excludeId,
    );
    return { data: rule };
  }

  async impact(
    customerId?: string,
    serviceItem?: string,
    effectiveFrom?: string,
  ) {
    if (!customerId?.trim() || !serviceItem?.trim()) {
      return { data: { openQuotes: 0, effectiveCycleLabel: null } };
    }
    const openQuotes = await this.prisma.quote.count({
      where: {
        archivedAt: null,
        customerId,
        status: {
          in: [
            CrmRecordStatus.DRAFT,
            CrmRecordStatus.SENT,
            CrmRecordStatus.OPEN,
            CrmRecordStatus.PENDING,
          ],
        },
        lineItems: {
          some: {
            item: { equals: serviceItem.trim(), mode: 'insensitive' },
          },
        },
      },
    });
    let effectiveCycleLabel: string | null = null;
    if (effectiveFrom?.trim()) {
      const cycle = await this.prisma.payCycle.findFirst({
        where: { startDate: new Date(effectiveFrom.trim()) },
        select: { label: true },
      });
      effectiveCycleLabel = cycle?.label ?? null;
    }
    return { data: { openQuotes, effectiveCycleLabel } };
  }

  /** End-date the prior rule the day before the new rule's effective-from. */
  private async supersedeConflict(
    customerId: string,
    serviceItem: string,
    effectiveFrom: string,
    excludeId?: string,
  ) {
    const conflict = await this.findConflict(
      customerId,
      serviceItem,
      excludeId,
    );
    if (!conflict) return;
    const newFrom = new Date(effectiveFrom);
    const endDate = new Date(newFrom);
    endDate.setUTCDate(endDate.getUTCDate() - 1);
    await this.prisma.pricingRule.update({
      where: { id: conflict.id },
      data: { effectiveTo: endDate },
    });
  }

  async getById(id: string) {
    const rule = await this.prisma.pricingRule.findUnique({
      where: { id },
      include: {
        customer: { select: { id: true, name: true, code: true } },
        owner: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
      },
    });
    if (!rule) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Pricing rule not found',
      });
    }
    return { data: rule };
  }

  async create(dto: CreatePricingRuleDto, user?: { id: string; email: string; role: string }) {
    const code = await this.codes.next('pricingRule');
    const owner = user
      ? await this.prisma.user.findUnique({
          where: { id: user.id },
          select: { id: true, firstName: true, lastName: true, email: true, role: true },
        })
      : null;
    const approvedBy =
      owner
        ? `${userShortLabel(owner)}${owner.role ? ` (${owner.role})` : ''}`
        : dto.approvedBy;
    const isApprover =
      user?.role === 'ADMIN' || user?.role === 'SUPERVISOR';
    const approvalStatus = isApprover
      ? (dto.approvalStatus ?? 'APPROVED')
      : 'PENDING';
    // A price waiting for approval ends the one in use only when it is approved.
    if (isApprover && dto.effectiveFrom) {
      await this.supersedeConflict(
        dto.customerId,
        dto.serviceItem,
        dto.effectiveFrom,
      );
    }

    const rule = await this.prisma.pricingRule.create({
      data: {
        code,
        customerId: dto.customerId,
        serviceItem: dto.serviceItem,
        rateType: dto.rateType,
        rate: dto.rate,
        unit: dto.unit,
        minimumCharge: dto.minimumCharge,
        overtimeMultiplier: dto.overtimeMultiplier,
        overtimeThreshold: dto.overtimeThreshold,
        halfDayRate: dto.halfDayRate,
        minimumQuantity: dto.minimumQuantity,
        effectiveFrom: dto.effectiveFrom
          ? new Date(dto.effectiveFrom)
          : undefined,
        effectiveTo: dto.effectiveTo ? new Date(dto.effectiveTo) : undefined,
        notes: dto.notes,
        netsuiteItem: dto.netsuiteItem,
        appliesTo: dto.appliesTo,
        appliesToWells:
          dto.appliesToWells === undefined
            ? undefined
            : (dto.appliesToWells as Prisma.InputJsonValue),
        approvalStatus,
        approvedBy: approvalStatus === 'APPROVED' ? (approvedBy ?? undefined) : undefined,
        approvedAt: approvalStatus === 'APPROVED' ? new Date() : undefined,
        status:
          approvalStatus === 'APPROVED'
            ? ((dto.status as CrmRecordStatus) ?? CrmRecordStatus.ACTIVE)
            : CrmRecordStatus.PENDING,
        ownerId: user?.id ?? dto.ownerId,
      },
    });
    return { data: rule };
  }

  async approve(id: string, user: { id: string; email: string; role: string }) {
    if (user.role !== 'ADMIN' && user.role !== 'SUPERVISOR') {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Approver role required',
      });
    }
    const found = await this.ensureExists(id);
    if (found.approvalStatus === 'PENDING' && !found.archivedAt && found.effectiveFrom) {
      await this.supersedeConflict(
        found.customerId,
        found.serviceItem,
        found.effectiveFrom.toISOString(),
        id,
      );
    }
    const owner = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
        role: true,
      },
    });
    const rule = await this.prisma.pricingRule.update({
      where: { id },
      data: {
        approvalStatus: 'APPROVED',
        approvedBy: owner
          ? `${userShortLabel(owner)}${owner.role ? ` (${owner.role})` : ''}`
          : user.email,
        approvedAt: new Date(),
        status: CrmRecordStatus.ACTIVE,
      },
    });
    return { data: rule };
  }

  async update(
    id: string,
    dto: UpdatePricingRuleDto,
    user?: { id: string; email: string; role: string },
  ) {
    const found = await this.ensureExists(id);
    const waiting = found.approvalStatus === 'PENDING';
    refuseUnlessManager(
      user,
      !waiting || Boolean(found.archivedAt) || found.ownerId !== user?.id,
    );
    const update = this.prisma.pricingRule.update({
      // For an operator the write itself checks again, so it can't land on a price approved meanwhile.
      where: isManagerRole(user?.role)
        ? { id }
        : { id, approvalStatus: 'PENDING', ownerId: user?.id, archivedAt: null },
      data: {
        ...(dto.customerId !== undefined
          ? { customerId: dto.customerId }
          : {}),
        ...(dto.serviceItem !== undefined
          ? { serviceItem: dto.serviceItem }
          : {}),
        ...(dto.rateType !== undefined ? { rateType: dto.rateType } : {}),
        ...(dto.rate !== undefined ? { rate: dto.rate } : {}),
        ...(dto.unit !== undefined ? { unit: dto.unit } : {}),
        ...(dto.minimumCharge !== undefined
          ? { minimumCharge: dto.minimumCharge }
          : {}),
        ...(dto.overtimeMultiplier !== undefined
          ? { overtimeMultiplier: dto.overtimeMultiplier }
          : {}),
        ...(dto.overtimeThreshold !== undefined
          ? { overtimeThreshold: dto.overtimeThreshold }
          : {}),
        ...(dto.halfDayRate !== undefined
          ? { halfDayRate: dto.halfDayRate }
          : {}),
        ...(dto.minimumQuantity !== undefined
          ? { minimumQuantity: dto.minimumQuantity }
          : {}),
        ...(dto.effectiveFrom !== undefined
          ? {
              effectiveFrom: dto.effectiveFrom
                ? new Date(dto.effectiveFrom)
                : null,
            }
          : {}),
        ...(dto.effectiveTo !== undefined
          ? {
              effectiveTo: dto.effectiveTo ? new Date(dto.effectiveTo) : null,
            }
          : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
        ...(dto.netsuiteItem !== undefined
          ? { netsuiteItem: dto.netsuiteItem }
          : {}),
        ...(dto.appliesTo !== undefined ? { appliesTo: dto.appliesTo } : {}),
        ...(dto.appliesToWells !== undefined
          ? { appliesToWells: dto.appliesToWells as Prisma.InputJsonValue }
          : {}),
        // `approvalStatus` is left out: only approve() approves, and it records who did.
        // Nor can the edit form's ACTIVE put a waiting price to use.
        ...(dto.status !== undefined && !waiting
          ? { status: dto.status as CrmRecordStatus }
          : {}),
        ...(user?.id ? { ownerId: user.id } : {}),
      },
    });
    const rule = await update.catch((error: unknown) => {
      if ((error as { code?: string }).code !== 'P2025') throw error;
      throw new ConflictException({
        code: 'CONFLICT',
        message: 'This price was just changed or approved; reload it',
      });
    });
    return { data: rule };
  }

  async archive(id: string) {
    await this.ensureExists(id);
    const rule = await this.prisma.pricingRule.update({
      where: { id },
      data: { archivedAt: new Date(), status: CrmRecordStatus.ARCHIVED },
    });
    return { data: rule };
  }

  async bulkDelete(ids: string[]) {
    const result = await this.prisma.pricingRule.updateMany({
      where: { id: { in: ids } },
      data: { archivedAt: new Date(), status: CrmRecordStatus.ARCHIVED },
    });
    return { data: { updated: result.count } };
  }

  async duplicate(id: string, customerId?: string) {
    const existing = await this.prisma.pricingRule.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Pricing rule not found',
      });
    }
    const code = await this.codes.next('pricingRule');
    const copy = await this.prisma.pricingRule.create({
      data: {
        code,
        customerId: customerId ?? existing.customerId,
        serviceItem: existing.serviceItem,
        rateType: existing.rateType,
        rate: existing.rate,
        unit: existing.unit,
        minimumCharge: existing.minimumCharge,
        overtimeMultiplier: existing.overtimeMultiplier,
        overtimeThreshold: existing.overtimeThreshold,
        halfDayRate: existing.halfDayRate,
        minimumQuantity: existing.minimumQuantity,
        netsuiteItem: existing.netsuiteItem,
        // Wells belong to the source customer, so a copy for another customer starts with none chosen.
        appliesTo:
          existing.appliesTo === 'SPECIFIC_WELLS' && customerId && customerId !== existing.customerId
            ? null
            : existing.appliesTo,
        appliesToWells:
          customerId && customerId !== existing.customerId ? undefined : (existing.appliesToWells ?? undefined),
        effectiveFrom: existing.effectiveFrom,
        effectiveTo: existing.effectiveTo,
        notes: existing.notes,
        status: CrmRecordStatus.DRAFT,
        ownerId: existing.ownerId,
      },
    });
    return { data: copy };
  }

  async exportCsv(
    query: PricingRuleListQueryDto & {
      ids?: string;
      format?: 'csv' | 'pdf' | 'xlsx';
    },
  ) {
    const ids = this.exportService.parseIds(query.ids);
    const where: Prisma.PricingRuleWhereInput = ids?.length
      ? { id: { in: ids } }
      : this.where(query);
    const rows = await this.prisma.pricingRule.findMany({
      where,
      orderBy: { serviceItem: 'asc' },
      take: 5000,
      include: {
        customer: { select: { id: true, name: true, code: true } },
        owner: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
      },
    });
    type Row = (typeof rows)[number];
    const decimal = (value: Prisma.Decimal | number | null) => (value == null ? null : Number(value));
    const wells = (r: Row) => (Array.isArray(r.appliesToWells) ? r.appliesToWells.map(String) : []);
    // Chosen wells are kept as site ids; older rules may hold the name itself.
    const sites = await this.prisma.location.findMany({ where: { id: { in: rows.flatMap(wells) } }, select: { id: true, name: true } });
    const wellNames = (r: Row) => wells(r).map((well) => sites.find((site) => site.id === well)?.name ?? well);
    const columns = [
      { key: 'code', header: 'Code', value: (r: Row) => r.code },
      {
        key: 'customer',
        header: 'Customer',
        value: (r: Row) => r.customer?.name,
      },
      {
        key: 'serviceItem',
        header: 'Service/Item',
        value: (r: Row) => r.serviceItem,
      },
      { key: 'status', header: 'Status', value: (r: Row) => r.status },
      { key: 'rate', header: 'Rate', value: (r: Row) => Number(r.rate) },
      { key: 'rateType', header: 'Rate Type', value: (r: Row) => r.rateType },
      { key: 'unit', header: 'Unit', value: (r: Row) => r.unit },
      { key: 'minimumCharge', header: 'Minimum Charge', value: (r: Row) => decimal(r.minimumCharge) },
      { key: 'overtimeMultiplier', header: 'Overtime Multiplier', value: (r: Row) => r.overtimeMultiplier },
      { key: 'overtimeThreshold', header: 'Overtime After', value: (r: Row) => r.overtimeThreshold },
      { key: 'halfDayRate', header: 'Half Day Rate', value: (r: Row) => decimal(r.halfDayRate) },
      { key: 'minimumQuantity', header: 'Minimum Quantity', value: (r: Row) => decimal(r.minimumQuantity) },
      { key: 'appliesTo', header: 'Sites', value: (r: Row) => (r.appliesTo === 'SPECIFIC_WELLS' ? wellNames(r).join('; ') || 'Chosen sites' : 'All sites') },
      {
        key: 'effectiveFrom',
        header: 'Effective From',
        value: (r: Row) => isoDate(r.effectiveFrom),
      },
      {
        key: 'effectiveTo',
        header: 'Effective To',
        value: (r: Row) => isoDate(r.effectiveTo),
      },
      { key: 'netsuiteItem', header: 'NetSuite ID', value: (r: Row) => r.netsuiteItem },
      { key: 'approvalStatus', header: 'Approval', value: (r: Row) => r.approvalStatus },
      { key: 'approvedBy', header: 'Approved By', value: (r: Row) => r.approvedBy },
      { key: 'approvedAt', header: 'Approved At', value: (r: Row) => isoDate(r.approvedAt) },
      { key: 'notes', header: 'Notes', value: (r: Row) => r.notes },
      {
        key: 'owner',
        header: 'Owner',
        value: (r: Row) => userLabel(r.owner),
      },
      {
        key: 'createdAt',
        header: 'Created At',
        value: (r: Row) => isoDate(r.createdAt),
      },
    ];
    return this.exportService.buildExport(
      'Customer Prices',
      'customer-prices',
      rows,
      columns,
      query.format ?? 'csv',
    );
  }

  async sidePanels() {
    const money = pricingMoney;

    const ownerSelect = {
      id: true,
      firstName: true,
      lastName: true,
      email: true,
    } as const;

    const [recentRules, scheduledRules] = await Promise.all([
      this.prisma.pricingRule.findMany({
        where: { archivedAt: null },
        include: {
          customer: { select: { id: true, name: true } },
          owner: { select: ownerSelect },
        },
        orderBy: { updatedAt: 'desc' },
        take: 40,
      }),
      this.prisma.pricingRule.findMany({
        where: {
          archivedAt: null,
          OR: [
            { effectiveFrom: { gt: new Date() } },
            {
              AND: [
                { effectiveFrom: { not: null } },
                { status: CrmRecordStatus.PENDING },
              ],
            },
            {
              AND: [
                { effectiveFrom: { not: null } },
                { effectiveTo: { not: null } },
              ],
            },
          ],
        },
        include: {
          customer: { select: { id: true, name: true } },
          owner: { select: ownerSelect },
        },
        orderBy: [{ effectiveFrom: 'asc' }, { updatedAt: 'desc' }],
        take: 20,
      }),
    ]);

    // Only rules edited after they were made; there is no rate audit log, so the earlier rate is unknown ("—").
    const changed = recentRules.filter(
      (r) => r.updatedAt.getTime() !== r.createdAt.getTime(),
    );

    const rateChanges = changed.slice(0, 12).map((r) => ({
      id: r.id,
      label: `${r.customer.name} · ${r.serviceItem}`,
      from: '—',
      to: money(r.rate),
      cycle: r.effectiveFrom ? `Effective ${isoDay(r.effectiveFrom)}` : undefined,
      changedBy: userShortLabel(r.owner),
      date: r.updatedAt.toISOString(),
      reason: r.notes?.trim() || undefined,
    }));

    const scheduleChanges = scheduledRules.slice(0, 12).map((r) => ({
      id: r.id,
      customer: `${r.customer.name} · ${r.serviceItem}`,
      from: undefined,
      to: money(r.rate),
      cycle: undefined,
      scheduledBy: userShortLabel(r.owner),
      effective: isoDay(r.effectiveFrom),
    }));

    return {
      data: {
        rateChanges,
        scheduleChanges,
      },
    };
  }

  async history(id: string) {
    const rule = await this.prisma.pricingRule.findUnique({ where: { id } });
    if (!rule) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Pricing rule not found',
      });
    }
    // There is no audit log yet: show when the rule was made and its current values, not made-up changes.
    const imported = rule.code.startsWith('PR-H-');
    const events: { id: string; at: string; label: string; detail: string }[] =
      [
        {
          id: `${id}-created`,
          at: rule.createdAt.toISOString(),
          label: imported ? 'Imported' : 'Created',
          detail: imported
            ? `Rule ${rule.code} loaded from the client's price list for ${rule.serviceItem}`
            : `Rule ${rule.code} created for ${rule.serviceItem}`,
        },
        {
          id: `${id}-current`,
          at: rule.updatedAt.toISOString(),
          label: 'Current values',
          detail: [
            `Rate ${pricingMoney(rule.rate)}${rule.unit ? ` / ${rule.unit}` : ''}`,
            rule.rateType,
            rule.status,
          ]
            .filter(Boolean)
            .join(' · '),
        },
      ];
    if (rule.effectiveFrom) {
      events.push({
        id: `${id}-effective-from`,
        at: rule.effectiveFrom.toISOString(),
        label: 'Effective From',
        detail: rule.effectiveFrom.toISOString().slice(0, 10),
      });
    }
    if (rule.effectiveTo) {
      events.push({
        id: `${id}-effective-to`,
        at: rule.effectiveTo.toISOString(),
        label: 'Effective To',
        detail: rule.effectiveTo.toISOString().slice(0, 10),
      });
    }
    if (rule.updatedAt.getTime() !== rule.createdAt.getTime()) {
      events.push({
        id: `${id}-updated`,
        at: rule.updatedAt.toISOString(),
        label: 'Updated',
        detail: 'Last modified',
      });
    }
    events.sort((a, b) => b.at.localeCompare(a.at));
    return { data: { events } };
  }

  private async ensureExists(id: string) {
    const found = await this.prisma.pricingRule.findUnique({ where: { id } });
    if (!found) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Pricing rule not found',
      });
    }
    return found;
  }
}
