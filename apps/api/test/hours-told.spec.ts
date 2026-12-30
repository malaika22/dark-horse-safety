import { randomUUID } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Prisma } from '@prisma/client';
import request from 'supertest';
import * as notices from '../src/mobile/notices';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { signInAs } from './test-users';

type Answer = { status: number; body: { error?: { code?: string; message?: string }; data?: Record<string, unknown> } };
type Person = { id: string; userId: string };
type Notice = { id: string; type: string; title: string; body: string; actionLabel: string | null; reference: unknown; resolved: boolean };

/** What technicians are told about their hours, and the place and time kept with forms and photos. Every person, job and point is invented. */
describeWithDatabase('hours, places and times', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let office: string;
  let admin: string;
  let phone: string;
  let one: Person;
  let two: Person;
  /** Works, but has no login for the phone app. */
  let noLogin: string;
  let customerId: string;
  let formId: string;
  let job: { id: string; code: string };
  let testJob: { id: string; code: string };
  const tag = `QA-HOURS-${randomUUID().slice(0, 8)}`;
  const started = new Date();
  let made = 0;

  const call = async (token: string, method: 'get' | 'post' | 'patch', path: string, body: object = {}): Promise<Answer> => {
    const sent = request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${token}`);
    const answer = await (method === 'get' ? sent : sent.send(body));
    return { status: answer.status, body: answer.body as Answer['body'] };
  };
  const ok = ({ status, body }: Answer) => {
    if (status >= 300) throw new Error(`Refused with ${status} ${body.error?.code ?? ''}: ${String(body.error?.message)}`);
    return body.data!;
  };
  const decide = (id: string, step: string, body: object = {}) => call(office, 'post', `/hr/time-entries/${id}/${step}`, body);
  const change = (id: string, body: object) => call(office, 'patch', `/hr/time-entries/${id}`, body);
  const ask = (id: string, message?: string) => call(admin, 'post', `/hr/payroll-review/resolve/ask/${id}`, { message });

  const makeEntry = (more: Partial<Prisma.TimeEntryUncheckedCreateInput> = {}) =>
    prisma.timeEntry.create({
      data: { employeeId: one.id, workDate: new Date('2026-12-03T00:00:00.000Z'), cycleLabel: tag, clockIn: '07:00', clockOut: '15:00', hours: 8, workOrderCode: job.code, ...more },
    });
  /** What `act` adds to everyone's list, oldest first. */
  const told = async (act: () => Promise<unknown>) => {
    const before = (await prisma.mobileNotification.findMany({ select: { id: true } })).map((row) => row.id);
    await act();
    const rows = await prisma.mobileNotification.findMany({ where: { id: { notIn: before } }, orderBy: { createdAt: 'asc' } });
    for (const { title, body } of rows) expect(`${title} ${body}`).not.toMatch(/\$|\b(pay|rate|amount)\b/i);
    return rows.map(({ userId, type, title, body, actionLabel, reference }) => ({ to: userId === one.userId ? 'one' : userId === two.userId ? 'two' : userId, type, title, body, actionLabel, reference }));
  };
  /** The questions about hours still open on the phone. */
  const openOnes = async () => (ok(await call(phone, 'get', '/mobile/v1/notifications?tab=ACTION_REQUIRED&pageSize=100')).items as Notice[]).filter((notice) => notice.type.startsWith('TIME_ENTRY'));
  const about = (id: string) => ({ type: 'TIME_ENTRY', id });

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    [office, admin, phone] = [await signInAs(app, 'SUPERVISOR'), await signInAs(app, 'ADMIN'), await signInAs(app, 'TECHNICIAN')];
    const person = async (code: string) => (await prisma.employee.findUniqueOrThrow({ where: { code }, select: { id: true, userId: true } })) as Person;
    [one, two] = [await person('QA-TECH-ONE'), await person('QA-TECH-TWO')];
    noLogin = (await prisma.employee.create({ data: { code: tag, firstName: 'QA', lastName: 'No-Login', roleTitle: 'QA' } })).id;
    customerId = (await prisma.customer.create({ data: { code: tag, name: tag } })).id;
    formId = (await prisma.safetyForm.create({ data: { code: tag, title: tag, status: 'ACTIVE', definition: [] } })).id;
    const location = await prisma.location.create({ data: { code: tag, name: tag, customerId, latitude: 31.5, longitude: -101.5 } });
    job = await prisma.workOrder.create({ data: { code: `${tag}-1`, customerId, locationId: location.id, status: 'OPEN' } });
    testJob = await prisma.workOrder.create({ data: { code: `${tag}-2`, customerId, status: 'OPEN', isTest: true } });
  });

  // Only what this file made.
  afterAll(async () => {
    if (prisma && customerId) {
      await prisma.mobileNotification.deleteMany({ where: { userId: { in: [one.userId, two.userId] }, createdAt: { gte: started } } });
      const entries = (await prisma.timeEntry.findMany({ where: { cycleLabel: tag }, select: { id: true } })).map((row) => row.id);
      await prisma.timeEditRequest.deleteMany({ where: { timeEntryId: { in: entries } } });
      await prisma.timeEntry.deleteMany({ where: { id: { in: entries } } });
      await prisma.employee.updateMany({ where: { id: { in: [one.id, two.id] } }, data: { hasOpenTimeEdit: false, mobileAppAccess: true } });
      await prisma.safetyFormSubmission.deleteMany({ where: { formId } });
      await prisma.safetyForm.delete({ where: { id: formId } });
      await prisma.workOrder.deleteMany({ where: { customerId } });
      await prisma.location.deleteMany({ where: { customerId } });
      await prisma.customer.delete({ where: { id: customerId } });
      await prisma.employee.delete({ where: { id: noLogin } });
    }
    await app?.close();
  });
  afterEach(() => jest.restoreAllMocks());

  it('approved: told once, however often it is pressed', async () => {
    const { id } = await makeEntry();
    const seen = await told(async () => ok(await decide(id, 'approve')));
    expect(seen).toEqual([{ to: 'one', type: 'TIME_ENTRY_APPROVED', title: 'Time approved', body: 'The office approved your time on Thu, Dec 3 (8 hours).', actionLabel: null, reference: about(id) }]);
    expect(await told(async () => ok(await decide(id, 'approve')))).toEqual([]);
  });

  it('two people approving at once: one notice', async () => {
    const { id } = await makeEntry();
    expect(await told(() => Promise.all([decide(id, 'approve'), call(admin, 'patch', '/hr/time-entries/bulk-approve', { ids: [id] })]))).toHaveLength(1);
  });

  it('several approved in one step: one notice for each technician', async () => {
    const ids = [
      await makeEntry({ workDate: new Date('2026-12-04T00:00:00.000Z'), hours: 7.5 }),
      await makeEntry(),
      await makeEntry({ employeeId: two.id, hours: 1 }),
      // Approved before: not news.
      await makeEntry({ status: 'APPROVED', hours: 3 }),
    ].map((entry) => entry.id);
    const seen = await told(async () => ok(await call(office, 'patch', '/hr/time-entries/bulk-approve', { ids })));
    expect(seen.sort((a, b) => a.to.localeCompare(b.to))).toEqual([
      expect.objectContaining({ to: 'one', body: 'The office approved 2 of your time entries from Thu, Dec 3 to Fri, Dec 4, 15.5 hours in all.', reference: null }),
      expect.objectContaining({ to: 'two', body: 'The office approved your time on Thu, Dec 3 (1 hour).', reference: about(ids[2]) }),
    ]);
  });

  it('rejected: with the reason; the same one again is not news, another reason is', async () => {
    const { id } = await makeEntry();
    const reject = (reason?: string) => decide(id, 'reject', { reason });
    expect(await told(async () => expect((await reject(' ')).status).toBe(400))).toEqual([]);
    const [seen, ...more] = await told(async () => ok(await reject('QA wrong job')));
    expect(more).toEqual([]);
    expect(seen).toEqual({ to: 'one', type: 'TIME_ENTRY_REJECTED', title: 'Time rejected', body: 'The office rejected your time on Thu, Dec 3 (8 hours): QA wrong job', actionLabel: null, reference: about(id) });
    expect(await told(async () => ok(await reject('QA wrong job')))).toEqual([]);
    expect(await told(async () => ok(await reject('QA wrong day')))).toHaveLength(1);
  });

  it("changed: old and new hours and times with the reason, and nothing about the office's own fields", async () => {
    const { id } = await makeEntry();
    const seen = await told(async () => ok(await change(id, { hours: 7.5, clockOut: '14:30', payrollHours: 6, adminNote: 'QA private', correctionReason: 'QA left early' })));
    expect(seen).toEqual([
      { to: 'one', type: 'TIME_ENTRY_CHANGED', title: 'Time changed', body: 'The office changed your time on Thu, Dec 3: hours from 8 to 7.5, clock-out from 3:00 PM to 2:30 PM. Reason: QA left early', actionLabel: null, reference: about(id) },
    ]);
    expect(await told(async () => ok(await change(id, { hours: 7.5, payrollHours: 5, correctionReason: 'QA billing' })))).toEqual([]);
  });

  it('a clock-out the office fills in on Payroll Review is a change too', async () => {
    const { id } = await makeEntry({ clockOut: null, hours: 0 });
    const seen = await told(async () => ok(await call(admin, 'post', `/hr/payroll-review/resolve/clock-out/${id}`, { clockOut: '17:00' })));
    expect(seen).toEqual([expect.objectContaining({ type: 'TIME_ENTRY_CHANGED', body: 'The office changed your time on Thu, Dec 3: hours from 0 to 10, clock-out set to 5:00 PM.' })]);
  });

  it('a correction asked: opens the entry, and closes when the technician answers', async () => {
    const { id } = await makeEntry();
    const again = () => decide(id, 'request-correction', { reason: 'QA which job' });
    const seen = await told(async () => ok(await again()));
    expect(await openOnes()).toHaveLength(1);
    expect(seen).toEqual([{ to: 'one', type: 'TIME_ENTRY_NEEDS_CORRECTION', title: 'Time needs a correction', body: 'Please correct your time on Thu, Dec 3 (8 hours): QA which job', actionLabel: 'Correct', reference: about(id) }]);
    // Still open: the same question is not asked twice.
    expect(await told(async () => ok(await again()))).toEqual([]);
    expect(ok(await call(phone, 'get', `/mobile/v1/timesheet/entries/${id}`)).notes).toEqual(expect.arrayContaining([expect.objectContaining({ text: 'Correction requested: QA which job', by: 'OFFICE' })]));
    ok(await call(phone, 'post', `/mobile/v1/timesheet/entries/${id}/notes`, { text: 'QA the first job' }));
    expect(await openOnes()).toEqual([]);
    expect(await told(async () => ok(await again()))).toHaveLength(1);
    ok(await decide(id, 'approve'));
    expect(await openOnes()).toEqual([]);
  });

  it('a time change the technician asked for waits for the office, not for him', async () => {
    const { id } = await makeEntry();
    expect(ok(await call(office, 'get', `/hr/time-entries/${id}`)).editRequest).toBeNull();
    ok(await decide(id, 'request-correction', { reason: 'QA times' }));
    const sent = ok(await call(phone, 'post', '/mobile/v1/time-edit-requests', { timeEntryId: id, requestedClockOut: '16:00', reasonCode: 'OTHER' }));
    expect(await openOnes()).toEqual([]);
    expect(ok(await call(office, 'get', `/hr/time-entries/${id}`)).editRequest).toEqual({ id: sent.id, status: 'PENDING' });
    const decided = await told(async () => ok(await call(office, 'post', `/hr/time-edit-requests/${String(sent.id)}/approve`)));
    expect(decided).toEqual([expect.objectContaining({ to: 'one', type: 'TIME_CORRECTION_APPROVED' })]);
    expect(ok(await call(office, 'get', `/hr/time-entries/${id}`)).editRequest).toBeNull();
  });

  describe('"Ask employee" on Payroll Review', () => {
    it('sends the question about an entry, and leaves the private note alone', async () => {
      const { id } = await makeEntry({ clockOut: null, hours: 0, adminNote: 'QA private' });
      const seen = await told(async () => expect(ok(await ask(id, 'QA when did you leave?')).message).toBe('Question sent. It shows when the phone app is opened.'));
      expect(seen).toEqual([{ to: 'one', type: 'TIME_ENTRY_QUESTION', title: 'Question about your time', body: 'About your time on Thu, Dec 3: QA when did you leave?', actionLabel: 'Answer', reference: about(id) }]);
      expect(await prisma.timeEntry.findUniqueOrThrow({ where: { id } })).toMatchObject({ adminNote: 'QA private', correctionRequested: true, notes: [{ text: 'Asked: QA when did you leave?' }] });
      ok(await call(phone, 'post', `/mobile/v1/timesheet/entries/${id}/notes`, { text: 'QA at five' }));
      expect(await openOnes()).toEqual([]);
    });

    it('sends a question that is not about one entry', async () => {
      const seen = await told(async () => ok(await ask(one.id, 'QA please file the form')));
      expect(seen).toEqual([{ to: 'one', type: 'OFFICE_QUESTION', title: 'Question from the office', body: 'QA please file the form', actionLabel: null, reference: null }]);
    });

    it('says so, and saves nothing, when the person has no app access', async () => {
      const { id } = await makeEntry({ employeeId: noLogin });
      const switchedOff = await makeEntry({ employeeId: two.id });
      await prisma.employee.update({ where: { id: two.id }, data: { mobileAppAccess: false } });
      const seen = await told(async () => {
        for (const answer of [await ask(id, 'QA?'), await ask(noLogin, 'QA?'), await ask(switchedOff.id, 'QA?'), await decide(id, 'request-correction', { reason: 'QA?' })])
          expect([answer.status, answer.body.error]).toEqual([409, expect.objectContaining({ code: 'NO_APP_ACCESS', message: expect.stringMatching(/^Not sent: .+ has no access to the phone app\. Ask by phone or in person\.$/) as unknown })]);
        // A decision still goes through; there is just nobody to tell.
        ok(await decide(id, 'approve'));
        ok(await decide(switchedOff.id, 'reject', { reason: 'QA' }));
      });
      expect(seen).toEqual([]);
      expect(await prisma.timeEntry.findUniqueOrThrow({ where: { id } })).toMatchObject({ correctionRequested: false, notes: null });
      expect((await prisma.employee.findUniqueOrThrow({ where: { id: noLogin } })).notes).toBeNull();
      await prisma.employee.update({ where: { id: two.id }, data: { mobileAppAccess: true } });
    });
  });

  it("nobody is told about the client's own rows or time on a test job", async () => {
    const [imported, keyed, onTest] = [await makeEntry({ source: 'IMPORTED' }), await makeEntry({ importKey: tag }), await makeEntry({ workOrderCode: testJob.code })];
    const seen = await told(async () => {
      for (const { id } of [imported, keyed])
        for (const answer of [await decide(id, 'approve'), await decide(id, 'reject', { reason: 'QA' }), await change(id, { hours: 1, correctionReason: 'QA' }), await decide(id, 'request-correction', { reason: 'QA' }), await ask(id, 'QA?')])
          expect(answer.status).toBe(409);
      expect(ok(await ask(onTest.id, 'QA?')).message).toBe('Saved on the entry. No notice is sent for time on a test job.');
      ok(await change(onTest.id, { hours: 7, correctionReason: 'QA' }));
      ok(await decide(onTest.id, 'approve'));
      ok(await decide(onTest.id, 'reject', { reason: 'QA' }));
    });
    expect(seen).toEqual([]);
    const { createdAt: _made, updatedAt: _saved, ...before } = imported;
    expect(await prisma.timeEntry.findUniqueOrThrow({ where: { id: imported.id } })).toMatchObject(before);
  });

  it('the decision and the notice are kept together or not at all', async () => {
    const { id } = await makeEntry();
    jest.spyOn(notices, 'hoursRejected').mockRejectedValueOnce(new Error('QA the notice could not be saved'));
    expect((await decide(id, 'reject', { reason: 'QA' })).status).toBe(500);
    expect((await prisma.timeEntry.findUniqueOrThrow({ where: { id } })).status).toBe('PENDING');
  });

  describe('where and when', () => {
    const file = async (meta: Prisma.InputJsonValue, workOrderId: string | null = job.id) =>
      (await prisma.safetyFormSubmission.create({ data: { code: `${tag}-F${(made += 1)}`, formId, formName: tag, status: 'SUBMITTED', workOrderId, submittedAt: new Date('2026-12-03T18:00:00.000Z'), values: {}, meta } })).id;
    const filledIn = async (id: string) => ok(await call(office, 'get', `/forms/${id}`)).filledIn;

    it('a form says where it was filled in, and when if that was not when it was sent', async () => {
      const gps = { lat: 31.51, lng: -101.5 };
      expect(await filledIn(await file({ capturedAt: '2026-12-03T15:00:00.000Z', gps }))).toEqual({ at: '2026-12-03T15:00:00.000Z', place: { ...gps, milesFromSite: 0.7 }, note: null });
      expect(await filledIn(await file({ capturedAt: '2026-12-03T17:59:40.000Z', gps }, testJob.id))).toEqual({ at: null, place: { ...gps, milesFromSite: null }, note: null });
      expect(await filledIn(await file({ gps: null }, null))).toEqual({ at: null, place: null, note: null });
    });

    it("a photo says who took it, when and where; the client's own say nothing", async () => {
      const taken = { capturedAt: new Date('2026-12-03T15:00:00.000Z'), lat: 31.51, lng: -101.5, takenById: one.id };
      await prisma.workOrderPhoto.createMany({
        data: [
          { workOrderId: job.id, storageKey: `uploads/mobile/jobs/${tag}.png`, ...taken },
          { workOrderId: job.id, storageKey: `media/${tag}.png` },
        ],
      });
      const { photos } = ok(await call(office, 'get', `/crm/work-orders/${job.id}/packet`)) as { photos: { items: Array<Record<string, unknown>> } };
      const mine = (part: string) => photos.items.find((photo) => String(photo.url).includes(`${part}/${tag}`));
      expect(mine('jobs')).toMatchObject({ takenBy: expect.stringContaining('QA') as unknown, capturedAt: '2026-12-03T15:00:00.000Z', lat: 31.51, lng: -101.5 });
      expect(mine('media')).toMatchObject({ takenBy: null, capturedAt: null, lat: null, lng: null });
    });
  });
});
