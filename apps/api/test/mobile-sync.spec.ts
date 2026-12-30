import { randomUUID } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { signInAs, type QaName } from './test-users';

type Device = { id: string; technician: string; status: string; queued: number; failed: number; queueItems: Array<{ status: string; errorCode: string | null }>; incidents: Array<{ code: string }> };
type Page = { items: Device[]; total: number; crews: string[]; summary: Record<'devices' | 'upToDate' | 'queued' | 'failed' | 'offline', number> };
type Incident = { message: string; discarded: boolean; discardReason: string | null; device: { id: string }; items: unknown[]; steps: Array<{ id: string; done: boolean }>; attempts: Array<{ message: string }>; cases: unknown[] };

/** Settings → Integrations → Mobile sync: all it shows and does, on made-up devices (no real phone has signed in yet). */
describeWithDatabase('the Mobile sync tab of Integrations', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const tag = `QASYNC${randomUUID().slice(0, 8)}`.toUpperCase();
  const code = `${tag}-MS`;
  const tokens: Partial<Record<QaName, string>> = {};
  const ids: Record<string, string> = {};

  const send = (method: 'get' | 'post' | 'patch', path: string, name: QaName = 'ADMIN', body?: object) =>
    request(app.getHttpServer())[method](`/settings/${path}`).set('Authorization', `Bearer ${tokens[name]}`).send(body);
  const get = async <T>(path: string, name: QaName = 'OPERATOR') => ((await send('get', path, name).expect(200)).body as { data: T }).data;
  const names = async (query: string) => (await get<Page>(`mobile-sync?q=${tag}&${query}`)).items.map(({ technician }) => technician.replace(`${tag} `, ''));
  const device = async (key: string) => (await get<Page>(`mobile-sync?q=${tag}&pageSize=100`)).items.find(({ id }) => id === ids[key])!;

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    for (const name of ['ADMIN', 'SUPERVISOR', 'OPERATOR', 'TECHNICIAN'] as const) tokens[name] = await signInAs(app, name);
    const queue = (status: string, errorCode?: string) => ({ itemType: 'PHOTO', detail: `${tag} FORM`, createdLabel: 'JAN 5', sizeLabel: '2 MB', status, errorCode });
    const make = async (key: string, status: string, syncAge: number, appVersion: string, items: Array<ReturnType<typeof queue>>) => {
      const count = (wanted: string) => items.filter((item) => item.status === wanted).length;
      const row = await prisma.fieldDevice.create({
        data: {
          code: `${tag}-${key}`, technician: `${tag} ${key}`, truck: `TRUCK ${key}`, deviceId: `${tag}-${key}`, status, statusLabel: status.replace(/_/g, ' '), syncAge, appVersion,
          lastSyncLabel: `${syncAge}H AGO`, crew: `${tag} CREW ${key === 'A' ? 1 : 2}`, failed: count('FAILED'), queued: count('QUEUED'),
          queueItems: { create: items }, history: { create: { whenLabel: 'JAN 5', title: 'SIGNED IN', status: 'SYNCED' } },
        },
      });
      ids[key] = row.id;
    };
    // 9999 is above any real version, so A is the one with the latest app.
    await make('A', 'UP_TO_DATE', 0, '9999.0.0', []);
    await make('B', 'OFFLINE', 30, '1.0.0', [queue('QUEUED'), queue('QUEUED')]);
    await make('C', 'ITEM_FAILED', 2, '1.0.0', [queue('FAILED', code), queue('QUEUED')]);
    await prisma.syncIncident.create({
      data: {
        code, deviceId: ids.C, message: `${tag} TOO LARGE`, occurredLabel: 'JAN 5', attemptCount: 1, statusNote: 'FAILED', retryMode: 'MANUAL', workOrder: `${tag}-W`, queuedWith: '1 PHOTO', deviceLine: `${tag}-C`,
        items: { create: { itemType: 'PHOTO', detail: `${tag} FORM`, createdLabel: 'JAN 5', sizeLabel: '2 MB' } },
        steps: { create: { number: 1, text: 'RETAKE THE PHOTO' } },
        attempts: { create: { timeLabel: 'JAN 5', message: 'FIRST TRY' } },
      },
    });
  });
  // The queue, history, errors and resets go with their device.
  afterAll(async () => {
    if (prisma) await prisma.fieldDevice.deleteMany({ where: { code: { startsWith: tag } } });
    await app?.close();
  });

  it('is what the card on Integrations opens, also where the row was stored before the move', async () => {
    const card = { code: 'INT-01', href: '/settings/integrations?tab=mobile-sync' };
    await get('integrations');
    await prisma.dataIntegration.update({ where: { code: 'INT-01' }, data: { href: '/settings/mobile-sync' } });
    expect((await get<{ items: unknown[] }>('integrations')).items).toEqual(expect.arrayContaining([expect.objectContaining(card)]));
    await prisma.dataIntegration.update({ where: { code: 'INT-01' }, data: { href: card.href } });
  });

  it('lists every device with its queue and errors, for every office role', async () => {
    for (const role of ['ADMIN', 'SUPERVISOR', 'OPERATOR'] as const) {
      const { items, total, summary, crews } = await get<Page>(`mobile-sync?q=${tag}`, role);
      expect([role, total, items.map(({ queueItems, incidents }) => [queueItems.length, incidents.length])]).toEqual([role, 3, [[2, 0], [2, 1], [0, 0]]]);
      expect(summary.devices).toBe(await prisma.fieldDevice.count());
      expect(crews).toEqual(expect.arrayContaining([`${tag} CREW 1`, `${tag} CREW 2`]));
    }
    await send('get', 'mobile-sync', 'TECHNICIAN').expect(403);
  });

  it('filters, sorts and pages as before', async () => {
    expect(await names('status=UP_TO_DATE')).toEqual(['A']);
    expect(await names('status=OFFLINE')).toEqual(['B']);
    expect(await names('status=ITEM_FAILED')).toEqual(['C']);
    expect(await names('status=QUEUED')).toEqual(['B', 'C']);
    expect(await names(`crew=${encodeURIComponent(`${tag} CREW 2`)}`)).toEqual(['B', 'C']);
    expect(await names('version=LATEST')).toEqual(['A']);
    expect(await names('version=OUTDATED')).toEqual(['B', 'C']);
    expect(await names('sort=LAST_SYNC')).toEqual(['A', 'C', 'B']);
    expect(await names('sort=TECHNICIAN&pageSize=2&page=2')).toEqual(['C']);
  });

  it('opens a device history and an error with its steps, tries and known cases', async () => {
    expect((await get<{ events: unknown[] }>(`mobile-sync/${ids.A}/history`)).events).toEqual([expect.objectContaining({ title: 'SIGNED IN' })]);
    const error = await get<Incident>(`mobile-sync/errors/${code}`);
    expect(error).toMatchObject({ message: `${tag} TOO LARGE`, device: { id: ids.C } });
    expect([error.items.length, error.steps.length, error.attempts.length, error.cases.length]).toEqual([1, 1, 1, await prisma.syncErrorCase.count()]);
  });

  it('keeps every action for admins only', async () => {
    const step = (await get<Incident>(`mobile-sync/errors/${code}`)).steps[0].id;
    const actions = [
      ['patch', `mobile-sync/errors/${code}/steps/${step}`, { done: true }],
      ['post', `mobile-sync/errors/${code}/retry`, {}],
      ['post', `mobile-sync/errors/${code}/discard`, { reason: 'SENT TWICE' }],
      ['post', 'mobile-sync/force', { ids: [ids.B] }],
      ['post', 'mobile-sync/contact', { ids: [ids.B] }],
      ['post', `mobile-sync/${ids.B}/force`, {}],
      ['post', `mobile-sync/${ids.B}/contact`, {}],
      ['post', `mobile-sync/${ids.B}/reset`, { reason: 'DEVICE REPLACED' }],
    ] as const;
    for (const [method, path, body] of actions) await send(method, path, 'SUPERVISOR', body).expect(403);
    for (const [method, path, body] of actions) expect([path, (await send(method, path, 'ADMIN', body)).status]).toEqual([path, method === 'patch' ? 200 : 201]);

    const error = await get<Incident>(`mobile-sync/errors/${code}`);
    expect(error).toMatchObject({ discarded: true, discardReason: 'SENT TWICE', steps: [{ done: true }] });
    expect(error.attempts).toHaveLength(4);
    expect(await device('C')).toMatchObject({ failed: 0, queued: 1 });
    // Offline: the force waits for the device; the reset empties its queue.
    expect((await get<{ events: Array<{ title: string }> }>(`mobile-sync/${ids.B}/history`)).events.map(({ title }) => title).sort()).toEqual(['DEVICE RESET', 'FORCE SYNC REQUESTED', 'FORCE SYNC REQUESTED', 'SIGNED IN']);
    expect(await device('B')).toMatchObject({ status: 'UP_TO_DATE', queued: 0, queueItems: [] });
  });
});
