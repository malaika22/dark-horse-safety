import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { CrmRecordStatus, EnforcementLevel, Prisma } from '@prisma/client';
import { emailNotSent, MailService } from '../../auth/mail.service';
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
import {
  YARD_TZ,
  yardDayRangeWhere,
  yardTodayYmd,
  yardYmd,
} from '../../common/utils/yard-time.util';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CreateRequirementDto,
  RequirementListQueryDto,
  RequirementPreviewQueryDto,
  UpdateRequirementDto,
} from './dto/requirement.dto';

const SORT_MAP: Record<string, string> = {
  name: 'name',
  code: 'code',
  createdAt: 'createdAt',
  status: 'status',
  dueDate: 'dueDate',
  enforcementLevel: 'enforcementLevel',
};

const EXPIRING_WINDOW_DAYS = 30;

/** Yard days "today" .. "today + 30" that count as Expiring. */
export function expiringWindowYmd(now = new Date()) {
  return {
    from: yardTodayYmd(now),
    to: yardTodayYmd(new Date(now.getTime() + EXPIRING_WINDOW_DAYS * 86_400_000)),
  };
}

/** True when the due date's yard day is inside the Expiring window. */
export function isDueInExpiringWindow(dueDate: Date | null, now = new Date()) {
  if (!dueDate) return false;
  const due = yardYmd(dueDate);
  const { from, to } = expiringWindowYmd(now);
  return due >= from && due <= to;
}

