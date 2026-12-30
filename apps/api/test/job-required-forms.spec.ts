import { randomUUID } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { yardTodayYmd } from '../src/common/utils/yard-time.util';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase, forgetOverrides } from './test-app';
import { signInAs, type QaName } from './test-users';

type Answer = { status: number; body: { error?: { code?: string; message?: string; details?: Record<string, unknown> }; data?: Record<string, unknown> } };
type Need = { formId: string; stage: string; state: string; submissionId: string | null; rules: Array<{ id: string; customer: string | null; jobType: string | null }> };
type Packet = { status: string; startRefused: boolean; canApprove: boolean; missingForms: string[]; formsNeeded: Need[]; openItems: Array<{ key: string; label: string }> };

/** Which forms a job needs, where each stands, and starting work without them (P4-S6). Every name is invented. */
describeWithDatabase('the forms of one job', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const tokens: Partial<Record<QaName, string>> = {};
  const tag = `QA-JOBFORMS-${randomUUID()}`.toUpperCase();
  const today = yardTodayYmd();
  const started = new Date();
  let tech: { id: string; userId: string | null };
  let customerId: string;
  let before: string;
  let after: string;
  let settingBefore: boolean;
  const jobIds: string[] = [];
  const ruleIds: string[] = [];

  const call = async (name: QaName, method: 'get' | 'post' | 'patch', path: string, body?: object): Promise<Answer> => {
    const sent = request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${tokens[name]}`);
    const answer = await (body ? sent.send(body) : sent);
    return { status: answer.status, body: answer.body as Answer['body'] };
  };
  const office = (method: 'get' | 'post' | 'patch', path: string, body?: object) => call('SUPERVISOR', method, path, body);
  const phone = (method: 'get' | 'post', path: string, body?: object) => call('TECHNICIAN', method, `/mobile/v1${path}`, body);
  const ok = (answer: Answer) => {
    if (answer.status >= 300) throw new Error(`Refused with ${answer.status} ${answer.body.error?.code ?? ''}: ${String(answer.body.error?.message)}`);
    return answer.body.data!;
  };
  const refused = (answer: Answer, status: number, code: string, words?: RegExp) => {
    expect({ status: answer.status, code: answer.body.error?.code }).toEqual({ status, code });
    if (words) expect(answer.body.error?.message).toMatch(words);
  };
  const packet = async (id: string) => ok(await office('get', `/crm/work-orders/${id}/packet`)) as unknown as Packet;
  const setting = (on: boolean) => call('ADMIN', 'patch', '/crm/form-rules/start-check', { on });
  const events = (id: string, action: string) => prisma.recordEvent.findMany({ where: { recordType: 'WORK_ORDER', recordId: id, action } });

  const addRule = async (formId: string, stage: string) => {
    const rule = ok(await office('post', '/crm/form-rules', { customerId, jobType: null, formId, stage })) as { id: string };
    ruleIds.push(rule.id);
    return rule.id;
  };
  /** A job made in the office and posted to the technician's phone. The same person has several today: that needs a reason. */
  const makeJob = async () => {
    const { id } = ok(await office('post', '/crm/work-orders', { customerId, status: 'OPEN', serviceDate: today, technicianIds: [tech.id], overrideReason: 'QA several jobs a day' })) as { id: string };
    jobIds.push(id);
    const { id: assignmentId } = await prisma.dispatchAssignment.findFirstOrThrow({ where: { workOrderId: id } });
    ok(await office('post', '/operations/dispatch/post-to-mobile', { ids: [assignmentId], date: today }));
    return { id, assignmentId };
  };
  const file = async (formId: string, workOrderId: string) => ok(await phone('post', `/forms/${formId}/submissions`, { workOrderId, values: { note: 'QA' } })).submissionId as string;
  const clockOut = async () => ok(await phone('post', '/clock/out', {}));

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    for (const name of ['ADMIN', 'SUPERVISOR', 'OPERATOR', 'TECHNICIAN'] as const) tokens[name] = await signInAs(app, name);
    tech = await prisma.employee.findUniqueOrThrow({ where: { code: 'QA-TECH-ONE' }, select: { id: true, userId: true } });
    customerId = (await prisma.customer.create({ data: { code: tag, name: tag } })).id;
    const form = async (code: string) =>
      (
        await prisma.safetyForm.create({
          data: { code, title: code, status: 'ACTIVE', definition: [{ id: 'main', title: 'QA section', fields: [{ id: 'note', type: 'TEXT', label: 'QA note', required: true }] }] },
        })
      ).id;
    before = await form(`${tag} FIRST`);
    after = await form(`${tag} LAST`);
    settingBefore = Boolean((ok(await office('get', '/crm/form-rules/start-check')) as { on: boolean }).on);
    ok(await setting(false));
  });

  // Only what this file made. The customer takes its jobs, assignments and filed forms with it.
  afterAll(async () => {
    if (prisma && customerId) {
      await setting(settingBefore);
      const codes = (await prisma.workOrder.findMany({ where: { customerId }, select: { code: true } })).map((job) => job.code);
      const entries = (await prisma.timeEntry.findMany({ where: { employeeId: tech.id, workOrderCode: { in: codes } }, select: { id: true } })).map((row) => row.id);
      if (tech.userId) await prisma.mobileNotification.deleteMany({ where: { userId: tech.userId, createdAt: { gte: started } } });
      await prisma.hrGpsFlag.deleteMany({ where: { timeEntryId: { in: entries } } });
      await prisma.timeEntry.deleteMany({ where: { id: { in: entries } } });
      await forgetOverrides(prisma, jobIds);
      await prisma.recordEvent.deleteMany({ where: { recordId: { in: [...jobIds, ...ruleIds] } } });
      await prisma.recordEvent.deleteMany({ where: { recordType: 'FORM_RULE', recordId: 'start-check', createdAt: { gte: started } } });
      await prisma.formRule.deleteMany({ where: { id: { in: ruleIds } } });
      await prisma.customer.delete({ where: { id: customerId } });
      await prisma.safetyForm.deleteMany({ where: { id: { in: [before, after].filter(Boolean) } } });
    }
    await app?.close();
  });
  afterEach(async () => {
    await prisma.formRule.updateMany({ where: { id: { in: ruleIds } }, data: { archivedAt: new Date(), status: 'ARCHIVED' } });
    ok(await setting(false));
  });

  it('follows each form from not filed to approved, and approves by hand only when all of them are in', async () => {
    const job = await makeJob();
    const approve = () => office('patch', `/crm/work-orders/${job.id}`, { status: 'COMPLETE' });
    expect(await packet(job.id)).toMatchObject({ formsNeeded: [], missingForms: [], canApprove: false });
    await addRule(before, 'BEFORE_WORK');
    await addRule(after, 'BEFORE_CLOSEOUT');
    const states = async () => (await packet(job.id)).formsNeeded.map((form) => [form.formId, form.stage, form.state, form.submissionId]);
    expect(await states()).toEqual([[before, 'BEFORE_WORK', 'NOT_FILED', null], [after, 'BEFORE_CLOSEOUT', 'NOT_FILED', null]]);

    const first = await file(before, job.id);
    // A form is on file, but one a rule asks for is not: this used to pass.
    expect(await packet(job.id)).toMatchObject({ canApprove: false, missingForms: [`${tag} LAST`], openItems: expect.arrayContaining([expect.objectContaining({ label: `Missing forms: ${tag} LAST` })]) as unknown });
    refused(await approve(), 409, 'FORMS_NOT_FILED', /LAST/);

    const last = await file(after, job.id);
    ok(await office('post', `/forms/${last}/return`, { reason: 'QA WRONG NOTE' }));
    expect(await states()).toEqual([[before, 'BEFORE_WORK', 'FILED', first], [after, 'BEFORE_CLOSEOUT', 'RETURNED', last]]);
    // Returned is said once, and not also as missing.
    const back = await packet(job.id);
    expect([back.canApprove, back.missingForms, back.openItems.filter((item) => item.key === 'forms').map((item) => item.label)]).toEqual([false, [], [expect.stringMatching(/^Returned to the technician: /)]]);
    refused(await approve(), 409, 'FORMS_RETURNED');

    ok(await office('post', `/forms/${last}/approve`, { expectedState: 'RETURNED' }));
    expect((await states())[1]).toEqual([after, 'BEFORE_CLOSEOUT', 'APPROVED', last]);
    expect((await packet(job.id)).canApprove).toBe(true);
    ok(await approve());
  });

  it('starts from the phone once, however often it is sent, and names what is missing', async () => {
    await addRule(before, 'BEFORE_WORK');
    await addRule(after, 'BEFORE_CLOSEOUT');
    const job = await makeJob();
    const start = () => phone('post', `/jobs/${job.assignmentId}/start`, {});
    ok(await office('post', `/crm/work-orders/${job.id}/hold`, { reason: 'QA WAIT' }));
    refused(await start(), 409, 'JOB_ON_HOLD', /QA WAIT/);
    ok(await office('post', `/crm/work-orders/${job.id}/release`, {}));

    const missing = [{ formId: before, name: `${tag} FIRST`, state: 'NOT_FILED', submissionId: null }];
    const answers = await Promise.all([start(), start()]);
    for (const answer of answers) expect(ok(answer)).toMatchObject({ workOrderId: job.id, jobStatus: 'IN_PROGRESS', formsMissingBeforeWork: missing });
    expect(await events(job.id, 'START')).toHaveLength(1);
    // With the setting off a clock-in is only warned.
    expect(ok(await phone('post', '/clock/in', { workOrderId: job.id }))).toMatchObject({ status: 'CLOCKED_IN', formsMissingBeforeWork: missing });
    await clockOut();
    expect(await events(job.id, 'START')).toHaveLength(1);
    await file(before, job.id);
    expect(ok(await start())).toMatchObject({ formsMissingBeforeWork: [] });

    const other = await makeJob();
    await prisma.dispatchAssignment.update({ where: { id: other.assignmentId }, data: { status: 'REASSIGNED' } });
    refused(await phone('post', `/jobs/${other.assignmentId}/start`, {}), 409, 'INVALID_STATE');
    await prisma.dispatchAssignment.update({ where: { id: other.assignmentId }, data: { status: 'POSTED' } });
    ok(await office('post', `/crm/work-orders/${other.id}/cancel`, { reason: 'QA' }));
    expect((await phone('post', `/jobs/${other.assignmentId}/start`, {})).status).toBe(409);
    expect((await phone('post', `/jobs/${randomUUID()}/start`, {})).status).toBe(404);
  });

  it('refuses to start work without them only while the setting is on, never offline, and lets a manager decide otherwise', async () => {
    await addRule(before, 'BEFORE_WORK');
    const job = await makeJob();
    expect((await call('SUPERVISOR', 'patch', '/crm/form-rules/start-check', { on: true })).status).toBe(403);
    expect((await call('ADMIN', 'patch', '/crm/form-rules/start-check', {})).status).toBe(400);
    refused(await office('post', `/crm/work-orders/${job.id}/allow-start`, { reason: '  ' }), 400, 'REASON_REQUIRED');
    // Home says it before the technician tries, on a day with this job alone.
    await prisma.dispatchAssignment.update({ where: { id: job.assignmentId }, data: { scheduledDate: new Date('2041-04-01T00:00:00.000Z') } });
    const home = async () => ok(await phone('get', '/home?date=2041-04-01'));
    expect(await home()).toMatchObject({ blockedReason: null, nextJob: { workOrderId: job.id, formsMissingBeforeWork: [{ formId: before }] } });
    ok(await setting(true));
    ok(await setting(true));
    expect(await home()).toMatchObject({ blockedReason: 'FORMS_MISSING_BEFORE_WORK', nextJob: { workOrderId: job.id } });
    const log = await prisma.recordEvent.findMany({ where: { recordType: 'FORM_RULE', recordId: 'start-check', createdAt: { gte: started } }, orderBy: { createdAt: 'desc' } });
    expect(log[0]).toMatchObject({ action: 'CHANGED', old: { missingBeforeWork: 'Only a warning' }, new: { missingBeforeWork: 'Work is refused' } });
    expect(log.filter((event) => (event.new as { missingBeforeWork?: string }).missingBeforeWork === 'Work is refused')).toHaveLength(1);

    expect((await packet(job.id)).startRefused).toBe(true);
    const start = () => phone('post', `/jobs/${job.assignmentId}/start`, {});
    const clockIn = () => phone('post', '/clock/in', { workOrderId: job.id });
    for (const answer of [await start(), await clockIn()]) {
      refused(answer, 409, 'FORMS_MISSING_BEFORE_WORK', /FIRST first\. Work on .* can't start without this form\./);
      expect(answer.body.error?.details).toMatchObject({ formsMissingBeforeWork: [{ formId: before, state: 'NOT_FILED' }] });
    }
    expect([await events(job.id, 'START'), ok(await phone('get', '/clock/status')).status]).toEqual([[], 'CLOCKED_OUT']);
    // A clock-in without a job, or on a job that needs nothing before work, is not concerned.
    expect(ok(await phone('post', '/clock/in', {}))).toMatchObject({ formsMissingBeforeWork: [] });
    await prisma.timeEntry.deleteMany({ where: { employeeId: tech.id, clockOut: null, createdAt: { gte: started } } });

    const offline = await makeJob();
    const sent = ok(await phone('post', '/clock/sync', { events: [{ clientRequestId: randomUUID(), type: 'CLOCK_IN', payload: { workOrderId: offline.id, capturedAt: new Date().toISOString() } }] }));
    expect(sent.results).toMatchObject([{ ok: true }]);
    expect(await events(offline.id, 'START')).toHaveLength(1);
    await clockOut();

    expect((await call('OPERATOR', 'post', `/crm/work-orders/${job.id}/allow-start`, { reason: 'QA' })).status).toBe(403);
    ok(await office('post', `/crm/work-orders/${job.id}/allow-start`, { reason: 'QA PAPER COPY SEEN' }));
    expect(await events(job.id, 'START_ALLOWED')).toMatchObject([{ reason: 'QA PAPER COPY SEEN', new: { forms: `${tag} FIRST` } }]);
    expect((await packet(job.id)).startRefused).toBe(false);
    expect((await home()).blockedReason).toBeNull();
    expect(ok(await start())).toMatchObject({ jobStatus: 'IN_PROGRESS', formsMissingBeforeWork: [{ formId: before }] });
    await file(before, offline.id);
    refused(await office('post', `/crm/work-orders/${offline.id}/allow-start`, { reason: 'QA' }), 409, 'NOTHING_MISSING');
  });

  it('tests a customer and job type, or a real job, against the same rules', async () => {
    const rule = await addRule(before, 'BEFORE_WORK');
    const test = async (query: string) => ok(await call('OPERATOR', 'get', `/crm/form-rules/test?${query}`)) as unknown as { job: { code: string; imported: boolean } | null; forms: Need[] };
    const asked = [expect.objectContaining({ formId: before, stage: 'BEFORE_WORK', rules: [{ id: rule, customer: tag, jobType: null }] })];
    expect(await test(`customerId=${customerId}&jobType=ANYTHING`)).toEqual({ job: null, forms: asked });
    expect((await test('')).forms.filter((form) => form.formId === before)).toEqual([]);
    // A job of several types is asked for the forms of each of them.
    ok(await office('patch', `/crm/form-rules/${rule}`, { jobType: `${tag} HOT WORK` }));
    const types = (text: string) => test(`customerId=${customerId}&jobType=${encodeURIComponent(text)}`);
    expect([(await types(`QA OTHER; ${tag} HOT WORK`)).forms.length, (await types(`${tag} HOT`)).forms.length]).toEqual([1, 0]);
    ok(await office('patch', `/crm/form-rules/${rule}`, { jobType: null }));

    const job = await makeJob();
    const { code } = await prisma.workOrder.findUniqueOrThrow({ where: { id: job.id }, select: { code: true } });
    expect(await test(`workOrder=${code.toLowerCase()}`)).toMatchObject({ job: { code, imported: false }, forms: asked });
    refused(await call('OPERATOR', 'get', '/crm/form-rules/test?workOrder=QA-NO-SUCH-JOB'), 404, 'NOT_FOUND', /QA-NO-SUCH-JOB/);
    await prisma.workOrder.update({ where: { id: job.id }, data: { recordKind: 'work_order' } });
    expect(await test(`workOrder=${code}`)).toMatchObject({ job: { imported: true }, forms: [] });
    refused(await phone('post', `/jobs/${job.assignmentId}/start`, {}), 409, 'CLIENT_RECORD');
  });
});
