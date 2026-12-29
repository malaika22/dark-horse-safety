import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { CrmRecordStatus, FormStage, Prisma, SafetyFormStatus } from '@prisma/client';
import { isClientRecord } from '../../common/client-record';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { CodeGeneratorService } from '../../common/services/code-generator.service';
import { RecordEventsService } from '../../common/services/record-events.service';
import { containsCi, paginate, parsePage } from '../../common/utils/pagination.util';
import { formsForNewJob, jobTypeNames, requiredFormsOf } from '../../forms/required-forms';
import { PrismaService } from '../../prisma/prisma.service';
import { GLOBAL_DEFAULTS } from '../../settings/settings.defaults';
import { CreateFormRuleDto, FormRuleListQueryDto, TestFormRulesDto, UpdateFormRuleDto } from './dto/form-rule.dto';

const RULE = {
  id: true,
  code: true,
  customer: { select: { id: true, name: true } },
  jobType: true,
  form: { select: { id: true, title: true, status: true } },
  formTemplate: true,
  stage: true,
  status: true,
  updatedAt: true,
} satisfies Prisma.FormRuleSelect;
type Rule = Prisma.FormRuleGetPayload<{ select: typeof RULE }>;

/** A rule as every screen shows it. `customer` and `jobType` null: all of them. */
const shown = ({ status, form, formTemplate, ...rule }: Rule) => ({
  ...rule,
  // `live`: technicians can open it. A rule from before forms were tied by record may name one that does not exist.
  form: form ? { id: form.id, title: form.title, live: form.status === SafetyFormStatus.ACTIVE } : null,
  formName: form?.title ?? formTemplate,
  on: status === CrmRecordStatus.ACTIVE,
});

/** The rules that ask something of a customer's jobs: its own, and those for all customers. */
export const rulesFor = (customerId: string): Prisma.FormRuleWhereInput => ({ archivedAt: null, OR: [{ customerId }, { customerId: null }] });

/** The record id of this setting's history: GET /history/FORM_RULE/start-check. */
const START_CHECK = 'start-check';

const ORDER = [{ customer: { name: 'asc' } }, { form: { title: 'asc' } }, { id: 'asc' }] satisfies Prisma.FormRuleOrderByWithRelationInput[];

export async function customerFormRules(prisma: PrismaService, customerId: string) {
  return (await prisma.formRule.findMany({ where: rulesFor(customerId), orderBy: ORDER, select: RULE })).map(shown);
}

const forHistory = (rule: Rule) => ({
  customer: rule.customer?.name ?? 'All customers',
  jobType: rule.jobType ?? 'All job types',
  form: rule.form?.title ?? rule.formTemplate,
  stage: rule.stage,
  on: rule.status === CrmRecordStatus.ACTIVE,
});

