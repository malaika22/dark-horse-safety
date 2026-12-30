import { randomUUID } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Prisma } from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { signInAs } from './test-users';

type Step = { event: string; by: string | null };
type Row = Record<string, unknown> & {
  id: string;
  payCycle: { weeks: unknown[]; days: unknown[] };
  items: Array<Record<string, unknown> & { id: string }>;
  timeline: Step[];
  messages: unknown[];
  activity: Array<{ what: string }>;
};
type Answer = { status: number; body: { error?: { code?: string; message?: string }; data?: Row } };
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

/** The time sheet of the phone: the pay cycle, corrections with questions and answers, and time off. Everything is invented. */
describeWithDatabase('time sheet on the phone', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let office: string;
  let phone: string;
  let other: string;
  let me: { id: string; userId: string | null };
  let customerId: string;
  let job: { id: string; code: string };
  const text = expect.any(String) as unknown;
  const link = expect.stringMatching(/./) as unknown;
  const tag = `QA-SHEET-${randomUUID().slice(0, 8)}`;
  // A past Sunday to Saturday fortnight nobody else uses.
  const day = (n: number) => new Date(Date.UTC(2023, 0, 1 + n));

  const call = async (token: string, method: 'get' | 'post', path: string, body: object = {}): Promise<Answer> => {
    const sent = request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${token}`);
    const answer = await (method === 'get' ? sent : sent.send(body));
    return { status: answer.status, body: answer.body as Answer['body'] };
  };
  const ok = ({ status, body }: Answer) => {
    if (status >= 300) throw new Error(`Refused with ${status} ${body.error?.code ?? ''}: ${String(body.error?.message)}`);
    return body.data!;
  };
  const mobile = (method: 'get' | 'post', path: string, body?: object) => call(phone, method, `/mobile/v1${path}`, body);
  const decide = (id: string, step: string, body: object = {}) => call(office, 'post', `/hr/time-edit-requests/${id}/${step}`, body);
  const makeEntry = (n: number, more: Partial<Prisma.TimeEntryUncheckedCreateInput> = {}) =>
    prisma.timeEntry.create({
      data: { employeeId: me.id, workDate: day(n), cycleLabel: tag, clockIn: '07:30', clockOut: '15:30', hours: 7.5, workHours: 7.5, billableHours: 7.5, workOrderCode: job.code, customerName: tag, ...more },
    });
  const lastNotice = (id: string) => prisma.mobileNotification.findFirstOrThrow({ where: { userId: me.userId!, dedupeKey: { contains: id } }, orderBy: { createdAt: 'desc' } });

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    [office, phone] = [await signInAs(app, 'SUPERVISOR'), await signInAs(app, 'TECHNICIAN')];
    other = office;
    me = await prisma.employee.findUniqueOrThrow({ where: { code: 'QA-TECH-ONE' }, select: { id: true, userId: true } });
    customerId = (await prisma.customer.create({ data: { code: tag, name: tag } })).id;
    const location = await prisma.location.create({ data: { code: tag, name: tag, customerId, latitude: 31.5, longitude: -101.5, county: 'Loving', state: 'TX' } });
    job = await prisma.workOrder.create({ data: { code: `${tag}-1`, title: 'QA pump check', customerId, locationId: location.id, status: 'OPEN' } });
    await prisma.payCycle.create({ data: { code: tag, label: tag, cycleNumber: 1, startDate: day(0), endDate: day(13), status: 'OPEN' } });
  });

  // Only what this file made.
  afterAll(async () => {
    if (prisma && customerId) {
      const entries = (await prisma.timeEntry.findMany({ where: { cycleLabel: tag }, select: { id: true } })).map((row) => row.id);
      const asked = [
        ...(await prisma.timeEditRequest.findMany({ where: { timeEntryId: { in: entries } }, select: { id: true } })),
        ...(await prisma.timeOffRequest.findMany({ where: { employeeId: me.id, reason: { startsWith: tag } }, select: { id: true } })),
      ];
      await prisma.mobileNotification.deleteMany({ where: { userId: me.userId!, OR: asked.map(({ id }) => ({ dedupeKey: { contains: id } })) } });
      await prisma.timeEditRequest.deleteMany({ where: { timeEntryId: { in: entries } } });
      await prisma.timeEntryPause.deleteMany({ where: { timeEntryId: { in: entries } } });
      await prisma.timeEntry.deleteMany({ where: { id: { in: entries } } });
      await prisma.timeOffRequest.deleteMany({ where: { employeeId: me.id, reason: { startsWith: tag } } });
      await prisma.employee.update({ where: { id: me.id }, data: { hasOpenTimeEdit: false } });
      await prisma.payCycle.delete({ where: { code: tag } });
      await prisma.workOrder.deleteMany({ where: { customerId } });
      await prisma.location.deleteMany({ where: { customerId } });
      await prisma.customer.delete({ where: { id: customerId } });
    }
    await app?.close();
  });

  it('gives the pay cycle, its weeks and days, and what is open', async () => {
    const [one, two] = [await makeEntry(1), await makeEntry(9, { billable: false, category: 'NON_BILLABLE', nonBillableReason: 'TRAINING', hours: 4 })];
    const leave = await prisma.timeOffRequest.create({
      // Two days in week 1, two in week 2.
      data: { employeeId: me.id, type: 'PTO', status: 'APPROVED', startDate: day(5), endDate: day(8), startLabel: 'x', endLabel: 'x', requestedLabel: 'x', dayCount: 4, hoursRequested: 32, reason: `${tag} leave` },
    });
    const sheet = ok(await mobile('get', '/timesheet?from=2023-01-01&to=2023-01-07'));
    expect(sheet.totals).toMatchObject({ regularHours: 7.5, ptoHours: 16, totalHours: 7.5 });
    expect(sheet.payCycle).toMatchObject({ code: tag, startDate: '2023-01-01', endDate: '2023-01-14', totals: { totalHours: 11.5, nonBillableHours: 4, ptoHours: 32 } });
    expect(sheet.payCycle.weeks).toEqual([
      { week: 1, from: '2023-01-01', to: '2023-01-07', hours: 7.5 },
      { week: 2, from: '2023-01-08', to: '2023-01-14', hours: 4 },
    ]);
    expect(sheet.payCycle.days).toHaveLength(14);
    expect(sheet.payCycle.days[1]).toEqual({ date: '2023-01-02', hours: 7.5 });
    expect(sheet.items).toHaveLength(1);
    expect(sheet.items[0]).toMatchObject({ id: one.id, title: 'QA pump check', billable: true, editRequestId: null });
    const second = ok(await mobile('get', '/timesheet?from=2023-01-08&to=2023-01-14'));
    expect(second.items[0]).toMatchObject({ id: two.id, billable: false, nonBillableReason: 'TRAINING' });
    await prisma.timeOffRequest.delete({ where: { id: leave.id } });
  });

  it('starts the week on Sunday, like the pay weeks', async () => {
    const sheet = ok(await mobile('get', '/timesheet?range=CURRENT_WEEK'));
    expect([new Date(`${String(sheet.from)}T00:00:00Z`).getUTCDay(), new Date(`${String(sheet.to)}T00:00:00Z`).getUTCDay()]).toEqual([0, 6]);
  });

  it('takes a correction through a question, an answer and the approval', async () => {
    const entry = await makeEntry(2);
    await prisma.timeEntryPause.create({ data: { timeEntryId: entry.id, employeeId: me.id, reason: 'BREAK', startedAt: new Date('2023-01-03T18:00:00Z'), endedAt: new Date('2023-01-03T18:30:00Z') } });
    const ask = { timeEntryId: entry.id, requestedClockIn: '7:00', reasonCode: 'FORGOT_CLOCK_IN', notes: 'QA early' };

    const preview = ok(await mobile('post', '/time-edit-requests/preview', { timeEntryId: entry.id, requestedClockIn: '7:00' }));
    expect(preview).toEqual({ original: { clockIn: '07:30', clockOut: '15:30', hours: 7.5 }, requested: { clockIn: '07:00', clockOut: '15:30', hours: 8 }, deltaHours: 0.5, deltaLabel: '+0.5h' });
    expect(await prisma.timeEditRequest.count({ where: { timeEntryId: entry.id } })).toBe(0);

    const id = String(ok(await mobile('post', '/time-edit-requests', ask)).id);
    ok(await decide(id, 'admin-note', { adminNote: 'QA OFFICE ONLY' }));
    ok(await decide(id, 'clarify', { message: 'QA WHY' }));
    const waiting = ok(await mobile('get', `/time-edit-requests/${id}`));
    expect(waiting).toMatchObject({ status: 'NEEDS_CLARIFICATION', timeEntryCode: null, title: 'QA pump check', customerName: tag, originalHours: 7.5, requestedHours: 8, adminNote: 'QA WHY', question: { from: 'OFFICE', text: 'QA WHY' }, decision: null });
    expect(waiting.timeline.map((step) => step.event)).toEqual(['SUBMITTED', 'QUESTION', 'WAITING_FOR_YOU']);

    ok(await mobile('post', `/time-edit-requests/${id}/respond`, { message: 'QA GATE', attachment: { fileName: 'gate.png', mimeType: 'image/png', contentBase64: PNG } }));
    expect((await mobile('post', `/time-edit-requests/${id}/respond`, { message: 'QA AGAIN' })).status).toBe(409);
    const seen = ok(await call(office, 'get', `/hr/time-edit-requests/${id}`));
    expect(seen).toMatchObject({ status: 'PENDING', adminNote: 'QA OFFICE ONLY', technicianReason: 'Forgot to clock in: QA early' });
    expect(seen.messages[1]).toMatchObject({ from: 'EMPLOYEE', text: 'QA GATE', attachmentName: 'gate.png', attachmentUrl: link });

    ok(await decide(id, 'approve', { note: 'QA CHECKED', adminNote: 'QA STILL OFFICE ONLY' }));
    expect((await lastNotice(id)).body).toMatch(/approved: QA CHECKED$/);
    const done = ok(await mobile('get', `/time-edit-requests/${id}`));
    expect(done).toMatchObject({ status: 'APPROVED', adminNote: 'QA CHECKED', decision: { status: 'APPROVED', note: 'QA CHECKED', by: text }, question: null });
    expect(done.timeline.map((step) => step.event)).toEqual(['SUBMITTED', 'QUESTION', 'REPLY', 'APPROVED']);
    // The office's own note reaches the phone nowhere.
    for (const path of [`/time-edit-requests/${id}`, '/time-edit-requests', '/notifications']) expect(JSON.stringify(ok(await mobile('get', path)))).not.toContain('OFFICE ONLY');

    // Paid, worked and billed hours move together, without the break.
    const saved = await prisma.timeEntry.findUniqueOrThrow({ where: { id: entry.id } });
    expect([saved.clockIn, saved.status, Number(saved.hours), Number(saved.workHours), Number(saved.billableHours)]).toEqual(['07:00', 'APPROVED', 8, 8, 8]);
    const detail = ok(await mobile('get', `/timesheet/entries/${entry.id}`));
    expect(detail).toMatchObject({ billableMinutes: 480, jobCounty: 'Loving', jobState: 'TX', editRequest: { id, status: 'APPROVED' }, approvedBy: text, approvedAt: text });
    expect(detail.activity.at(-1)?.what).toBe('Correction approved');
  });

  it('still shows a question asked before questions had their own place, without the office note around it', async () => {
    const entry = await makeEntry(5);
    const id = String(ok(await mobile('post', '/time-edit-requests', { timeEntryId: entry.id, requestedClockIn: '07:00', reasonCode: 'OTHER' })).id);
    await prisma.timeEditRequest.update({ where: { id }, data: { status: 'NEEDS_CLARIFICATION', needsClarification: true, adminNote: 'QA OLD OFFICE\nClarification: QA OLD WHY\nQA LATER OFFICE' } });
    expect(ok(await mobile('get', `/time-edit-requests/${id}`))).toMatchObject({ adminNote: 'QA OLD WHY', question: { text: 'QA OLD WHY' } });
    ok(await mobile('post', `/time-edit-requests/${id}/respond`, { message: 'QA OLD ANSWER' }));
    expect(ok(await call(office, 'get', `/hr/time-edit-requests/${id}`)).messages).toMatchObject([{ text: 'QA OLD WHY' }, { text: 'QA OLD ANSWER' }]);
  });

  it('keeps the entry when the office rejects, and lets the technician ask again', async () => {
    const entry = await makeEntry(3);
    const ask = { timeEntryId: entry.id, requestedClockOut: '17:00', reasonCode: 'OTHER' };
    const id = String(ok(await mobile('post', '/time-edit-requests', ask)).id);
    expect((await mobile('post', '/time-edit-requests', ask)).body.error?.code).toBe('EDIT_ALREADY_PENDING');
    ok(await decide(id, 'reject', { reason: 'QA NOT THERE' }));
    expect(ok(await mobile('get', `/time-edit-requests/${id}`))).toMatchObject({ status: 'REJECTED', adminNote: 'QA NOT THERE', decision: { status: 'REJECTED', note: 'QA NOT THERE' } });
    const saved = await prisma.timeEntry.findUniqueOrThrow({ where: { id: entry.id } });
    expect([saved.clockOut, Number(saved.hours), saved.correctionRequested]).toEqual(['15:30', 7.5, false]);
    ok(await mobile('post', '/time-edit-requests', ask));
  });

  it('refuses times that are no times, not new, or still to come', async () => {
    const entry = await makeEntry(4);
    const send = (more: object) => mobile('post', '/time-edit-requests', { timeEntryId: entry.id, reasonCode: 'OTHER', ...more });
    for (const more of [{}, { requestedClockIn: '25:99' }, { requestedClockIn: '07:30' }]) expect((await send(more)).status).toBe(400);
    const today = await makeEntry(0, { workDate: new Date(Date.now() + 86_400_000), clockIn: '00:01', clockOut: null });
    expect((await mobile('post', '/time-edit-requests', { timeEntryId: today.id, reasonCode: 'OTHER', requestedClockOut: '23:59' })).status).toBe(400);
  });

  it('says if the clock events were on the site', async () => {
    const entry = await makeEntry(6, { jobLat: 31.5, jobLng: -101.5, clockInLat: 31.5001, clockInLng: -101.5, clockOutLat: 31.6, clockOutLng: -101.5 });
    expect(ok(await mobile('get', `/timesheet/entries/${entry.id}`)).gpsRecord).toMatchObject({ clockIn: { onSite: true }, clockOut: { onSite: false } });
  });

  it('shows one time off request with its times, signature and decision', async () => {
    const send = { type: 'UNPAID', startAt: '2031-05-05', endAt: '2031-05-05', partialDay: true, startTime: '07:00', endTime: '10:30' };
    expect(ok(await mobile('post', '/time-off/preview', send)).hoursRequested).toBe(3.5);
    expect((await mobile('post', '/time-off/preview', { ...send, endTime: '06:00' })).status).toBe(400);
    const id = String(ok(await mobile('post', '/time-off', { ...send, reason: `${tag} off`, signature: { fileName: 's.png', mimeType: 'image/png', contentBase64: PNG } })).id);
    const sent = ok(await mobile('get', `/time-off/${id}`));
    expect(sent).toMatchObject({ status: 'PENDING', partialDay: true, hoursRequested: 3.5, partDayDetail: '07:00 to 10:30', signatureUrl: link, decidedBy: null });
    expect(sent.timeline.map((step) => step.event)).toEqual(['SUBMITTED', 'PENDING_APPROVAL']);
    ok(await call(office, 'post', `/hr/time-off/${id}/deny`, { reason: 'QA BUSY' }));
    const done = ok(await mobile('get', `/time-off/${id}`));
    expect(done).toMatchObject({ status: 'DENIED', adminNote: 'QA BUSY', decidedBy: text, decidedAt: text });
    expect(done.timeline.at(-1)).toMatchObject({ event: 'DENIED' });
  });

  it('counts what waits in the bell of the office, and finds a person by the whole name', async () => {
    const bell = async () => ok(await call(office, 'get', '/crm/dashboard/notifications')).items.map((item) => item.id);
    expect(await bell()).toContain('time-edits');
    const row = await prisma.timeOffRequest.create({ data: { employeeId: me.id, type: 'UNPAID', startDate: day(700), endDate: day(700), startLabel: 'x', endLabel: 'x', requestedLabel: 'x', reason: `${tag} bell` } });
    expect(await bell()).toContain('time-off');
    const { firstName, lastName } = await prisma.employee.findUniqueOrThrow({ where: { id: me.id } });
    const found = ok(await call(other, 'get', `/hr/time-off?pageSize=100&q=${encodeURIComponent(`${firstName} ${lastName}`)}`));
    expect(found.items.map((item) => item.id)).toContain(row.id);
  });
});
