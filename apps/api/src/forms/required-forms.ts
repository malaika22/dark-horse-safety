import { AdditionalFormStatus, CrmRecordStatus, FormStage, type FormDecision } from '@prisma/client';
import { isClientRecord } from '../common/client-record';
import type { PrismaService } from '../prisma/prisma.service';
import { handoffCoverageForWorkOrder, handoffCoversForm } from '../settings/form-handoff.filings';

/** Where a required form stands. RETURNED: the office sent it back and it was not sent again yet, so it still has to come in. */
export type RequiredFormState = 'NOT_FILED' | 'FILED' | 'RETURNED' | 'APPROVED';

/** A form one job needs. `formId`: only a filing of that very form counts; null on a form someone asked for in words. */
export type RequiredForm = {
  formId: string | null;
  name: string;
  stage: FormStage;
  /** Chosen for this one job on top of the rules. */
  own: boolean;
  state: RequiredFormState;
  /** The filing that says so. Null when nothing is filed, and on one the client filed outside the app. */
  submissionId: string | null;
  /** Sent in, and not back with the technician. */
  filed: boolean;
  /** The rules that ask for it, as the Required Forms page lists them. Empty: asked for on this job alone. */
  rules: Array<{ id: string; customer: string | null; jobType: string | null }>;
};

type Form = { id: string; title: string; code: string };
type RuleJob = { customerId: string | null; jobType: string | null; category: string | null };
type Filing = { id: string; form: Form; reviews: Array<{ decision: FormDecision }> };

/** "HOT WORK; SITE SAFETY / STANBY" is two job types. The client writes STANDBY without its D: one type here. */
export const jobTypeNames = (text: string | null) =>
  (text ?? '')
    .split(';')
    .map((type) => type.trim().toUpperCase().replace('STANBY', 'STANDBY'))
    .filter(Boolean);

/** Customer and job type match exactly; empty means all of them. A job made in the app keeps its type in `category`. */
export const ruleAsks = (rule: { customerId: string | null; jobType: string | null }, job: RuleJob) =>
  (rule.customerId === null || rule.customerId === job.customerId) &&
  (rule.jobType === null || jobTypeNames(job.jobType || job.category).includes(jobTypeNames(rule.jobType)[0]));

/** A form asked for in words has no record behind it, so its text is compared with the form's title and code. */
const sameText = (name: string, form: Form) => {
  const want = name.toLowerCase();
  return [form.title.toLowerCase(), form.code.toLowerCase()].some((have) => have.includes(want) || want.includes(have));
};

export const isRequiredForm = (need: Pick<RequiredForm, 'formId' | 'name'>, form: Form) =>
  need.formId ? need.formId === form.id : sameText(need.name, form);

const FORM = { select: { id: true, title: true, code: true } } as const;

/** The rules that are on, for these customers and for all customers. */
const rulesOn = (prisma: PrismaService, customerIds: string[]) =>
  prisma.formRule.findMany({
    where: {
      archivedAt: null,
      status: CrmRecordStatus.ACTIVE,
      formId: { not: null },
      OR: [{ customerId: null }, { customerId: { in: customerIds } }],
    },
    orderBy: [{ form: { title: 'asc' } }, { id: 'asc' }],
    select: { id: true, customerId: true, customer: { select: { name: true } }, jobType: true, stage: true, form: FORM },
  });
type RuleOn = Awaited<ReturnType<typeof rulesOn>>[number];

const BEST: RequiredFormState[] = ['APPROVED', 'FILED', 'RETURNED'];
const stateOf = ({ reviews: [standing] }: Filing): RequiredFormState => standing?.decision ?? 'FILED';

/** What is due before the work, then what is due before the closeout. */
const firstDueFirst = (list: RequiredForm[]) =>
  [FormStage.BEFORE_WORK, FormStage.BEFORE_CLOSEOUT].flatMap((stage) => list.filter((form) => form.stage === stage));