@Injectable()
export class RequirementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly codes: CodeGeneratorService,
    private readonly exportService: ExportService,
    private readonly mail: MailService,
  ) {}

  private where(
    query: RequirementListQueryDto,
  ): Prisma.CustomerRequirementWhereInput {
    const and: Prisma.CustomerRequirementWhereInput[] = [];
    if (!query.includeArchived) and.push({ archivedAt: null });
    if (query.customerId) and.push({ customerId: query.customerId });
    if (query.requirementType)
      and.push({ requirementType: containsCi(query.requirementType) });
    if (query.enforcementLevel) {
      // Export takes an untyped query, so check here too: a bad value must be a 400, not a Prisma 500.
      if (!Object.values(EnforcementLevel).includes(query.enforcementLevel)) {
        throw new BadRequestException(`Invalid enforcementLevel: ${query.enforcementLevel}`);
      }
      and.push({ enforcementLevel: query.enforcementLevel });
    }
    const status = parseCrmRecordStatus(query.status);
    if (status) and.push({ status });
    if (query.q?.trim()) {
      const q = query.q.trim();
      and.push({
        OR: [
          { name: containsCi(q) },
          { code: containsCi(q) },
          { requirementType: containsCi(q) },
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
  ): Prisma.CustomerRequirementOrderByWithRelationInput[] {
    const dir = direction === 'asc' ? 'asc' : 'desc';
    if (sort === 'customer') return [{ customer: { name: dir } }, { id: 'asc' }];
    if (sort === 'techniciansAffected') {
      return [{ customer: { contacts: { _count: dir } } }, { id: 'asc' }];
    }
    return orderByFrom(sort, direction, SORT_MAP, {
      createdAt: 'desc',
    }) as Prisma.CustomerRequirementOrderByWithRelationInput[];
  }

  async list(query: RequirementListQueryDto) {
    const { page, pageSize, skip, take } = parsePage(query.page, query.pageSize);
    const where = this.where(query);
    const [total, items] = await this.prisma.$transaction([
      this.prisma.customerRequirement.count({ where }),
      this.prisma.customerRequirement.findMany({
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
    return { data: paginate(items, total, page, pageSize) };
  }

  async kpi(customerId?: string) {
    const win = expiringWindowYmd();
    const base = { archivedAt: null, customerId };

    const [total, needsReview, expiring, missingDocs] = await Promise.all([
      this.prisma.customerRequirement.count({ where: base }),
      this.prisma.customerRequirement.count({
        where: { ...base, status: CrmRecordStatus.NEEDS_REVIEW },
      }),
      this.prisma.customerRequirement.count({
        where: {
          ...base,
          OR: [
            { status: CrmRecordStatus.EXPIRED },
            yardDayRangeWhere('dueDate', win.from, win.to),
          ],
        },
      }),
      this.prisma.customerRequirement.count({
        where: {
          ...base,
          OR: [{ docsRequired: true }, { evidenceRequired: true }],
          status: { not: CrmRecordStatus.COMPLETE },
        },
      }),
    ]);
    return { data: { total, needsReview, expiring, missingDocs } };
  }

  async preview(query: RequirementPreviewQueryDto) {
    const checksOnSave: { ok: boolean; message: string }[] = [];
    let customerName = '';
    let blockedTechnicians: { id: string; name: string }[] = [];

    if (query.customerId && query.name?.trim()) {
      const dup = await this.prisma.customerRequirement.findFirst({
        where: {
          customerId: query.customerId,
          name: { equals: query.name.trim(), mode: 'insensitive' },
          archivedAt: null,
          ...(query.excludeId ? { id: { not: query.excludeId } } : {}),
        },
      });
      checksOnSave.push({
        ok: !dup,
        message: dup
          ? 'Duplicate requirement already exists for this customer + requirement type.'
          : 'No duplicate requirement already exists for this customer + requirement type.',
      });
    } else {
      checksOnSave.push({
        ok: true,
        message:
          'No duplicate requirement already exists for this customer + requirement type.',
      });
    }

    // Only compare what the user entered; a blank lead time or validity has nothing to check.
    const leadDays = query.renewalLeadDays;
    const validityDays = this.validityPeriodDays(query.validityPeriod);
    if (leadDays != null && validityDays != null) {
      const validityLabel = this.validityPeriodLabel(query.validityPeriod);
      const leadOk = leadDays < validityDays;
      checksOnSave.push({
        ok: leadOk,
        message: leadOk
          ? `Renewal lead time is shorter than the validity period (${leadDays} days < ${validityLabel} — OK).`
          : `Renewal lead time (${leadDays} days) must be shorter than the validity period (${validityLabel}).`,
      });
    }

    if (query.customerId) {
      const customer = await this.prisma.customer.findUnique({
        where: { id: query.customerId },
        select: { name: true },
      });
      customerName = customer?.name ?? '';

      const enforcement = (query.enforcementLevel ?? '').toUpperCase();

      if (enforcement === 'HARD_GATE') {
        const contacts = await this.prisma.contact.findMany({
          where: {
            archivedAt: null,
            OR: [
              { primaryCustomerId: query.customerId },
              {
                customers: { some: { customerId: query.customerId } },
              },
            ],
          },
          orderBy: { fullName: 'asc' },
          take: 24,
          select: {
            id: true,
            fullName: true,
            roleTitle: true,
            customers: {
              where: { customerId: query.customerId },
              select: { roleAtCustomer: true },
            },
          },
        });

        const scope = (query.appliesTo ?? '').toUpperCase();
        const roles = query.appliesToRoles ?? [];

        blockedTechnicians = contacts
          .filter((c) => {
            if (scope !== 'SPECIFIC_ROLES') return true;
            if (!roles.length) return true;
            const role = (
              c.customers[0]?.roleAtCustomer ??
              c.roleTitle ??
              ''
            ).toLowerCase();
            return roles.some(
              (r) =>
                role.includes(r.toLowerCase()) ||
                r.toLowerCase().includes(role),
            );
          })
          .slice(0, 12)
          .map((c) => ({
            id: c.id,
            name: this.shortContactName(c.fullName),
          }));
      }
    }

    return {
      data: {
        checksOnSave,
        blockedTechnicians,
        blockedCount: blockedTechnicians.length,
        customerName,
      },
    };
  }

  private validityPeriodLabel(period?: string | null): string {
    const key = (period ?? '').toUpperCase();
    const labels: Record<string, string> = {
      ONE_TIME: 'One-time',
      ANNUALLY: 'Annually',
      EVERY_2_YEARS: 'Every 2 Years',
      EVERY_3_YEARS: 'Every 3 Years',
      EVERY_5_YEARS: 'Every 5 Years',
      ON_CERTIFICATE_EXPIRY: 'On Certificate Expiry',
      NEVER: 'Never',
    };
    return labels[key] ?? period ?? 'Not set';
  }

  private validityPeriodDays(period?: string | null): number | null {
    switch ((period ?? '').toUpperCase()) {
      case 'ONE_TIME':
      case 'NEVER':
      case 'ON_CERTIFICATE_EXPIRY':
        return null;
      case 'ANNUALLY':
        return 365;
      case 'EVERY_2_YEARS':
        return 730;
      case 'EVERY_3_YEARS':
        return 1095;
      case 'EVERY_5_YEARS':
        return 1825;
      default:
        return null;
    }
  }

  async getById(id: string) {
    const req = await this.prisma.customerRequirement.findUnique({
      where: { id },
      include: {
        customer: { select: { id: true, name: true, code: true } },
        owner: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
      },
    });
    if (!req) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Requirement not found',
      });
    }
    return { data: req };
  }

  async create(dto: CreateRequirementDto) {
    const code = await this.codes.next('requirement');
    const req = await this.prisma.customerRequirement.create({
      data: {
        code,
        customerId: dto.customerId,
        name: dto.name,
        requirementType: dto.requirementType,
        source: dto.source,
        issuingBody: dto.issuingBody,
        minimumGrade: dto.minimumGrade,
        appliesTo: dto.appliesTo,
        appliesToRoles:
          dto.appliesToRoles === undefined
            ? undefined
            : (dto.appliesToRoles as Prisma.InputJsonValue),
        enforcementLevel: dto.enforcementLevel ?? EnforcementLevel.SOFT_GATE,
        evidenceRequired: dto.evidenceRequired ?? false,
        evidenceType: dto.evidenceType,
        evidenceUrl: dto.evidenceUrl,
        verificationMethod: dto.verificationMethod,
        overrideRoles:
          dto.overrideRoles === undefined
            ? undefined
            : (dto.overrideRoles as Prisma.InputJsonValue),
        requireOverrideReason: dto.requireOverrideReason ?? false,
        rolloutMode: dto.rolloutMode,
        effectiveFrom: dto.effectiveFrom
          ? new Date(dto.effectiveFrom)
          : undefined,
        renewalLeadDays: dto.renewalLeadDays,
        validityPeriod: dto.validityPeriod,
        autoCheckable: dto.autoCheckable ?? true,
        renewalPeriod: dto.renewalPeriod,
        notes: dto.notes,
        dueDate: dto.dueDate ? new Date(dto.dueDate) : undefined,
        reviewCycle: dto.reviewCycle,
        docsRequired: dto.docsRequired ?? false,
        status: (dto.status as CrmRecordStatus) ?? CrmRecordStatus.ACTIVE,
        ownerId: dto.ownerId,
      },
    });
    return { data: req };
  }

  async update(id: string, dto: UpdateRequirementDto) {
    await this.ensureExists(id);
    const req = await this.prisma.customerRequirement.update({
      where: { id },
      data: {
        ...(dto.customerId !== undefined
          ? { customerId: dto.customerId }
          : {}),
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.requirementType !== undefined
          ? { requirementType: dto.requirementType }
          : {}),
        ...(dto.source !== undefined ? { source: dto.source } : {}),
        ...(dto.issuingBody !== undefined
          ? { issuingBody: dto.issuingBody }
          : {}),
        ...(dto.minimumGrade !== undefined
          ? { minimumGrade: dto.minimumGrade }
          : {}),
        ...(dto.appliesTo !== undefined ? { appliesTo: dto.appliesTo } : {}),
        ...(dto.appliesToRoles !== undefined
          ? { appliesToRoles: dto.appliesToRoles as Prisma.InputJsonValue }
          : {}),
        ...(dto.enforcementLevel !== undefined
          ? { enforcementLevel: dto.enforcementLevel }
          : {}),
        ...(dto.evidenceRequired !== undefined
          ? { evidenceRequired: dto.evidenceRequired }
          : {}),
        ...(dto.evidenceType !== undefined
          ? { evidenceType: dto.evidenceType }
          : {}),
        ...(dto.evidenceUrl !== undefined
          ? { evidenceUrl: dto.evidenceUrl }
          : {}),
        ...(dto.verificationMethod !== undefined
          ? { verificationMethod: dto.verificationMethod }
          : {}),
        ...(dto.overrideRoles !== undefined
          ? { overrideRoles: dto.overrideRoles as Prisma.InputJsonValue }
          : {}),
        ...(dto.requireOverrideReason !== undefined
          ? { requireOverrideReason: dto.requireOverrideReason }
          : {}),
        ...(dto.rolloutMode !== undefined
          ? { rolloutMode: dto.rolloutMode }
          : {}),
        ...(dto.effectiveFrom !== undefined
          ? {
              effectiveFrom: dto.effectiveFrom
                ? new Date(dto.effectiveFrom)
                : null,
            }
          : {}),
        ...(dto.renewalLeadDays !== undefined
          ? { renewalLeadDays: dto.renewalLeadDays }
          : {}),
        ...(dto.validityPeriod !== undefined
          ? { validityPeriod: dto.validityPeriod }
          : {}),
        ...(dto.autoCheckable !== undefined
          ? { autoCheckable: dto.autoCheckable }
          : {}),
        ...(dto.renewalPeriod !== undefined
          ? { renewalPeriod: dto.renewalPeriod }
          : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
        ...(dto.dueDate !== undefined
          ? { dueDate: dto.dueDate ? new Date(dto.dueDate) : null }
          : {}),
        ...(dto.reviewCycle !== undefined
          ? { reviewCycle: dto.reviewCycle }
          : {}),
        ...(dto.docsRequired !== undefined
          ? { docsRequired: dto.docsRequired }
          : {}),
        ...(dto.status !== undefined
          ? { status: dto.status as CrmRecordStatus }
          : {}),
        ...(dto.ownerId !== undefined ? { ownerId: dto.ownerId } : {}),
      },
    });
    return { data: req };
  }

  async requestFromCustomer(id: string) {
    const req = await this.prisma.customerRequirement.findUnique({
      where: { id },
      include: {
        customer: {
          select: {
            id: true,
            name: true,
            email: true,
            contactLinks: {
              where: { isPrimary: true },
              take: 1,
              select: {
                contact: { select: { email: true, fullName: true } },
              },
            },
          },
        },
      },
    });
    if (!req || req.archivedAt) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Requirement not found',
      });
    }

    const primaryContactEmail =
      req.customer.contactLinks[0]?.contact?.email?.trim() || null;
    const to =
      req.customer.email?.trim() ||
      primaryContactEmail ||
      null;
    if (!to) {
      throw new BadRequestException({
        code: 'NO_RECIPIENT',
        message:
          'No customer or primary contact email on file for this requirement',
      });
    }

    const result = await this.mail.sendCrmEmail({
      to,
      subject: `Evidence requested: ${req.name}`,
      title: 'Evidence request',
      bodyHtml: `<p style="margin:0 0 16px;color:#d1d5db">Please provide evidence for requirement <strong style="color:#fff">${req.name}</strong> (${req.code}).</p>
        <p style="margin:0;color:#9ca3af;font-size:13px">Customer: ${req.customer.name}</p>`,
      kind: 'crm-requirement-request',
    });
    if (!result.sent) throw emailNotSent(result.reason);

    const updated = await this.prisma.customerRequirement.update({
      where: { id },
      data: {
        status: CrmRecordStatus.NEEDS_REVIEW,
        evidenceRequired: true,
        docsRequired: true,
      },
    });
    return { data: { ...updated, emailed: true, to } };
  }

  async archive(id: string) {
    await this.ensureExists(id);
    const req = await this.prisma.customerRequirement.update({
      where: { id },
      data: { archivedAt: new Date(), status: CrmRecordStatus.ARCHIVED },
    });
    return { data: req };
  }

  async bulkDelete(ids: string[]) {
    const result = await this.prisma.customerRequirement.updateMany({
      where: { id: { in: ids } },
      data: { archivedAt: new Date(), status: CrmRecordStatus.ARCHIVED },
    });
    return { data: { updated: result.count } };
  }

  async exportCsv(
    query: RequirementListQueryDto & {
      ids?: string;
      format?: 'csv' | 'pdf' | 'xlsx';
    },
  ) {
    const ids = this.exportService.parseIds(query.ids);
    const where: Prisma.CustomerRequirementWhereInput = ids?.length
      ? { id: { in: ids } }
      : this.where(query);
    const rows = await this.prisma.customerRequirement.findMany({
      where,
      orderBy: { name: 'asc' },
      take: 5000,
      include: {
        customer: { select: { id: true, name: true, code: true } },
        owner: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
      },
    });
    type Row = (typeof rows)[number];
    const columns = [
      { key: 'code', header: 'Code', value: (r: Row) => r.code },
      {
        key: 'customer',
        header: 'Customer',
        value: (r: Row) => r.customer?.name,
      },
      {
        key: 'requirement',
        header: 'Requirement',
        value: (r: Row) => r.name,
      },
      { key: 'status', header: 'Status', value: (r: Row) => r.status },
      {
        key: 'type',
        header: 'Type',
        value: (r: Row) => r.requirementType,
      },
      {
        key: 'enforcement',
        header: 'Enforcement',
        value: (r: Row) => r.enforcementLevel,
      },
      {
        key: 'appliesTo',
        header: 'Applies To',
        value: (r: Row) => r.appliesTo,
      },
      {
        key: 'owner',
        header: 'Owner',
        value: (r: Row) => userLabel(r.owner),
      },
      {
        key: 'dueDate',
        header: 'Due Date',
        value: (r: Row) => isoDate(r.dueDate),
      },
      {
        key: 'reviewCycle',
        header: 'Review Cycle',
        value: (r: Row) => r.reviewCycle,
      },
      {
        key: 'docsRequired',
        header: 'Docs Required',
        value: (r: Row) => (r.docsRequired ? 'Yes' : 'No'),
      },
      {
        key: 'evidenceRequired',
        header: 'Evidence Required',
        value: (r: Row) => (r.evidenceRequired ? 'Yes' : 'No'),
      },
      {
        key: 'createdAt',
        header: 'Created At',
        value: (r: Row) => isoDate(r.createdAt),
      },
    ];
    return this.exportService.buildExport(
      'Requirements',
      'requirements',
      rows,
      columns,
      query.format ?? 'csv',
    );
  }

  async affected(id: string) {
    const req = await this.prisma.customerRequirement.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        customerId: true,
        status: true,
        docsRequired: true,
        evidenceRequired: true,
        dueDate: true,
        enforcementLevel: true,
      },
    });
    if (!req) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Requirement not found',
      });
    }

    const summary = await this.buildAffectedForCustomers(
      [req.customerId],
      [{
        id: req.id,
        name: req.name,
        customerId: req.customerId,
        status: req.status,
        docsRequired: req.docsRequired,
        evidenceRequired: req.evidenceRequired,
        dueDate: req.dueDate,
        enforcementLevel: req.enforcementLevel,
      }],
    );

    return { data: summary };
  }

  async affectedSummary(customerId?: string) {
    const requirements = await this.prisma.customerRequirement.findMany({
      where: { archivedAt: null, customerId },
      select: {
        id: true,
        name: true,
        customerId: true,
        status: true,
        docsRequired: true,
        evidenceRequired: true,
        dueDate: true,
        enforcementLevel: true,
      },
      orderBy: { name: 'asc' },
    });

    const customerIds = Array.from(
      new Set(requirements.map((r) => r.customerId)),
    );

    if (customerIds.length === 0) {
      return {
        data: {
          technicians: [],
          workOrders: [],
          requirementStatus: [],
          enforcementItems: [],
          blockedTechnicians: [],
          blockedActions: [],
          statusWells: [],
          source: 'empty' as const,
        },
      };
    }

    const summary = await this.buildAffectedForCustomers(
      customerIds,
      requirements,
    );
    return { data: summary };
  }

  private async buildAffectedForCustomers(
    customerIds: string[],
    requirements: Array<{
      id: string;
      name: string;
      customerId: string;
      status: CrmRecordStatus;
      docsRequired: boolean;
      evidenceRequired: boolean;
      dueDate: Date | null;
      enforcementLevel: EnforcementLevel;
    }>,
  ) {
    const unmetByCustomer = new Map<string, string[]>();
    for (const req of requirements) {
      if (this.isRequirementMet(req)) continue;
      const list = unmetByCustomer.get(req.customerId) ?? [];
      list.push(req.name);
      unmetByCustomer.set(req.customerId, list);
    }

    const [contacts, workOrderRows, locationRows] = await Promise.all([
      this.prisma.contact.findMany({
        where: {
          archivedAt: null,
          OR: [
            { primaryCustomerId: { in: customerIds } },
            { customers: { some: { customerId: { in: customerIds } } } },
          ],
        },
        orderBy: { fullName: 'asc' },
        take: 8,
        select: {
          id: true,
          fullName: true,
          roleTitle: true,
          primaryCustomerId: true,
          customers: {
            where: { customerId: { in: customerIds } },
            select: { customerId: true, roleAtCustomer: true },
            take: 1,
          },
        },
      }),
      this.prisma.workOrder.findMany({
        where: {
          customerId: { in: customerIds },
          status: { not: CrmRecordStatus.ARCHIVED },
          archivedAt: null,
        },
        orderBy: { createdAt: 'desc' },
        take: 8,
        select: {
          id: true,
          code: true,
          title: true,
          status: true,
          serviceDate: true,
          createdAt: true,
          customerId: true,
          customer: { select: { name: true } },
          assignedRep: {
            select: { firstName: true, lastName: true, email: true },
          },
        },
      }),
      this.prisma.location.findMany({
        where: {
          customerId: { in: customerIds },
          archivedAt: null,
        },
        orderBy: { name: 'asc' },
        take: 8,
        select: {
          id: true,
          name: true,
          wellPadNumber: true,
          status: true,
          customerId: true,
        },
      }),
    ]);

    const technicians = contacts.map((c) => {
      const customerId =
        c.customers[0]?.customerId ?? c.primaryCustomerId ?? customerIds[0];
      const unmet = unmetByCustomer.get(customerId ?? '') ?? [];
      const met = unmet.length === 0;
      return {
        id: c.id,
        name: this.shortContactName(c.fullName),
        role:
          c.customers[0]?.roleAtCustomer ?? c.roleTitle ?? '—',
        status: met
          ? { label: 'MET', variant: 'success' as const }
          : { label: 'NOT MET', variant: 'error' as const },
        fails: unmet[0] ?? null,
      };
    });

    const workOrders = workOrderRows.map((wo) => {
      const blockedNames = unmetByCustomer.get(wo.customerId) ?? [];
      const blockedBy = blockedNames[0] ?? null;
      const date = wo.serviceDate ?? wo.createdAt;
      const tech = wo.assignedRep
        ? this.shortUserLabel(wo.assignedRep)
        : 'UNASSIGNED';
      return {
        id: wo.id,
        workOrder: `${wo.code} - ${wo.customer?.name ?? 'Customer'}`,
        subtitle: `${this.formatWidgetDate(date)} · TECH: ${tech}`,
        blockedBy,
        priority: this.priorityFromStatus(wo.status),
        source: 'work_orders' as const,
      };
    });

    const requirementStatus = this.requirementStatusBreakdown(requirements);

    const enforcementItems = requirements.slice(0, 8).map((r) => ({
      id: r.id,
      label: r.name,
      enforcement: this.enforcementBadge(r.enforcementLevel),
    }));

    const blockedTechnicians = technicians
      .filter((t) => t.status.label === 'NOT MET')
      .map((t) => ({
        id: t.id,
        name: t.name,
        fails: t.fails ? `FAILS: ${t.fails}` : 'FAILS: REQUIREMENT',
      }));

    const hasHard = requirements.some(
      (r) =>
        !this.isRequirementMet(r) &&
        r.enforcementLevel === EnforcementLevel.HARD_GATE,
    );
    const hasSoft = requirements.some(
      (r) =>
        !this.isRequirementMet(r) &&
        r.enforcementLevel !== EnforcementLevel.HARD_GATE,
    );

    const blockedActions = [
      ...(hasHard
        ? [
            {
              id: 'dispatch',
              label: 'Dispatch to this Customer',
              level: this.enforcementBadge(EnforcementLevel.HARD_GATE),
            },
            {
              id: 'quote',
              label: 'Quote',
              level: this.enforcementBadge(EnforcementLevel.HARD_GATE),
            },
          ]
        : []),
      ...(hasSoft
        ? [
            {
              id: 'invoice',
              label: 'Invoice',
              level: this.enforcementBadge(EnforcementLevel.SOFT_GATE),
            },
            {
              id: 'payroll',
              label: 'Payroll',
              level: this.enforcementBadge(EnforcementLevel.SOFT_GATE),
            },
          ]
        : []),
    ];

    const statusWells = locationRows.map((loc) => {
      const unmet = unmetByCustomer.get(loc.customerId) ?? [];
      const blocked = unmet.length > 0;
      return {
        id: loc.id,
        label: loc.wellPadNumber?.trim() || loc.name,
        status: blocked
          ? { label: 'BLOCKED', variant: 'error' as const }
          : {
              label: String(loc.status).replace(/_/g, ' '),
              variant:
                loc.status === CrmRecordStatus.ACTIVE
                  ? ('success' as const)
                  : loc.status === CrmRecordStatus.NEEDS_REVIEW
                    ? ('warning' as const)
                    : ('neutral' as const),
            },
      };
    });

    return {
      technicians,
      workOrders,
      requirementStatus,
      enforcementItems,
      blockedTechnicians,
      blockedActions,
      statusWells,
      source: 'work_orders' as const,
    };
  }

  private isRequirementMet(r: {
    status: CrmRecordStatus;
    docsRequired: boolean;
    evidenceRequired: boolean;
    dueDate: Date | null;
  }): boolean {
    const display = this.requirementDisplayKind(r);
    return display === 'MET';
  }

  private requirementDisplayKind(r: {
    status: CrmRecordStatus;
    docsRequired: boolean;
    evidenceRequired: boolean;
    dueDate: Date | null;
  }): 'MET' | 'NOT_MET' | 'MISSING' | 'EXPIRING' | 'NEEDS_REVIEW' {
    const s = r.status;
    const docsNeeded = r.docsRequired || r.evidenceRequired;

    if (s === CrmRecordStatus.EXPIRED || isDueInExpiringWindow(r.dueDate)) {
      return 'EXPIRING';
    }
    if (docsNeeded && s !== CrmRecordStatus.COMPLETE) {
      return 'MISSING';
    }
    if (s === CrmRecordStatus.NEEDS_REVIEW) {
      return 'NEEDS_REVIEW';
    }
    if (s === CrmRecordStatus.COMPLETE || s === CrmRecordStatus.ACTIVE) {
      return 'MET';
    }
    return 'NOT_MET';
  }

  private requirementStatusBreakdown(
    requirements: Array<{
      status: CrmRecordStatus;
      docsRequired: boolean;
      evidenceRequired: boolean;
      dueDate: Date | null;
    }>,
  ) {
    const counts = {
      MET: 0,
      NEEDS_REVIEW: 0,
      EXPIRING: 0,
      MISSING: 0,
      NOT_MET: 0,
    };
    for (const r of requirements) {
      const kind = this.requirementDisplayKind(r);
      if (kind === 'NOT_MET') counts.NEEDS_REVIEW += 1;
      else if (kind === 'NEEDS_REVIEW') counts.NEEDS_REVIEW += 1;
      else counts[kind] += 1;
    }
    return [
      { id: 'met', label: 'Met', count: counts.MET, variant: 'success' as const },
      {
        id: 'needsReview',
        label: 'Needs Review',
        count: counts.NEEDS_REVIEW,
        variant: 'warning' as const,
      },
      {
        id: 'expiring',
        label: 'Expiring',
        count: counts.EXPIRING,
        variant: 'warning' as const,
      },
      {
        id: 'missing',
        label: 'Missing',
        count: counts.MISSING,
        variant: 'error' as const,
      },
    ];
  }

  private enforcementBadge(level: EnforcementLevel): {
    label: string;
    variant: 'success' | 'warning' | 'error' | 'offline' | 'neutral';
  } {
    switch (level) {
      case EnforcementLevel.HARD_GATE:
        return { label: 'HARD GATE', variant: 'error' };
      case EnforcementLevel.SOFT_GATE:
        return { label: 'WARNING', variant: 'warning' };
      case EnforcementLevel.ADVISORY:
      default:
        return { label: 'INFORMATIONAL', variant: 'neutral' };
    }
  }

  private shortContactName(fullName: string): string {
    const parts = fullName.trim().split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0].charAt(0)}. ${parts[parts.length - 1]}`.toUpperCase();
    }
    return fullName.toUpperCase();
  }

  private shortUserLabel(user: {
    firstName?: string | null;
    lastName?: string | null;
    email?: string | null;
  }): string {
    const first = user.firstName?.trim();
    const last = user.lastName?.trim();
    if (first && last) return `${first.charAt(0)}. ${last}`.toUpperCase();
    return (first || last || user.email || 'UNASSIGNED').toUpperCase();
  }

  private formatWidgetDate(value: Date): string {
    return value
      .toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        // Date-only values keep their UTC day; timestamps show the yard day.
        timeZone: value.toISOString().endsWith('T00:00:00.000Z') ? 'UTC' : YARD_TZ,
      })
      .toUpperCase();
  }

  private priorityFromStatus(status: CrmRecordStatus): string {
    switch (status) {
      case CrmRecordStatus.IN_PROGRESS:
      case CrmRecordStatus.ON_HOLD:
        return 'HIGH';
      case CrmRecordStatus.OPEN:
      case CrmRecordStatus.PENDING:
        return 'MEDIUM';
      case CrmRecordStatus.DRAFT:
        return 'LOW';
      default:
        return 'MEDIUM';
    }
  }

  private async ensureExists(id: string) {
    const found = await this.prisma.customerRequirement.findUnique({
      where: { id },
    });
    if (!found) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Requirement not found',
      });
    }
  }
}
