import { randomUUID } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { yardTodayYmd } from '../src/common/utils/yard-time.util';
import { JobFlowService, technicianUser } from '../src/crm/work-orders/job-flow.service';
import * as notices from '../src/mobile/notices';
import { PrismaService } from '../src/prisma/prisma.service';
import { restoreSaved } from '../src/safety/records/safety-store';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { signInAs } from './test-users';

type Review = { state: string; round: number; reason: string | null; decidedAt: string | null };
type Answer = { status: number; body: { error?: { code?: string; message?: string }; data?: Record<string, unknown> } };
type Shown = {
  review: { state: string; round: number; returnBlocked: string | null; rounds: Array<{ round: number; sentAt: string; decisions: Array<{ decision: string; reason: string | null }> }> } | null;
  round: number | null;
  changes: Array<{ question: string; before: { text: string }; after: { text: string } }> | null;
  extendHref: string | null;
  sections: Array<{ items: Array<{ question: string; text: string | null }> }>;
};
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

  const call = async (token: string, method: 'get' | 'post' | 'patch' | 'put', path: string, body?: object): Promise<Answer> => {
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
  const giveBack = (id: string, reason?: string, token = boss, round?: number) => call(token, 'post', `/forms/${id}/return`, { reason, round });
  const read = async (id: string, round?: number) => ok(await call(boss, 'get', `/forms/${id}${round ? `?round=${round}` : ''}`)) as unknown as Shown;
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
    // Safety writes wait for the saved records.
    await restoreSaved(prisma);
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
      await prisma.recordEvent.deleteMany({ where: { recordId: { in: [...jobIds, ...submissions, formId] } } });
      await prisma.safetyFormSubmission.deleteMany({ where: forms });
      await prisma.safetyForm.deleteMany({ where: { id: { in: [formId, clientFormId] } } });
      await prisma.salesTicket.deleteMany({ where: { customerId } });
      await prisma.fleetInspection.deleteMany({ where: { code: { startsWith: tag } } });
      await prisma.safetyRecord.deleteMany({ where: { recordKey: { startsWith: tag } } });
      await prisma.customer.delete({ where: { id: customerId } });
    }
    await app?.close();
  });
  afterEach(() => jest.restoreAllMocks());

  it('returned twice, corrected twice, approved: every round stays with its answers, and the job follows', async () => {
    const job = await makeJob();
    const id = await file(job.id);
    expect((await seen(id)).review).toEqual({ state: 'WAITING', round: 1, reason: null, decidedAt: null, decidedBy: null });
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
    expect(open).toMatchObject({ form: { id: formId }, values: { note: 'QA FIRST' }, review: { state: 'RETURNED', round: 1, reason: 'QA NAME THE HAZARD', decidedBy: expect.any(String) as unknown } });
    const asked = ok(await call(phone.one, 'get', '/mobile/v1/forms/corrections')).items as Array<{ id: string }>;
    expect(asked.find((item) => item.id === id)).toMatchObject({ workOrderCode: job.code, issueFlagged: 'QA NAME THE HAZARD', submittedAt: expect.any(String) as unknown, returnedBy: expect.any(String) as unknown });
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

  it('a return names sections, the correction can wait as a draft, and an approval can carry a note', async () => {
    const job = await makeJob();
    await prisma.workOrderRequiredForm.create({ data: { workOrderId: job.id, formId, formName: tag } });
    const required = async (query = '') => (ok(await call(phone.one, 'get', `/mobile/v1/forms?tab=REQUIRED${query}`)).items as Array<Record<string, unknown>>).filter((item) => item.workOrderId === job.id);
    expect(await required()).toEqual([expect.objectContaining({ formId, workOrderCode: job.code, state: 'NOT_STARTED', submissionId: null })]);
    const id = await file(job.id);
    expect(await required(`&workOrderId=${job.id}`)).toEqual([]);

    const { parts } = (await read(id)).review as unknown as { parts: Array<{ key: string; title: string }> };
    expect(parts.map((part) => part.title)).toEqual(['QA section']);
    const giveBackFor = (sections: string[]) => call(boss, 'post', `/forms/${id}/return`, { reason: 'QA WHY', sections });
    refused(await giveBackFor(['gone']), 400, 'VALIDATION_ERROR', /no such section/);
    ok(await giveBackFor([parts[0].key]));
    expect((await read(id)).review!.rounds[0].decisions[0]).toMatchObject({ sections: ['QA section'] });
    expect(await required()).toEqual([expect.objectContaining({ state: 'RETURNED', submissionId: id })]);
    expect(await seen(id)).toMatchObject({ workOrderId: job.id, workOrderCode: job.code, resubmissionCode: null, sections: [{ title: 'QA section', state: 'NEEDS_CORRECTION' }] });

    const correction = async () => (ok(await call(phone.one, 'get', '/mobile/v1/forms/corrections')).items as Array<{ id: string }>).find((item) => item.id === id);
    expect(await correction()).toMatchObject({ sectionsToCorrect: parts, draft: null });
    const keep = (values: object, token = phone.one) => call(token, 'put', `/mobile/v1/forms/corrections/${id}/draft`, { values, note: ' QA NOTE ' });
    expect((await keep({ note: 'QA' }, phone.two)).status).toBe(404);
    refused(await keep({ note: 5 }), 400, 'VALIDATION_ERROR');
    ok(await keep({ note: 'QA HALF' }));
    expect(await correction()).toMatchObject({ values: { note: 'QA FIRST' }, draft: { values: { note: 'QA HALF' }, note: 'QA NOTE', savedAt: expect.any(String) as unknown } });
    // The office still sees what was filed, and there is no second form.
    expect((await read(id)).review).toMatchObject({ state: 'RETURNED', round: 1 });
    expect(await prisma.safetyFormSubmission.count({ where: { workOrderId: job.id } })).toBe(1);

    const sent = ok(await call(phone.one, 'post', `/mobile/v1/forms/corrections/${id}/resubmit`, { values: { note: 'QA SECOND' }, lat: 31.5, lng: -101.5, deviceId: 'QA-PHONE', signature: { fileName: 's.png', contentBase64: Buffer.from('QA').toString('base64') } }));
    expect(sent).toMatchObject({ status: 'RESUBMITTED', workOrderCode: job.code, submittedAt: expect.any(String) as unknown, review: { round: 2 } });
    expect(sent.resubmissionCode).toBe(`${String(sent.code)}-R1`);
    expect(await seen(id)).toMatchObject({ resubmissionCode: sent.resubmissionCode, meta: { gps: { lat: 31.5, lng: -101.5 }, deviceId: 'QA-PHONE', hasSignature: true }, sections: [{ state: 'COMPLETE' }] });
    expect((await prisma.formReview.findFirstOrThrow({ where: { submissionId: id } })).draft).toBeNull();
    refused(await keep({ note: 'QA LATE' }), 409, 'INVALID_STATE');

    ok(await approve(id, { note: ' QA GOOD WORK ' }));
    expect(await seen(id)).toMatchObject({ review: { state: 'APPROVED', reason: 'QA GOOD WORK' }, rounds: [{ round: 2 }, { round: 1, decisions: [{ decision: 'RETURNED', reason: 'QA WHY' }] }] });
    expect((await told(id)).at(-1)!.body).toMatch(/was approved\. QA GOOD WORK$/);
  });

  it('a draft keeps its signature, holds several photos, and is only for a job of this technician', async () => {
    const job = await makeJob();
    const other = await prisma.workOrder.create({ data: { code: `${tag}-${(made += 1)}`, customerId, status: 'IN_PROGRESS' } });
    jobIds.push(other.id);
    const image = { fileName: 'p.png', contentBase64: Buffer.from('QA').toString('base64') };
    const save = (body: object, workOrderId = job.id) => call(phone.one, 'put', `/mobile/v1/forms/${formId}/draft`, { workOrderId, values: {}, ...body });
    for (const id of [other.id, randomUUID()]) refused(await save({}, id), 404, 'NOT_FOUND');
    const id = ok(await save({ signature: image, values: { photo: [image, image] } })).submissionId as string;
    const photos = (await seen(id)).values.photo;
    const stored = async () => (await prisma.safetyFormSubmission.findUniqueOrThrow({ where: { id } })) as unknown as { values: { photo?: string[] }; meta: { signatureUrl: string | null } };
    const first = await stored();
    expect(first.values.photo).toEqual([expect.stringMatching(/\/uploads\//), expect.stringMatching(/\/uploads\//)]);
    ok(await save({ values: { note: 'QA', photo: photos } }));
    expect(await stored()).toMatchObject({ values: { note: 'QA', photo: first.values.photo }, meta: { signatureUrl: first.meta.signatureUrl } });
    ok(await save({ signature: null }));
    expect((await stored()).meta.signatureUrl).toBeNull();
    refused(await save({ values: { photo: 'not a picture' } }), 400, 'VALIDATION_ERROR');
    refused(await save({ values: { photo: Array(11).fill(image) } }), 400, 'VALIDATION_ERROR');

    // A draft that arrives together with the form itself does not take it back.
    await Promise.all([save({ values: { note: 'QA' } }), call(phone.one, 'post', `/mobile/v1/forms/${formId}/submissions`, { workOrderId: job.id, values: { note: 'QA' } })]);
    expect(await prisma.safetyFormSubmission.count({ where: { workOrderId: job.id, status: 'SUBMITTED' } })).toBe(1);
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

  it('a decision names the round on the screen: refused when the form was sent again meanwhile', async () => {
    const id = await file();
    expect((await read(id)).review).toMatchObject({ state: 'WAITING', round: 1 });
    // One manager has round 1 open; another returns it and the technician sends round 2.
    ok(await giveBack(id, 'QA NAME IT', boss, 1));
    ok(await again(id, { note: 'QA SECOND' }));
    refused(await approve(id, { round: 1 }), 409, 'ALREADY_ACTIONED', /sent this form again while you had it open/);
    refused(await giveBack(id, 'QA', boss, 1), 409, 'ALREADY_ACTIONED', /sent this form again/);
    expect(await prisma.formReview.count({ where: { submissionId: id } })).toBe(1);
    ok(await giveBack(id, 'QA MORE', boss, 2));
    refused(await approve(id, { round: 1, expectedState: 'RETURNED' }), 409, 'ALREADY_ACTIONED', /sent this form again/);
    for (const round of [0, 1.5, 'QA']) expect((await approve(id, { round })).status).toBe(400);
    ok(await approve(id, { round: 2, expectedState: 'RETURNED' }));
    // A caller that does not know rounds still works.
    ok(await approve(await file()));
  });

  it('every round can be read with its own answers, and what changed since the one before', async () => {
    const id = await file();
    expect(await read(id)).toMatchObject({ round: 1, changes: null, review: { returnBlocked: null, rounds: [{ round: 1, decisions: [] }] } });
    ok(await giveBack(id, 'QA NAME IT', boss, 1));
    ok(await again(id, { note: 'QA SECOND' }));
    const now = await read(id);
    expect(now).toMatchObject({
      round: 2,
      review: { state: 'WAITING', round: 2, rounds: [{ round: 2, decisions: [] }, { round: 1, decisions: [{ decision: 'RETURNED', reason: 'QA NAME IT' }] }] },
      changes: [{ question: 'QA note', before: { text: 'QA FIRST' }, after: { text: 'QA SECOND' } }],
    });
    const note = (form: Shown) => form.sections[0].items.find((item) => item.question === 'QA note')?.text;
    const first = await read(id, 1);
    expect([note(first), first.round, first.changes, note(now)]).toEqual(['QA FIRST', 1, null, 'QA SECOND']);
    expect(first.review?.round).toBe(2);
    for (const round of [3, -1]) expect((await call(boss, 'get', `/forms/${id}?round=${round}`)).status).toBe(404);
    ok(await approve(id, { round: 2 }));
    expect(note(await read(id, 1))).toBe('QA FIRST');
    // Operators read the state too; a form of the client has none.
    expect(ok(await call(await signInAs(app, 'OPERATOR'), 'get', `/forms/${id}`)).review).toMatchObject({ state: 'APPROVED' });
    const client = await prisma.safetyFormSubmission.create({ data: { code: `${tag}-S-${(made += 1)}`, formId: clientFormId, status: 'SUBMITTED', submittedAt: new Date(), values: {} } });
    expect(await read(client.id)).toMatchObject({ review: null, round: null, changes: null, extendHref: null });
  });

  it('says why a form of a finished job can not be returned', async () => {
    const job = await makeJob();
    const id = await file(job.id);
    await prisma.workOrder.update({ where: { id: job.id }, data: { status: 'COMPLETE' } });
    expect((await read(id)).review?.returnBlocked).toMatch(/already complete/);
  });

  it('the waiting filter counts every form from the app until it is decided, whatever the form is called', async () => {
    const list = async () => ok(await call(boss, 'get', `/safety/filed-forms?problem=waiting&pageSize=100`)) as unknown as { summary: { waiting: number }; total: number; items: Array<{ href: string }> };
    const named = await prisma.safetyForm.create({ data: { code: `${tag}-NAMED`, title: 'JOB SAFETY ANALYSIS', status: 'ACTIVE', definition: [] } });
    try {
      const before = await list();
      const id = await file();
      const other = await prisma.safetyFormSubmission.create({ data: { code: `${tag}-S-${(made += 1)}`, formId: named.id, status: 'SUBMITTED', submittedById: one.id, submittedAt: new Date(), values: {} } });
      const waiting = await list();
      expect([waiting.summary.waiting, waiting.total]).toEqual([before.summary.waiting + 2, before.total + 2]);
      for (const form of [id, other.id]) expect(waiting.items.map((item) => item.href)).toContain(`/forms/${form}`);
      ok(await approve(other.id, { round: 1 }));
      ok(await giveBack(id, 'QA', boss, 1));
      expect((await list()).summary.waiting).toBe(before.summary.waiting);
      ok(await again(id, { note: 'QA SECOND' }));
      expect((await list()).items.map((item) => item.href)).toContain(`/forms/${id}`);
    } finally {
      const ids = (await prisma.safetyFormSubmission.findMany({ where: { formId: named.id }, select: { id: true } })).map((row) => row.id);
      await prisma.recordEvent.deleteMany({ where: { recordId: { in: ids } } });
      await prisma.safetyForm.delete({ where: { id: named.id } });
    }
  });

  it('an approval made with the old button counts; what was not surely one does not', async () => {
    const line = (badge: string, meta: string) => ({ title: badge, badge, meta });
    const old = async (payload: object) => {
      const id = await file();
      const { code } = await prisma.safetyFormSubmission.update({ where: { id }, data: { code: `${tag}-S-${(made += 1)}` } });
      await prisma.safetyRecord.create({ data: { kind: 'permit', recordKey: code, payload: { id: code, reviewer: 'Q. BOSS', status: 'APPROVED', history: [line('APPROVED', 'Q. BOSS · DEC 20, 9:41 AM')], ...payload } } });
      return id;
    };
    const approved = await old({});
    const others = [
      await old({ status: 'REJECTED', history: [line('REJECTED', 'Q. BOSS · DEC 20, 9:41 AM')] }),
      await old({ history: [line('APPROVED', 'R. PLACEHOLDER · JUST NOW')] }),
      await old({ history: [line('LOCKED', 'QA')], reviewer: 'UNASSIGNED' }),
    ];
    const returned = await old({});
    ok(await giveBack(returned, 'QA'));
    const sql = readFileSync(join(__dirname, '../prisma/migrations/20270112010000_old_form_approvals/migration.sql'), 'utf8');
    // Twice: the second time there is nothing left to do.
    for (const _ of [1, 2]) await prisma.$executeRawUnsafe(sql);
    expect((await read(approved)).review).toMatchObject({ state: 'APPROVED', round: 1, decidedBy: 'Q. BOSS', rounds: [{ decisions: [{ decision: 'APPROVED' }] }] });
    expect(await prisma.formReview.findMany({ where: { submissionId: approved }, select: { values: true, decidedById: true } })).toEqual([{ values: { note: 'QA FIRST' }, decidedById: null }]);
    for (const id of others) expect((await read(id)).review).toMatchObject({ state: 'WAITING' });
    expect((await read(returned)).review).toMatchObject({ state: 'RETURNED', round: 1 });
  });

  it('an inspection made in the app is reviewed once, as it was read; the client’s and one not done never', async () => {
    const make = (data: object = {}) =>
      prisma.fleetInspection.create({ data: { code: `${tag}-INS-${(made += 1)}`, assetCode: 'QA-ASSET', assetLabel: 'QA HOSE', inspectorName: 'Q. TECH', inspectedAt: new Date(), result: 'FAILED', status: 'NEEDS_REVIEW', source: 'MOBILE_APP', ...data } });
    const review = (id: string, version: unknown = 1, token = boss) => call(token, 'post', `/fleet/inspections/${id}/approve`, { version });
    const { id } = await make();
    for (const token of [await signInAs(app, 'OPERATOR'), phone.one]) expect((await review(id, 1, token)).status).toBe(403);
    expect((await review(id, undefined)).status).toBe(200);
    refused(await review(id), 409, 'ALREADY_ACTIONED', /already reviewed/);
    // Changed since it was read: refused. An edit of a reviewed one asks for a new review.
    ok(await call(boss, 'patch', `/fleet/inspections/${id}`, { reason: 'QA', details: 'QA' }));
    refused(await review(id, 1), 409, 'ALREADY_ACTIONED', /changed while you had it open/);
    const both = await Promise.all([review(id, 2), review(id, 2)]);
    expect(both.map((answer) => answer.status).sort()).toEqual([200, 409]);
    expect(await prisma.fleetInspection.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'REVIEWED', result: 'FAILED', version: 2 });
    refused(await review((await make({ status: 'MISSING', result: 'NOT_DONE', inspectedAt: null })).id), 409, 'INVALID_STATE');
    expect((await review(id, 'QA')).status).toBe(400);
  });

  it('a save that would empty a form is refused, and a new title leaves its questions alone', async () => {
    // The form is on the phones, so only an admin changes it.
    const admin = await signInAs(app, 'ADMIN');
    const save = (body: object) => call(admin, 'patch', `/safety/forms/${formId}`, body);
    expect((await save({ sections: [] })).status).toBe(409);
    ok(await save({ title: `${tag} JSA` }));
    const template = ok(await call(phone.one, 'get', `/mobile/v1/forms/${formId}/template`)) as { definition: { sections: Array<{ fields: unknown[] }> } };
    expect(template.definition.sections[0].fields).toHaveLength(2);
  });
});