/** Collects what one job needs. The same form asked for twice is one form, needed at the earlier of the two moments. */
function needs(sent: Filing[]) {
  const list: RequiredForm[] = [];
  const need = (what: { form: Form | null; name: string; stage?: FormStage; own?: boolean; rule?: RuleOn }) => {
    const [formId, name] = [what.form?.id ?? null, what.form?.title ?? what.name];
    let item = list.find((other) => (formId && other.formId ? formId === other.formId : name.toLowerCase() === other.name.toLowerCase()));
    if (!item) {
      // Of several filings of the form the one furthest along counts; `sent` has the newest first.
      const filings = sent.filter((row) => isRequiredForm({ formId, name }, row.form));
      const best = BEST.flatMap((state) => filings.filter((row) => stateOf(row) === state))[0];
      const state = best ? stateOf(best) : 'NOT_FILED';
      item = { formId, name, stage: FormStage.BEFORE_CLOSEOUT, own: false, state, submissionId: best?.id ?? null, filed: state === 'FILED' || state === 'APPROVED', rules: [] };
      list.push(item);
    }
    if (what.stage === FormStage.BEFORE_WORK) item.stage = FormStage.BEFORE_WORK;
    if (what.own) item.own = true;
    if (what.rule) item.rules.push({ id: what.rule.id, customer: what.rule.customer?.name ?? null, jobType: what.rule.jobType });
  };
  const byRules = (rules: RuleOn[], job: RuleJob) => {
    for (const rule of rules) if (ruleAsks(rule, job)) need({ form: rule.form, name: '', stage: rule.stage, rule });
  };
  return { list, need, byRules };
}

/** What the rules would ask of a job of this customer and type that does not exist yet. */
export async function formsForNewJob(prisma: PrismaService, customerId: string | null, jobType: string | null): Promise<RequiredForm[]> {
  const { list, byRules } = needs([]);
  byRules(await rulesOn(prisma, customerId ? [customerId] : []), { customerId, jobType, category: null });
  return firstDueFirst(list);
}

/**
 * The forms each job needs and where each one stands: the rules that are on (CRM → Required Forms), the forms an
 * additional form request added, and the forms chosen for this one job. The phone, the closeout, the pay cycle lock and
 * completion all read this. The client's own jobs were done before there were rules, so no rule asks anything of them.
 */
export async function requiredFormsOf(prisma: PrismaService, jobIds: string[]): Promise<Map<string, RequiredForm[]>> {
  const ids = [...new Set(jobIds)];
  const jobs = await prisma.workOrder.findMany({
    where: { id: { in: ids } },
    select: { id: true, code: true, customerId: true, jobType: true, category: true, recordKind: true },
  });
  if (!jobs.length) return new Map();
  const [rules, added, own, filings] = await Promise.all([
    rulesOn(prisma, [...new Set(jobs.map((job) => job.customerId))]),
    // An approved request for an extra form makes the form the office picked required on this job.
    prisma.additionalFormRequest.findMany({
      where: { workOrderId: { in: ids }, status: { in: [AdditionalFormStatus.FORM_ADDED, AdditionalFormStatus.APPROVED] } },
      select: { workOrderId: true, formRequested: true, stage: true, form: FORM },
    }),
    prisma.workOrderRequiredForm.findMany({
      where: { workOrderId: { in: ids } },
      orderBy: { formName: 'asc' },
      select: { workOrderId: true, formName: true, form: FORM },
    }),
    prisma.safetyFormSubmission.findMany({
      where: { workOrderId: { in: ids }, status: { in: ['SUBMITTED', 'LOCKED'] } },
      orderBy: [{ submittedAt: 'desc' }, { id: 'asc' }],
      // The decision that stands (form-review reviewOf); none yet, or sent again since: waiting, so filed.
      select: { id: true, workOrderId: true, form: FORM, reviews: { where: { endedAt: null }, select: { decision: true } } },
    }),
  ]);

  const out = new Map<string, RequiredForm[]>();
  for (const job of jobs) {
    const { list, need, byRules } = needs(filings.filter((row) => row.workOrderId === job.id));
    if (!isClientRecord('JOB', job)) byRules(rules, job);
    for (const row of own) if (row.workOrderId === job.id) need({ form: row.form, name: row.formName, own: true });
    for (const row of added) if (row.workOrderId === job.id) need({ form: row.form, name: row.formRequested, stage: row.stage ?? undefined });
    // The client's own filings carry no form record: they can only answer a form asked for in words.
    if (list.some((item) => !item.formId && !item.filed)) {
      const { kinds } = await handoffCoverageForWorkOrder(prisma, job.code);
      for (const item of list) if (!item.formId && !item.filed && handoffCoversForm(item.name, kinds)) Object.assign(item, { state: 'FILED', submissionId: null, filed: true });
    }
    out.set(job.id, firstDueFirst(list));
  }
  return out;
}
