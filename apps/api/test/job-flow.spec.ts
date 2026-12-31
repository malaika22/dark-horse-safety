import { randomUUID } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { yardTodayYmd } from '../src/common/utils/yard-time.util';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { signInAs } from './test-users';

type Answer = { status: number; body: { error?: { code?: string; message?: string }; data?: Record<string, unknown> } };
type Packet = { status: string; shownStatus: string; nextStep: { by: string; text: string } | null; forms: unknown[] };

/** One job from the create form to approval, through the office's and the phone's own routes. Every person is invented. */
describeWithDatabase('the steps of a job', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let supervisor: string;
  let phone: { one: string; two: string };
  let tech: { one: { id: string; userId: string | null }; two: { id: string; userId: string | null } };
  const tag = `QA-FLOW-${randomUUID()}`;
  const today = yardTodayYmd();
  const started = new Date();
  let customerId: string;
  let formId: string;
  const jobIds: string[] = [];

  const call = async (token: string, method: 'get' | 'post' | 'patch' | 'put', path: string, body?: object): Promise<Answer> => {
    const sent = request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${token}`);
    const answer = await (body ? sent.send(body) : sent);
    return { status: answer.status, body: answer.body as Answer['body'] };
  };
  const office = (method: 'get' | 'post' | 'patch', path: string, body?: object) => call(supervisor, method, path, body);
  const ok = (answer: Answer) => {
    if (answer.status >= 300) throw new Error(`Refused with ${answer.status} ${answer.body.error?.code ?? ''}: ${String(answer.body.error?.message)}`);
    return answer;
  };
  const refused = (answer: Answer, code: string, words?: RegExp) => {
    expect({ status: answer.status, code: answer.body.error?.code }).toEqual({ status: 409, code });
    if (words) expect(answer.body.error?.message).toMatch(words);
  };
  const packet = async (id: string) => (await office('get', `/crm/work-orders/${id}/packet`)).body.data as unknown as Packet;
  const actions = async (id: string) =>
    (await prisma.recordEvent.findMany({ where: { recordType: 'WORK_ORDER', recordId: id }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })).map((event) => event.action);
  const listed = async (id: string, status: string) => {
    const answer = await office('get', `/crm/work-orders?customerId=${customerId}&status=${status}&pageSize=50`);
    return ((answer.body.data as { items: Array<{ id: string }> }).items ?? []).some((row) => row.id === id);
  };

  /** A job made on the create form, with both technicians on the board for today and posted to their phones. */
  const makeJob = async (post = true) => {
    const made = ok(await office('post', '/crm/work-orders', { customerId, status: 'OPEN', serviceDate: today, technicianIds: [tech.one.id, tech.two.id] }));
    const id = (made.body.data as { id: string }).id;
    jobIds.push(id);
    const rows = await prisma.dispatchAssignment.findMany({ where: { workOrderId: id } });
    if (post) ok(await office('post', '/operations/dispatch/post-to-mobile', { ids: rows.map((row) => row.id), date: today }));
    const of = (employeeId: string) => rows.find((row) => row.employeeId === employeeId)!.id;
    return { id, one: of(tech.one.id), two: of(tech.two.id) };
  };

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    supervisor = await signInAs(app, 'SUPERVISOR');
    phone = { one: await signInAs(app, 'TECHNICIAN'), two: await signInAs(app, 'TECHNICIAN_2') };
    const employee = (code: string) => prisma.employee.findUniqueOrThrow({ where: { code }, select: { id: true, userId: true } });
    tech = { one: await employee('QA-TECH-ONE'), two: await employee('QA-TECH-TWO') };
    customerId = (await prisma.customer.create({ data: { code: tag, name: tag } })).id;
    formId = (
      await prisma.safetyForm.create({
        data: {
          code: tag,
          title: tag,
          status: 'ACTIVE',
          definition: [{ id: 'main', title: 'QA section', fields: [{ id: 'note', type: 'TEXT', label: 'QA note', required: true }] }],
        },
      })
    ).id;
  });

  // Each test puts the same people on a new job today; another job that day would stop it (dispatch-checks.spec).
  beforeEach(() => prisma.dispatchAssignment.deleteMany({ where: { workOrder: { customerId } } }));

  // Only what this file made. The customer takes its jobs, assignments, tickets and closeouts with it.
  afterAll(async () => {
    if (prisma && customerId) {
      const codes = (await prisma.workOrder.findMany({ where: { customerId }, select: { code: true } })).map((job) => job.code);
      const people = [tech.one.id, tech.two.id];
      const users = [tech.one.userId, tech.two.userId].filter((id): id is string => !!id);
      const entries = (await prisma.timeEntry.findMany({ where: { employeeId: { in: people }, workOrderCode: { in: codes } }, select: { id: true } })).map((row) => row.id);
      const flags = (await prisma.hrGpsFlag.findMany({ where: { timeEntryId: { in: entries } }, select: { id: true } })).map((row) => row.id);
      await prisma.mobileNotification.deleteMany({ where: { userId: { in: users }, createdAt: { gte: started } } });
      await prisma.hrGpsFlag.deleteMany({ where: { id: { in: flags } } });
      await prisma.timeEntryPause.deleteMany({ where: { timeEntryId: { in: entries } } });
      await prisma.timeEntry.deleteMany({ where: { id: { in: entries } } });
      await prisma.recordEvent.deleteMany({ where: { recordType: 'WORK_ORDER', recordId: { in: jobIds } } });
      await prisma.salesTicket.deleteMany({ where: { customerId } });
      await prisma.safetyForm.delete({ where: { id: formId } });
      await prisma.customer.delete({ where: { id: customerId } });
    }
    await app?.close();
  });

  it('goes from the create form to approval, moved by the technician, and refuses every other move on the way', async () => {
    const job = await makeJob(false);
    expect(await packet(job.id)).toMatchObject({ status: 'OPEN', shownStatus: 'OPEN', nextStep: { by: 'OFFICE', text: expect.stringMatching(/Post the job/) as unknown } });
    const rows = await prisma.dispatchAssignment.findMany({ where: { workOrderId: job.id } });
    ok(await office('post', '/operations/dispatch/post-to-mobile', { ids: rows.map((row) => row.id), date: today }));
    expect((await packet(job.id)).nextStep).toMatchObject({ by: 'TECHNICIAN', text: expect.stringMatching(/accepts/) as unknown });

    // On hold before anyone accepted: no accepting, no starting, no approving; a second hold is refused.
    const held = ok(await office('post', `/crm/work-orders/${job.id}/hold`, { reason: 'QA WAITING FOR THE CUSTOMER', expectedStatus: 'OPEN' }));
    expect(held.body.data).toMatchObject({ status: 'ON_HOLD' });
    refused(await call(phone.one, 'post', `/mobile/v1/jobs/${job.one}/accept`), 'INVALID_MOVE', /is on hold, so it can't be accepted\. The office has to release it first\./);
    refused(await call(phone.one, 'post', '/mobile/v1/clock/in', { workOrderId: job.id }), 'JOB_ON_HOLD', /on hold: QA WAITING FOR THE CUSTOMER/);
    refused(await office('post', `/crm/work-orders/${job.id}/hold`, { reason: 'QA AGAIN' }), 'INVALID_MOVE', /already on hold/);
    refused(await office('patch', `/crm/work-orders/${job.id}`, { status: 'COMPLETE' }), 'INVALID_MOVE', /on hold/);
    refused(await office('patch', `/crm/work-orders/${job.id}`, { status: 'OPEN' }), 'INVALID_MOVE', /on hold/);
    expect(await packet(job.id)).toMatchObject({ shownStatus: 'ON_HOLD', nextStep: { by: 'OFFICE', text: expect.stringMatching(/Release/) as unknown } });
    // Someone who still sees it as open is told it changed.
    refused(await office('post', `/crm/work-orders/${job.id}/release`, { expectedStatus: 'OPEN' }), 'JOB_CHANGED');
    expect(ok(await office('post', `/crm/work-orders/${job.id}/release`, { expectedStatus: 'ON_HOLD' })).body.data).toMatchObject({ status: 'OPEN' });
    refused(await office('post', `/crm/work-orders/${job.id}/release`, {}), 'INVALID_MOVE', /is open, so it can't be released/);
    expect((await call(phone.one, 'post', `/crm/work-orders/${job.id}/release`, {})).status).toBe(403);

    // Accepted: Scheduled, worked out and never stored.
    const accepted = ok(await call(phone.one, 'post', `/mobile/v1/jobs/${job.one}/accept`));
    expect(accepted.body.data).toMatchObject({ assignmentId: job.one, status: 'ACCEPTED', acceptedAt: expect.any(String) as unknown });
    expect(await packet(job.id)).toMatchObject({ status: 'OPEN', shownStatus: 'SCHEDULED', nextStep: { by: 'TECHNICIAN', text: expect.stringMatching(/clocking in/) as unknown } });
    expect([await listed(job.id, 'SCHEDULED'), await listed(job.id, 'OPEN'), await listed(job.id, 'OPEN,SCHEDULED')]).toEqual([true, false, true]);
    refused(await call(phone.one, 'post', `/mobile/v1/jobs/${job.one}/accept`), 'INVALID_STATE');

    // The first clock-in starts the job. The second technician joins later and starts nothing again.
    const clock = ok(await call(phone.one, 'post', '/mobile/v1/clock/in', { workOrderId: job.id }));
    expect(clock.body.data).toMatchObject({ status: 'CLOCKED_IN', timeEntryId: expect.any(String) as unknown, gpsFlag: { raised: true } });
    expect(await packet(job.id)).toMatchObject({ status: 'IN_PROGRESS', shownStatus: 'IN_PROGRESS', nextStep: { by: 'TECHNICIAN', text: expect.stringMatching(/sends the closeout/) as unknown } });
    ok(await call(phone.two, 'post', `/mobile/v1/jobs/${job.two}/accept`));
    ok(await call(phone.two, 'post', '/mobile/v1/clock/in', { workOrderId: job.id }));
    ok(await call(phone.two, 'post', '/mobile/v1/clock/out', {}));
    refused(await office('patch', `/crm/work-orders/${job.id}`, { status: 'OPEN' }), 'INVALID_MOVE', /in progress/);
    refused(await office('patch', `/crm/work-orders/${job.id}`, { status: 'DRAFT' }), 'INVALID_MOVE', /draft/);

    // Held while someone is on the clock: they can still clock out, and the job comes back to where it was.
    ok(await office('post', `/crm/work-orders/${job.id}/hold`, { reason: 'QA WEATHER' }));
    expect(ok(await call(phone.one, 'post', '/mobile/v1/clock/out', {})).body.data).toMatchObject({ status: 'CLOCKED_OUT' });
    expect(ok(await office('post', `/crm/work-orders/${job.id}/release`, { note: 'QA WEATHER CLEARED' })).body.data).toMatchObject({ status: 'IN_PROGRESS' });

    // A form, a ticket and the closeout from the phone: Waiting for review.
    ok(await call(phone.one, 'post', `/mobile/v1/forms/${formId}/submissions`, { workOrderId: job.id, values: { note: 'QA' } }));
    expect((await packet(job.id)).forms.length).toBeGreaterThan(0);
    ok(await call(phone.one, 'post', `/mobile/v1/jobs/${job.one}/sales-ticket`, { lineItems: [{ item: 'QA LABOR', hours: 2, rate: 10 }] }));
    const sent = ok(await call(phone.one, 'post', `/mobile/v1/jobs/${job.one}/closeout`, { notes: 'QA DONE' }));
    expect(sent.body.data).toMatchObject({ id: expect.any(String) as unknown, status: 'SUBMITTED' });
    expect(await packet(job.id)).toMatchObject({ status: 'IN_PROGRESS', shownStatus: 'WAITING_REVIEW', nextStep: { by: 'OFFICE', text: 'Review the closeout' } });
    expect([await listed(job.id, 'WAITING_REVIEW'), await listed(job.id, 'IN_PROGRESS')]).toEqual([true, false]);

    // Returned for correction: with the technician again. Sent again and accepted: the ticket is what is left.
    const closeoutId = (sent.body.data as { id: string }).id;
    const sentAt = async () => (await prisma.closeoutReview.findUniqueOrThrow({ where: { id: closeoutId } })).submittedAt.getTime();
    const firstSent = await sentAt();
    ok(await office('post', `/hr/closeouts/${closeoutId}/decision`, { decision: 'RETURN', note: 'QA ADD THE HOURS' }));
    expect(await packet(job.id)).toMatchObject({ shownStatus: 'IN_PROGRESS', nextStep: { by: 'TECHNICIAN', text: expect.stringMatching(/returned closeout/) as unknown } });
    expect(await listed(job.id, 'IN_PROGRESS')).toBe(true);
    ok(await call(phone.one, 'post', `/mobile/v1/jobs/${job.one}/closeout`, { notes: 'QA FIXED' }));
    expect(await sentAt()).toBeGreaterThan(firstSent);
    ok(await office('post', `/hr/closeouts/${closeoutId}/decision`, { decision: 'ACCEPT' }));
    expect(await packet(job.id)).toMatchObject({ shownStatus: 'WAITING_REVIEW', nextStep: { by: 'OFFICE', text: 'Approve the sales ticket', completesOnce: ['the sales ticket is approved'] } });

    // The ticket was the last thing missing: approving it completes the job, with nobody pressing Approve.
    const ticket = await prisma.salesTicket.findFirstOrThrow({ where: { workOrderId: job.id } });
    ok(await office('post', `/operations/sales-tickets/${ticket.id}/accept`));
    expect(await packet(job.id)).toMatchObject({ status: 'COMPLETE', shownStatus: 'COMPLETE', nextStep: null });
    refused(await office('patch', `/crm/work-orders/${job.id}`, { status: 'COMPLETE' }), 'WORK_ORDER_READ_ONLY');
    refused(await office('post', `/crm/work-orders/${job.id}/hold`, { reason: 'QA' }), 'INVALID_MOVE', /is complete/);
    refused(await office('post', `/crm/work-orders/${job.id}/release`, {}), 'INVALID_MOVE', /is complete/);
    expect((await office('post', `/crm/work-orders/${job.id}/cancel`, { reason: 'QA' })).status).toBe(409);
    expect((await office('patch', `/crm/work-orders/${job.id}`, { status: 'IN_PROGRESS' })).status).toBe(409);

    // One entry per step that happened, in order, and none for a refused one.
    expect(await actions(job.id)).toEqual([
      'CREATED', 'POSTED', 'HOLD', 'RELEASE', 'ACCEPT', 'START', 'ACCEPT', 'HOLD', 'RELEASE',
      'CLOSEOUT_SENT', 'CLOSEOUT_RETURNED', 'CLOSEOUT_SENT', 'CLOSEOUT_ACCEPTED', 'COMPLETED_BY_ITSELF',
    ]);
    const last = await prisma.recordEvent.findFirstOrThrow({ where: { recordId: job.id, action: 'COMPLETED_BY_ITSELF' } });
    expect(last).toMatchObject({ userName: 'Q. QA-SUPERVISOR', old: { status: 'IN_PROGRESS' }, new: { status: 'COMPLETE', finishedBy: 'TICKET_APPROVED' } });

    // The closeout keeps both rounds: what was sent, why it came back, what was sent again.
    const review = await office('get', `/hr/closeouts/${closeoutId}`);
    expect((review.body.data as { rounds: Array<{ action: string; round: number; note: string | null; by: string }> }).rounds.map((step) => [step.action, step.round, step.note, step.by])).toEqual([
      ['CLOSEOUT_SENT', 1, 'QA DONE', 'Q. QA-TECH-ONE'],
      ['CLOSEOUT_RETURNED', 1, 'QA ADD THE HOURS', 'Q. QA-SUPERVISOR'],
      ['CLOSEOUT_SENT', 2, 'QA FIXED', 'Q. QA-TECH-ONE'],
      ['CLOSEOUT_ACCEPTED', 2, null, 'Q. QA-SUPERVISOR'],
    ]);
    const events = await prisma.recordEvent.findMany({ where: { recordId: job.id, action: { in: ['HOLD', 'START', 'RELEASE'] } }, orderBy: { createdAt: 'asc' } });
    expect(events.map((event) => [event.action, event.userName, event.reason, (event.old as { status: string }).status, (event.new as { status: string }).status])).toEqual([
      ['HOLD', 'Q. QA-SUPERVISOR', 'QA WAITING FOR THE CUSTOMER', 'OPEN', 'ON_HOLD'],
      ['RELEASE', 'Q. QA-SUPERVISOR', null, 'ON_HOLD', 'OPEN'],
      ['START', 'Q. QA-TECH-ONE', null, 'OPEN', 'IN_PROGRESS'],
      ['HOLD', 'Q. QA-SUPERVISOR', 'QA WEATHER', 'IN_PROGRESS', 'ON_HOLD'],
      ['RELEASE', 'Q. QA-SUPERVISOR', 'QA WEATHER CLEARED', 'ON_HOLD', 'IN_PROGRESS'],
    ]);
  }, 120_000);

  /** A job both technicians accepted, started by the first, with the first one's ticket, and optionally a form and closeout. */
  const workedJob = async (parts: { form?: boolean; closeout?: boolean } = { form: true, closeout: true }) => {
    const job = await makeJob();
    ok(await call(phone.one, 'post', `/mobile/v1/jobs/${job.one}/accept`));
    ok(await call(phone.two, 'post', `/mobile/v1/jobs/${job.two}/accept`));
    ok(await call(phone.one, 'post', '/mobile/v1/clock/in', { workOrderId: job.id }));
    ok(await call(phone.one, 'post', '/mobile/v1/clock/out', {}));
    if (parts.form) ok(await call(phone.one, 'post', `/mobile/v1/forms/${formId}/submissions`, { workOrderId: job.id, values: { note: 'QA' } }));
    const ticket = (ok(await call(phone.one, 'post', `/mobile/v1/jobs/${job.one}/sales-ticket`, { lineItems: [{ item: 'QA LABOR', hours: 1, rate: 10 }] })).body.data as { id: string }).id;
    const closeout = parts.closeout ? (ok(await call(phone.one, 'post', `/mobile/v1/jobs/${job.one}/closeout`, { notes: 'QA FIRST NOTE' })).body.data as { id: string }).id : '';
    return { ...job, ticket, closeout };
  };
  const status = async (id: string) => (await prisma.workOrder.findUniqueOrThrow({ where: { id }, select: { status: true } })).status;
  const finishedBy = async (id: string) =>
    (await prisma.recordEvent.findMany({ where: { recordId: id, action: 'COMPLETED_BY_ITSELF' } })).map((event) => [event.userName, (event.new as { finishedBy: string }).finishedBy]);

  it('completes by itself whichever comes last: here the closeout, after the ticket', async () => {
    const job = await workedJob();
    ok(await office('post', `/operations/sales-tickets/${job.ticket}/accept`));
    expect(await packet(job.id)).toMatchObject({ status: 'IN_PROGRESS', nextStep: { text: 'Review the closeout', completesOnce: ['the closeout is accepted'] } });
    ok(await office('post', `/hr/closeouts/${job.closeout}/decision`, { decision: 'ACCEPT' }));
    expect(await status(job.id)).toBe('COMPLETE');
    expect(await finishedBy(job.id)).toEqual([['Q. QA-SUPERVISOR', 'CLOSEOUT_ACCEPTED']]);
  });

  it('completes by itself when the form is the last thing, in the name of the technician who filed it', async () => {
    const job = await workedJob({ closeout: true });
    // The office asks for a form after the closeout was sent.
    await prisma.workOrderRequiredForm.create({ data: { workOrderId: job.id, formId, formName: tag.toUpperCase() } });
    ok(await office('post', `/operations/sales-tickets/${job.ticket}/accept`));
    ok(await office('post', `/hr/closeouts/${job.closeout}/decision`, { decision: 'ACCEPT' }));
    expect(await packet(job.id)).toMatchObject({ status: 'IN_PROGRESS', shownStatus: 'WAITING_REVIEW', nextStep: { by: 'TECHNICIAN', completesOnce: ['the required forms are filed'] } });
    // A draft is not a filed form.
    ok(await call(phone.two, 'put', `/mobile/v1/forms/${formId}/draft`, { workOrderId: job.id, values: {} }));
    expect(await status(job.id)).toBe('IN_PROGRESS');
    ok(await call(phone.two, 'post', `/mobile/v1/forms/${formId}/submissions`, { workOrderId: job.id, values: { note: 'QA' } }));
    expect(await status(job.id)).toBe('COMPLETE');
    expect(await finishedBy(job.id)).toEqual([['Q. QA-TECH-TWO', 'FORM_FILED']]);
  });

  it('a job that needs no form waits for none: it completes with the closeout and the ticket, and billing finds it by its number', async () => {
    const waiting = await makeJob();
    // Nothing to approve before anybody worked on it.
    expect(await packet(waiting.id)).toMatchObject({ canApprove: false, nextStep: { completesOnce: ['the closeout is accepted', 'the sales ticket is approved'] } });
    refused(await office('patch', `/crm/work-orders/${waiting.id}`, { status: 'COMPLETE' }), 'FORMS_NOT_FILED', /Nobody has started/);

    const job = await workedJob({ closeout: true });
    expect(await packet(job.id)).toMatchObject({ canApprove: true });
    ok(await office('post', `/hr/closeouts/${job.closeout}/decision`, { decision: 'ACCEPT' }));
    ok(await office('post', `/operations/sales-tickets/${job.ticket}/accept`));
    expect(await status(job.id)).toBe('COMPLETE');
    expect(await finishedBy(job.id)).toEqual([['Q. QA-SUPERVISOR', 'TICKET_APPROVED']]);
    const { code } = await prisma.workOrder.findUniqueOrThrow({ where: { id: job.id }, select: { code: true } });
    const found = ok(await office('get', `/operations/billing?q=${code}`)).body.data as unknown as { items: Array<{ id: string }> };
    expect(found.items.map((ticket) => ticket.id)).toEqual([job.ticket]);
  });

  it('a held job stays held when the last thing arrives, and completes when it is released', async () => {
    const job = await workedJob();
    ok(await office('post', `/hr/closeouts/${job.closeout}/decision`, { decision: 'ACCEPT' }));
    ok(await office('post', `/crm/work-orders/${job.id}/hold`, { reason: 'QA BILLING QUESTION' }));
    ok(await office('post', `/operations/sales-tickets/${job.ticket}/accept`));
    expect(await status(job.id)).toBe('ON_HOLD');
    expect(await finishedBy(job.id)).toEqual([]);
    expect(ok(await office('post', `/crm/work-orders/${job.id}/release`, {})).body.data).toMatchObject({ status: 'COMPLETE' });
    expect(await finishedBy(job.id)).toEqual([['Q. QA-SUPERVISOR', 'RELEASED']]);
    expect((await actions(job.id)).slice(-3)).toEqual(['HOLD', 'RELEASE', 'COMPLETED_BY_ITSELF']);
  });

  it('completes once only when the closeout and the ticket are decided at the same moment', async () => {
    const job = await workedJob();
    const answers = await Promise.all([
      office('post', `/hr/closeouts/${job.closeout}/decision`, { decision: 'ACCEPT' }),
      office('post', `/operations/sales-tickets/${job.ticket}/accept`),
    ]);
    expect(answers.map((answer) => answer.status)).toEqual([201, 201]);
    expect(await status(job.id)).toBe('COMPLETE');
    expect(await finishedBy(job.id)).toHaveLength(1);
    // Deciding again changes nothing and adds no entry.
    expect((await office('post', `/operations/sales-tickets/${job.ticket}/accept`)).status).toBe(409);
    expect((await office('post', `/hr/closeouts/${job.closeout}/decision`, { decision: 'ACCEPT' })).status).toBe(400);
    expect(await finishedBy(job.id)).toHaveLength(1);
  });

  it('is left to the office when the rule does not cover the job: work done with no closeout', async () => {
    const job = await workedJob({ form: true });
    ok(await office('post', `/operations/sales-tickets/${job.ticket}/accept`));
    expect(await packet(job.id)).toMatchObject({ status: 'IN_PROGRESS', canApprove: true, nextStep: { completesOnce: ['the closeout is accepted'] } });
    ok(await office('patch', `/crm/work-orders/${job.id}`, { status: 'COMPLETE' }));
    expect((await actions(job.id)).slice(-1)).toEqual(['COMPLETE']);
  });

  it('the closeout shows the hours, form, photo and ticket lines of the job as they are now, and keeps them once accepted', async () => {
    type Detail = { flagCount: number; flags: Array<{ code: string }>; recordsKept: boolean; timeRows: Array<{ technician: string; clocked: number }>; forms: unknown[]; photos: Array<{ label: string; locked?: boolean }>; salesLines: Array<{ item: string; hours: number; total: number }>; salesTotal: number };
    const job = await workedJob();
    const { code } = await prisma.workOrder.findUniqueOrThrow({ where: { id: job.id }, select: { code: true } });
    const detail = async () => ok(await office('get', `/hr/closeouts/${job.closeout}`)).body.data as unknown as Detail;
    const queue = async (status: string) => {
      const { items, closeouts } = ok(await office('get', `/operations/review?type=closeout&state=${status}&pageSize=200`)).body.data as unknown as { items: Array<{ id: string; flags: string[] }>; closeouts: { flags: number } };
      return { flagCount: items.find((row) => row.id === job.closeout)?.flags.length, openFlags: closeouts.flags, total: items.reduce((sum, row) => sum + row.flags.length, 0) };
    };
    const stored = () => prisma.closeoutReview.findUniqueOrThrow({ where: { id: job.closeout } });

    // Right after it was sent, with nothing refreshed: nothing is stored on it, and everything shows.
    expect(await stored()).toMatchObject({ timeRows: null, forms: null, salesLines: null, flagCount: 0 });
    await prisma.workOrderRequiredForm.create({ data: { workOrderId: job.id, formId, formName: tag.toUpperCase() } });
    await prisma.workOrderPhoto.create({ data: { workOrderId: job.id, storageKey: `uploads/mobile/jobs/${tag}.png`, kind: 'photo', columnName: 'Site photos' } });
    await prisma.closeoutReview.update({ where: { id: job.closeout }, data: { photos: [{ label: 'Signature', locked: true, url: '/uploads/qa-signature.png' }] } });
    await prisma.timeEntry.updateMany({ where: { workOrderCode: code }, data: { hours: 1 } });
    ok(await call(phone.one, 'put', `/mobile/v1/jobs/${job.one}/sales-ticket`, { lineItems: [{ item: 'QA LABOR', hours: 1, rate: 10 }, { item: 'QA MONITOR', hours: 2, rate: 5 }] }));
    const shown = await detail();
    expect(shown).toMatchObject({
      recordsKept: true,
      timeRows: [{ technician: 'Q. QA-TECH-ONE', clocked: 1 }],
      forms: [{ name: tag, status: 'SUBMITTED' }],
      photos: [{ label: 'Signature', locked: true }, { label: 'Site photos' }],
      salesLines: [{ item: 'QA LABOR', hours: 1, total: 10 }, { item: 'QA MONITOR', hours: 2, total: 10 }],
      salesTotal: 20,
      flags: [{ code: 'HOURS_VARIANCE' }],
    });
    expect(shown.photos[1].locked).toBeUndefined();
    // Reading writes nothing, and the list counts the same flags.
    expect((await stored()).timeRows).toBeNull();
    let list = await queue('waiting');
    expect([list.flagCount, list.openFlags]).toEqual([1, list.total]);

    // An old copy, left by the button that is gone, hides nothing: not here, not on the job, not in the cancel dialog.
    await prisma.closeoutReview.update({ where: { id: job.closeout }, data: { timeRows: [], salesLines: [], flags: [], flagCount: 0 } });
    expect(await detail()).toMatchObject({ timeRows: [{ clocked: 1 }], salesLines: [{ total: 10 }, { total: 10 }], flagCount: 1 });
    const jobHours = async () => ((await office('get', `/crm/work-orders/${job.id}/packet`)).body.data as { timeSummary: { total: number } }).timeSummary.total;
    expect(await jobHours()).toBe(1);
    expect(JSON.stringify((await office('get', `/crm/work-orders/${job.id}/cancel-preview`)).body.data)).toContain('1.0 H');

    // Held and returned ones are still open: a corrected hour shows at once.
    ok(await office('post', `/hr/closeouts/${job.closeout}/decision`, { decision: 'HOLD', note: 'QA ASKING THE CUSTOMER' }));
    await prisma.timeEntry.updateMany({ where: { workOrderCode: code }, data: { hours: 3 } });
    expect(await detail()).toMatchObject({ timeRows: [{ clocked: 3 }], flags: [] });
    list = await queue('held');
    expect(list.flagCount).toBe(0);
    expect(await jobHours()).toBe(3);

    // Accepted: it keeps what the office saw, whatever changes on the job afterwards.
    ok(await office('post', `/hr/closeouts/${job.closeout}/decision`, { decision: 'ACCEPT' }));
    const kept = await detail();
    expect(kept).toMatchObject({ recordsKept: true, timeRows: [{ clocked: 3 }], photos: [{ label: 'Signature' }, { label: 'Site photos' }], salesTotal: 20 });
    expect(await stored()).toMatchObject({ timeRows: [{ clocked: 3 }], flagCount: 0, salesTicketId: job.ticket });
    await prisma.timeEntry.updateMany({ where: { workOrderCode: code }, data: { hours: 5 } });
    await prisma.workOrderPhoto.deleteMany({ where: { workOrderId: job.id } });
    expect(await detail()).toEqual(kept);
    // The job's own page goes by its timesheet.
    expect(await jobHours()).toBe(5);
  });

  it("the client's closeouts show what the client sent, open or accepted, and are never worked out again", async () => {
    const rows = { timeRows: [{ technician: 'QA CLIENT', clocked: 9, billable: null, nonBillable: null }], forms: [], photos: [], salesLines: [], purchaseOrders: [], flags: [{ code: 'QA', message: 'QA FLAG' }], flagCount: 1 };
    const client = await prisma.workOrder.create({
      data: { code: `${tag}-CLIENT-CLOSEOUT`, customerId, status: 'COMPLETE', recordKind: 'work_order', closeoutReviews: { create: { customerId, submittedAt: new Date(), status: 'PENDING', ...rows } } },
      include: { closeoutReviews: true },
    });
    jobIds.push(client.id);
    const { id } = client.closeoutReviews[0];
    for (const status of ['PENDING', 'ACCEPTED'] as const) {
      await prisma.closeoutReview.update({ where: { id }, data: { status } });
      expect((await office('get', `/hr/closeouts/${id}`)).body.data).toMatchObject({ timeRows: rows.timeRows, flags: rows.flags, flagCount: 1 });
    }
  });

  it('the calendar opens on the job, posts one card, and says "completed" on a finished job without counting it', async () => {
    const made = ok(await office('post', '/crm/work-orders', { customerId, status: 'OPEN', serviceDate: today, serviceEndDate: today }));
    const { id, code } = made.body.data as { id: string; code: string };
    jobIds.push(id);
    const day = async () => (await packet(id)) as Packet & { assignHref: string; nextStep: { href: string } };
    const assign = `/operations/dispatch?q=${code}&week=${today}&assign=${id}`;
    expect(await day()).toMatchObject({ assignHref: assign, nextStep: { text: 'Assign a technician', href: assign } });

    // The dialog gets the job and its date by the job's id, whatever is searched.
    const options = async (query: string) => (ok(await office('get', `/operations/dispatch/options?${query}`)).body.data as { workOrders: Array<{ value: string; serviceDate: string | null }> }).workOrders;
    expect(await options(`jobId=${id}&woQ=${encodeURIComponent('NO SUCH JOB')}`)).toEqual([expect.objectContaining({ value: id, serviceDate: today })]);
    expect(await options(`jobId=${randomUUID()}&woQ=${encodeURIComponent('NO SUCH JOB')}`)).toEqual([]);

    const one = (ok(await office('post', '/operations/dispatch/assign', { workOrderId: id, employeeId: tech.one.id, scheduledDate: today })).body.data as { id: string }).id;
    const two = (ok(await office('post', '/operations/dispatch/assign', { workOrderId: id, employeeId: tech.two.id, scheduledDate: today })).body.data as { id: string }).id;
    expect((await day()).nextStep).toMatchObject({ href: `/operations/dispatch?q=${code}&week=${today}` });
    // One card only: the other one still waits.
    ok(await office('post', '/operations/dispatch/post-to-mobile', { ids: [one], date: today }));
    const statusOf = async (assignment: string) => (await prisma.dispatchAssignment.findUniqueOrThrow({ where: { id: assignment } })).status;
    expect([await statusOf(one), await statusOf(two)]).toEqual(['POSTED', 'TO_DISPATCH']);
    const history = ok(await office('get', `/history/WORK_ORDER/${id}`)).body.data as { items: Array<{ action: string; userName: string; new: object | null }> };
    expect(history.items.reverse().map((event) => [event.action, event.userName, event.new])).toEqual([
      ['CREATED', 'Q. QA-SUPERVISOR', null],
      ['POSTED', 'Q. QA-SUPERVISOR', { technician: 'Q. QA-TECH-ONE', day: today }],
    ]);

    ok(await call(phone.one, 'post', `/mobile/v1/jobs/${one}/accept`));
    const range = `from=${today}&to=${today}&customerId=${customerId}`;
    const figures = async () => {
      const { choices } = ok(await office('get', `/operations/dispatch/schedule?${range}`)).body.data as { choices: { state: Array<{ value: string; n: number }> } };
      const count = (state: string) => choices.state.find((choice) => choice.value === state)?.n ?? 0;
      return { accepted: count('ACCEPTED'), toDispatch: count('TO_DISPATCH') };
    };
    const card = async () => {
      const { rows } = ok(await office('get', `/operations/dispatch/schedule?${range}`)).body.data as { rows: Array<{ cells: Array<{ cards: Array<{ id: string; status: string; shownStatus: string }> }> }> };
      return rows.flatMap((row) => row.cells.flatMap((cell) => cell.cards)).find((row) => row.id === one);
    };
    expect([await figures(), await card()]).toMatchObject([{ accepted: 1, toDispatch: 1 }, { shownStatus: 'ACCEPTED' }]);
    for (const [status, shownStatus] of [['COMPLETE', 'COMPLETED'], ['ARCHIVED', 'CANCELLED']] as const) {
      await prisma.workOrder.update({ where: { id }, data: { status } });
      expect([await figures(), await card()]).toMatchObject([{ accepted: 0, toDispatch: 0 }, { status: 'ACCEPTED', shownStatus }]);
    }
    expect(await statusOf(one)).toBe('ACCEPTED');
  });

  it("a second technician's closeout is added to the first one's, not put in its place", async () => {
    const job = await workedJob();
    // The phone asks each technician for their own ticket before a closeout.
    ok(await call(phone.two, 'post', `/mobile/v1/jobs/${job.two}/sales-ticket`, { lineItems: [{ item: 'QA LABOR', hours: 1, rate: 10 }] }));
    const second = ok(await call(phone.two, 'post', `/mobile/v1/jobs/${job.two}/closeout`, { notes: 'QA SECOND NOTE' }));
    expect(second.body.data).toEqual({ id: job.closeout, status: 'SUBMITTED' });
    const row = await prisma.closeoutReview.findUniqueOrThrow({ where: { id: job.closeout } });
    expect(row).toMatchObject({ status: 'PENDING', submittedById: tech.one.id, salesTicketId: job.ticket, submissionNote: 'QA FIRST NOTE\n\nQA-Tech-Two: QA SECOND NOTE' });
    expect((await actions(job.id)).slice(-2)).toEqual(['CLOSEOUT_SENT', 'CLOSEOUT_ADDED']);
    // After a return anyone on the job may send the corrected one; the first round is still in the history.
    ok(await office('post', `/hr/closeouts/${job.closeout}/decision`, { decision: 'RETURN', note: 'QA WRONG DAY' }));
    ok(await call(phone.two, 'post', `/mobile/v1/jobs/${job.two}/closeout`, { notes: 'QA CORRECTED' }));
    expect(await prisma.closeoutReview.findUniqueOrThrow({ where: { id: job.closeout } })).toMatchObject({ status: 'PENDING', submittedById: tech.two.id, submissionNote: 'QA CORRECTED', decisionNote: null });
    const rounds = ((await office('get', `/hr/closeouts/${job.closeout}`)).body.data as { rounds: Array<{ action: string; round: number; note: string | null }> }).rounds;
    expect(rounds.map((step) => [step.action, step.round, step.note])).toEqual([
      ['CLOSEOUT_SENT', 1, 'QA FIRST NOTE'],
      ['CLOSEOUT_ADDED', 1, 'QA SECOND NOTE'],
      ['CLOSEOUT_RETURNED', 1, 'QA WRONG DAY'],
      ['CLOSEOUT_SENT', 2, 'QA CORRECTED'],
    ]);
  });

  it('nobody is put on, moved to or sent a job that is held, cancelled, finished or the client\'s', async () => {
    const job = await makeJob(false);
    const other = (await prisma.employee.create({ data: { code: `${tag}-EXTRA`, firstName: 'QA', lastName: 'Extra', roleTitle: 'QA-Technician' } })).id;
    try {
      const assign = (workOrderId: string) => office('post', '/operations/dispatch/assign', { workOrderId, employeeId: other, scheduledDate: today });
      const card = async () => (await office('get', `/operations/dispatch/${job.one}`)).body.data as { dispatchBlocked: string | null };
      expect((await card()).dispatchBlocked).toBeNull();

      ok(await office('post', `/crm/work-orders/${job.id}/hold`, { reason: 'QA' }));
      const held = /is on hold, so it can't be (given to a technician|posted to a phone)\. The office has to release it first\./;
      refused(await assign(job.id), 'JOB_NOT_OPEN', held);
      refused(await office('post', '/operations/dispatch/post-to-mobile', { ids: [job.one, job.two], date: today }), 'JOB_NOT_OPEN', held);
      refused(await office('post', `/operations/dispatch/${job.one}/reassign`, { employeeId: other }), 'JOB_NOT_OPEN', held);
      refused(await office('post', `/operations/dispatch/${job.one}/reschedule`, { scheduledDate: today, force: true }), 'JOB_NOT_OPEN', held);
      refused(await office('post', `/operations/dispatch/${job.one}/override`, { reason: 'QA' }), 'JOB_NOT_OPEN', held);
      expect((await card()).dispatchBlocked).toMatch(held);
      // Posting the whole day leaves the held job out; taking someone off it still works.
      const preview = (await office('get', `/operations/dispatch/post-to-mobile/preview?date=${today}`)).body.data as { assignmentIds: string[] };
      expect(preview.assignmentIds).not.toEqual(expect.arrayContaining([job.one]));
      const options = (await office('get', '/operations/dispatch/options')).body.data as { workOrders: Array<{ id: string }> };
      expect(options.workOrders.some((row) => row.id === job.id)).toBe(false);
      ok(await office('post', `/operations/dispatch/${job.two}/leave-unassigned`));
      expect((await prisma.dispatchAssignment.findMany({ where: { workOrderId: job.id, status: 'POSTED' } })).length).toBe(0);

      // Released: it can be posted again. Cancelled or the client's: not.
      ok(await office('post', `/crm/work-orders/${job.id}/release`, {}));
      ok(await office('post', '/operations/dispatch/post-to-mobile', { ids: [job.one], date: today }));
      ok(await office('post', `/crm/work-orders/${job.id}/cancel`, { reason: 'QA', notifyTechnicians: false }));
      refused(await office('post', `/operations/dispatch/${job.one}/reassign`, { employeeId: other }), 'JOB_NOT_OPEN', /is cancelled, so it can't be given to a technician/);
      const client = await prisma.workOrder.create({ data: { code: `${tag}-CLIENT-DISPATCH`, customerId, status: 'OPEN', recordKind: 'work_order' } });
      jobIds.push(client.id);
      refused(await assign(client.id), 'JOB_NOT_OPEN', /Client history/);
    } finally {
      await prisma.employee.delete({ where: { id: other } });
    }
  });

  it('every list that names the job gives the same status as its own page', async () => {
    const job = await makeJob();
    ok(await call(phone.one, 'post', `/mobile/v1/jobs/${job.one}/accept`));
    expect((await packet(job.id)).shownStatus).toBe('SCHEDULED');
    const mine = (await office('get', `/hr/employees/${tech.one.id}/jobs?pageSize=100`)).body.data as { items: Array<{ id: string; status: string; shownStatus: string }> };
    expect(mine.items.find((row) => row.id === job.id)).toMatchObject({ status: 'OPEN', shownStatus: 'SCHEDULED' });
    const rows = (await office('get', `/crm/work-orders?customerId=${customerId}&pageSize=100`)).body.data as { items: Array<{ id: string; shownStatus: string }> };
    expect(rows.items.find((row) => row.id === job.id)).toMatchObject({ shownStatus: 'SCHEDULED' });
  });

  it('a cancelled job can be accepted, started, held or released by nobody', async () => {
    const job = await makeJob();
    expect(ok(await office('post', `/crm/work-orders/${job.id}/cancel`, { reason: 'QA DUPLICATE', notifyTechnicians: false })).body.data).toMatchObject({ ok: true, cancelled: true });
    refused(await call(phone.one, 'post', `/mobile/v1/jobs/${job.one}/accept`), 'INVALID_MOVE', /is cancelled, so it can't be accepted/);
    expect((await office('post', `/crm/work-orders/${job.id}/hold`, { reason: 'QA' })).status).toBe(409);
    refused(await office('post', `/crm/work-orders/${job.id}/release`, {}), 'INVALID_MOVE', /is cancelled/);
    expect((await office('patch', `/crm/work-orders/${job.id}`, { status: 'OPEN' })).status).toBe(409);
    expect(await actions(job.id)).toEqual(['CREATED', 'POSTED', 'CANCEL']);
  });

  it('two people holding the same job at once: one wins, the other is told, and there is one entry', async () => {
    const job = await makeJob();
    const answers = await Promise.all(['QA FIRST', 'QA SECOND'].map((reason) => office('post', `/crm/work-orders/${job.id}/hold`, { reason, expectedStatus: 'OPEN' })));
    expect(answers.map((answer) => answer.status).sort()).toEqual([201, 409]);
    expect(await actions(job.id)).toEqual(['CREATED', 'POSTED', 'HOLD']);
  });

  it('keeps the hours of a technician who was offline when the job was put on hold; the job stays on hold', async () => {
    const job = await makeJob(false);
    ok(await office('post', `/crm/work-orders/${job.id}/hold`, { reason: 'QA OFFLINE' }));
    const event = (type: string, minutesAgo: number) => {
      const capturedAt = new Date(Date.now() - minutesAgo * 60_000).toISOString();
      return { clientRequestId: randomUUID(), type, payload: { ...(type === 'CLOCK_IN' ? { workOrderId: job.id } : {}), capturedAt } };
    };
    // One minute from now, so after the hold: a live clock-in at that time is refused.
    const events = [event('CLOCK_IN', -1), event('CLOCK_OUT', -61)];
    const sent = ok(await call(phone.one, 'post', '/mobile/v1/clock/sync', { events }));
    expect((sent.body.data as { results: unknown }).results).toMatchObject([{ ok: true }, { ok: true }]);
    const { code } = await prisma.workOrder.findUniqueOrThrow({ where: { id: job.id }, select: { code: true } });
    expect(await prisma.timeEntry.findMany({ where: { workOrderCode: code }, select: { hours: true } }).then((rows) => rows.map((row) => Number(row.hours)))).toEqual([1]);
    expect(await packet(job.id)).toMatchObject({ status: 'ON_HOLD' });
    expect(await actions(job.id)).toEqual(['CREATED', 'HOLD']);
  });

  it('a hold needs a reason, and a technician cannot hold', async () => {
    const job = await makeJob();
    expect((await office('post', `/crm/work-orders/${job.id}/hold`, { reason: '  ' })).status).toBe(400);
    expect((await office('post', `/crm/work-orders/${job.id}/hold`, { reason: 'QA', expectedStatus: 'NONSENSE' })).status).toBe(400);
    expect((await call(phone.one, 'post', `/crm/work-orders/${job.id}/hold`, { reason: 'QA' })).status).toBe(403);
    expect(await actions(job.id)).toEqual(['CREATED', 'POSTED']);
  });

  it('a client record is never moved, whatever its status', async () => {
    // An invented row marked the way the loader marks the client's jobs.
    const code = `${tag}-CLIENT`;
    const client = await prisma.workOrder.create({
      data: { code, customerId, status: 'OPEN', recordKind: 'work_order', dispatchAssignments: { create: { employeeId: tech.one.id, scheduledDate: new Date(`${today}T00:00:00.000Z`), status: 'POSTED' } } },
      include: { dispatchAssignments: true },
    });
    jobIds.push(client.id);
    const assignment = client.dispatchAssignments[0].id;
    refused(await office('post', `/crm/work-orders/${client.id}/hold`, { reason: 'QA' }), 'CLIENT_RECORD', /Client history/);
    refused(await office('post', `/crm/work-orders/${client.id}/release`, {}), 'CLIENT_RECORD');
    refused(await office('post', `/crm/work-orders/${client.id}/cancel`, { reason: 'QA' }), 'CLIENT_RECORD');
    refused(await office('patch', `/crm/work-orders/${client.id}`, { status: 'COMPLETE' }), 'CLIENT_RECORD');
    refused(await call(phone.one, 'post', `/mobile/v1/jobs/${assignment}/accept`), 'CLIENT_RECORD');
    refused(await call(phone.one, 'post', `/mobile/v1/jobs/${assignment}/closeout`, {}), 'CLIENT_RECORD');
    refused(await call(phone.one, 'post', `/mobile/v1/jobs/${assignment}/sales-ticket`, { lineItems: [{ item: 'QA', hours: 1, rate: 1 }] }), 'CLIENT_RECORD');
    expect(await prisma.workOrder.findUniqueOrThrow({ where: { id: client.id }, select: { status: true, notes: true, archivedAt: true } })).toEqual({ status: 'OPEN', notes: null, archivedAt: null });
    expect(await actions(client.id)).toEqual([]);
    expect((await packet(client.id)).nextStep).toBeNull();
  });

  it("the client's own open time entry is not the phone's to close", async () => {
    const entry = await prisma.timeEntry.create({
      data: { employeeId: tech.two.id, workDate: new Date(`${today}T00:00:00.000Z`), cycleLabel: '', category: 'REGULAR', clockIn: '07:00', source: 'IMPORTED', workOrderCode: `${tag}-CLIENT`, status: 'APPROVED' },
    });
    try {
      expect((await call(phone.two, 'get', '/mobile/v1/clock/status')).body.data).toMatchObject({ status: 'CLOCKED_OUT' });
      refused(await call(phone.two, 'post', '/mobile/v1/clock/out', {}), 'NOT_CLOCKED_IN');
      expect((await prisma.timeEntry.findUniqueOrThrow({ where: { id: entry.id } })).clockOut).toBeNull();
    } finally {
      await prisma.timeEntry.delete({ where: { id: entry.id } });
    }
  });
});
