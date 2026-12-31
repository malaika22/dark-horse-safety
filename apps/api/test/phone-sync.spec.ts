import { randomUUID } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { signInAs } from './test-users';

type Data = Record<string, unknown> & { id: string; items: Array<Record<string, unknown>>; devices: Array<Record<string, unknown>>; results: Array<{ ok: boolean }>; settings: object; homeLocation: object };
type Answer = { status: number; data: Data; code?: string };
type OfficeRow = { id: string; status: string; queued: number; failed: number; queueItems: Array<{ itemType: string; detail: string; createdLabel: string; sizeLabel: string; status: string }> };

/** The profile and the sync screens of the phone, and what the office sees of them. Everything is invented. */
describeWithDatabase('profile and sync on the phone', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let admin: string;
  let phone: string;
  let me: { id: string; userId: string };
  const tag = `qa-sync-${randomUUID().slice(0, 8)}`;
  const [one, two] = [`${tag}-1`, `${tag}-2`];

  const call = async (token: string, method: 'get' | 'post' | 'patch', path: string, body: object = {}): Promise<Answer> => {
    const sent = request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${token}`);
    const response = await (method === 'get' ? sent : sent.send(body));
    const { data, error } = response.body as { data: Data; error?: { code?: string } };
    return { status: response.status, data, code: error?.code };
  };
  const mobile = (method: 'get' | 'post' | 'patch', path: string, body?: object) => call(phone, method, `/mobile/v1${path}`, body);
  const office = async (deviceId: string) => ((await call(admin, 'get', `/settings/mobile-sync?q=${deviceId}`)).data.items as unknown as OfficeRow[])[0];
  const register = (deviceId: string) => mobile('post', '/devices', { deviceId, platform: 'android', appVersion: '1.0.0' });
  const failing = (clientRequestId: string) => ({ clientRequestId, type: 'RESUME', payload: {} });
  const cleanUp = async () => {
    await prisma.fieldDevice.deleteMany({ where: { deviceId: { startsWith: 'qa-sync-' } } });
    await prisma.mobileDevice.deleteMany({ where: { userId: me.userId } });
    await prisma.supervisorMessage.deleteMany({ where: { userId: me.userId, subject: 'App access' } });
    await prisma.homeLocationChangeRequest.deleteMany({ where: { userId: me.userId } });
    await prisma.mobileProfile.deleteMany({ where: { userId: me.userId } });
    await prisma.employee.update({ where: { id: me.id }, data: { mobileAppAccess: true, defaultTimeCategory: null } });
  };

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    [admin, phone] = [await signInAs(app, 'ADMIN'), await signInAs(app, 'TECHNICIAN_2')];
    const employee = await prisma.employee.findUniqueOrThrow({ where: { code: 'QA-TECH-TWO' } });
    me = { id: employee.id, userId: employee.userId! };
    await cleanUp();
    for (const id of [one, two]) await register(id);
  });
  afterAll(async () => {
    if (me) await cleanUp();
    await app?.close();
  });

  it('keeps the settings one by one and shows the badge', async () => {
    const start = { defaultTimeCategory: 'REGULAR', defaultNonBillableReason: null, notificationsEnabled: true, autoSync: true, syncEveryMinutes: 15 };
    expect((await mobile('get', '/me')).data).toMatchObject({ status: 'ACTIVE', settings: start });
    expect((await mobile('patch', '/me/settings', { autoSync: false })).data).toEqual({ ...start, autoSync: false });
    expect((await mobile('patch', '/me/settings', { syncEveryMinutes: 30 })).data).toEqual({ ...start, autoSync: false, syncEveryMinutes: 30 });
    expect((await mobile('patch', '/me/settings', { syncEveryMinutes: 1 })).status).toBe(400);
  });

  it('uses the chosen reason at a non-billable clock-in, and asks for one without it', async () => {
    const clockIn = () => mobile('post', '/clock/in', { clientRequestId: randomUUID() });
    await mobile('patch', '/me/settings', { defaultTimeCategory: 'NON_BILLABLE' });
    expect(await clockIn()).toMatchObject({ status: 400, code: 'VALIDATION_ERROR' });
    await mobile('patch', '/me/settings', { defaultNonBillableReason: ' Safety training ' });
    expect((await clockIn()).status).toBeLessThan(300);
    const entry = await prisma.timeEntry.findFirstOrThrow({ where: { employeeId: me.id }, orderBy: { createdAt: 'desc' } });
    expect(entry).toMatchObject({ category: 'NON_BILLABLE', nonBillableReason: 'Safety training' });
    await prisma.timeEntry.delete({ where: { id: entry.id } });
    expect((await mobile('patch', '/me/settings', { defaultTimeCategory: 'REGULAR', defaultNonBillableReason: '' })).data).toMatchObject({ defaultNonBillableReason: null });
  });

  it('says whether the office approved the home address', async () => {
    const home = { address: `${tag} home`, lat: 31.9, lng: -102 };
    await call(phone, 'get', '/mobile/v1/me');
    await request(app.getHttpServer()).put('/mobile/v1/me/home-location').set('Authorization', `Bearer ${phone}`).send(home).expect(200);
    expect((await mobile('get', '/me')).data.homeLocation).toMatchObject({ address: home.address, verified: false });
    const { data } = await mobile('post', '/me/home-location/change-requests', { ...home, address: `${tag} new home`, reason: 'Relocated' });
    expect((await call(admin, 'post', `/operations/tech-messages/${data.id}/approve`)).status).toBeLessThan(300);
    expect((await mobile('get', '/me')).data.homeLocation).toMatchObject({ address: `${tag} new home`, verified: true });
  });

  it('lists a failed event under the phone that sent it, until it goes through', async () => {
    const id = randomUUID();
    expect((await mobile('post', '/clock/sync', { deviceId: one, events: [failing(id)] })).data.results).toEqual([expect.objectContaining({ ok: false })]);
    expect(await office(one)).toMatchObject({ status: 'ITEM_FAILED', failed: 1, queueItems: [{ itemType: 'RESUME', status: 'FAILED' }] });
    expect(await office(two)).toMatchObject({ failed: 0 });
    // The same event again is one item, not two.
    await mobile('post', '/clock/sync', { deviceId: one, events: [failing(id)] });
    expect((await mobile('get', '/sync/status')).data.failedCount).toBe(1);
    await prisma.fieldDeviceQueueItem.updateMany({ where: { clientRequestId: id }, data: { clientRequestId: `${id}-in` } });
    await mobile('post', '/clock/sync', { deviceId: one, events: [{ clientRequestId: `${id}-in`, type: 'CLOCK_IN', payload: {} }] });
    expect((await mobile('get', '/sync/status')).data).toMatchObject({ failedCount: 0, pendingCount: 0 });
    expect(await office(one)).toMatchObject({ status: 'UP_TO_DATE', queueItems: [] });
    await prisma.timeEntry.deleteMany({ where: { employeeId: me.id, clockOutAt: null } });
  });

  it('shows the office what the phone holds, in yard time, and what the office asked for', async () => {
    const items = [
      { clientRequestId: 'a', type: 'FORM_SUBMISSION', status: 'FAILED', relatedTo: 'JSA, WO-1', createdAt: '2026-11-07T19:11:00.000Z', errorMessage: 'Server timeout', sizeBytes: 2048 },
      { clientRequestId: 'b', type: 'PHOTO', status: 'QUEUED', createdAt: '2026-11-07T19:12:00.000Z' },
    ];
    const answer = await mobile('post', '/sync/report', { deviceId: two, items });
    expect(answer).toMatchObject({ status: 200, data: { pendingCount: 1, failedCount: 1, syncRequested: false } });
    const row = await office(two);
    expect(row).toMatchObject({ status: 'ITEM_FAILED', queued: 1, failed: 1 });
    expect(row.queueItems).toEqual(expect.arrayContaining([
      expect.objectContaining({ itemType: 'FORM SUBMISSION', detail: 'JSA, WO-1 · Server timeout', createdLabel: 'NOV 7, 1:11 PM', sizeLabel: '2 KB' }),
      expect.objectContaining({ itemType: 'PHOTO', status: 'QUEUED' }),
    ]));
    // The office cannot empty a phone: it asks, and the items stay.
    expect((await call(admin, 'post', `/settings/mobile-sync/${row.id}/force`)).data).toMatchObject({ deferred: true });
    expect(await office(two)).toMatchObject({ queued: 1, failed: 1 });
    expect((await mobile('get', '/sync/status')).data.syncRequested).toBe(true);
    expect((await mobile('post', '/sync/report', { deviceId: two, items: [] })).data).toMatchObject({ pendingCount: 0, failedCount: 0, syncRequested: false });
    expect(await office(two)).toMatchObject({ status: 'UP_TO_DATE', queueItems: [] });
  });

  it('refuses a phone that is not registered to this person', async () => {
    expect(await mobile('post', '/sync/report', { deviceId: `${tag}-other`, items: [] })).toMatchObject({ status: 404, code: 'DEVICE_NOT_REGISTERED' });
  });

  it('marks the phone as signed out at logout, and only for its own person', async () => {
    const stranger = await signInAs(app, 'TECHNICIAN');
    await call(stranger, 'post', '/mobile/v1/auth/logout', { deviceId: two });
    expect((await mobile('get', '/sync/status')).data.devices).toHaveLength(2);
    const summary = async () => (await call(admin, 'get', '/settings/mobile-sync')).data.summary as Record<string, number>;
    const before = await summary();
    await mobile('post', '/auth/logout', { deviceId: two });
    // Listed, but nothing the office has to look at.
    expect(await summary()).toMatchObject({ devices: before.devices, offline: before.offline, attention: before.attention });
    expect((await call(admin, 'get', `/settings/mobile-sync?q=${two}&status=OFFLINE`)).data.items).toEqual([expect.objectContaining({ statusLabel: 'SIGNED OUT' })]);
    expect((await mobile('get', '/sync/status')).data.devices).toEqual([expect.objectContaining({ deviceId: one })]);
    expect((await prisma.fieldDevice.findFirstOrThrow({ where: { deviceId: two } })).sessionLabel).toMatch(/signed out/i);
  });

  it('lets a person without app access ask for it, once, and do nothing else', async () => {
    expect(await mobile('post', '/me/access-requests')).toMatchObject({ status: 409, code: 'ACCESS_ALREADY_ON' });
    await prisma.employee.update({ where: { id: me.id }, data: { mobileAppAccess: false } });
    expect(await mobile('get', '/me')).toMatchObject({ status: 403, code: 'MOBILE_ACCESS_DISABLED' });
    const [first, second] = await Promise.all([mobile('post', '/me/access-requests'), mobile('post', '/me/access-requests')]);
    expect(first).toMatchObject({ status: 201, data: { status: 'SENT', reviewer: null } });
    expect(second.data.id).toBe(first.data.id);
    expect((await call(admin, 'post', `/operations/tech-messages/${first.data.id}/done`, { note: 'Turned on.' })).status).toBeLessThan(300);
    expect((await mobile('get', '/me/access-requests')).data.items).toEqual([expect.objectContaining({ status: 'HANDLED', decisionNote: 'Turned on.' })]);
    await prisma.employee.update({ where: { id: me.id }, data: { mobileAppAccess: true } });
  });
});
