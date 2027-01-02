import { randomUUID } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { signInAs, type QaName } from './test-users';

type Answer = { status: number; body: { error?: { code?: string; message?: string; details?: { problems?: object[] } }; data?: Record<string, unknown> } };

/** P5-S9: the versions of a form, who may change it, its settings, and deleting a draft. Every answer is invented. */
describeWithDatabase('the one form builder', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const tokens: Partial<Record<QaName, string>> = {};
  const tag = `QAFV${randomUUID().slice(0, 8)}`.toUpperCase();
  const formIds: string[] = [];
  let customerId: string;
  let jobId: string;
  let tech: string;

  const call = async (name: QaName, method: 'get' | 'post' | 'patch' | 'put' | 'delete', path: string, body?: object): Promise<Answer> => {
    const sent = request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${tokens[name]}`);
    const answer = await (body ? sent.send(body) : sent);
    return { status: answer.status, body: answer.body as Answer['body'] };
  };
  const ok = <T = Record<string, unknown>>(answer: Answer) => {
    if (answer.status >= 300) throw new Error(`Refused with ${answer.status} ${answer.body.error?.code ?? ''}: ${String(answer.body.error?.message)}`);
    return answer.body.data as T;
  };
  const refused = (answer: Answer, status: number, code: string, words?: RegExp) => {
    expect({ status: answer.status, code: answer.body.error?.code }).toEqual({ status, code });
    if (words) expect(answer.body.error?.message).toMatch(words);
  };
  const asks = (...labels: string[]) => [{ id: 'main', title: 'QA', fields: labels.map((label) => ({ id: label.toLowerCase(), type: 'TEXT', label, required: true })) }];
  const form = async (name: string, more: object = {}) => {
    const { id } = await prisma.safetyForm.create({ data: { code: `${tag}-${name}`, title: `${tag} ${name}`, definition: asks('NOTE'), ...more } });
    formIds.push(id);
    return id;
  };
  const save = (id: string, body: object, name: QaName = 'ADMIN') => call(name, 'patch', `/safety/forms/${id}`, body);
  const publish = (id: string) => call('ADMIN', 'post', `/safety/forms/${id}/publish`);
  const remove = (id: string, name: QaName = 'ADMIN') => call(name, 'delete', `/safety/forms/${id}`);
  const file = (id: string, values: object, more: object = {}, name: QaName = 'TECHNICIAN') => call(name, 'post', `/mobile/v1/forms/${id}/submissions`, { values, ...more });
  const events = async (recordId: string) => (await prisma.recordEvent.findMany({ where: { recordId }, orderBy: { createdAt: 'asc' } })).map(({ action, new: now }) => [action, now]);

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    for (const name of ['ADMIN', 'SUPERVISOR', 'OPERATOR', 'TECHNICIAN'] as const) tokens[name] = await signInAs(app, name);
    tech = (await prisma.employee.findUniqueOrThrow({ where: { code: 'QA-TECH-ONE' } })).id;
    customerId = (await prisma.customer.create({ data: { code: tag, name: tag } })).id;
    jobId = (await prisma.workOrder.create({ data: { code: tag, customerId, status: 'OPEN', serviceDate: new Date() } })).id;
  });

  // Only what this file made. The customer takes its job with it.
  afterAll(async () => {
    if (prisma && customerId) {
      const filed = { formId: { in: formIds } };
      const ids = (await prisma.safetyFormSubmission.findMany({ where: filed, select: { id: true } })).map((row) => row.id);
      await prisma.recordEvent.deleteMany({ where: { recordId: { in: [...formIds, ...ids] } } });
      await prisma.formRule.deleteMany({ where: filed });
      await prisma.mobileNotification.deleteMany({ where: { OR: ids.map((id) => ({ reference: { path: ['id'], equals: id } })) } });
      await prisma.safetyFormSubmission.deleteMany({ where: filed });
      await prisma.customer.delete({ where: { id: customerId } });
      await prisma.safetyForm.deleteMany({ where: { id: { in: formIds } } });
    }
    await app?.close();
  });

  it('a change of a published form is a new version, and what was filed keeps the one it was filled in on', async () => {
    const id = await form('VERSIONS');
    expect(ok(await call('OPERATOR', 'get', `/safety/forms/${id}`))).toMatchObject({ published: false, version: 'V1.0', nextVersion: 'V1.0', phoneCheck: [] });
    ok(await save(id, { sections: asks('NOTE') }, 'SUPERVISOR'));
    ok(await publish(id));
    const first = ok<{ submissionId: string; formVersion: string }>(await file(id, { note: 'QA ONE' }));
    expect(first.formVersion).toBe('V1.0');

    // On the phones it is for admins, and a save without a change is no version.
    refused(await save(id, { sections: asks('NOTE', 'GAS') }, 'SUPERVISOR'), 403, 'FORBIDDEN', /only an admin/);
    expect(ok(await save(id, { sections: asks('NOTE') })).version).toBe('V1.0');
    refused(await save(id, { version: 'V9.0' }), 400, 'VALIDATION_ERROR');
    expect(ok(await save(id, { sections: asks('NOTE', 'GAS') }))).toMatchObject({ version: 'V2.0', nextVersion: 'V3.0' });
    expect(ok(await call('TECHNICIAN', 'get', `/mobile/v1/forms/${id}/template`)).version).toBe('V2.0');

    // A phone that still had the first one says so; without it the newest counts.
    refused(await file(id, { note: 'QA TWO' }), 400, 'VALIDATION_ERROR');
    expect(ok(await file(id, { note: 'QA TWO' }, { formVersion: 'V1.0' })).formVersion).toBe('V1.0');
    expect(ok(await file(id, { note: 'QA THREE', gas: 'QA' }, { formVersion: 'V7.0' })).formVersion).toBe('V2.0');
    // A draft on a phone is not filed.
    ok(await call('TECHNICIAN', 'put', `/mobile/v1/forms/${id}/draft`, { values: {} }));

    const { items } = ok<{ items: object[] }>(await call('OPERATOR', 'get', `/safety/forms/${id}/versions`));
    expect(items).toMatchObject([
      { version: 'V2.0', current: true, filed: 1, changes: ['Question “GAS” added'], publishedByName: expect.stringMatching(/\S/) as unknown },
      { version: 'V1.0', current: false, filed: 2, changes: null, publishedByName: expect.stringMatching(/\S/) as unknown },
    ]);
    expect(ok<{ sections: Array<{ fields: object[] }> }>(await call('OPERATOR', 'get', `/safety/forms/${id}/versions/V1.0`)).sections[0].fields).toHaveLength(1);
    expect((await call('OPERATOR', 'get', `/safety/forms/${id}/versions/V7.0`)).status).toBe(404);
    expect(ok(await call('OPERATOR', 'get', `/safety/forms/${id}/submissions?version=V1.0`))).toMatchObject({ total: 2, items: [{ version: 'V1.0' }, { version: 'V1.0' }] });
    expect(ok(await call('OPERATOR', 'get', `/safety/forms/${id}/submissions`))).toMatchObject({ total: 3 });
    const shown = ok<{ version: object; sections: Array<{ items: object[] }> }>(await call('SUPERVISOR', 'get', `/forms/${first.submissionId}`));
    expect(shown.version).toMatchObject({ formId: id, filed: 'V1.0', newest: 'V2.0' });
    expect(shown.sections.flatMap((section) => section.items)).toHaveLength(1);

    // Off the phones and back as it was: the same version. Changed in between: the next.
    const archive = () => call('ADMIN', 'post', `/safety/forms/${id}/archive`);
    ok(await archive());
    expect(ok(await publish(id)).version).toBe('V2.0');
    ok(await archive());
    ok(await save(id, { sections: asks('NOTE') }, 'SUPERVISOR'));
    expect(ok(await publish(id)).version).toBe('V3.0');
    expect((await events(id)).filter(([action]) => /PUBLISHED/.test(action as string))).toEqual([
      ['PUBLISHED', { status: 'ACTIVE', version: 'V1.0' }], ['VERSION_PUBLISHED', { version: 'V2.0' }], ['PUBLISHED', { status: 'ACTIVE', version: 'V2.0' }], ['PUBLISHED', { status: 'ACTIVE', version: 'V3.0' }],
    ]);
  });

  it('two changes at once do not overwrite each other', async () => {
    const id = await form('TWICE');
    ok(await publish(id));
    const answers = await Promise.all([save(id, { sections: asks('NOTE', 'A') }), save(id, { sections: asks('NOTE', 'B') })]);
    const won = answers.filter(({ status }) => status === 200).length;
    expect(won).toBeGreaterThan(0);
    expect(await prisma.safetyFormVersion.count({ where: { formId: id } })).toBe(1 + won);
  });

  it('says everything the phone cannot use, each with its place, before publishing and when it is refused', async () => {
    const sections = [{ id: 's1', title: 'QA', fields: [{ id: 'a', type: 'TEXT', label: '' }, { id: 'b', type: 'DROPDOWN', label: 'Gas type', options: [] }] }];
    const problems = [
      { message: 'Question 1 in the section "QA" has no text.', sectionKey: 's1', fieldKey: 'a' },
      { message: '"Gas type" is a list without choices.', sectionKey: 's1', fieldKey: 'b' },
    ];
    expect(ok(await call('SUPERVISOR', 'post', '/safety/forms/check', { sections })).phoneCheck).toEqual(problems);
    expect((await call('OPERATOR', 'post', '/safety/forms/check', { sections })).status).toBe(403);
    expect((await call('ADMIN', 'post', '/safety/forms/check', { sections: 'x' })).status).toBe(400);
    const id = await form('CHECK');
    // A draft can be saved half done.
    expect(ok(await save(id, { sections }, 'SUPERVISOR')).phoneCheck).toEqual(problems);
    const answer = await publish(id);
    refused(answer, 409, 'NOT_PUBLISHABLE', /has no text.*list without choices/);
    expect(answer.body.error?.details?.problems).toEqual(problems);
    // One that is on the phones stays whole.
    ok(await save(id, { sections: asks('NOTE') }));
    ok(await publish(id));
    refused(await save(id, { sections }), 409, 'NOT_PUBLISHABLE', /has no text/);
    refused(await save(id, { sections: [{ id: 's1', title: 'QA', fields: [{ id: 'a', type: 'STATIC_IMAGE', label: 'QA' }] }] }), 409, 'NOT_PUBLISHABLE', /has no picture/);
  });

  it('the list says how many questions a form has, what a draft is missing and where it is required', async () => {
    const draft = await form('LIST-DRAFT', { definition: [{ id: 'main', title: '', fields: [{ id: 'note', type: 'TEXT', label: 'NOTE' }, { id: 'pick', type: 'DROPDOWN', label: 'PICK', options: [] }, { id: 'read', type: 'STATIC_TEXT', label: 'READ THIS' }] }] });
    const [all, some, off] = [await form('LIST-ALL', { status: 'ACTIVE' }), await form('LIST-SOME', { status: 'ACTIVE' }), await form('LIST-OFF', { status: 'ACTIVE' })];
    const rule = (formId: string, more: object) => prisma.formRule.create({ data: { code: `${tag}-${formId.slice(-8)}`, formId, ...more } });
    await rule(all, {});
    await rule(some, { customerId });
    await rule(off, { status: 'INACTIVE' });
    const { items } = ok<{ items: Array<{ id: string }> }>(await call('OPERATOR', 'get', '/safety/forms'));
    const row = (id: string) => items.find((item) => item.id === id);
    expect(row(draft)).toMatchObject({ questionCount: 2, requiredOn: null, missing: ok<{ phoneCheck: unknown[] }>(await call('ADMIN', 'get', `/safety/forms/${draft}`)).phoneCheck.length });
    expect((row(draft) as { missing?: number }).missing).toBeGreaterThan(0);
    expect(row(all)).toMatchObject({ questionCount: 1, missing: 0, requiredOn: 'ALL' });
    expect(row(some)).toMatchObject({ requiredOn: 'SOME' });
    expect(row(off)).toMatchObject({ requiredOn: null });
    // No job of a later test needs it.
    await prisma.formRule.deleteMany({ where: { formId: { in: [all, some, off] } } });
  });

  it('a form cannot take the name of another one, but keeps its own', async () => {
    const id = await form('NAME ONE');
    await form('NAME TWO');
    refused(await save(id, { title: ` ${tag}  name two ` }, 'SUPERVISOR'), 409, 'FORM_EXISTS', /NAME TWO\. It is a draft/);
    expect(ok(await save(id, { title: `${tag} Name One` }, 'SUPERVISOR')).title).toBe(`${tag} Name One`);
    expect(ok(await save(id, { title: `${tag} NAME THREE` }, 'SUPERVISOR')).title).toBe(`${tag} NAME THREE`);
  });

  it('a form that needs no approval does not wait for one, until it is returned', async () => {
    const id = await form('SETTINGS');
    ok(await publish(id));
    const before = ok(await file(id, { note: 'QA' })).submissionId as string;
    refused(await save(id, { needsApproval: false }, 'SUPERVISOR'), 403, 'FORBIDDEN');
    ok(await save(id, { needsApproval: false }));
    const after = ok(await file(id, { note: 'QA' })).submissionId as string;
    const waiting = async () =>
      ok<{ items: Array<{ id: string }> }>(await call('SUPERVISOR', 'get', `/operations/review?q=${tag}&pageSize=100`)).items.map((item) => item.id).filter((one) => [before, after].includes(one));
    expect(await waiting()).toEqual([before]);
    // The Safety Forms list says the same.
    const listed = ok<{ items: Array<{ number: string; status: string; problems: string[] }> }>(await call('SUPERVISOR', 'get', `/safety/filed-forms?q=${tag}&pageSize=100`)).items;
    const codes = new Map((await prisma.safetyFormSubmission.findMany({ where: { id: { in: [before, after] } }, select: { id: true, code: true } })).map((row) => [row.code, row.id]));
    expect(listed.filter((row) => codes.has(row.number)).map((row) => [codes.get(row.number), row.status, row.problems]).sort()).toEqual(
      [[before, 'PENDING', ['waiting']], [after, 'SUBMITTED', []]].sort(),
    );
    const review = async (one: string) => ok<{ review: object }>(await call('SUPERVISOR', 'get', `/forms/${one}`)).review;
    expect([await review(before), await review(after)]).toMatchObject([{ needed: true }, { state: 'WAITING', needed: false }]);
    ok(await call('SUPERVISOR', 'post', `/forms/${after}/return`, { reason: 'QA WRONG' }));
    ok(await call('TECHNICIAN', 'post', `/mobile/v1/forms/submissions/${after}/resubmit`, { values: { note: 'QA CORRECTED' } }));
    expect((await waiting()).sort()).toEqual([before, after].sort());
    expect((await events(id)).at(-1)).toEqual(['FORM_SETTINGS', { needsApproval: false }]);
  });

  it('a form for admins and supervisors is not on the phone of a technician, unless the job requires it', async () => {
    const id = await form('MANAGERS', { managersOnly: true });
    ok(await publish(id));
    const listed = async () => ok<{ items: Array<{ formId: string }> }>(await call('TECHNICIAN', 'get', `/mobile/v1/forms?tab=OPTIONAL&q=${tag}`)).items.some(({ formId }) => formId === id);
    expect(await listed()).toBe(false);
    expect((await call('TECHNICIAN', 'get', `/mobile/v1/forms/${id}/template`)).status).toBe(404);
    expect((await file(id, { note: 'QA' })).status).toBe(404);
    await prisma.dispatchAssignment.create({ data: { workOrderId: jobId, employeeId: tech, status: 'ACCEPTED', scheduledDate: new Date() } });
    await prisma.workOrderRequiredForm.create({ data: { workOrderId: jobId, formId: id, formName: `${tag} MANAGERS` } });
    ok(await file(id, { note: 'QA' }, { workOrderId: jobId }));
  });

  it('a draft nothing points at can be deleted by its maker or an admin, and the log keeps it', async () => {
    const { id: admin } = await prisma.user.findFirstOrThrow({ where: { role: 'ADMIN' } });
    const { id: supervisor } = ok<{ id: string }>(await call('SUPERVISOR', 'get', '/auth/me'));
    const mine = await form('MINE', { createdById: supervisor });
    const others = await form('OTHERS', { createdById: admin });
    for (const name of ['OPERATOR', 'TECHNICIAN'] as const) expect((await remove(mine, name)).status).toBe(403);
    refused(await remove(others, 'SUPERVISOR'), 403, 'FORBIDDEN', /person who made this draft/);
    ok(await remove(mine, 'SUPERVISOR'));
    ok(await remove(others));
    expect(await prisma.safetyForm.count({ where: { id: { in: [mine, others] } } })).toBe(0);
    expect(await events(mine)).toEqual([['DRAFT_DELETED', null]]);
    expect(await prisma.recordEvent.findFirst({ where: { recordId: mine } })).toMatchObject({ old: { title: `${tag} MINE`, questions: 1 } });
    expect((await remove(mine)).status).toBe(404);
  });

  it('a form that is used or was on the phones is not deleted, and says why', async () => {
    const live = await form('LIVE');
    ok(await publish(live));
    refused(await remove(live), 409, 'NOT_DELETABLE', /is on the phones.*Take it off the phones instead/);
    ok(await call('ADMIN', 'post', `/safety/forms/${live}/archive`));
    refused(await remove(live), 409, 'NOT_DELETABLE', /was on the phones before/);

    const used = await form('USED');
    await prisma.formRule.create({ data: { code: tag, formId: used, customerId } });
    await prisma.workOrderRequiredForm.create({ data: { workOrderId: jobId, formId: used, formName: `${tag} USED` } });
    await prisma.safetyFormSubmission.create({ data: { code: tag, formId: used, status: 'DRAFT', values: {} } });
    refused(await remove(used), 409, 'NOT_DELETABLE', /started or filed on a phone.*a rule in Required forms names it.*a job asks for it.*Archive it instead/);

    const old = await form('CLIENT', { code: `SF-HANDOFF-${tag}`, status: 'ARCHIVED' });
    expect((await remove(old)).status).toBe(409);
    expect(await prisma.safetyForm.count({ where: { id: { in: [live, used, old] } } })).toBe(3);

    // A draft can be put aside instead.
    const aside = await form('ASIDE');
    expect(ok(await call('ADMIN', 'post', `/safety/forms/${aside}/archive`)).status).toBe('ARCHIVED');
    expect(await events(aside)).toMatchObject([['DRAFT_ARCHIVED', { status: 'ARCHIVED' }]]);
    ok(await remove(aside));
  });
});
