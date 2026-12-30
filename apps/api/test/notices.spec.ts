import { randomUUID } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Prisma } from '@prisma/client';
import request from 'supertest';
import { yardTodayYmd } from '../src/common/utils/yard-time.util';
import { JobFlowService } from '../src/crm/work-orders/job-flow.service';
import * as notices from '../src/mobile/notices';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase, forgetOverrides } from './test-app';
import { qaEmail, signInAs } from './test-users';

type Answer = { status: number; body: { error?: { code?: string; message?: string }; data?: Record<string, unknown> } };
type Item = { id: string; type: string; title: string; body: string; actionLabel: string | null; reference: { type: string; id: string; assignmentId?: string } | null; requiresAction: boolean; resolved: boolean; read: boolean; createdAt: string };

/** What a technician is told, for every decision of the office, through the office's and the phone's own routes. Every person is invented. */
describeWithDatabase('technicians are told', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let office: string;
  let admin: string;
  let phone: { one: string; two: string };
  let one: { id: string; userId: string };
  let two: { id: string; userId: string };
  /** The supervisor, who for this file also has an employee record and so a notification list. */
  let boss: { id: string; userId: string };
  let customerId: string;
  let formId: string;
  const tag = `QA-NOTICE-${randomUUID()}`;
  const today = yardTodayYmd();
  const dayAfter = (days: number) => new Date(Date.parse(`${today}T00:00:00.000Z`) + days * 86_400_000).toISOString().slice(0, 10);
  const label = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
  const jobIds: string[] = [];
  let made = 0;

  const call = async (token: string, method: 'get' | 'post' | 'patch' | 'put', path: string, body?: object): Promise<Answer> => {
    const sent = request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${token}`);
    const answer = await (body ? sent.send(body) : sent);
    return { status: answer.status, body: answer.body as Answer['body'] };
  };
  const ok = (answer: Answer) => {
    if (answer.status >= 300) throw new Error(`Refused with ${answer.status} ${answer.body.error?.code ?? ''}: ${String(answer.body.error?.message)}`);
    return answer;
  };
  const post = async (path: string, body: object = {}, token = office) => ok(await call(token, 'post', path, body));
  const list = async (token: string, tab = 'ALL') => ((ok(await call(token, 'get', `/mobile/v1/notifications?tab=${tab}&pageSize=100`)).body.data as { items: Item[] }).items);

  /** Runs `act` and gives what is new in each person's list, as [title, body]. */
  const told = async (act: () => Promise<unknown>) => {
    const read = async () => ({ one: await list(phone.one), two: await list(phone.two), boss: await prisma.mobileNotification.count({ where: { userId: boss.userId } }) });
    const before = await read();
    await act();
    const after = await read();
    const fresh = (who: 'one' | 'two') => after[who].filter((item) => !before[who].some((old) => old.id === item.id));
    // Never the person who decided.
    expect(after.boss).toBe(before.boss);
    return { one: fresh('one'), two: fresh('two') };
  };
  const nothing = { one: [], two: [] };
  /** One notice for the first technician and none for the second. */
  const only = (seen: { one: Item[]; two: Item[] }, type: string, body: string, more: Partial<Item> = {}) => {
    expect(seen.two).toEqual([]);
    expect(seen.one).toEqual([expect.objectContaining({ type, body, title: expect.stringMatching(/\w/) as unknown, read: false, resolved: false, ...more })]);
    expect(Object.keys(seen.one[0]).sort()).toEqual(['actionLabel', 'body', 'createdAt', 'id', 'read', 'reference', 'requiresAction', 'resolved', 'title', 'type']);
    return seen.one[0];
  };
  const isOpen = async (id: string, token = phone.one) => (await list(token, 'ACTION_REQUIRED')).some((item) => item.id === id);

  const makeJob = async (more: Partial<Prisma.WorkOrderUncheckedCreateInput> = {}) => {
    const job = await prisma.workOrder.create({ data: { code: `${tag}-${(made += 1)}`, customerId, status: 'OPEN', serviceDate: new Date(`${today}T00:00:00.000Z`), ...more } });
    jobIds.push(job.id);
    return job;
  };
  const assign = async (workOrderId: string, employeeId: string, status: 'TO_DISPATCH' | 'POSTED' | 'ACCEPTED' = 'POSTED') =>
    (await prisma.dispatchAssignment.create({ data: { workOrderId, employeeId, status, scheduledDate: new Date(`${today}T00:00:00.000Z`) } })).id;
  const makeTicket = async (workOrderId: string, employeeId = one.id, more: Partial<Prisma.SalesTicketUncheckedCreateInput> = {}) =>
    prisma.salesTicket.create({ data: { code: `${tag}-ST-${(made += 1)}`, workOrderId, customerId, employeeId, serviceItem: 'QA LABOR', submittedRate: 10, submittedHours: 2, submittedValue: 20, ...more } });

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    office = await signInAs(app, 'SUPERVISOR');
    admin = await signInAs(app, 'ADMIN');
    phone = { one: await signInAs(app, 'TECHNICIAN'), two: await signInAs(app, 'TECHNICIAN_2') };
    const employee = async (code: string) => (await prisma.employee.findUniqueOrThrow({ where: { code }, select: { id: true, userId: true } })) as { id: string; userId: string };
    one = await employee('QA-TECH-ONE');
    two = await employee('QA-TECH-TWO');
    const userId = (await prisma.user.findUniqueOrThrow({ where: { email: qaEmail('SUPERVISOR') } })).id;
    boss = { id: (await prisma.employee.create({ data: { code: tag, firstName: 'QA', lastName: 'Boss', roleTitle: 'QA-Supervisor', userId } })).id, userId };
    customerId = (await prisma.customer.create({ data: { code: tag, name: tag } })).id;
    formId = (await prisma.safetyForm.create({ data: { code: tag, title: tag, status: 'ACTIVE', definition: [] } })).id;
    await prisma.mobileNotification.deleteMany({ where: { userId: { in: [one.userId, two.userId, userId] } } });
  });

  // Each test puts the same people on a new job today; another job that day would stop it (dispatch-checks.spec).
  beforeEach(() => prisma.dispatchAssignment.deleteMany({ where: { workOrder: { customerId } } }));

  // Only what this file made. The customer takes its jobs, assignments, tickets and closeouts with it.
  afterAll(async () => {
    if (prisma && boss) {
      const people = [one, two, boss];
      const workOrderId = { in: jobIds };
      await prisma.mobileNotification.deleteMany({ where: { userId: { in: people.map((person) => person.userId) } } });
      await prisma.mobileProfile.deleteMany({ where: { userId: boss.userId } });
      await prisma.mobileProfile.updateMany({ where: { userId: one.userId }, data: { notificationsEnabled: true } });
      await forgetOverrides(prisma, jobIds);
      await prisma.recordEvent.deleteMany({ where: { recordType: 'WORK_ORDER', recordId: workOrderId } });
      await prisma.hrGpsFlag.deleteMany({ where: { workOrder: { startsWith: tag } } });
      await prisma.timeEditRequest.deleteMany({ where: { dateLabel: tag } });
      await prisma.timeOffRequest.deleteMany({ where: { reason: tag } });
      await prisma.additionalFormRequest.deleteMany({ where: { workOrderId } });
      await prisma.formCorrectionRequest.deleteMany({ where: { formTitle: { startsWith: tag } } });
      await prisma.safetyFormSubmission.deleteMany({ where: { formId } });
      await prisma.safetyForm.delete({ where: { id: formId } });
      await prisma.salesTicket.deleteMany({ where: { customerId } });
      await prisma.customer.delete({ where: { id: customerId } });
      await prisma.employee.delete({ where: { id: boss.id } });
    }
    await app?.close();
  });
  afterEach(() => jest.restoreAllMocks());

  describe('sales tickets', () => {
    it('approved: once, and a second approval is refused', async () => {
      const job = await makeJob();
      const assignmentId = await assign(job.id, one.id, 'ACCEPTED');
      const ticket = await makeTicket(job.id);
      const approve = () => call(office, 'post', `/operations/sales-tickets/${ticket.id}/accept`);
      const seen = await told(async () => ok(await approve()));
      only(seen, 'SALES_TICKET_APPROVED', `${ticket.code} was approved.`, { requiresAction: false, reference: { type: 'SALES_TICKET', id: ticket.id, workOrderId: job.id, assignmentId } as never });
      expect(await told(async () => expect((await approve()).status).toBe(409))).toEqual(nothing);
    });

    it('returned: asks for the correction, closes when it is sent, and a second return is a new notice', async () => {
      const job = await makeJob();
      const assignmentId = await assign(job.id, one.id, 'ACCEPTED');
      const ticket = await makeTicket(job.id);
      const back = (note?: string) => call(office, 'post', `/operations/sales-tickets/${ticket.id}/return-for-correction`, { note, corrections: [{ field: 'Hours', issue: 'QA too many', expected: '1' }] });
      const first = only(await told(async () => ok(await back('QA CHECK THE HOURS'))), 'SALES_TICKET_NEEDS_CORRECTION', `${ticket.code}: QA CHECK THE HOURS`, { actionLabel: 'Correct', requiresAction: true });
      expect(first.reference).toMatchObject({ assignmentId });
      expect(await told(async () => expect((await back('QA AGAIN')).status).toBe(409))).toEqual(nothing);
      expect(await isOpen(first.id)).toBe(true);
      ok(await call(phone.one, 'put', `/mobile/v1/jobs/${assignmentId}/sales-ticket`, { lineItems: [{ item: 'QA LABOR', hours: 1, rate: 10 }] }));
      expect(await isOpen(first.id)).toBe(false);
      only(await told(async () => ok(await back())), 'SALES_TICKET_NEEDS_CORRECTION', `${ticket.code}: HOURS: QA too many`);
    });

    it('rate changed: once for each new rate, without the amounts', async () => {
      const ticket = await makeTicket((await makeJob()).id);
      const rate = (adjustedRate: number) => call(office, 'post', `/operations/sales-tickets/${ticket.id}/adjust-rate`, { adjustedRate, reason: 'QA PRICE LIST' });
      only(await told(async () => ok(await rate(12))), 'SALES_TICKET_RATE_ADJUSTED', `The office changed the hourly rate on ${ticket.code}.`);
      expect(await told(async () => ok(await rate(12)))).toEqual(nothing);
      only(await told(async () => ok(await rate(14))), 'SALES_TICKET_RATE_ADJUSTED', `The office changed the hourly rate on ${ticket.code}.`);
    });
  });

  it('closeout held, returned, sent again and accepted', async () => {
    const job = await makeJob({ status: 'IN_PROGRESS' });
    const assignmentId = await assign(job.id, one.id, 'ACCEPTED');
    await assign(job.id, two.id, 'ACCEPTED');
    const closeout = await prisma.closeoutReview.create({ data: { workOrderId: job.id, customerId, submittedById: one.id } });
    const decide = (decision: string, note?: string) => call(office, 'post', `/hr/closeouts/${closeout.id}/decision`, { decision, note });
    only(await told(async () => ok(await decide('HOLD', 'QA ASKING THE CUSTOMER'))), 'CLOSEOUT_HELD', `The office is holding your closeout for ${job.code}: QA ASKING THE CUSTOMER`);
    expect(await told(async () => ok(await decide('HOLD', 'QA ASKING THE CUSTOMER')))).toEqual(nothing);
    const back = only(await told(async () => ok(await decide('RETURN', 'QA ADD THE PHOTOS'))), 'CLOSEOUT_NEEDS_REVIEW', `Your closeout for ${job.code} came back: QA ADD THE PHOTOS`, { actionLabel: 'Review' });
    expect(back.reference).toEqual({ type: 'CLOSEOUT', id: job.id, workOrderId: job.id, assignmentId });
    expect(await told(async () => expect((await decide('RETURN', 'QA')).status).toBe(400))).toEqual(nothing);
    ok(await call(phone.one, 'post', `/mobile/v1/jobs/${assignmentId}/sales-ticket`, { lineItems: [{ item: 'QA LABOR', hours: 1, rate: 10 }] }));
    ok(await call(phone.one, 'post', `/mobile/v1/jobs/${assignmentId}/closeout`, { notes: 'QA FIXED' }));
    expect(await isOpen(back.id)).toBe(false);
    only(await told(async () => ok(await decide('ACCEPT'))), 'CLOSEOUT_ACCEPTED', `Your closeout for ${job.code} was accepted.`);
    expect(await told(async () => expect((await decide('ACCEPT')).status).toBe(400))).toEqual(nothing);
  });

  it('a correction asked on a form, sent back once more, then not accepted', async () => {
    const form = await prisma.safetyFormSubmission.create({ data: { code: `${tag}-FORM`, submissionNumber: `${tag}-FORM`, formId, formName: 'QA JSA', status: 'SUBMITTED', submittedById: one.id, submittedByName: 'QA-Tech-One', submittedAt: new Date(), values: {} } });
    const raise = () => call(office, 'post', '/operations/form-corrections', { submissionId: form.id, issue: 'QA HAZARD MISSING', instructions: 'QA NAME IT' });
    const first = only(await told(async () => ok(await raise())), 'FORM_CORRECTION_REQUESTED', 'QA JSA: QA HAZARD MISSING', { actionLabel: 'Correct' });
    const id = first.reference!.id;
    expect(await told(async () => expect((await raise()).status).toBe(409))).toEqual(nothing);
    ok(await call(phone.one, 'post', `/mobile/v1/forms/corrections/${id}/resubmit`, { values: { hazard: 'GAS' } }));
    expect(await isOpen(first.id)).toBe(false);
    const more = () => call(office, 'post', `/operations/form-corrections/${id}/more-info`, { instructions: 'QA WHICH GAS' });
    const second = only(await told(async () => ok(await more())), 'FORM_CORRECTION_REQUESTED', 'QA JSA: QA WHICH GAS');
    expect(await told(async () => expect((await more()).status).toBe(409))).toEqual(nothing);
    ok(await call(phone.one, 'post', `/mobile/v1/forms/corrections/${id}/resubmit`, { values: { hazard: 'H2S' } }));
    expect(await isOpen(second.id)).toBe(false);
    only(await told(() => post(`/operations/form-corrections/${id}/deny`, { reason: 'QA STILL UNSIGNED' })), 'FORM_CORRECTION_REJECTED', 'QA JSA: QA STILL UNSIGNED', { requiresAction: false });
  });

  it('an extra form asked for: more info, then added; another one denied', async () => {
    const job = await makeJob();
    const ask = () => prisma.additionalFormRequest.create({ data: { code: `${tag}-AFR-${(made += 1)}`, workOrderId: job.id, customerName: tag, locationLabel: '—', technicianName: 'QA-Tech-One', formRequested: 'QA PERMIT', reasonShort: 'QA', reason: 'QA', rule: 'QA', history: [] } });
    const row = await ask();
    const path = `/operations/additional-form-requests/${row.id}`;
    const question = only(await told(() => post(`${path}/more-info`, { message: 'QA WHICH VESSEL' })), 'ADDITIONAL_FORM_NEEDS_INFO', 'QA PERMIT: QA WHICH VESSEL', { actionLabel: 'Reply' });
    ok(await call(phone.one, 'post', `/mobile/v1/additional-form-requests/${row.id}/respond`, { message: 'QA THE WEST ONE' }));
    expect(await isOpen(question.id)).toBe(false);
    only(await told(() => post(`${path}/more-info`, { message: 'QA WHICH VESSEL' })), 'ADDITIONAL_FORM_NEEDS_INFO', 'QA PERMIT: QA WHICH VESSEL');
    only(await told(() => post(`${path}/approve`)), 'ADDITIONAL_FORM_APPROVED', 'QA PERMIT was added to your job.');
    expect((await list(phone.one, 'ACTION_REQUIRED')).filter((item) => item.reference?.id === row.id)).toEqual([]);
    const other = await ask();
    only(await told(() => post(`/operations/additional-form-requests/${other.id}/deny`, { reason: 'QA NOT NEEDED' })), 'ADDITIONAL_FORM_DENIED', 'QA PERMIT was not added: QA NOT NEEDED');
  });

  it('a GPS flag: a question, asked once however often it is sent, then the decision', async () => {
    const job = await makeJob();
    const flag = () => prisma.hrGpsFlag.create({ data: { employeeId: one.id, type: 'OUTSIDE_GEOFENCE', eventAt: new Date(), distanceMi: 1, workOrder: job.code } });
    const { id } = await flag();
    const decide = (decision: string, more: object = {}, flagId = id) => call(office, 'post', `/hr/gps-flags/${flagId}/decision`, { decision, ...more });
    const question = () => decide('MORE_INFO', { notes: 'QA WHERE WERE YOU' });
    const asked = only(await told(async () => ok(await question())), 'GPS_FLAG_NEEDS_EXPLANATION', `Your clock-in on ${job.code}: QA WHERE WERE YOU`, { actionLabel: 'Explain', reference: { type: 'GPS_FLAG', id } });
    expect(await told(async () => ok(await question()))).toEqual(nothing);
    ok(await call(phone.one, 'post', '/mobile/v1/clock/gps-explanation', { gpsFlagId: id, text: 'QA AT THE GATE' }));
    expect(await isOpen(asked.id)).toBe(false);
    only(await told(async () => ok(await decide('ACCEPTED'))), 'GPS_FLAG_ACCEPTED', `Your clock-in on ${job.code} was accepted.`);
    expect(await told(async () => expect((await decide('ACCEPTED')).status).toBe(400))).toEqual(nothing);
    const other = await flag();
    only(await told(async () => ok(await decide('REJECTED', { rejectReason: 'INSUFFICIENT_EXPLANATION' }, other.id))), 'GPS_FLAG_REJECTED', `Your clock-in on ${job.code} was not accepted: the explanation was not enough.`);
  });

  it('time off approved and denied, without naming the kind; an old form of the client tells nobody', async () => {
    const ask = (adminNote?: string) =>
      prisma.timeOffRequest.create({ data: { employeeId: one.id, type: 'SICK', startDate: new Date('2031-03-03T00:00:00Z'), endDate: new Date('2031-03-05T00:00:00Z'), startLabel: '2031-03-03', endLabel: '2031-03-05', requestedLabel: today, reason: tag, adminNote } });
    const first = await ask();
    const approve = (id: string) => call(office, 'post', `/hr/time-off/${id}/approve`, {});
    only(await told(async () => ok(await approve(first.id))), 'TIME_OFF_APPROVED', 'Your time off for Mar 3 to Mar 5 was approved.', { reference: { type: 'TIME_OFF', id: first.id } });
    expect(await told(async () => expect((await approve(first.id)).status).toBe(400))).toEqual(nothing);
    const second = await ask();
    only(await told(() => post(`/hr/time-off/${second.id}/deny`, { reason: 'QA NO COVER' })), 'TIME_OFF_DENIED', 'Your time off for Mar 3 to Mar 5 was denied: QA NO COVER');
    const old = await ask('HANDOFF');
    expect(await told(async () => expect((await approve(old.id)).status).toBe(400))).toEqual(nothing);
  });

  it('a time edit: a question, then approved, rejected or overridden', async () => {
    const ask = (more: Partial<Prisma.TimeEditRequestUncheckedCreateInput> = {}) =>
      prisma.timeEditRequest.create({ data: { employeeId: one.id, workDate: new Date(`${today}T00:00:00.000Z`), dateLabel: tag, cycleLabel: 'QA', type: 'CLOCK_OUT_CHANGE', deltaLabel: '+1h', ...more } });
    const row = await ask();
    const clarify = (message: string) => call(office, 'post', `/hr/time-edit-requests/${row.id}/clarify`, { message });
    const first = only(await told(async () => ok(await clarify('QA WHAT TIME'))), 'TIME_CORRECTION_NEEDS_INFO', `Your time edit for ${tag} needs a reply: QA WHAT TIME`, { actionLabel: 'Reply' });
    expect(await told(async () => ok(await clarify('QA WHAT TIME')))).toEqual(nothing);
    ok(await call(phone.one, 'post', `/mobile/v1/time-edit-requests/${row.id}/respond`, { message: 'QA SEVEN' }));
    expect(await isOpen(first.id)).toBe(false);
    const again = only(await told(async () => ok(await clarify('QA WHAT TIME'))), 'TIME_CORRECTION_NEEDS_INFO', `Your time edit for ${tag} needs a reply: QA WHAT TIME`);
    only(await told(() => post(`/hr/time-edit-requests/${row.id}/approve`)), 'TIME_CORRECTION_APPROVED', `Your time edit for ${tag} was approved.`);
    expect(await isOpen(again.id)).toBe(false);
    expect(await told(async () => expect((await call(office, 'post', `/hr/time-edit-requests/${row.id}/approve`, {})).status).toBe(400))).toEqual(nothing);
    const second = await ask();
    only(await told(() => post(`/hr/time-edit-requests/${second.id}/reject`, { reason: 'QA NOT ON SITE' })), 'TIME_CORRECTION_REJECTED', `Your time edit for ${tag} was rejected: QA NOT ON SITE`);
    const locked = await ask({ lockedCycle: true });
    only(await told(() => post(`/hr/time-edit-requests/${locked.id}/admin-override`, {}, admin)), 'TIME_CORRECTION_APPROVED', `Your time edit for ${tag} was approved.`);
    // The off-cycle run answers every waiting request there is, so only when they are all ours.
    await ask({ lockedCycle: true });
    const waiting = await prisma.timeEditRequest.count({ where: { OR: [{ lockedCycle: true }, { offCycleRunLabel: { not: null } }], status: { in: ['PENDING', 'NEEDS_CLARIFICATION'] } } });
    if (waiting === 1) only(await told(() => post('/hr/payroll-review/off-cycle/process', {}, admin)), 'TIME_CORRECTION_APPROVED', `Your time edit for ${tag} was approved.`);
  });

  describe('jobs', () => {
    it('posted, held, released and cancelled: everyone on the job, once each, and nobody whose job was not posted', async () => {
      const job = await makeJob();
      const mine = await assign(job.id, one.id, 'TO_DISPATCH');
      await assign(job.id, two.id, 'TO_DISPATCH');
      await assign(job.id, boss.id, 'POSTED');
      const send = () => call(office, 'post', '/operations/dispatch/post-to-mobile', { ids: [mine], date: today });
      const posted = only(await told(async () => ok(await send())), 'NEW_JOB_ASSIGNED', `${job.code} needs your response.`, { actionLabel: 'Respond', reference: { type: 'JOB', id: mine } });
      expect(await told(async () => expect((await send()).status).toBe(409))).toEqual(nothing);

      const hold = () => call(office, 'post', `/crm/work-orders/${job.id}/hold`, { reason: 'QA WEATHER' });
      only(await told(async () => ok(await hold())), 'JOB_ON_HOLD', `${job.code} is on hold: QA WEATHER`, { requiresAction: false });
      expect(await told(async () => expect((await hold()).status).toBe(409))).toEqual(nothing);
      only(await told(() => post(`/crm/work-orders/${job.id}/release`)), 'JOB_RELEASED', `${job.code} is no longer on hold.`);
      // Held again for the same reason: that is news again.
      only(await told(async () => ok(await hold())), 'JOB_ON_HOLD', `${job.code} is on hold: QA WEATHER`);
      expect(await isOpen(posted.id)).toBe(true);
      only(await told(() => post(`/crm/work-orders/${job.id}/cancel`, { reason: 'QA DUPLICATE' })), 'JOB_CANCELLED', `${job.code} was cancelled: QA DUPLICATE`);
      expect(await isOpen(posted.id)).toBe(false);
      expect(await prisma.dispatchAssignment.count({ where: { workOrderId: job.id, status: { not: 'CANCELLED' } } })).toBe(0);
    });

    it('accepting or declining closes "needs your response"', async () => {
      for (const answer of ['accept', 'decline']) {
        const job = await makeJob();
        const seen = await told(() => post('/operations/dispatch/assign', { workOrderId: job.id, employeeId: one.id, scheduledDate: today, postToMobile: true, overrideReason: 'QA second job today' }));
        const posted = only(seen, 'NEW_JOB_ASSIGNED', `${job.code} needs your response.`);
        ok(await call(phone.one, 'post', `/mobile/v1/jobs/${posted.reference!.id}/${answer}`, answer === 'decline' ? { reason: 'NOT_AVAILABLE' } : undefined));
        expect(await isOpen(posted.id)).toBe(false);
        // Declined, so already off the job: nothing more to say when someone else gets it.
        if (answer === 'decline') {
          const next = await told(() => post(`/operations/dispatch/${posted.reference!.id}/reassign`, { employeeId: two.id }));
          expect(next.one).toEqual([]);
          expect(next.two.map((item) => item.type)).toEqual(['NEW_JOB_ASSIGNED']);
        }
      }
    });

    it('moved to another date', async () => {
      const job = await makeJob();
      const id = await assign(job.id, one.id, 'ACCEPTED');
      const move = (force: boolean) => call(office, 'post', `/operations/dispatch/${id}/reschedule`, { scheduledDate: dayAfter(3), force, reason: 'QA RIG LATE' });
      expect(await told(async () => ok(await move(false)))).toEqual(nothing);
      only(await told(async () => ok(await move(true))), 'JOB_RESCHEDULED', `${job.code} moved from ${label(today)} to ${label(dayAfter(3))}.`, { reference: { type: 'JOB', id } });
      expect(await told(async () => ok(await move(true)))).toEqual(nothing);
    });

    it('taken off: by reassigning, by leaving it open, and by cancelling the assignment', async () => {
      const job = await makeJob();
      const first = await assign(job.id, one.id);
      const swap = () => call(office, 'post', `/operations/dispatch/${first}/reassign`, { employeeId: two.id });
      const seen = await told(async () => ok(await swap()));
      expect(seen.one.map((item) => [item.type, item.body])).toEqual([['JOB_REASSIGNED', `${job.code} was given to someone else. You are no longer on it.`]]);
      expect(seen.two.map((item) => [item.type, item.body])).toEqual([['NEW_JOB_ASSIGNED', `${job.code} needs your response.`]]);
      expect(await told(async () => expect((await swap()).status).toBe(409))).toEqual(nothing);

      const other = await makeJob();
      const second = await assign(other.id, one.id);
      const off = `You are no longer on ${other.code} on ${label(today)}.`;
      only(await told(() => post(`/operations/dispatch/${second}/leave-unassigned`)), 'JOB_REMOVED', off, { reference: null });
      expect(await told(() => post(`/operations/dispatch/${second}/leave-unassigned`))).toEqual(nothing);
      const third = await assign(other.id, one.id);
      const cancel = () => call(office, 'patch', `/operations/dispatch/${third}/cancel`, { reason: 'QA' });
      only(await told(async () => ok(await cancel())), 'JOB_REMOVED', off, { reference: { type: 'JOB', id: third } });
      expect(await told(async () => expect((await cancel()).status).toBe(409))).toEqual(nothing);
    });

    it('two people taking someone off at the same moment: one notice', async () => {
      const id = await assign((await makeJob()).id, one.id);
      const seen = await told(() => Promise.all([1, 2, 3].map(() => call(office, 'patch', `/operations/dispatch/${id}/cancel`, { reason: 'QA' }))));
      expect(seen.one).toHaveLength(1);
    });
  });

  it('the person who decides is not told, even about their own job', async () => {
    const job = await makeJob();
    await assign(job.id, boss.id);
    await assign(job.id, one.id);
    // told() checks the supervisor's own list each time.
    only(await told(() => post(`/crm/work-orders/${job.id}/hold`, { reason: 'QA' })), 'JOB_ON_HOLD', `${job.code} is on hold: QA`);
    await post(`/crm/work-orders/${job.id}/release`, {}, admin);
    // Someone else's decision about them is.
    expect(await prisma.mobileNotification.findMany({ where: { userId: boss.userId }, select: { type: true } })).toEqual([{ type: 'JOB_RELEASED' }]);
  });

  it('switched off: saved without a sound, and still in the list and the count', async () => {
    const enable = async (notificationsEnabled: boolean) => ok(await call(phone.one, 'patch', '/mobile/v1/me/settings', { notificationsEnabled }));
    const push = async (item: Item) => (await prisma.mobileNotification.findUniqueOrThrow({ where: { id: item.id } })).push;
    const job = await makeJob();
    await assign(job.id, one.id);
    await enable(false);
    const quiet = only(await told(() => post(`/crm/work-orders/${job.id}/hold`, { reason: 'QA' })), 'JOB_ON_HOLD', `${job.code} is on hold: QA`);
    expect(await push(quiet)).toBe('SILENT');
    expect((await list(phone.one, 'UNREAD')).some((item) => item.id === quiet.id)).toBe(true);
    await enable(true);
    const loud = only(await told(() => post(`/crm/work-orders/${job.id}/release`)), 'JOB_RELEASED', `${job.code} is no longer on hold.`);
    expect(await push(loud)).toBe('WAITING');
  });

  it('a decision that fails tells nobody, and a notice that fails undoes the decision', async () => {
    const job = await makeJob({ status: 'IN_PROGRESS' });
    const ticket = await makeTicket(job.id);
    // The server writes both failures to its log.
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.spyOn(app.get(JobFlowService), 'completeIfDone').mockRejectedValueOnce(new Error('QA'));
    expect(await told(async () => expect((await call(office, 'post', `/operations/sales-tickets/${ticket.id}/accept`)).status).toBe(500))).toEqual(nothing);
    expect((await prisma.salesTicket.findUniqueOrThrow({ where: { id: ticket.id } })).status).toBe('SUBMITTED');

    const flag = await prisma.hrGpsFlag.create({ data: { employeeId: one.id, type: 'OUTSIDE_GEOFENCE', eventAt: new Date(), distanceMi: 1, workOrder: job.code } });
    jest.spyOn(notices, 'tell').mockRejectedValueOnce(new Error('QA'));
    expect(await told(async () => expect((await call(office, 'post', `/hr/gps-flags/${flag.id}/decision`, { decision: 'ACCEPTED' })).status).toBe(500))).toEqual(nothing);
    expect((await prisma.hrGpsFlag.findUniqueOrThrow({ where: { id: flag.id } })).decision).toBe('PENDING');
  });

  it("the client's history and older notices: reading the list adds nothing and doubles nothing", async () => {
    // The client's old jobs and tickets, and a job whose notice the app saved before this change.
    const old = await makeJob({ recordKind: 'work_order' });
    const oldCard = await assign(old.id, one.id, 'ACCEPTED');
    await makeTicket(old.id, one.id, { status: 'RETURNED', netsuiteStatus: 'PRE_PLATFORM' });
    const job = await makeJob();
    const id = await assign(job.id, one.id);
    const before = await prisma.mobileNotification.create({ data: { userId: one.userId, dedupeKey: `job:${id}:POSTED`, type: 'NEW_JOB_ASSIGNED', title: 'New job assigned', body: `${job.code} needs your response.`, actionLabel: 'Respond', requiresAction: true } });
    expect(await told(async () => {
      await list(phone.one);
      ok(await call(phone.one, 'get', '/mobile/v1/notifications/unread-count'));
      // Tidying up an old job of the client on the board tells nobody.
      ok(await call(office, 'patch', `/operations/dispatch/${oldCard}/cancel`, { reason: 'QA' }));
    })).toEqual(nothing);
    // The older notice closes like a new one.
    ok(await call(phone.one, 'post', `/mobile/v1/jobs/${id}/accept`));
    expect(await isOpen(before.id)).toBe(false);
  });
});