@Injectable()
export class FormRulesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly codes: CodeGeneratorService,
    private readonly events: RecordEventsService,
  ) {}

  async list(query: FormRuleListQueryDto) {
    const { page, pageSize, skip, take } = parsePage(query.page, query.pageSize);
    // A job can have several types at once; the rules of each of them count.
    const jobTypes = jobTypeNames(query.jobType ?? null);
    const q = query.q?.trim();
    const where: Prisma.FormRuleWhereInput = {
      AND: [
        query.customerId ? rulesFor(query.customerId) : { archivedAt: null },
        jobTypes.length ? { OR: [{ jobType: { in: jobTypes } }, { jobType: null }] } : {},
        query.formId ? { formId: query.formId } : {},
        query.stage ? { stage: query.stage } : {},
        query.on ? { status: query.on === 'yes' ? CrmRecordStatus.ACTIVE : { not: CrmRecordStatus.ACTIVE } } : {},
        q ? { OR: [{ form: { title: containsCi(q) } }, { customer: { name: containsCi(q) } }, { jobType: containsCi(q) }] } : {},
      ],
    };
    const [total, rules] = await this.prisma.$transaction([
      this.prisma.formRule.count({ where }),
      this.prisma.formRule.findMany({ where, orderBy: ORDER, skip, take, select: RULE }),
    ]);
    return { data: paginate(rules.map(shown), total, page, pageSize) };
  }

  /** The forms technicians can open, and every job type on a work order. */
  async options() {
    const [forms, typed, made, rules] = await Promise.all([
      this.prisma.safetyForm.findMany({ where: { status: SafetyFormStatus.ACTIVE }, orderBy: [{ title: 'asc' }, { id: 'asc' }], select: { id: true, title: true } }),
      this.prisma.workOrder.findMany({ where: { archivedAt: null, jobType: { not: null } }, distinct: ['jobType'], select: { jobType: true } }),
      // A job made in the app keeps its type in `category`; a client job's category is not a job type.
      this.prisma.workOrder.findMany({ where: { archivedAt: null, jobType: null, recordKind: null, category: { not: null } }, distinct: ['category'], select: { category: true } }),
      this.prisma.formRule.findMany({ where: { archivedAt: null, jobType: { not: null } }, distinct: ['jobType'], select: { jobType: true } }),
    ]);
    const jobTypes = [...typed.map((row) => row.jobType), ...made.map((row) => row.category), ...rules.map((row) => row.jobType)].flatMap(jobTypeNames);
    return { data: { forms, jobTypes: [...new Set(jobTypes)].sort() } };
  }

  /** "Test it": the forms of one real job, or of a new one for this customer and job type. */
  async test({ workOrder, customerId, jobType }: TestFormRulesDto) {
    const code = workOrder?.trim();
    if (!code) return { data: { job: null, forms: await formsForNewJob(this.prisma, customerId ?? null, jobType?.trim() || null) } };
    const job = await this.prisma.workOrder.findFirst({
      where: { code: { equals: code, mode: 'insensitive' } },
      select: { id: true, code: true, recordKind: true, jobType: true, category: true, customer: { select: { name: true } } },
    });
    if (!job) throw new NotFoundException({ code: 'NOT_FOUND', message: `There is no work order ${code}.` });
    return {
      data: {
        job: { id: job.id, code: job.code, customer: job.customer.name, jobType: job.jobType || job.category, imported: isClientRecord('JOB', job) },
        forms: (await requiredFormsOf(this.prisma, [job.id])).get(job.id) ?? [],
      },
    };
  }

  /** On: no work starts while a before-work form is missing. The settings row may not be there yet: off. */
  async startCheck() {
    const row = await this.prisma.globalDefaults.findUnique({ where: { id: 'default' }, select: { startNeedsForms: true } });
    return { data: { on: row?.startNeedsForms ?? false } };
  }

  async setStartCheck(on: boolean, user: AuthUser) {
    const before = (await this.startCheck()).data.on;
    if (on !== before) {
      await this.prisma.$transaction(async (tx) => {
        await tx.globalDefaults.upsert({ where: { id: 'default' }, update: { startNeedsForms: on }, create: { ...GLOBAL_DEFAULTS, startNeedsForms: on } });
        const said = (value: boolean) => ({ missingBeforeWork: value ? 'Work is refused' : 'Only a warning' });
        await this.events.record(tx, { type: 'FORM_RULE', id: START_CHECK, action: 'CHANGED', old: said(before), new: said(on), user });
      });
    }
    return { data: { on } };
  }

  async getById(id: string) {
    return { data: shown(await this.find(id)) };
  }

  async create(dto: CreateFormRuleDto, user: AuthUser) {
    const data = await this.checked({ customerId: dto.customerId, jobType: dto.jobType, formId: dto.formId, stage: dto.stage, on: dto.on ?? true });
    const code = await this.codes.next('formRule');
    const rule = await this.prisma.$transaction(async (tx) => {
      const made = await tx.formRule.create({ data: { code, ...data }, select: RULE });
      await this.events.record(tx, { type: 'FORM_RULE', id: made.id, action: 'CREATED', new: forHistory(made), user });
      return made;
    });
    return { data: shown(rule) };
  }

  async update(id: string, dto: UpdateFormRuleDto, user: AuthUser) {
    const before = await this.find(id);
    const data = await this.checked(
      {
        customerId: dto.customerId === undefined ? (before.customer?.id ?? null) : dto.customerId,
        jobType: dto.jobType === undefined ? before.jobType : dto.jobType,
        formId: dto.formId ?? before.form?.id ?? null,
        stage: dto.stage ?? before.stage,
        on: dto.on ?? before.status === CrmRecordStatus.ACTIVE,
      },
      id,
    );
    const rule = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.formRule.update({ where: { id }, data, select: RULE });
      await this.events.record(tx, { type: 'FORM_RULE', id, action: 'CHANGED', old: forHistory(before), new: forHistory(saved), user });
      return saved;
    });
    return { data: shown(rule) };
  }

  async archive(id: string, user: AuthUser) {
    const before = await this.find(id);
    const rule = await this.prisma.$transaction(async (tx) => {
      const gone = await tx.formRule.update({ where: { id }, data: { archivedAt: new Date(), status: CrmRecordStatus.ARCHIVED }, select: RULE });
      await this.events.record(tx, { type: 'FORM_RULE', id, action: 'DELETED', old: forHistory(before), user });
      return gone;
    });
    return { data: shown(rule) };
  }

  /** The five fields as they are stored, or a refusal in words. */
  private async checked(
    rule: { customerId: string | null; jobType: string | null; formId: string | null; stage: FormStage; on: boolean },
    id?: string,
  ) {
    const types = jobTypeNames(rule.jobType);
    if (rule.jobType !== null && types.length !== 1) {
      throw new BadRequestException({ code: 'JOB_TYPE', message: 'A rule is for one job type, or for all of them.' });
    }
    const jobType = types[0] ?? null;
    const [customer, form, same] = await Promise.all([
      rule.customerId ? this.prisma.customer.count({ where: { id: rule.customerId, archivedAt: null } }) : 1,
      rule.formId ? this.prisma.safetyForm.findUnique({ where: { id: rule.formId }, select: { title: true, status: true } }) : null,
      rule.formId
        ? this.prisma.formRule.count({ where: { archivedAt: null, customerId: rule.customerId, jobType, formId: rule.formId, ...(id ? { id: { not: id } } : {}) } })
        : 0,
    ]);
    // Turning a rule off always works.
    if (rule.on || !id) {
      if (!customer) throw new BadRequestException({ code: 'CUSTOMER_NOT_FOUND', message: 'Choose a customer that is not archived, or all customers.' });
      if (!form) throw new BadRequestException({ code: 'FORM_NOT_FOUND', message: 'Choose the form this rule asks for.' });
      if (form.status !== SafetyFormStatus.ACTIVE) {
        throw new ConflictException({ code: 'FORM_NOT_LIVE', message: `Technicians can't open ${form.title}, so no job can require it. Choose a published form.` });
      }
      if (same) throw new ConflictException({ code: 'RULE_EXISTS', message: 'There is already a rule for this form, customer and job type. Change that one.' });
    }
    return {
      customerId: rule.customerId,
      jobType,
      formId: rule.formId,
      stage: rule.stage,
      status: rule.on ? CrmRecordStatus.ACTIVE : CrmRecordStatus.INACTIVE,
    };
  }

  private async find(id: string) {
    const rule = await this.prisma.formRule.findFirst({ where: { id, archivedAt: null }, select: RULE });
    if (!rule) throw new NotFoundException({ code: 'NOT_FOUND', message: 'This rule does not exist any more.' });
    return rule;
  }
}
