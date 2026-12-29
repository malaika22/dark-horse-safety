import { AdditionalFormStatus, CrmRecordStatus, FormStage } from '@prisma/client';
import { isClientRecord } from '../common/client-record';
import { returnedForm } from '../operations/common/filed-forms';
import type { PrismaService } from '../prisma/prisma.service';
import { handoffCoverageForWorkOrder, handoffCoversForm } from '../settings/form-handoff.filings';

/** A form one job needs. `formId`: only a filing of that very form counts; null on a form someone asked for in words. */
export type RequiredForm = {
  formId: string | null;
  name: string;
  stage: FormStage;
  /** Chosen for this one job on top of the rules. */
  own: boolean;
  /** Sent in, and not back with the technician. */
  filed: boolean;
};

type Form = { id: string; title: string; code: string };
type RuleJob = { customerId: string; jobType: string | null; category: string | null };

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

/**
 * The forms each job needs and whether they are filed: the rules that are on (CRM → Required Forms), the forms an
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
  const form = { select: { id: true, title: true, code: true } };
  const [rules, added, own, filings] = await Promise.all([
    prisma.formRule.findMany({
      where: {
        archivedAt: null,
        status: CrmRecordStatus.ACTIVE,
        formId: { not: null },
        OR: [{ customerId: null }, { customerId: { in: [...new Set(jobs.map((job) => job.customerId))] } }],
      },
      orderBy: [{ form: { title: 'asc' } }, { id: 'asc' }],
      select: { customerId: true, jobType: true, stage: true, form },
    }),
    // "Approve & Add Form" on an additional form request makes that form required on this job.
    prisma.additionalFormRequest.findMany({
      where: { workOrderId: { in: ids }, status: { in: [AdditionalFormStatus.FORM_ADDED, AdditionalFormStatus.APPROVED] } },
      select: { workOrderId: true, formRequested: true },
    }),
    prisma.workOrderRequiredForm.findMany({
      where: { workOrderId: { in: ids } },
      orderBy: { formName: 'asc' },
      select: { workOrderId: true, formName: true, form },
    }),
    prisma.safetyFormSubmission.findMany({
      where: { workOrderId: { in: ids }, status: { in: ['SUBMITTED', 'LOCKED'] }, NOT: returnedForm },
      select: { workOrderId: true, form },
    }),
  ]);

  const out = new Map<string, RequiredForm[]>();
  for (const job of jobs) {
    const sent = filings.filter((row) => row.workOrderId === job.id).map((row) => row.form);
    const list: RequiredForm[] = [];
    /** The same form asked for twice is one form, needed at the earlier of the two moments. */
    const need = (what: { form: Form | null; name: string; stage?: FormStage; own?: boolean }) => {
      const name = what.form?.title ?? what.name;
      const item: RequiredForm = { formId: what.form?.id ?? null, name, stage: what.stage ?? FormStage.BEFORE_CLOSEOUT, own: Boolean(what.own), filed: false };
      const same = list.find((other) => (item.formId && other.formId ? item.formId === other.formId : item.name.toLowerCase() === other.name.toLowerCase()));
      if (!same) {
        list.push({ ...item, filed: sent.some((row) => isRequiredForm(item, row)) });
        return;
      }
      if (item.stage === FormStage.BEFORE_WORK) same.stage = FormStage.BEFORE_WORK;
      if (item.own) same.own = true;
    };
    if (!isClientRecord('JOB', job)) for (const rule of rules) if (ruleAsks(rule, job)) need({ form: rule.form, name: '', stage: rule.stage });
    for (const row of own) if (row.workOrderId === job.id) need({ form: row.form, name: row.formName, own: true });
    for (const row of added) if (row.workOrderId === job.id) need({ form: null, name: row.formRequested });
    // The client's own filings carry no form record: they can only answer a form asked for in words.
    if (list.some((item) => !item.formId && !item.filed)) {
      const { kinds } = await handoffCoverageForWorkOrder(prisma, job.code);
      for (const item of list) if (!item.formId && handoffCoversForm(item.name, kinds)) item.filed = true;
    }
    out.set(job.id, list);
  }
  return out;
}
