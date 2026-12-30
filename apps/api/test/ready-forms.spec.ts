import { randomUUID } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Prisma, PrismaClient } from '@prisma/client';
import request from 'supertest';
import { yardTodayYmd } from '../src/common/utils/yard-time.util';
import type { MobileDefinition, MobileField } from '../src/mobile/mobile-form-schema';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase, forgetOverrides } from './test-app';
import { signInAs, type QaName } from './test-users';

type Answer = { status: number; body: { error?: { code?: string; message?: string; details?: Record<string, unknown> }; data?: Record<string, unknown> } };
type Shown = {
  name: string;
  summary: Array<{ label: string; value: string }>;
  problems: Array<{ text: string }>;
  filledIn: unknown;
  sections: Array<{ title: string; items: Array<{ question: string; text: string | null }>; table?: { columns: Array<{ question: string }>; rows: unknown[] } }>;
};
type Packet = { status: string; missingForms: string[]; forms: Array<{ id: string; kind: string; name: string; href: string | null }> };
type Permit = { submissionId: string; type: string; job: string; expiresAt: string; wo: string };

const { run } = jest.requireActual<{ run: (prisma: PrismaClient) => Promise<{ added: number; alreadyThere: number }> }>('../scripts/add-ready-forms.cjs');
const CODES = ['SF-READY-JSA', 'SF-READY-PTW', 'SF-READY-PTW-HOT-WORK', 'SF-READY-PTW-CONFINED-SPACE', 'SF-READY-PTW-RESCUE-PLAN'];
const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

