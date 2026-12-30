import type { PrismaService } from '../prisma/prisma.service';
import { isRequiredForm, jobTypeNames, requiredFormsOf, ruleAsks } from './required-forms';

const JSA = { id: 'f1', title: 'QA JSA', code: 'QA-1' };
const JSA_RIG = { id: 'f2', title: 'QA JSA RIG', code: 'QA-2' };

describe('which jobs a rule asks something of', () => {
  const job = { customerId: 'c1', jobType: 'HOT WORK; SITE SAFETY / STANBY', category: 'RIG' };
  const rule = (customerId: string | null, jobType: string | null) => ruleAsks({ customerId, jobType }, job);

  it('matches the customer exactly, or all of them', () => {
    expect([rule('c1', null), rule(null, null), rule('c2', null)]).toEqual([true, true, false]);
  });

  it('matches one of the job types exactly, never a part of the text', () => {
    expect([rule(null, 'HOT WORK'), rule(null, 'hot work'), rule(null, 'SITE SAFETY / STANDBY')]).toEqual([true, true, true]);
    expect([rule(null, 'HOT'), rule(null, 'SITE SAFETY'), rule(null, 'ALL'), rule(null, 'RIG')]).toEqual([false, false, false, false]);
  });

  it('reads the category of a job without a job type, and a job with neither only meets rules for all types', () => {
    expect(ruleAsks({ customerId: null, jobType: 'RIG' }, { customerId: 'c1', jobType: null, category: 'Rig' })).toBe(true);
    expect(ruleAsks({ customerId: null, jobType: 'RIG' }, { customerId: 'c1', jobType: null, category: null })).toBe(false);
    expect(ruleAsks({ customerId: null, jobType: null }, { customerId: 'c1', jobType: null, category: null })).toBe(true);
    expect(jobTypeNames(' a ;; b ')).toEqual(['A', 'B']);
  });
});

it('only the very form answers one tied by record; one asked for in words is compared by its words', () => {
  expect([isRequiredForm({ formId: 'f1', name: 'QA JSA' }, JSA), isRequiredForm({ formId: 'f1', name: 'QA JSA' }, JSA_RIG)]).toEqual([true, false]);
  expect([isRequiredForm({ formId: null, name: 'JSA' }, JSA_RIG), isRequiredForm({ formId: null, name: 'PERMIT' }, JSA_RIG)]).toEqual([true, false]);
});

describe('the forms of a job', () => {
  const forms = async (rows: { rules?: object[]; added?: object[]; own?: object[]; filings?: object[]; recordKind?: string | null }) => {
    const prisma = {
      workOrder: { findMany: () => [{ id: 'j1', code: 'QA', customerId: 'c1', jobType: null, category: 'RIG', recordKind: rows.recordKind ?? null }], findFirst: () => null },
      formRule: { findMany: () => rows.rules ?? [] },
      additionalFormRequest: { findMany: () => rows.added ?? [] },
      workOrderRequiredForm: { findMany: () => rows.own ?? [] },
      safetyFormSubmission: { findMany: () => rows.filings ?? [] },
      handoffRecord: { findMany: () => [], findFirst: () => null },
    } as unknown as PrismaService;
    return (await requiredFormsOf(prisma, ['j1'])).get('j1');
  };
  const rule = (form: object, stage = 'BEFORE_CLOSEOUT') => ({ id: `${stage}-rule`, customerId: null, customer: null, jobType: null, stage, form });
  const filing = (form: object, decision?: 'APPROVED' | 'RETURNED', id = 's1') => ({ id, workOrderId: 'j1', form, reviews: decision ? [{ decision }] : [] });

  it('is filed only by that form, not by one with a similar title', async () => {
    expect(await forms({ rules: [rule(JSA)], filings: [filing(JSA_RIG)] })).toMatchObject([{ formId: 'f1', name: 'QA JSA', stage: 'BEFORE_CLOSEOUT', own: false, state: 'NOT_FILED', submissionId: null, filed: false }]);
    expect(await forms({ rules: [rule(JSA)], filings: [filing(JSA)] })).toMatchObject([{ filed: true, state: 'FILED', submissionId: 's1' }]);
  });

  it('asks once for a form two rules and the job itself name, at the earlier moment', async () => {
    const own = [{ workOrderId: 'j1', formName: 'QA JSA', form: JSA }];
    expect(await forms({ rules: [rule(JSA), rule(JSA, 'BEFORE_WORK')], own })).toEqual([
      {
        formId: 'f1', name: 'QA JSA', stage: 'BEFORE_WORK', own: true, state: 'NOT_FILED', submissionId: null, filed: false,
        rules: [{ id: 'BEFORE_CLOSEOUT-rule', customer: null, jobType: null }, { id: 'BEFORE_WORK-rule', customer: null, jobType: null }],
      },
    ]);
  });

  it('a request for an extra form asks for the form the office picked, an older one for whatever fits its words', async () => {
    const added = (form: object | null) => [{ workOrderId: 'j1', formRequested: 'JSA', form }];
    expect(await forms({ added: added(JSA), filings: [filing(JSA_RIG)] })).toMatchObject([{ formId: 'f1', name: 'QA JSA', filed: false }]);
    expect(await forms({ added: added(null), filings: [filing(JSA_RIG)] })).toMatchObject([{ formId: null, name: 'JSA', filed: true }]);
  });

  it('says where the form stands: a returned one is not filed, and of several filings the one furthest along counts', async () => {
    const state = async (...filings: object[]) => (await forms({ rules: [rule(JSA)], filings }))!.map((form) => [form.state, form.submissionId, form.filed])[0];
    expect(await state(filing(JSA, 'APPROVED'))).toEqual(['APPROVED', 's1', true]);
    expect(await state(filing(JSA, 'RETURNED'))).toEqual(['RETURNED', 's1', false]);
    expect(await state(filing(JSA, 'RETURNED', 's2'), filing(JSA))).toEqual(['FILED', 's1', true]);
    expect(await state(filing(JSA, undefined, 's2'), filing(JSA, 'APPROVED'))).toEqual(['APPROVED', 's1', true]);
    expect(await state(filing(JSA_RIG, 'APPROVED'))).toEqual(['NOT_FILED', null, false]);
  });

  it("asks nothing of the client's own jobs by rule", async () => {
    expect(await forms({ rules: [rule(JSA)], recordKind: 'work_order' })).toEqual([]);
  });

  it('is empty without rules', async () => {
    expect(await forms({})).toEqual([]);
  });
});
