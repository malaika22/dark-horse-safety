import { randomUUID } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { yardTodayYmd } from '../src/common/utils/yard-time.util';
import { JobFlowService, technicianUser } from '../src/crm/work-orders/job-flow.service';
import * as notices from '../src/mobile/notices';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { signInAs } from './test-users';

type Review = { state: string; round: number; reason: string | null; decidedAt: string | null };
type Answer = { status: number; body: { error?: { code?: string; message?: string }; data?: Record<string, unknown> } };
type Packet = { status: string; canApprove: boolean; openItems: Array<{ key: string; label: string }>; forms: Array<{ id: string; returned?: boolean }> };

/** A form filed on the phone, approved or returned by the office, through the office's and the phone's own routes. Every person is invented. */
describeWithDatabase('approve or return a filed form', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let boss: string;
  let phone: { one: string; two: string };
  let one: { id: string; userId: string };
  let customerId: string;
  let formId: string;
  let clientFormId: string;
  const tag = `QA-REVIEW-${randomUUID()}`;
  const started = new Date();
  const jobIds: string[] = [];
  let made = 0;

  const call = async (token: string, method: 'get' | 'post' | 'patch', path: string, body?: object): Promise<Answer> => {
    const sent = request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${token}`);
    const answer = await (body ? sent.send(body) : sent);
    return { status: answer.status, body: answer.body as Answer['body'] };
  };
  const ok = (answer: Answer) => {
    if (answer.status >= 300) throw new Error(`Refused with ${answer.status} ${answer.body.error?.code ?? ''}: ${String(answer.body.error?.message)}`);
    return answer.body.data!;
  };
  const refused = (answer: Answer, status: number, code: string, words?: RegExp) => {
    expect({ status: answer.status, code: answer.body.error?.code }).toEqual({ status, code });
    if (words) expect(answer.body.error?.message).toMatch(words);
  };
  const approve = (id: string, body: object = {}, token = boss) => call(token, 'post', `/forms/${id}/approve`, body);
  const giveBack = (id: string, reason?: string, token = boss) => call(token, 'post', `/forms/${id}/return`, { reason });
  const again = (id: string, values: object, more: object = {}, token = phone.one) => call(token, 'post', `/mobile/v1/forms/submissions/${id}/resubmit`, { values, ...more });

  /** A job that waits for its forms only: accepted closeout, approved ticket. */
  const makeJob = async () => {
    const job = await prisma.workOrder.create({ data: { code: `${tag}-${(made += 1)}`, customerId, status: 'IN_PROGRESS', serviceDate: new Date(`${yardTodayYmd()}T00:00:00.000Z`) } });
    jobIds.push(job.id);
    await prisma.dispatchAssignment.create({ data: { workOrderId: job.id, employeeId: one.id, status: 'ACCEPTED', scheduledDate: job.serviceDate! } });
    return job;
  };
  const settleTheRest = async (workOrderId: string) => {
    await prisma.salesTicket.create({ data: { code: `${tag}-ST-${(made += 1)}`, workOrderId, customerId, employeeId: one.id, serviceItem: 'QA LABOR', submittedRate: 10, submittedHours: 2, submittedValue: 20, status: 'APPROVED' } });
    await prisma.closeoutReview.create({ data: { workOrderId, customerId, submittedById: one.id, status: 'ACCEPTED' } });
  };
  const file = async (workOrderId?: string, note = 'QA FIRST') =>
    ok(await call(phone.one, 'post', `/mobile/v1/forms/${formId}/submissions`, { workOrderId, values: { note } })).submissionId as string;

  const status = async (id: string) => (await prisma.workOrder.findUniqueOrThrow({ where: { id }, select: { status: true } })).status;
  const packet = async (id: string) => ok(await call(boss, 'get', `/crm/work-orders/${id}/packet`)) as unknown as Packet;
  const seen = async (id: string) => ok(await call(phone.one, 'get', `/mobile/v1/forms/submissions/${id}`)) as unknown as { values: Record<string, unknown>; review: Review; keptFiles: string[]; form: { id: string } };
  const history = async (recordId: string) =>
    (await prisma.recordEvent.findMany({ where: { recordId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })).map((event) => [event.action, event.reason, (event.new as { round?: number } | null)?.round]);
  const told = async (submissionId: string) =>
    (await prisma.mobileNotification.findMany({ where: { userId: one.userId, reference: { path: ['id'], equals: submissionId } }, orderBy: { createdAt: 'asc' } })).map((row) => ({ type: row.type, body: row.body, resolved: row.resolved, reference: row.reference }));

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    boss = await signInAs(app, 'SUPERVISOR');
    phone = { one: await signInAs(app, 'TECHNICIAN'), two: await signInAs(app, 'TECHNICIAN_2') };
    one = (await prisma.employee.findUniqueOrThrow({ where: { code: 'QA-TECH-ONE' }, select: { id: true, userId: true } })) as typeof one;
    customerId = (await prisma.customer.create({ data: { code: tag, name: tag } })).id;
    const fields = [{ id: 'note', type: 'TEXT', label: 'QA note', required: true }, { id: 'photo', type: 'PHOTO', label: 'QA photo' }];
    // In the shape the Safety builder used to save: the phone has to read it too.
    formId = (await prisma.safetyForm.create({ data: { code: tag, title: `${tag} JSA`, status: 'ACTIVE', definition: { sections: [{ id: 'main', title: 'QA section', fields }] } } })).id;
    clientFormId = (await prisma.safetyForm.create({ data: { code: `SF-HANDOFF-${tag}`, title: tag, status: 'ARCHIVED', definition: [] } })).id;
  });

  // Only what this file made. The customer takes its jobs, assignments, tickets and closeouts with it.
  afterAll(async () => {
    if (prisma && clientFormId) {
      const forms = { formId: { in: [formId, clientFormId] } };
      const submissions = (await prisma.safetyFormSubmission.findMany({ where: forms, select: { id: true } })).map((row) => row.id);
      await prisma.mobileNotification.deleteMany({ where: { userId: one.userId, createdAt: { gte: started } } });
      await prisma.recordEvent.deleteMany({ where: { recordId: { in: [...jobIds, ...submissions] } } });
      await prisma.safetyFormSubmission.deleteMany({ where: forms });
      await prisma.safetyForm.deleteMany({ where: { id: { in: [formId, clientFormId] } } });
      await prisma.salesTicket.deleteMany({ where: { customerId } });
      await prisma.customer.delete({ where: { id: customerId } });
    }
    await app?.close();
  });
  afterEach(() => jest.restoreAllMocks());

  it('returned twice, corrected twice, approved: every round stays with its answers, and the job follows', async () => {
    const job = await makeJob();
    const id = await file(job.id);
    expect((await seen(id)).review).toEqual({ state: 'WAITING', round: 1, reason: null, decidedAt: null });
    expect(await packet(job.id)).toMatchObject({ canApprove: true });

    refused(await giveBack(id), 400, 'REASON_REQUIRED');
    refused(await giveBack(id, '   '), 400, 'REASON_REQUIRED');
    expect(ok(await giveBack(id, ' QA NAME THE HAZARD '))).toMatchObject({ id, state: 'RETURNED', round: 1, reason: 'QA NAME THE HAZARD' });

    // The job is no longer ready: the form does not count as filed, for the office and for the phone.
    const back = await packet(job.id);
    expect(back).toMatchObject({ canApprove: false, forms: [{ id, returned: true }] });
    expect(back.openItems.find((item) => item.key === 'forms')?.label).toMatch(/Returned to the technician/);
    refused(await call(boss, 'patch', `/crm/work-orders/${job.id}`, { status: 'COMPLETE' }), 409, 'FORMS_RETURNED');
    refused(await call(boss, 'patch', `/crm/work-orders/${job.id}`, { formsCompleted: true }), 409, 'FORMS_RETURNED');
    await settleTheRest(job.id);

    // The phone has what it needs to correct it.
    const open = await seen(id);
    expect(open).toMatchObject({ form: { id: formId }, values: { note: 'QA FIRST' }, review: { state: 'RETURNED', round: 1, reason: 'QA NAME THE HAZARD' } });
    const listed = ok(await call(phone.one, 'get', '/mobile/v1/forms?tab=SUBMITTED')).items as Array<{ submissionId: string; formId: string; status: string; review: Review }>;
    expect(listed.find((item) => item.submissionId === id)).toMatchObject({ formId, status: 'SUBMITTED', review: open.review });
    expect(await told(id)).toEqual([{ type: 'FORM_RETURNED', body: `${tag} JSA for ${job.code} came back: QA NAME THE HAZARD`, resolved: false, reference: expect.objectContaining({ type: 'FORM', formId, workOrderId: job.id, assignmentId: expect.any(String) as unknown }) as unknown }]);

    // Another technician can't send it; the answers are checked like the first time.
    expect((await again(id, { note: 'QA' }, {}, phone.two)).status).toBe(404);
    refused(await again(id, {}), 400, 'VALIDATION_ERROR');
    const clientRequestId = randomUUID();
    const sent = ok(await again(id, { note: 'QA SECOND' }, { clientRequestId }));
    expect(sent).toMatchObject({ submissionId: id, status: 'SUBMITTED', review: { state: 'WAITING', round: 2, reason: null } });
    expect(ok(await again(id, { note: 'QA SECOND' }, { clientRequestId }))).toEqual(sent);
    refused(await again(id, { note: 'QA THIRD' }), 409, 'INVALID_STATE');
    expect((await told(id)).map((row) => row.resolved)).toEqual([true]);
    // Sending it again was the last thing the job waited for.
    expect(await status(job.id)).toBe('COMPLETE');
    refused(await giveBack(id, 'QA TOO LATE'), 409, 'JOB_COMPLETE', /already complete/);
    // A form of a finished job can still be approved.
    expect(ok(await approve(id))).toMatchObject({ state: 'APPROVED', round: 2 });
    expect((await told(id)).map((row) => row.type)).toEqual(['FORM_RETURNED', 'FORM_APPROVED']);

    const rounds = await prisma.formReview.findMany({ where: { submissionId: id }, orderBy: { decidedAt: 'asc' } });
    expect(rounds.map((row) => [row.round, row.decision, row.reason, row.values, row.endedAt !== null])).toEqual([
      [1, 'RETURNED', 'QA NAME THE HAZARD', { note: 'QA FIRST' }, true],
      [2, 'APPROVED', null, { note: 'QA SECOND' }, false],
    ]);
    expect(await history(job.id)).toEqual([
      ['FORM_RETURNED', 'QA NAME THE HAZARD', 1],
      ['FORM_SENT_AGAIN', null, 2],
      ['COMPLETED_BY_ITSELF', null, undefined],
      ['FORM_APPROVED', null, 2],
    ]);
  });

  it('a second return is a new round and a new notice; earlier files stay unless they are changed', async () => {
    const id = await file();
    await prisma.safetyFormSubmission.update({ where: { id }, data: { values: { note: 'QA FIRST', photo: '/uploads/qa-first.png' } } });
    ok(await giveBack(id, 'QA ONE'));
    expect(await seen(id)).toMatchObject({ values: { photo: null }, keptFiles: ['photo'] });
    ok(await again(id, { note: 'QA SECOND', photo: null }));
    ok(await giveBack(id, 'QA TWO'));
    expect((await seen(id)).review).toMatchObject({ state: 'RETURNED', round: 2, reason: 'QA TWO' });
    expect((await told(id)).map((row) => [row.body.split(': ')[1], row.resolved])).toEqual([['QA ONE', true], ['QA TWO', false]]);
    ok(await again(id, { note: 'QA THIRD', photo: '' }));
    ok(await approve(id));
    const rounds = await prisma.formReview.findMany({ where: { submissionId: id }, orderBy: { round: 'asc' } });
    expect(rounds.map((row) => [row.round, (row.values as { photo?: string }).photo])).toEqual([[1, '/uploads/qa-first.png'], [2, '/uploads/qa-first.png'], [3, '']]);
    // Without a job the history is the form's own.
    expect((await history(id)).map(([action]) => action)).toEqual(['FORM_RETURNED', 'FORM_SENT_AGAIN', 'FORM_RETURNED', 'FORM_SENT_AGAIN', 'FORM_APPROVED']);
  });

  it('one returned form holds the job even when another is filed; approving it after all completes the job', async () => {
    const job = await makeJob();
    const first = await file(job.id);
    await file(job.id, 'QA OTHER');
    ok(await giveBack(first, 'QA MISTAKE'));
    await settleTheRest(job.id);
    await app.get(JobFlowService).run((tx) => app.get(JobFlowService).completeIfDone(tx, job.id, 'FORM_FILED', technicianUser(one.userId)));
    expect(await status(job.id)).toBe('IN_PROGRESS');
    refused(await approve(first), 409, 'ALREADY_ACTIONED', /already returned this form/);
    ok(await approve(first, { expectedState: 'RETURNED' }));
    expect(await status(job.id)).toBe('COMPLETE');
    expect((await told(first)).map((row) => [row.type, row.resolved])).toEqual([['FORM_RETURNED', true], ['FORM_APPROVED', false]]);
  });

  it('is refused for the client’s forms, drafts, anyone who is not a manager, and a form nobody can correct', async () => {
    const make = (data: object) => prisma.safetyFormSubmission.create({ data: { code: `${tag}-S-${(made += 1)}`, formId, status: 'SUBMITTED', submittedById: one.id, submittedAt: new Date(), values: {}, ...data } });
    const client = await make({ formId: clientFormId });
    refused(await approve(client.id), 409, 'CLIENT_RECORD');
    refused(await giveBack(client.id, 'QA'), 409, 'CLIENT_RECORD');
    refused(await approve((await make({ status: 'DRAFT', submittedAt: null })).id), 409, 'INVALID_STATE', /draft/);
    refused(await giveBack((await make({ submittedById: null })).id, 'QA'), 409, 'NO_TECHNICIAN');
    expect((await approve(randomUUID())).status).toBe(404);
    const id = await file();
    for (const token of [await signInAs(app, 'OPERATOR'), phone.one]) {
      expect((await approve(id, {}, token)).status).toBe(403);
      expect((await giveBack(id, 'QA', token)).status).toBe(403);
    }
    expect(await prisma.formReview.count({ where: { submission: { formId: { in: [formId, clientFormId] } }, submissionId: { in: [client.id, id] } } })).toBe(0);
  });

  it('two people at the same moment: one decision, the other is told who was first', async () => {
    const job = await makeJob();
    const id = await file(job.id);
    const answers = await Promise.all([approve(id), giveBack(id, 'QA')]);
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 409]);
    refused(answers.find((answer) => answer.status === 409)!, 409, 'ALREADY_ACTIONED', /already (approved|returned) this form/);
    expect(await prisma.formReview.count({ where: { submissionId: id } })).toBe(1);
    expect(await history(job.id)).toHaveLength(1);
    expect(await told(id)).toHaveLength(1);
  });

  it('when any part fails nothing is saved: no decision, no history, no notice', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const job = await makeJob();
    const id = await file(job.id);
    const nothing = async () => {
      expect(await prisma.formReview.count({ where: { submissionId: id } })).toBe(0);
      expect(await history(job.id)).toEqual([]);
      expect(await told(id)).toEqual([]);
    };
    jest.spyOn(app.get(JobFlowService), 'completeIfDone').mockRejectedValueOnce(new Error('QA'));
    expect((await approve(id)).status).toBe(500);
    await nothing();
    jest.spyOn(notices, 'tell').mockRejectedValueOnce(new Error('QA'));
    expect((await giveBack(id, 'QA')).status).toBe(500);
    await nothing();
    ok(await approve(id));
  });

  it('the review page shows the form as it is now, and sends its buttons to the form', async () => {
    const id = await file();
    const { code } = await prisma.safetyFormSubmission.findUniqueOrThrow({ where: { id } });
    const page = async () => ok(await call(boss, 'get', `/safety/permits/${code}`));
    // Filed after the server started: it is there anyway.
    expect(await page()).toMatchObject({ status: 'PENDING', submissionId: id, canReview: true, version: 'V1' });
    for (const old of ['approve', 'reject', 'return']) expect((await call(boss, 'post', `/safety/permits/${code}/${old}`, { reason: 'QA' })).status).toBe(409);
    ok(await giveBack(id, 'QA AGAIN'));
    expect(await page()).toMatchObject({ status: 'RETURNED', canReview: false });
    ok(await again(id, { note: 'QA SECOND' }));
    ok(await approve(id));
    const done = await page();
    expect(done).toMatchObject({ status: 'APPROVED', version: 'V2', canReview: false });
    expect((done.history as Array<{ badge: string }>).map((line) => line.badge)).toEqual(['APPROVED', 'RETURNED', 'SUBMITTED']);
  });

  it('a save that would empty a form is refused, and a new title leaves its questions alone', async () => {
    const save = (body: object) => call(boss, 'patch', `/safety/forms/${formId}`, body);
    expect((await save({ sections: [] })).status).toBe(409);
    ok(await save({ title: `${tag} JSA` }));
    const template = ok(await call(phone.one, 'get', `/mobile/v1/forms/${formId}/template`)) as { definition: { sections: Array<{ fields: unknown[] }> } };
    expect(template.definition.sections[0].fields).toHaveLength(2);
  });
});
