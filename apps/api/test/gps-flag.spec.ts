/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- reads the API's JSON answers */
import { randomUUID } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { hash } from 'bcrypt';
import request from 'supertest';
import { yardTodayYmd } from '../src/common/utils/yard-time.util';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { signInAs } from './test-users';

type Json = Record<string, any>;

/** A GPS flag from the clock-in to the office's decision, as the phone and the dashboard see it. */
describeWithDatabase('GPS flag', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let tech: string;
  let office: string;
  let customerId: string;
  let userId: string;
  let employeeId: string;
  let workOrderId: string;
  const code = `QA-GPS-${randomUUID().slice(0, 8)}`;
  const entries: string[] = [];

  async function call(method: 'get' | 'post', path: string, body?: object, token = tech) {
    const res = await request(app.getHttpServer() as Parameters<typeof request>[0])
      [method](path)
      .set('Authorization', `Bearer ${token}`)
      .send(body);
    return { status: res.status, data: (res.body as Json).data as Json, error: (res.body as Json).error as Json };
  }
  const flag = async (id: string) => (await call('get', `/mobile/v1/gps-flags/${id}`)).data;
  const explain = (gpsFlagId: string, text: string, more: object = {}) => call('post', '/mobile/v1/clock/gps-explanation', { gpsFlagId, text, ...more });
  const decide = async (id: string, decision: string, more: object = {}) =>
    expect((await call('post', `/hr/gps-flags/${id}/decision`, { decision, ...more }, office)).status).toBeLessThan(300);
  const listed = async (id: string) => ((await call('get', '/hr/gps-flags', undefined, office)).data.flags as Json[]).find((row) => row.id === id);
  const step = (data: Json, event: string) => (data.timeline as Json[]).find((row) => row.event === event)?.at as string | undefined;

  const SITE = { lat: 31.95, lng: -102.1 };
  /** Clocks in and out again, the last with GPS unless told otherwise: only the clock-in raises a flag then. */
  async function clockIn(position: object, out: object = SITE) {
    const { data } = await call('post', '/mobile/v1/clock/in', { workOrderId, category: 'REGULAR', ...position });
    entries.push(data.timeEntryId as string);
    const { data: ended } = await call('post', '/mobile/v1/clock/out', out);
    return { ...data, ended } as Json;
  }

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    office = await signInAs(app, 'SUPERVISOR');
    // A technician of its own: the shared ones have their notices counted by other tests at the same time.
    const [email, password] = [`${code.toLowerCase()}@qa.invalid`, `Qa1!${randomUUID()}`];
    const user = await prisma.user.create({ data: { email, firstName: 'QA', lastName: code, role: 'TECHNICIAN', status: 'ACTIVE', passwordHash: await hash(password, 10) } });
    userId = user.id;
    employeeId = (await prisma.employee.create({ data: { code, firstName: 'QA', lastName: code, roleTitle: 'QA-Technician', status: 'ACTIVE', mobileAppAccess: true, email, userId } })).id;
    const signedIn = await request(app.getHttpServer() as Parameters<typeof request>[0]).post('/auth/login').send({ email, password });
    tech = (signedIn.body as Json).data.tokens.accessToken as string;
    const customer = await prisma.customer.create({ data: { code, name: code } });
    customerId = customer.id;
    const location = await prisma.location.create({ data: { code, name: 'QA GPS WELL', customerId, latitude: 31.95, longitude: -102.1 } });
    const wo = await prisma.workOrder.create({
      data: {
        code, customerId, locationId: location.id, status: 'OPEN',
        dispatchAssignments: { create: { employeeId, scheduledDate: new Date(`${yardTodayYmd()}T00:00:00.000Z`), status: 'ACCEPTED' } },
      },
    });
    workOrderId = wo.id;
  });

  afterAll(async () => {
    if (customerId) {
      await prisma.hrGpsFlag.deleteMany({ where: { workOrder: code } });
      await prisma.timeEntry.deleteMany({ where: { id: { in: entries } } });
      await prisma.workOrder.deleteMany({ where: { customerId } });
      await prisma.customer.delete({ where: { id: customerId } });
    }
    if (employeeId) await prisma.employee.delete({ where: { id: employeeId } });
    if (userId) await prisma.user.delete({ where: { id: userId } });
    await app?.close();
  });

  it('names the job, the site and the time entry by its short number', async () => {
    const clock = await clockIn({ lat: 31.97, lng: -102.1 });
    expect(clock).toMatchObject({ timeEntryCode: expect.stringMatching(/^TE-\d{6}$/) as unknown, gpsFlag: { raised: true } });
    const data = await flag(clock.gpsFlag.id as string);
    expect(data).toMatchObject({
      status: 'OPEN', workOrder: code, customer: code, jobSiteName: 'QA GPS WELL',
      timeEntryId: clock.timeEntryId, timeEntryCode: clock.timeEntryCode, photoUrl: null,
    });
    expect(data.distanceFromJobMeters).toBeGreaterThan(2000);

    // The office finds the same entry by that number.
    const found = await call('get', `/hr/time-entries?q=${clock.timeEntryCode}`, undefined, office);
    expect((found.data.items as Json[]).map((row) => [row.id, row.code] as string[])).toEqual([[clock.timeEntryId, clock.timeEntryCode]]);
    expect((await call('get', `/mobile/v1/timesheet/entries/${clock.timeEntryId}`)).data.code).toBe(clock.timeEntryCode);
  });

  it('has no distance when the phone had no GPS', async () => {
    const clock = await clockIn({});
    expect(await flag(clock.gpsFlag.id as string)).toMatchObject({ type: 'GPS_UNAVAILABLE', clockLocation: null, distanceFromJobMeters: null });
  });

  it('flags a clock-out without GPS, and keeps the entry flagged until each of its flags is decided', async () => {
    const clear = await clockIn(SITE);
    expect([clear.gpsFlag, clear.ended.gpsFlag]).toEqual([{ raised: false }, { raised: false }]);

    const clock = await clockIn({ lat: 31.97, lng: -102.1 }, {});
    const [first, second] = [clock.gpsFlag.id as string, clock.ended.gpsFlag.id as string];
    expect(clock.ended).toMatchObject({ status: 'CLOCKED_OUT', gpsFlag: { raised: true, type: 'GPS_UNAVAILABLE', explanationRequired: true } });
    expect(await flag(first)).toMatchObject({ event: 'CLOCK_IN', type: 'OUTSIDE_GEOFENCE' });
    expect(await flag(second)).toMatchObject({ event: 'CLOCK_OUT', status: 'OPEN', workOrder: code, timeEntryId: clock.timeEntryId, clockLocation: null, distanceFromJobMeters: null });
    expect((await prisma.mobileNotification.findFirstOrThrow({ where: { userId, dedupeKey: { startsWith: `gps:${second}` } } })).body).toContain('clock-out');

    const entry = async () => (await call('get', `/hr/time-entries/${clock.timeEntryId}`, undefined, office)).data;
    expect((await call('get', `/hr/gps-flags/${second}`, undefined, office)).data).toMatchObject({ alertBanner: 'GPS SIGNAL UNAVAILABLE AT CLOCK-OUT', at: 'CLOCK_OUT', timeEntryId: clock.timeEntryId, employeeId });
    expect(await entry()).toMatchObject({ gpsFlagged: true, gpsFlags: [{ id: first, noGps: false, at: 'CLOCK_IN' }, { id: second, noGps: true, at: 'CLOCK_OUT' }] });

    await decide(second, 'ACCEPTED');
    expect(await entry()).toMatchObject({ gpsFlagged: true, gpsFlags: [{ id: first }] });
    await decide(first, 'ACCEPTED');
    expect(await entry()).toMatchObject({ gpsFlagged: false, gpsLabel: 'ACCEPTED', gpsFlags: [] });
  });

  it('keeps the time of the explanation, asks again with MORE_INFO, and goes back to the office once answered', async () => {
    const id = (await clockIn({ lat: 31.97, lng: -102.1 })).gpsFlag.id as string;
    expect(await listed(id)).toMatchObject({ decision: 'PENDING', explained: false });
    expect((await explain(id, 'QA first')).data.status).toBe('EXPLAINED');
    const sent = step(await flag(id), 'EXPLANATION_SUBMITTED');
    expect(sent).toBeTruthy();
    expect(await listed(id)).toMatchObject({ decision: 'PENDING', explained: true });

    await decide(id, 'MORE_INFO', { notes: 'QA who approved it?' });
    const asked = await flag(id);
    expect(asked).toMatchObject({ status: 'MORE_INFO', decisionNotes: 'QA who approved it?' });
    expect(step(asked, 'EXPLANATION_SUBMITTED')).toBe(sent);
    const list = (await call('get', '/mobile/v1/gps-flags')).data.items as Json[];
    expect(list.find((row) => row.id === id)?.status).toBe('MORE_INFO');

    expect((await explain(id, 'QA second')).status).toBe(200);
    const answered = await flag(id);
    expect(answered).toMatchObject({ status: 'EXPLAINED', explanation: 'QA second' });
    const again = step(answered, 'EXPLANATION_SUBMITTED');
    expect(again! > sent!).toBe(true);
    expect(await listed(id)).toMatchObject({ decision: 'PENDING', explained: true });

    await decide(id, 'ACCEPTED');
    const done = await flag(id);
    expect(done.status).toBe('RESOLVED');
    expect(step(done, 'EXPLANATION_SUBMITTED')).toBe(again);
  });

  it('refuses an explanation after the decision, and shows why it was rejected', async () => {
    const id = (await clockIn({ lat: 31.97, lng: -102.1 })).gpsFlag.id as string;
    await explain(id, 'QA at the gate', { clientRequestId: `${code}-once` });
    await decide(id, 'REJECTED', { rejectReason: 'POLICY_VIOLATION' });
    const late = await explain(id, 'QA too late');
    expect(late).toMatchObject({ status: 409, error: { code: 'GPS_FLAG_RESOLVED' } });
    // The same call sent again after a lost connection still gets its first answer.
    expect((await explain(id, 'QA at the gate', { clientRequestId: `${code}-once` })).status).toBe(200);
    expect(await flag(id)).toMatchObject({ status: 'RESOLVED', explanation: 'QA at the gate', rejectReason: 'POLICY_VIOLATION' });
  });

  it('gives the photo back', async () => {
    const id = (await clockIn({ lat: 31.97, lng: -102.1 })).gpsFlag.id as string;
    await explain(id, 'QA with photo');
    await prisma.hrGpsFlag.update({ where: { id }, data: { photoLabel: 'https://files.invalid/qa.jpg' } });
    expect((await flag(id)).photoUrl).toBe('https://files.invalid/qa.jpg');
    await prisma.hrGpsFlag.update({ where: { id }, data: { photoLabel: 'IMG_01.JPG' } });
    expect((await flag(id)).photoUrl).toBeNull();
  });
});
