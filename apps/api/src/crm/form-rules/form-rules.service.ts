import { Injectable, NotFoundException } from '@nestjs/common';
import { CrmRecordStatus, Prisma } from '@prisma/client';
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
import {
  CreateFormRuleDto,
  FormRuleListQueryDto,
  FormRulePreviewQueryDto,
  UpdateFormRuleDto,
} from './dto/form-rule.dto';

const SORT_MAP: Record<string, string> = {
  formTemplate: 'formTemplate',
  code: 'code',
  createdAt: 'createdAt',
  status: 'status',
};

@Injectable()
export class FormRulesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly codes: CodeGeneratorService,
    private readonly exportService: ExportService,
  ) {}

  private where(query: FormRuleListQueryDto): Prisma.FormRuleWhereInput {
    const and: Prisma.FormRuleWhereInput[] = [];
    if (!query.includeArchived) and.push({ archivedAt: null });
    if (query.customerId) and.push({ customerId: query.customerId });
    const status = parseCrmRecordStatus(query.status);
    if (status) and.push({ status });
    // Filters pick one value from a list, so match it exactly ("JSA" must not also match "JSA - NEW").
    if (query.formTemplate?.trim())
      and.push({ formTemplate: { equals: query.formTemplate.trim(), mode: 'insensitive' } });
    if (query.jobType?.trim())
      and.push({ jobType: { equals: query.jobType.trim(), mode: 'insensitive' } });
    if (query.hardGate !== undefined) and.push({ hardGate: query.hardGate });
    if (query.blocksToggle !== undefined) and.push({ blocksToggle: query.blocksToggle });
    if (query.q?.trim()) {
      const q = query.q.trim();
      and.push({
        OR: [
          { formTemplate: containsCi(q) },
          { code: containsCi(q) },
          { jobType: containsCi(q) },
          { customer: { name: containsCi(q) } },
        ],
      });
    }
    return and.length ? { AND: and } : {};
  }

  private listOrderBy(
    sort?: string,
    direction?: 'asc' | 'desc',
  ): Prisma.FormRuleOrderByWithRelationInput[] {
    const dir = direction === 'asc' ? 'asc' : 'desc';
    if (sort === 'customer') return [{ customer: { name: dir } }, { id: 'asc' }];
    return orderByFrom(sort, direction, SORT_MAP, {
      createdAt: 'desc',
    }) as Prisma.FormRuleOrderByWithRelationInput[];
  }

  async list(query: FormRuleListQueryDto) {
    const { page, pageSize, skip, take } = parsePage(query.page, query.pageSize);
    const where = this.where(query);
    const [total, items] = await this.prisma.$transaction([
      this.prisma.formRule.count({ where }),
      this.prisma.formRule.findMany({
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

  async kpi() {
    // Both customer counts skip archived customers, so a rule on an archived customer changes neither.
    const [active, customersConfigured, missing, hardGate] = await Promise.all([
      this.prisma.formRule.count({
        where: { archivedAt: null, status: CrmRecordStatus.ACTIVE },
      }),
      this.prisma.customer.count({
        where: { archivedAt: null, formRules: { some: { archivedAt: null } } },
      }),
      this.prisma.customer.count({
        where: { archivedAt: null, formRules: { none: { archivedAt: null } } },
      }),
      this.prisma.formRule.count({
        where: { archivedAt: null, hardGate: true },
      }),
    ]);
    return {
      data: {
        active,
        customersConfigured,
        hardGate,
        missing,
      },
    };
  }

  /**
   * Customers with no form rule (coverage gaps). "Currently blocked" and "most-missed forms" were removed: nothing
   * records which required form a job is missing, so those numbers could only be guessed.
   */
  async insights() {
    const where: Prisma.CustomerWhereInput = {
      archivedAt: null,
      formRules: { none: { archivedAt: null } },
    };
    const [coverageGapTotal, coverageGaps] = await Promise.all([
      this.prisma.customer.count({ where }),
      this.prisma.customer.findMany({
        where,
        select: { id: true, name: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        take: 8,
      }),
    ]);
    // coverageGaps lists the first 8; coverageGapTotal is the real number.
    return { data: { coverageGaps, coverageGapTotal } };
  }

  async getById(id: string) {
    const rule = await this.prisma.formRule.findUnique({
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
        message: 'Form rule not found',
      });
    }
    return { data: rule };
  }

  async preview(query: FormRulePreviewQueryDto) {
    if (!query.customerId?.trim()) {
      return {
        data: {
          openWorkOrders: 0,
          startedWorkOrders: 0,
          customerName: '',
          formTemplate: query.formTemplate ?? '',
          showImpact: false,
        },
      };
    }

    const customer = await this.prisma.customer.findUnique({
      where: { id: query.customerId },
      select: { name: true },
    });

    const openStatuses: CrmRecordStatus[] = [
      CrmRecordStatus.OPEN,
      CrmRecordStatus.IN_PROGRESS,
      CrmRecordStatus.PENDING,
      CrmRecordStatus.DRAFT,
      CrmRecordStatus.ACTIVE,
    ];
    const startedStatuses: CrmRecordStatus[] = [
      CrmRecordStatus.IN_PROGRESS,
      CrmRecordStatus.ACTIVE,
    ];

    const whereBase: Prisma.WorkOrderWhereInput = {
      customerId: query.customerId,
      archivedAt: null,
      status: { in: openStatuses },
    };

    const [openWorkOrders, startedWorkOrders] = await Promise.all([
      this.prisma.workOrder.count({ where: whereBase }),
      this.prisma.workOrder.count({
        where: {
          ...whereBase,
          status: { in: startedStatuses },
        },
      }),
    ]);

    const showImpact =
      Boolean(query.required) &&
      Boolean(query.hardGate) &&
      (query.rolloutMode ?? 'ALL') !== 'NEW_ONLY' &&
      openWorkOrders > 0;

    return {
      data: {
        openWorkOrders,
        startedWorkOrders,
        customerName: customer?.name ?? '',
        formTemplate: query.formTemplate ?? '',
        showImpact,
      },
    };
  }

  async create(dto: CreateFormRuleDto) {
    const code = await this.codes.next('formRule');
    const required = dto.required ?? true;
    const hardGate = required ? (dto.hardGate ?? false) : false;
    const blocksToggle = required ? (dto.blocksToggle ?? false) : false;
    const rule = await this.prisma.formRule.create({
      data: {
        code,
        customerId: dto.customerId,
        jobType: dto.jobType,
        formTemplate: dto.formTemplate,
        required,
        hardGate,
        blocksToggle,
        due: required ? dto.due : undefined,
        appliesFrom: dto.appliesFrom ? new Date(dto.appliesFrom) : undefined,
        appliesToEnd: dto.appliesToEnd
          ? new Date(dto.appliesToEnd)
          : undefined,
        trigger: dto.trigger,
        appliesTo: dto.appliesTo ?? dto.scope,
        scope: dto.scope ?? dto.appliesTo,
        version: dto.versionMode === 'ALWAYS_LATEST' ? null : dto.version,
        versionMode: dto.versionMode ?? (dto.version ? 'PINNED' : 'ALWAYS_LATEST'),
        overrideRoles:
          dto.overrideRoles === undefined
            ? undefined
            : (dto.overrideRoles as Prisma.InputJsonValue),
        requireOverrideReason: dto.requireOverrideReason ?? false,
        rolloutMode: dto.rolloutMode ?? 'ALL',
        status: (dto.status as CrmRecordStatus) ?? CrmRecordStatus.ACTIVE,
        ownerId: dto.ownerId,
      },
    });
    return { data: rule };
  }

  async update(id: string, dto: UpdateFormRuleDto) {
    await this.ensureExists(id);
    const required = dto.required;
    const rule = await this.prisma.formRule.update({
      where: { id },
      data: {
        ...(dto.customerId !== undefined
          ? { customerId: dto.customerId }
          : {}),
        ...(dto.jobType !== undefined ? { jobType: dto.jobType } : {}),
        ...(dto.formTemplate !== undefined
          ? { formTemplate: dto.formTemplate }
          : {}),
        ...(dto.required !== undefined ? { required: dto.required } : {}),
        ...(dto.hardGate !== undefined
          ? {
              hardGate:
                required === false ? false : dto.hardGate,
            }
          : required === false
            ? { hardGate: false }
            : {}),
        ...(dto.blocksToggle !== undefined
          ? {
              blocksToggle:
                required === false ? false : dto.blocksToggle,
            }
          : required === false
            ? { blocksToggle: false }
            : {}),
        ...(dto.due !== undefined
          ? { due: required === false ? null : dto.due }
          : {}),
        ...(dto.appliesFrom !== undefined
          ? {
              appliesFrom: dto.appliesFrom ? new Date(dto.appliesFrom) : null,
            }
          : {}),
        ...(dto.appliesToEnd !== undefined
          ? {
              appliesToEnd: dto.appliesToEnd
                ? new Date(dto.appliesToEnd)
                : null,
            }
          : {}),
        ...(dto.trigger !== undefined ? { trigger: dto.trigger } : {}),
        ...(dto.appliesTo !== undefined ? { appliesTo: dto.appliesTo } : {}),
        ...(dto.scope !== undefined
          ? { scope: dto.scope, appliesTo: dto.scope }
          : {}),
        ...(dto.version !== undefined ? { version: dto.version } : {}),
        ...(dto.versionMode !== undefined
          ? {
              versionMode: dto.versionMode,
              ...(dto.versionMode === 'ALWAYS_LATEST' ? { version: null } : {}),
            }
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
        ...(dto.status !== undefined
          ? { status: dto.status as CrmRecordStatus }
          : {}),
        ...(dto.ownerId !== undefined ? { ownerId: dto.ownerId } : {}),
      },
    });
    return { data: rule };
  }

  async archive(id: string) {
    await this.ensureExists(id);
    const rule = await this.prisma.formRule.update({
      where: { id },
      data: { archivedAt: new Date(), status: CrmRecordStatus.ARCHIVED },
    });
    return { data: rule };
  }

  async bulkDelete(ids: string[]) {
    const result = await this.prisma.formRule.updateMany({
      where: { id: { in: ids } },
      data: { archivedAt: new Date(), status: CrmRecordStatus.ARCHIVED },
    });
    return { data: { updated: result.count } };
  }

  async duplicate(id: string) {
    const existing = await this.prisma.formRule.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Form rule not found',
      });
    }
    const code = await this.codes.next('formRule');
    const copy = await this.prisma.formRule.create({
      data: {
        code,
        customerId: existing.customerId,
        jobType: existing.jobType,
        formTemplate: existing.formTemplate,
        required: existing.required,
        hardGate: existing.hardGate,
        blocksToggle: existing.blocksToggle,
        due: existing.due,
        appliesFrom: existing.appliesFrom,
        appliesToEnd: existing.appliesToEnd,
        trigger: existing.trigger,
        appliesTo: existing.appliesTo,
        scope: existing.scope,
        version: existing.version,
        versionMode: existing.versionMode,
        overrideRoles: existing.overrideRoles ?? undefined,
        requireOverrideReason: existing.requireOverrideReason,
        rolloutMode: existing.rolloutMode,
        status: CrmRecordStatus.DRAFT,
        ownerId: existing.ownerId,
      },
    });
    return { data: copy };
  }

  async copyToCustomer(id: string, customerId: string) {
    const existing = await this.prisma.formRule.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Form rule not found',
      });
    }
    const code = await this.codes.next('formRule');
    const copy = await this.prisma.formRule.create({
      data: {
        code,
        customerId,
        jobType: existing.jobType,
        formTemplate: existing.formTemplate,
        required: existing.required,
        hardGate: existing.hardGate,
        blocksToggle: existing.blocksToggle,
        due: existing.due,
        appliesFrom: existing.appliesFrom,
        appliesToEnd: existing.appliesToEnd,
        trigger: existing.trigger,
        appliesTo: existing.appliesTo,
        scope: existing.scope,
        version: existing.version,
        versionMode: existing.versionMode,
        overrideRoles: existing.overrideRoles ?? undefined,
        requireOverrideReason: existing.requireOverrideReason,
        rolloutMode: existing.rolloutMode,
        status: CrmRecordStatus.DRAFT,
        ownerId: existing.ownerId,
      },
    });
    return { data: copy };
  }

  async exportCsv(
    query: FormRuleListQueryDto & {
      ids?: string;
      format?: 'csv' | 'pdf' | 'xlsx';
    },
  ) {
    const ids = this.exportService.parseIds(query.ids);
    const where: Prisma.FormRuleWhereInput = ids?.length
      ? { id: { in: ids } }
      : this.where(query);
    const rows = await this.prisma.formRule.findMany({
      where,
      orderBy: this.listOrderBy(query.sort, query.direction),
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
        key: 'formTemplate',
        header: 'Form Template',
        value: (r: Row) => r.formTemplate,
      },
      { key: 'jobType', header: 'Job Type', value: (r: Row) => r.jobType },
      { key: 'status', header: 'Status', value: (r: Row) => r.status },
      { key: 'trigger', header: 'Trigger', value: (r: Row) => r.trigger },
      {
        key: 'required',
        header: 'Required',
        value: (r: Row) => (r.required ? 'Yes' : 'No'),
      },
      {
        key: 'hardGate',
        header: 'Hard Gate',
        value: (r: Row) => (r.hardGate ? 'Yes' : 'No'),
      },
      {
        key: 'blocksToggle',
        header: 'Blocks Payroll',
        value: (r: Row) => (r.blocksToggle ? 'Yes' : 'No'),
      },
      {
        key: 'appliesTo',
        header: 'Applies To',
        value: (r: Row) => r.appliesTo,
      },
      { key: 'due', header: 'Due', value: (r: Row) => r.due },
      {
        key: 'version',
        header: 'Version',
        value: (r: Row) => (r.versionMode === 'PINNED' ? r.version : 'Latest'),
      },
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
      'Form Rules',
      'form-rules',
      rows,
      columns,
      query.format ?? 'csv',
    );
  }

  async test(id: string, jobType: string) {
    const rule = await this.prisma.formRule.findUnique({ where: { id } });
    if (!rule) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Form rule not found',
      });
    }
    const ruleJobType = rule.jobType ?? '';
    const input = jobType.trim();
    const ruleNorm = ruleJobType.trim().toLowerCase();
    const inputNorm = input.toLowerCase();

    let matches = false;
    let reason: string;
    if (!ruleNorm) {
      matches = true;
      reason = 'Rule has no job type filter — matches all job types';
    } else if (inputNorm === ruleNorm) {
      matches = true;
      reason = `Job type equals rule filter "${ruleJobType}"`;
    } else if (inputNorm.includes(ruleNorm) || ruleNorm.includes(inputNorm)) {
      matches = true;
      reason = `Job type contains rule filter "${ruleJobType}"`;
    } else {
      matches = false;
      reason = `Job type "${input}" does not match rule filter "${ruleJobType}"`;
    }

    return {
      data: {
        matches,
        reason,
        ruleJobType: rule.jobType,
        formTemplate: rule.formTemplate,
      },
    };
  }

  private async ensureExists(id: string) {
    const found = await this.prisma.formRule.findUnique({ where: { id } });
    if (!found) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Form rule not found',
      });
    }
  }
}