/** The five ready-made safety forms: from the data step to a filed form on the job. Every answer is invented. */
describeWithDatabase('ready-made safety forms', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const tokens: Partial<Record<QaName, string>> = {};
  const tag = `QA-READY-${randomUUID()}`.toUpperCase();
  const today = yardTodayYmd();
  const started = new Date();
  /** Where the data step ran on this database before: its own forms, under another code until the end. */
  let setAside: Array<{ id: string; code: string }>;
  let customerId: string;
  let tech: { id: string; userId: string | null };
  let settingBefore: boolean;
  const ids: Record<string, string> = {};
  const jobIds: string[] = [];
  const ruleIds: string[] = [];
  const ownForms: string[] = [];
  let made = 0;

  const call = async (name: QaName, method: 'get' | 'post' | 'patch', path: string, body?: object): Promise<Answer> => {
    const sent = request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${tokens[name]}`);
    const answer = await (body ? sent.send(body) : sent);
    return { status: answer.status, body: answer.body as Answer['body'] };
  };
  const office = (method: 'get' | 'post' | 'patch', path: string, body?: object) => call('SUPERVISOR', method, path, body);
  const phone = (method: 'get' | 'post', path: string, body?: object) => call('TECHNICIAN', method, `/mobile/v1${path}`, body);
  const ok = (answer: Answer) => {
    if (answer.status >= 300) throw new Error(`Refused with ${answer.status} ${answer.body.error?.code ?? ''}: ${String(answer.body.error?.message)} ${JSON.stringify(answer.body.error?.details ?? '')}`);
    return answer.body.data!;
  };
  const refused = (answer: Answer, status: number, code: string, words?: RegExp) => {
    expect({ status: answer.status, code: answer.body.error?.code }).toEqual({ status, code });
    if (words) expect(answer.body.error?.message).toMatch(words);
  };
  const publish = (id: string, name: QaName = 'ADMIN') => call(name, 'post', `/safety/forms/${id}/publish`);
  const archive = (id: string, name: QaName = 'ADMIN') => call(name, 'post', `/safety/forms/${id}/archive`);
  const stored = (code: string) => prisma.safetyForm.findUniqueOrThrow({ where: { code } });
  const onPhone = async () => (ok(await phone('get', '/forms?tab=OPTIONAL')).items as Array<{ code: string }>).map((form) => form.code).filter((code) => CODES.includes(code));

  /** Only what is required, answered as a technician could. */
  const answers = async (formId: string, set: Record<string, unknown> = {}) => {
    const { definition } = ok(await phone('get', `/forms/${formId}/template`)) as { definition: MobileDefinition };
    const answer = ({ type, options, label }: MobileField): unknown =>
      type === 'TIME' ? '07:00' : type === 'NUMBER' ? 20 : type === 'CHECKBOX' ? true : type === 'MULTIPLE_CHOICES' ? [options[0]] : options.length ? options[0]
      : type === 'SIGNATURE' ? { fileName: 's.png', contentBase64: PIXEL } : /O2 \(/.test(label) ? '20.9' : /\((?:<|\d)/.test(label) ? '0' : 'QA';
    const values: Record<string, unknown> = { ...set };
    for (const field of definition.sections.flatMap((section) => section.fields))
      if (field.required && !(field.key in values) && (!field.visibleWhen || values[field.visibleWhen.field] === field.visibleWhen.equals)) values[field.key] = answer(field);
    return values;
  };
  const file = async (formId: string, workOrderId: string, set?: Record<string, unknown>) =>
    ok(await phone('post', `/forms/${formId}/submissions`, { workOrderId, values: await answers(formId, set), lat: 31.5, lng: -101.5 })).submissionId as string;
  const packet = async (id: string) => ok(await office('get', `/crm/work-orders/${id}/packet`)) as unknown as Packet;
  /** A job made in the office and posted to the technician's phone. */
  const makeJob = async (requiredForms: string[] = []) => {
    const { id } = ok(await office('post', '/crm/work-orders', { customerId, status: 'OPEN', serviceDate: today, technicianIds: [tech.id], requiredForms, overrideReason: 'QA several jobs a day' })) as { id: string };
    jobIds.push(id);
    const { id: assignmentId } = await prisma.dispatchAssignment.findFirstOrThrow({ where: { workOrderId: id } });
    ok(await office('post', '/operations/dispatch/post-to-mobile', { ids: [assignmentId], date: today }));
    const { code } = await prisma.workOrder.findUniqueOrThrow({ where: { id }, select: { code: true } });
    return { id, assignmentId, code };
  };
  const addRule = async (formId: string, stage: string) => {
    const rule = ok(await office('post', '/crm/form-rules', { customerId, jobType: null, formId, stage })) as { id: string };
    ruleIds.push(rule.id);
    return rule.id;
  };

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    for (const name of ['ADMIN', 'SUPERVISOR', 'OPERATOR', 'TECHNICIAN'] as const) tokens[name] = await signInAs(app, name);
    tech = await prisma.employee.findUniqueOrThrow({ where: { code: 'QA-TECH-ONE' }, select: { id: true, userId: true } });
    setAside = await prisma.safetyForm.findMany({ where: { code: { in: CODES } }, select: { id: true, code: true } });
    for (const { id, code } of setAside) await prisma.safetyForm.update({ where: { id }, data: { code: `${tag}-${code}` } });
    customerId = (await prisma.customer.create({ data: { code: tag, name: tag } })).id;
    settingBefore = Boolean((ok(await office('get', '/crm/form-rules/start-check')) as { on: boolean }).on);
  });

  // Only what this file made. The customer takes its jobs, assignments, closeouts and tickets with it.
  afterAll(async () => {
    if (prisma && customerId) {
      ok(await call('ADMIN', 'patch', '/crm/form-rules/start-check', { on: settingBefore }));
      const forms = { formId: { in: [...Object.values(ids), ...ownForms] } };
      const filed = (await prisma.safetyFormSubmission.findMany({ where: forms, select: { id: true } })).map((row) => row.id);
      const codes = (await prisma.workOrder.findMany({ where: { customerId }, select: { code: true } })).map((job) => job.code);
      if (tech.userId) await prisma.mobileNotification.deleteMany({ where: { userId: tech.userId, createdAt: { gte: started } } });
      const entries = (await prisma.timeEntry.findMany({ where: { employeeId: tech.id, workOrderCode: { in: codes } }, select: { id: true } })).map((row) => row.id);
      await prisma.hrGpsFlag.deleteMany({ where: { timeEntryId: { in: entries } } });
      await prisma.timeEntry.deleteMany({ where: { id: { in: entries } } });
      await forgetOverrides(prisma, jobIds);
      await prisma.recordEvent.deleteMany({ where: { recordId: { in: [...jobIds, ...ruleIds, ...filed, ...forms.formId.in] } } });
      await prisma.recordEvent.deleteMany({ where: { recordType: 'FORM_RULE', recordId: 'start-check', createdAt: { gte: started } } });
      await prisma.formRule.deleteMany({ where: { id: { in: ruleIds } } });
      await prisma.safetyFormSubmission.deleteMany({ where: forms });
      await prisma.salesTicket.deleteMany({ where: { customerId } });
      await prisma.customer.delete({ where: { id: customerId } });
      await prisma.formTemplate.deleteMany({ where: { name: { startsWith: tag } } });
      await prisma.safetyForm.deleteMany({ where: { id: { in: forms.formId.in } } });
      for (const { id, code } of setAside) await prisma.safetyForm.update({ where: { id }, data: { code } });
    }
    await app?.close();
  });
  afterEach(async () => {
    await prisma.formRule.updateMany({ where: { id: { in: ruleIds } }, data: { archivedAt: new Date(), status: 'ARCHIVED' } });
  });

  it('are added once, as drafts, and never put back over what an admin did', async () => {
    expect(await run(prisma)).toEqual({ added: 5, alreadyThere: 0 });
    const forms = await prisma.safetyForm.findMany({ where: { code: { in: CODES } } });
    expect(forms.map((form) => form.status)).toEqual(Array(5).fill('DRAFT'));
    for (const form of forms) ids[form.code] = form.id;

    const kept = forms.find((form) => form.code === 'SF-READY-JSA')!;
    const edited = { title: `${tag} JSA`, status: 'ARCHIVED' as const, definition: [{ id: 'a', title: 'A', fields: [] }] };
    await prisma.safetyForm.update({ where: { id: kept.id }, data: edited });
    expect(await run(prisma)).toEqual({ added: 0, alreadyThere: 5 });
    expect(await stored('SF-READY-JSA')).toMatchObject({ id: kept.id, ...edited });
    await prisma.safetyForm.update({ where: { id: kept.id }, data: { title: kept.title, status: 'DRAFT', definition: kept.definition as Prisma.InputJsonValue } });
  });

  it('are not on the phones until an admin publishes them, and supervisors can change a draft first', async () => {
    const id = ids['SF-READY-JSA'];
    expect(await onPhone()).toEqual([]);
    expect((await phone('get', `/forms/${id}/template`)).status).toBe(404);
    expect((await phone('post', `/forms/${id}/submissions`, { values: {} })).status).toBe(404);
    for (const name of ['SUPERVISOR', 'OPERATOR', 'TECHNICIAN'] as const) expect([(await publish(id, name)).status, (await archive(id, name)).status]).toEqual([403, 403]);
    // The status is not something a save can change.
    expect((await office('patch', `/safety/forms/${id}`, { status: 'ACTIVE' })).status).toBe(400);
    expect((await stored('SF-READY-JSA')).status).toBe('DRAFT');

    type Section = { fields: Array<{ id: string; label: string }> };
    const { sections } = ok(await office('get', `/safety/forms/${id}`)) as { sections: Section[] };
    ok(await office('patch', `/safety/forms/${id}`, { sections }));
    // A save as the page sends it keeps everything, the conditions included.
    expect((await stored('SF-READY-JSA')).definition).toEqual(sections);
    const without = sections.map((section) => ({ ...section, fields: section.fields.filter((field) => field.id !== 'language_barrier') }));
    refused(await office('patch', `/safety/forms/${id}`, { sections: without }), 409, 'NEVER_ASKED', /TRANSLATING/);

    refused(await archive(id), 409, 'NOT_PUBLISHED');
    expect(ok(await publish(id))).toMatchObject({ status: 'ACTIVE', neededBy: { rules: [], jobs: [] } });
    refused(await publish(id), 409, 'ALREADY_PUBLISHED');
    expect(await onPhone()).toEqual(['SF-READY-JSA']);
    expect((ok(await phone('get', `/forms/${id}/template`)) as { definition: MobileDefinition }).definition.sections).toHaveLength(10);
    const history = ok(await office('get', `/history/SAFETY_FORM/${id}`)) as unknown as { items: Array<{ action: string; userName: string; new: object }> };
    expect(history.items).toMatchObject([{ action: 'PUBLISHED', new: { status: 'ACTIVE' }, userName: expect.stringMatching(/\S/) as unknown }]);
    expect((await call('TECHNICIAN', 'get', `/history/SAFETY_FORM/${id}`)).status).toBe(403);
  });

  it('refuses to publish a form without questions, and the client\'s old forms', async () => {
    const form = async (code: string, status: 'DRAFT' | 'ARCHIVED') => {
      const { id } = await prisma.safetyForm.create({ data: { code, title: code, status, definition: [] } });
      ownForms.push(id);
      return id;
    };
    refused(await publish(await form(tag, 'DRAFT')), 409, 'NOT_PUBLISHABLE', /no questions/);
    expect((await publish(await form(`SF-HANDOFF-${tag}`, 'ARCHIVED'))).status).toBe(409);
    expect((await prisma.safetyForm.findUniqueOrThrow({ where: { code: `SF-HANDOFF-${tag}` } })).status).toBe('ARCHIVED');
    expect((await publish(randomUUID())).status).toBe(404);
  });

  it('are filed on the phone and read as the client\'s forms are: viewer, job page and JSA / PTW Review', async () => {
    for (const code of CODES.slice(1)) ok(await publish(ids[code]));
    expect((await onPhone()).sort()).toEqual([...CODES].sort());
    const options = ok(await office('get', '/crm/form-rules/options')) as { forms: Array<{ id: string }> };
    expect(options.forms.map((form) => form.id)).toEqual(expect.arrayContaining(Object.values(ids)));

    const job = await makeJob();
    refused(await phone('post', `/forms/${ids['SF-READY-JSA']}/submissions`, { workOrderId: job.id, values: {} }), 400, 'VALIDATION_ERROR');
    const filed: Record<string, string> = {
      jsa: await file(ids['SF-READY-JSA'], job.id, { crew__1__name: 'Q. Example', crew__2__name: 'R. Example', crew__2__training_valid: 'NO' }),
      permit: await file(ids['SF-READY-PTW'], job.id, { type_confined_space: 'NO', type_hot_work: 'YES', type_loto: 'NO', expiration_time: '19:00', gas__1__o2: '18.0', hot_fire_watch: 'NO' }),
      hot: await file(ids['SF-READY-PTW-HOT-WORK'], job.id, { expiration_time: '05:00' }),
      confined: await file(ids['SF-READY-PTW-CONFINED-SPACE'], job.id),
      rescue: await file(ids['SF-READY-PTW-RESCUE-PLAN'], job.id, { verified_rescue: false }),
    };
    const { forms } = await packet(job.id);
    const line = (id: string) => forms.find((form) => form.id === id)!;
    expect(Object.fromEntries(Object.entries(filed).map(([name, id]) => [name, [line(id).kind, line(id).name, line(id).href]]))).toEqual({
      jsa: ['JSA', 'Job Safety Analysis', `/forms/${filed.jsa}`],
      permit: ['PERMIT', 'Permit · PERMIT TO WORK', `/forms/${filed.permit}`],
      hot: ['PERMIT', 'Permit · HOT WORK PERMIT', `/forms/${filed.hot}`],
      confined: ['PERMIT', 'Permit · CONFINED SPACE PERMIT', `/forms/${filed.confined}`],
      rescue: ['PERMIT', 'Permit · ON SITE RESCUE PLAN', `/forms/${filed.rescue}`],
    });

    const read = async (id: string) => ok(await office('get', `/forms/${id}`)) as unknown as Shown;
    const jsa = await read(filed.jsa);
    expect(jsa.sections.find((section) => section.title === 'Crew sign-off')!.table!.rows).toHaveLength(2);
    // Where the phone was is said once, above the answers.
    expect(jsa.filledIn).toEqual({ at: null, place: { lat: 31.5, lng: -101.5, milesFromSite: null }, note: null });
    expect(JSON.stringify(jsa.sections)).not.toContain('31.5');
    expect(jsa.problems.map((problem) => problem.text)).toEqual(['Training not valid: answered No', '1 name without a signature in Crew sign-off']);
    const permit = await read(filed.permit);
    expect(permit.summary).toEqual(expect.arrayContaining([{ label: 'Permit type', value: 'HOT WORK PERMIT' }, { label: 'Valid until', value: '19:00' }]));
    expect(permit.problems.map((problem) => problem.text)).toEqual(['1 gas reading outside the limits printed on the form', 'No trained fire watch assigned: answered No']);
    expect((await read(filed.rescue)).problems.map((problem) => problem.text)).toEqual(['Rescue plan statement not confirmed: answered No']);
    expect(Object.keys(ok(await office('get', `/forms/problems?workOrderId=${job.id}`)) as object).sort()).toEqual([filed.jsa, filed.permit, filed.rescue].sort());

    const list = ok(await office('get', `/forms?q=${job.code}`)) as unknown as { items: Array<{ id: string }> };
    expect(list.items.map((form) => form.id).sort()).toEqual(Object.values(filed).sort());
    const permits = ok(await office('get', `/safety/permits?q=${job.code}&pageSize=50`)) as unknown as { items: Permit[] };
    const found = Object.fromEntries(permits.items.map((row) => [row.submissionId, [row.type, Boolean(row.expiresAt)]]));
    expect(found).toEqual({ [filed.jsa]: ['JSA', false], [filed.permit]: ['PTW', true], [filed.hot]: ['PTW', true], [filed.confined]: ['PTW', true], [filed.rescue]: ['PTW', false] });
  });

  it('hold a job until they are filed, and stay on the phones while a job or a rule needs them', async () => {
    const id = ids['SF-READY-PTW-HOT-WORK'];
    const job = await makeJob([id]);
    expect((await packet(job.id)).missingForms).toEqual(['HOT WORK PERMIT'].map(() => expect.stringMatching(/^hot work permit$/i) as unknown));
    const rule = await addRule(id, 'BEFORE_WORK');
    refused(await archive(id), 409, 'FORM_IN_USE', new RegExp(`A rule requires Hot Work Permit .*An open job still needs Hot Work Permit \\(${job.code}\\)`));
    expect(ok(await office('get', `/safety/forms/${id}`))).toMatchObject({ neededBy: { rules: [`${tag}, all job types`], jobs: [{ id: job.id, code: job.code }] } });

    // Needed before work: no start without it while the setting is on.
    ok(await call('ADMIN', 'patch', '/crm/form-rules/start-check', { on: true }));
    const start = () => phone('post', `/jobs/${job.assignmentId}/start`, {});
    refused(await start(), 409, 'FORMS_MISSING_BEFORE_WORK', /Hot Work Permit/i);
    ok(await office('patch', `/crm/form-rules/${rule}`, { on: false }));
    refused(await archive(id), 409, 'FORM_IN_USE', /^An open job still needs/);
    ok(await office('patch', `/crm/form-rules/${rule}`, { on: true }));

    // Everything else is settled: the form is the last thing.
    await prisma.salesTicket.create({ data: { code: `${tag}-ST-${(made += 1)}`, workOrderId: job.id, customerId, employeeId: tech.id, serviceItem: 'QA LABOR', submittedRate: 10, submittedHours: 2, submittedValue: 20, status: 'APPROVED' } });
    await prisma.closeoutReview.create({ data: { workOrderId: job.id, customerId, submittedById: tech.id, status: 'ACCEPTED' } });
    await prisma.workOrder.update({ where: { id: job.id }, data: { status: 'IN_PROGRESS' } });
    // A similar form is not that form.
    await file(ids['SF-READY-PTW'], job.id, { type_confined_space: 'NO', type_hot_work: 'YES', type_loto: 'NO' });
    expect((await packet(job.id)).status).toBe('IN_PROGRESS');
    expect(ok(await office('get', `/crm/form-rules?customerId=${customerId}`)).items).toHaveLength(1);
    const submission = await file(id, job.id);
    expect(await packet(job.id)).toMatchObject({ status: 'COMPLETE', missingForms: [] });
    expect((await prisma.safetyFormSubmission.findUniqueOrThrow({ where: { id: submission } })).status).toBe('SUBMITTED');
  });

  it('come off the phones without touching what was filed, and go back on', async () => {
    const id = ids['SF-READY-PTW-RESCUE-PLAN'];
    const job = await makeJob();
    const submission = await file(id, job.id);
    ok(await office('post', `/forms/${submission}/return`, { reason: 'QA WRONG' }));
    expect(ok(await archive(id))).toMatchObject({ status: 'ARCHIVED', neededBy: null });
    expect(await onPhone()).not.toContain('SF-READY-PTW-RESCUE-PLAN');
    expect((await phone('post', `/forms/${id}/submissions`, { values: {} })).status).toBe(404);
    // The one that was sent back can still be corrected, by the questions it was filled in with.
    const { values } = ok(await phone('get', `/forms/submissions/${submission}`)) as { values: Record<string, unknown> };
    ok(await phone('post', `/forms/submissions/${submission}/resubmit`, { values: { ...values, summary: 'QA CORRECTED' } }));
    expect((ok(await office('get', `/forms/${submission}`)) as unknown as Shown).sections.length).toBeGreaterThan(4);
    ok(await publish(id));
    expect(await onPhone()).toContain('SF-READY-PTW-RESCUE-PLAN');
    expect((await prisma.recordEvent.findMany({ where: { recordType: 'SAFETY_FORM', recordId: id }, orderBy: { createdAt: 'asc' } })).map((event) => event.action)).toEqual(['PUBLISHED', 'TAKEN_OFF_PHONES', 'PUBLISHED']);
  });

  it('a form generated in Settings is a draft too, and leaves a form of that name alone', async () => {
    const draft = await prisma.formDraft.findUnique({ where: { id: 'current' } });
    const field = { id: 'note', label: 'QA NOTE', kind: 'text', placeholder: '', config: JSON.stringify({ required: true, style: 'QA' }) };
    const generate = (title: string, label = 'QA NOTE') => call('ADMIN', 'post', '/settings/forms/builder', { title, sections: [{ id: 'main', title: 'QA', required: true, config: '{}', fields: [{ ...field, label }] }] });
    // The code holds the first 24 letters of the title.
    const title = `${tag.slice(9, 25)} NEW`;
    try {
      const { mobileCode } = ok(await generate(title)) as { mobileCode: string };
      const form = await stored(mobileCode);
      ownForms.push(form.id);
      expect(form.status).toBe('DRAFT');
      ok(await generate(title, 'QA OTHER NOTE'));
      expect(JSON.stringify((await stored(mobileCode)).definition)).toContain('QA OTHER NOTE');

      // Opened and saved on the Safety page as it is, its Form Builder settings stay.
      const { sections } = ok(await office('get', `/safety/forms/${form.id}`)) as { sections: object[] };
      ok(await office('patch', `/safety/forms/${form.id}`, { sections }));
      expect((await stored(mobileCode)).definition).toEqual(sections);

      ok(await publish(form.id));
      refused(await generate(title, 'QA THIRD NOTE'), 409, 'FORM_EXISTS', /on the phones.*Form templates/);
      expect(await stored(mobileCode)).toMatchObject({ status: 'ACTIVE' });
      expect(JSON.stringify((await stored(mobileCode)).definition)).toContain('QA OTHER NOTE');
      refused(await generate('Hot Work Permit'), 409, 'FORM_EXISTS');
    } finally {
      await prisma.formTemplate.deleteMany({ where: { name: title } });
      if (draft) await prisma.formDraft.update({ where: { id: 'current' }, data: { title: draft.title, sectionsJson: draft.sectionsJson } });
      else await prisma.formDraft.deleteMany({ where: { id: 'current' } });
    }
  });
});
