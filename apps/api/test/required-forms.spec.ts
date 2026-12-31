import { randomUUID } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { yardTodayYmd } from '../src/common/utils/yard-time.util';
import { requiredFormsOf } from '../src/forms/required-forms';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { signInAs, type QaName } from './test-users';

type Answer = { status: number; body: { error?: { code?: string; message?: string }; data?: Record<string, unknown> } };
type Rule = { id: string; customer: { id: string } | null; jobType: string | null; form: { id: string; live: boolean }; stage: string; on: boolean };

/** CRM → Required Forms (P4-S5): the one place that says which forms a job needs. Every name is invented. */
describeWithDatabase('required forms', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const tokens: Partial<Record<QaName, string>> = {};
  const tag = `QA-RULES-${randomUUID()}`.toUpperCase();
  /** Job types nobody else has, one inside the other. */
  const type = `${tag} HOT`;
  const longerType = `${tag} HOT WORK`;
  let customerId: string;
  let otherCustomerId: string;
  let formId: string;
  let similarFormId: string;
  let draftFormId: string;
  let settingsRuleId: string;
  const jobIds: string[] = [];
  const ruleIds: string[] = [];

  const call = async (name: QaName, method: 'get' | 'post' | 'patch', path: string, body?: object): Promise<Answer> => {
    const sent = request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${tokens[name]}`);
    const answer = await (body ? sent.send(body) : sent);
    return { status: answer.status, body: answer.body as Answer['body'] };
  };
  const office = (method: 'get' | 'post' | 'patch', path: string, body?: object) => call('SUPERVISOR', method, path, body);
  const ok = (answer: Answer) => {
    if (answer.status >= 300) throw new Error(`Refused with ${answer.status} ${answer.body.error?.code ?? ''}: ${String(answer.body.error?.message)}`);
    return answer.body.data!;
  };
  const refused = (answer: Answer, status: number, code: string) => expect({ status: answer.status, code: answer.body.error?.code }).toEqual({ status, code });

  const five = (more: object = {}) => ({ customerId, jobType: null, formId, stage: 'BEFORE_CLOSEOUT', on: true, ...more });
  const addRule = async (more: object = {}) => {
    const rule = ok(await office('post', '/crm/form-rules', five(more))) as unknown as Rule;
    ruleIds.push(rule.id);
    return rule;
  };
  const job = async (category: string, customer = customerId) => {
    const row = await prisma.workOrder.create({ data: { code: `QA-${randomUUID()}`, title: 'QA JOB', status: 'IN_PROGRESS', customerId: customer, category, serviceDate: new Date(yardTodayYmd()) } });
    jobIds.push(row.id);
    return row.id;
  };
  const needed = async (id: string) => (await requiredFormsOf(prisma, [id])).get(id)!.map((form) => form.formId);

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    for (const name of ['ADMIN', 'SUPERVISOR', 'OPERATOR', 'TECHNICIAN'] as const) tokens[name] = await signInAs(app, name);
    customerId = (await prisma.customer.create({ data: { code: tag, name: tag } })).id;
    otherCustomerId = (await prisma.customer.create({ data: { code: `${tag}-B`, name: `${tag} B` } })).id;
    const form = async (code: string, status: 'ACTIVE' | 'DRAFT') =>
      (
        await prisma.safetyForm.create({
          data: { code, title: code, status, definition: [{ id: 'main', title: 'QA section', fields: [{ id: 'note', type: 'TEXT', label: 'QA note', required: true }] }] },
        })
      ).id;
    formId = await form(tag, 'ACTIVE');
    similarFormId = await form(`${tag} LONG`, 'ACTIVE');
    draftFormId = await form(`${tag} DRAFT`, 'DRAFT');
    settingsRuleId = (
      await prisma.settingsFormRule.create({
        data: { name: tag, appliesTo: `QA · ${type}`, forms: `${tag} LONG`, payrollBloc: 'YES', billing: 'YES', active: 'ACTIVE', updatedLabel: 'QA' },
      })
    ).id;
  });

  // Only what this file made. A customer takes its jobs with it.
  afterAll(async () => {
    if (prisma && customerId) {
      await prisma.recordEvent.deleteMany({ where: { recordId: { in: [...jobIds, ...ruleIds, formId] } } });
      await prisma.formRule.deleteMany({ where: { id: { in: ruleIds } } });
      if (settingsRuleId) await prisma.settingsFormRule.delete({ where: { id: settingsRuleId } });
      await prisma.customer.deleteMany({ where: { id: { in: [customerId, otherCustomerId].filter(Boolean) } } });
      await prisma.safetyForm.deleteMany({ where: { id: { in: [formId, similarFormId, draftFormId].filter(Boolean) } } });
    }
    await app?.close();
  });
  afterEach(async () => {
    await prisma.formRule.updateMany({ where: { id: { in: ruleIds } }, data: { archivedAt: new Date(), status: 'ARCHIVED' } });
  });

  it('is changed by managers, read by operators, and closed to technicians', async () => {
    const rule = await addRule();
    for (const name of ['OPERATOR', 'TECHNICIAN'] as const) {
      expect((await call(name, 'post', '/crm/form-rules', five({ jobType: type }))).status).toBe(403);
      expect((await call(name, 'patch', `/crm/form-rules/${rule.id}`, { on: false })).status).toBe(403);
      expect((await call(name, 'post', `/crm/form-rules/${rule.id}/archive`)).status).toBe(403);
    }
    const list = ok(await call('OPERATOR', 'get', `/crm/form-rules?customerId=${customerId}`)) as unknown as { items: Rule[] };
    expect(list.items.map((row) => row.id)).toEqual([rule.id]);
    expect((await call('TECHNICIAN', 'get', '/crm/form-rules')).status).toBe(403);
    ok(await call('ADMIN', 'patch', `/crm/form-rules/${rule.id}`, { on: false }));
  });

  it('holds five things and refuses what cannot work', async () => {
    const rule = await addRule({ jobType: type.toLowerCase(), stage: 'BEFORE_WORK' });
    expect(rule).toMatchObject({ customer: { id: customerId }, jobType: type, form: { id: formId, live: true }, stage: 'BEFORE_WORK', on: true });
    const add = (more: object) => office('post', '/crm/form-rules', five(more));
    refused(await add({ jobType: type }), 409, 'RULE_EXISTS');
    refused(await add({ formId: draftFormId }), 409, 'FORM_NOT_LIVE');
    refused(await add({ formId: 'nope' }), 400, 'FORM_NOT_FOUND');
    refused(await add({ customerId: randomUUID() }), 400, 'CUSTOMER_NOT_FOUND');
    refused(await add({ jobType: 'A; B' }), 400, 'JOB_TYPE');
    refused(await add({ jobType: '' }), 400, 'JOB_TYPE');
    // "All" has to be said: a rule without a customer or job type field is a mistake, not a rule for everyone.
    expect((await add({ customerId: undefined })).status).toBe(400);
    expect((await add({ jobType: undefined })).status).toBe(400);
    expect((await add({ stage: 'LATER' })).status).toBe(400);

    ok(await office('patch', `/crm/form-rules/${rule.id}`, { jobType: null, on: false }));
    ok(await office('post', `/crm/form-rules/${rule.id}/archive`));
    refused(await office('get', `/crm/form-rules/${rule.id}`), 404, 'NOT_FOUND');
    const history = ok(await call('OPERATOR', 'get', `/history/FORM_RULE/${rule.id}`)) as unknown as { items?: Array<{ action: string }> } & Array<{ action: string }>;
    expect((history.items ?? history).map((event) => event.action).sort()).toEqual(['CHANGED', 'CREATED', 'DELETED']);
  });

  it('asks a form of the exact customer and job type, or of all, and only while it is on', async () => {
    const [hot, hotWork, elsewhere] = [await job(type), await job(longerType), await job(type, otherCustomerId)];
    // The old settings rule names this job type. Nothing reads it any more.
    expect(await needed(hot)).toEqual([]);

    const rule = await addRule({ jobType: type });
    expect([await needed(hot), await needed(hotWork), await needed(elsewhere)]).toEqual([[formId], [], []]);
    // A job of several types: the rule counts, and the create form's list says so too.
    const several = `QA FIRST; ${type}`;
    expect(await needed(await job(several))).toEqual([formId]);
    const listed = ok(await office('get', `/crm/form-rules?customerId=${customerId}&jobType=${encodeURIComponent(several)}&on=yes`)) as unknown as { items: Rule[] };
    expect(listed.items.map((row) => row.id)).toEqual([rule.id]);
    ok(await office('patch', `/crm/form-rules/${rule.id}`, { customerId: null }));
    expect([await needed(hot), await needed(hotWork), await needed(elsewhere)]).toEqual([[formId], [], [formId]]);
    ok(await office('patch', `/crm/form-rules/${rule.id}`, { customerId, jobType: null }));
    expect([await needed(hot), await needed(hotWork), await needed(elsewhere)]).toEqual([[formId], [formId], []]);

    const shown = ok(await office('get', `/crm/customers/${customerId}/rules`)) as unknown as { formRules: Rule[] };
    expect(shown.formRules).toMatchObject([{ id: rule.id, form: { id: formId }, on: true }]);
    ok(await office('patch', `/crm/form-rules/${rule.id}`, { on: false }));
    expect(await needed(hot)).toEqual([]);
  });

  it("asks nothing of the client's own jobs", async () => {
    await addRule({ customerId: null, jobType: type });
    const id = await job(type);
    expect(await needed(id)).toEqual([formId]);
    await prisma.workOrder.update({ where: { id }, data: { recordKind: 'work_order' } });
    expect(await needed(id)).toEqual([]);
  });

  it('is filed by that very form on the phone, not by one with a similar name', async () => {
    await addRule({ jobType: type });
    const id = await job(type);
    const send = (form: string) => call('TECHNICIAN', 'post', `/mobile/v1/forms/${form}/submissions`, { workOrderId: id, values: { note: 'QA' } });
    const missing = async () => (await requiredFormsOf(prisma, [id])).get(id)!.filter((form) => !form.filed).map((form) => form.name);
    // Only for a job of their own.
    expect((await send(formId)).status).toBe(404);
    const tech = await prisma.employee.findUniqueOrThrow({ where: { code: 'QA-TECH-ONE' }, select: { id: true } });
    await prisma.dispatchAssignment.create({ data: { workOrderId: id, employeeId: tech.id, status: 'ACCEPTED', scheduledDate: new Date() } });
    ok(await send(similarFormId));
    expect(await missing()).toEqual([tag]);
    const phone = ok(await call('TECHNICIAN', 'get', `/mobile/v1/forms?workOrderId=${id}`));
    expect(JSON.stringify(phone)).toContain(formId);
    ok(await send(formId));
    expect(await missing()).toEqual([]);
  });

  it('never stops a quote from becoming a job, and names the forms the job will need', async () => {
    const quote = await prisma.quote.create({ data: { quoteNumber: `${tag}-Q`, customerId } });
    const check = async () => {
      const { checks } = ok(await office('get', `/crm/quotes/${quote.id}/convert-eligibility`)) as unknown as { checks: Array<{ key: string; ok: boolean; detail: string }> };
      return checks.find((item) => item.key === 'formRules');
    };
    expect(await check()).toMatchObject({ ok: true, detail: 'No form is required for this job' });
    await addRule();
    expect(await check()).toMatchObject({ ok: true, detail: tag });
  });

  it('ties an extra form picked on the create form to its record, and keeps a name no form has as words', async () => {
    const made = ok(await office('post', '/crm/work-orders', { customerId, status: 'OPEN', requiredForms: [formId, tag, 'QA PAPER ONLY'] })) as { id: string };
    jobIds.push(made.id);
    const rows = await prisma.workOrderRequiredForm.findMany({ where: { workOrderId: made.id }, orderBy: { formName: 'asc' }, select: { formName: true, formId: true } });
    expect(rows).toEqual([{ formName: 'QA PAPER ONLY', formId: null }, { formName: tag, formId }]);
  });

  it('keeps a form that a rule asks for with the technicians until the rule is off', async () => {
    const rule = await addRule();
    const archive = () => call('ADMIN', 'post', `/safety/forms/${formId}/archive`);
    const answer = await archive();
    refused(answer, 409, 'FORM_IN_USE');
    expect(answer.body.error?.message).toContain('Required Forms');

    ok(await office('patch', `/crm/form-rules/${rule.id}`, { on: false }));
    // The job made above was asked for it on its own and does not have it yet.
    const waiting = await archive();
    refused(waiting, 409, 'FORM_IN_USE');
    expect(waiting.body.error?.message).toMatch(/^An open job still needs/);
    await prisma.workOrder.updateMany({ where: { id: { in: jobIds } }, data: { status: 'COMPLETE' } });
    ok(await archive());
    refused(await office('patch', `/crm/form-rules/${rule.id}`, { on: true }), 409, 'FORM_NOT_LIVE');
    // The database itself refuses to lose the form of a rule.
    await expect(prisma.safetyForm.delete({ where: { id: formId } })).rejects.toThrow();
    ok(await call('ADMIN', 'post', `/safety/forms/${formId}/publish`));
  });
});
