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
  let customerId: string;
  let formId: string;
  const jobIds: string[] = [];

  const call = async (token: string, method: 'get' | 'post' | 'patch', path: string, body?: object): Promise<Answer> => {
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

  // Only what this file made. The customer takes its jobs, assignments, tickets and closeouts with it.
  afterAll(async () => {
    if (prisma && customerId) {
      const codes = (await prisma.workOrder.findMany({ where: { customerId }, select: { code: true } })).map((job) => job.code);
      const people = [tech.one.id, tech.two.id];
      const users = [tech.one.userId, tech.two.userId].filter((id): id is string => !!id);
      const entries = (await prisma.timeEntry.findMany({ where: { employeeId: { in: people }, workOrderCode: { in: codes } }, select: { id: true } })).map((row) => row.id);
      const flags = (await prisma.hrGpsFlag.findMany({ where: { timeEntryId: { in: entries } }, select: { id: true } })).map((row) => row.id);
      await prisma.mobileNotification.deleteMany({ where: { userId: { in: users }, dedupeKey: { in: flags.map((id) => `gps:${id}`) } } });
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
    ok(await office('post', `/hr/closeouts/${closeoutId}/decision`, { decision: 'RETURN', note: 'QA ADD THE HOURS' }));
    expect(await packet(job.id)).toMatchObject({ shownStatus: 'IN_PROGRESS', nextStep: { by: 'TECHNICIAN', text: expect.stringMatching(/returned closeout/) as unknown } });
    expect(await listed(job.id, 'IN_PROGRESS')).toBe(true);
    ok(await call(phone.one, 'post', `/mobile/v1/jobs/${job.one}/closeout`, { notes: 'QA FIXED' }));
    ok(await office('post', `/hr/closeouts/${closeoutId}/decision`, { decision: 'ACCEPT' }));
    expect(await packet(job.id)).toMatchObject({ shownStatus: 'WAITING_REVIEW', nextStep: { by: 'OFFICE', text: 'Approve the sales ticket' } });

    // Approved by the office (completing by itself comes with a later slice). After that nothing moves.
    ok(await office('patch', `/crm/work-orders/${job.id}`, { status: 'COMPLETE', expectedStatus: 'IN_PROGRESS' }));
    expect(await packet(job.id)).toMatchObject({ status: 'COMPLETE', shownStatus: 'COMPLETE', nextStep: null });
    refused(await office('post', `/crm/work-orders/${job.id}/hold`, { reason: 'QA' }), 'INVALID_MOVE', /is complete/);
    refused(await office('post', `/crm/work-orders/${job.id}/release`, {}), 'INVALID_MOVE', /is complete/);
    expect((await office('post', `/crm/work-orders/${job.id}/cancel`, { reason: 'QA' })).status).toBe(409);
    expect((await office('patch', `/crm/work-orders/${job.id}`, { status: 'IN_PROGRESS' })).status).toBe(409);

    // One entry per step that happened, in order, and none for a refused one.
    expect(await actions(job.id)).toEqual(['HOLD', 'RELEASE', 'ACCEPT', 'START', 'ACCEPT', 'HOLD', 'RELEASE', 'CLOSEOUT_SENT', 'CLOSEOUT_SENT', 'COMPLETE']);
    const events = await prisma.recordEvent.findMany({ where: { recordId: job.id, action: { in: ['HOLD', 'START', 'RELEASE'] } }, orderBy: { createdAt: 'asc' } });
    expect(events.map((event) => [event.action, event.userName, event.reason, (event.old as { status: string }).status, (event.new as { status: string }).status])).toEqual([
      ['HOLD', 'Q. QA-SUPERVISOR', 'QA WAITING FOR THE CUSTOMER', 'OPEN', 'ON_HOLD'],
      ['RELEASE', 'Q. QA-SUPERVISOR', null, 'ON_HOLD', 'OPEN'],
      ['START', 'Q. QA-TECH-ONE', null, 'OPEN', 'IN_PROGRESS'],
      ['HOLD', 'Q. QA-SUPERVISOR', 'QA WEATHER', 'IN_PROGRESS', 'ON_HOLD'],
      ['RELEASE', 'Q. QA-SUPERVISOR', 'QA WEATHER CLEARED', 'ON_HOLD', 'IN_PROGRESS'],
    ]);
  }, 120_000);

  it('a cancelled job can be accepted, started, held or released by nobody', async () => {
    const job = await makeJob();
    expect(ok(await office('post', `/crm/work-orders/${job.id}/cancel`, { reason: 'QA DUPLICATE', notifyTechnicians: false })).body.data).toMatchObject({ ok: true, cancelled: true });
    refused(await call(phone.one, 'post', `/mobile/v1/jobs/${job.one}/accept`), 'INVALID_MOVE', /is cancelled, so it can't be accepted/);
    expect((await office('post', `/crm/work-orders/${job.id}/hold`, { reason: 'QA' })).status).toBe(409);
    refused(await office('post', `/crm/work-orders/${job.id}/release`, {}), 'INVALID_MOVE', /is cancelled/);
    expect((await office('patch', `/crm/work-orders/${job.id}`, { status: 'OPEN' })).status).toBe(409);
    expect(await actions(job.id)).toEqual(['CANCEL']);
  });

  it('two people holding the same job at once: one wins, the other is told, and there is one entry', async () => {
    const job = await makeJob();
    const answers = await Promise.all(['QA FIRST', 'QA SECOND'].map((reason) => office('post', `/crm/work-orders/${job.id}/hold`, { reason, expectedStatus: 'OPEN' })));
    expect(answers.map((answer) => answer.status).sort()).toEqual([201, 409]);
    expect(await actions(job.id)).toEqual(['HOLD']);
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
    expect(await actions(job.id)).toEqual(['HOLD']);
  });

  it('a hold needs a reason, and a technician cannot hold', async () => {
    const job = await makeJob();
    expect((await office('post', `/crm/work-orders/${job.id}/hold`, { reason: '  ' })).status).toBe(400);
    expect((await office('post', `/crm/work-orders/${job.id}/hold`, { reason: 'QA', expectedStatus: 'NONSENSE' })).status).toBe(400);
    expect((await call(phone.one, 'post', `/crm/work-orders/${job.id}/hold`, { reason: 'QA' })).status).toBe(403);
    expect(await actions(job.id)).toEqual([]);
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
