import { randomBytes } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { signInAs } from './test-users';

type Choice = { value: string; label: string; n: number };
type Shown = Record<string, unknown> & { items: Shown[]; total: number; choices: Record<string, Choice[]> };

/** Assets, Truck stock, Missing and Customers' equipment through the office's routes. All values are invented. */
describeWithDatabase('the Fleet lists', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const tokens: Record<string, string> = {};
  const tag = randomBytes(5).toString('hex').toUpperCase();
  const truck = `QA-TR-${tag}`;
  const yard = `QA-YARD-${tag}`;
  const other = `QA-YARD2-${tag}`;
  const asset = `QA-AS-${tag}`;
  const clientDevice = `COE-H-${tag}`;
  const form = `2099 ${tag}-TIR`;

  const call = async (method: 'get' | 'post' | 'patch', path: string, body?: object, as = 'SUPERVISOR') => {
    const sent = request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${tokens[as]}`);
    const answer = await (body ? sent.send(body) : sent);
    return { status: answer.status, data: (answer.body as { data: Shown }).data, message: JSON.stringify(answer.body) };
  };
  const ok = async (method: 'get' | 'post' | 'patch', path: string, body?: object) => {
    const answer = await call(method, path, body);
    if (answer.status >= 300) throw new Error(`${method} ${path} was refused with ${answer.status} ${answer.message}`);
    return answer.data;
  };
  /** Every number next to a filter value is the number of rows that value gives. */
  const countsMatch = async (path: string, params: Record<string, string>, names: Record<string, string> = {}) => {
    const url = (more: Record<string, string>) => `${path}?${new URLSearchParams({ ...params, ...more, pageSize: '1' }).toString()}`;
    const { choices } = await ok('get', url({}));
    for (const [key, values] of Object.entries(choices))
      for (const { value, n } of values.slice(0, 4)) {
        if (['NOT_RECOVERED', 'TRACKED', 'NONE'].includes(value)) continue;
        expect([key, value, (await ok('get', url({ [names[key] ?? key]: value }))).total]).toEqual([key, value, n]);
      }
  };

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    for (const role of ['SUPERVISOR', 'OPERATOR'] as const) tokens[role] = await signInAs(app, role);
    for (const name of [yard, other]) await ok('post', '/fleet/trucks/locations', { name, type: 'YARD' });
    await prisma.$executeRaw`INSERT INTO "FleetTruckProfile" (id, name, documents, inventory, audit, movements, "updatedAt")
      VALUES (${`qa-${truck}`}, ${truck}, '[]'::jsonb, ${JSON.stringify([
        { id: `a-${tag}`, item: `QA TAPE ${tag}`, qty: 1, countNote: '1/2 a roll', countedAt: '2099-01-04', tracked: true, documents: [] },
        { id: `b-${tag}`, item: `QA SMOKE ${tag}`, qty: 0, countedAt: '2099-01-04', tracked: true, documents: [] },
      ])}::jsonb, '[]'::jsonb, '[]'::jsonb, NOW())`;
    await prisma.handoffRecord.create({
      data: { dataset: 'supp_truck_consumables', recordKey: form, payload: { truck_asset_number: truck, submission_number: form, submission_date: '2099-01-04T00:00:00', employee_name: 'QA COUNTER', form_name: 'TRUCK INVENTORY REPORT', fields: {} } },
    });
    await prisma.customerOwnedEquipment.create({
      data: { code: clientDevice, description: `QA DEVICE · ${tag}`, type: 'MONITOR INSPECTION', customerName: 'QA Oil, LLC', wellSite: 'Qa 1', serial: `Sn-${tag}`, lastInspectionResult: 'FAIL', lastInspectionAt: new Date('2026-01-05T00:00:00Z'), nextDueAt: new Date('2027-01-05T00:00:00Z'), status: 'NEEDS_REVIEW', formName: 'MONITOR INSPECTION' },
    });
  });

  // Only what this file made.
  afterAll(async () => {
    if (prisma) {
      const devices = await prisma.customerOwnedEquipment.findMany({ where: { serial: { contains: tag, mode: 'insensitive' } }, select: { id: true } });
      const ids = devices.map((row) => row.id);
      await prisma.$executeRaw`DELETE FROM "FleetCustomerOwnedExtra" WHERE "equipmentId" = ANY(${ids}::text[])`;
      await prisma.customerOwnedEquipment.deleteMany({ where: { id: { in: ids } } });
      await prisma.unaccountedAsset.deleteMany({ where: { assetCode: asset } });
      await prisma.fleetCalibration.deleteMany({ where: { assetCode: asset } });
      await prisma.handoffRecord.deleteMany({ where: { recordKey: form } });
      await prisma.$executeRaw`DELETE FROM "FleetAssetProfile" WHERE "assetCode" = ${asset}`;
      await prisma.$executeRaw`DELETE FROM "FleetTruckProfile" WHERE name = ANY(${[truck, yard, other]}::text[])`;
      await prisma.$executeRaw`DELETE FROM "FleetLocation" WHERE name = ANY(${[yard, other]}::text[])`;
    }
    await app?.close();
  });

  it('adds an asset without a price, moves it with who has it untouched, and undoes the move', async () => {
    const refused = await call('post', '/fleet/assets', { assetCode: asset });
    expect(refused).toMatchObject({ status: 400 });
    expect(refused.message).toContain('Pick the truck or yard');
    await ok('post', '/fleet/assets', { assetCode: asset, name: 'QA HOSE', category: 'QA TYPE', home: yard, calibrationRequired: 'NO' });
    await ok('post', `/fleet/assets/${asset}/checkout`, { technician: 'QA HOLDER' });
    await ok('post', `/fleet/assets/${asset}/move`, { to: other, reason: 'QA REASON', notes: 'QA NOTE' });
    const held = async () => ((await ok('get', `/fleet/assets/${asset}`)).asset as Shown);
    expect(await held()).toMatchObject({ home: other, checkedOutTo: 'QA HOLDER' });
    await ok('post', `/fleet/assets/${asset}/move/undo`, { from: yard, to: other });
    expect(await held()).toMatchObject({ home: yard, checkedOutTo: 'QA HOLDER' });
    await ok('post', `/fleet/assets/${asset}/check-in`);
    const [profile] = await prisma.$queryRaw<Array<{ movements: Array<{ why: string }> }>>`SELECT movements FROM "FleetTruckProfile" WHERE name = ${other}`;
    expect(profile.movements.map((move) => move.why)).toContain('QA REASON: QA NOTE');
  });

  it('counts the Assets list as it filters it, and the statuses add up to the whole list', async () => {
    const list = await ok('get', '/fleet/assets/list?pageSize=1');
    expect(list.items).toHaveLength(1);
    expect(list.total).toBe(list.all);
    expect(list.choices.status.reduce((sum, { n }) => sum + n, 0)).toBe(list.total);
    await countsMatch('/fleet/assets/list', {});
    await countsMatch('/fleet/assets/list', { q: asset });
    expect((await ok('get', `/fleet/assets/list?q=${asset}`)).items[0]).toMatchObject({ assetCode: asset, equipmentType: 'QA TYPE' });
    expect((await ok('get', '/fleet/assets/types')) as unknown).toContain('QA TYPE');
    // The phone and the pick lists still get every asset at once.
    expect((await ok('get', '/fleet/assets')).items).toHaveLength(list.total);
  });

  it('takes an asset out of service only with a reason, by a manager', async () => {
    const body = { codes: [asset], action: 'OUT_OF_SERVICE' };
    expect((await call('post', '/fleet/assets/bulk', body)).status).toBe(400);
    expect((await call('post', '/fleet/assets/bulk', { ...body, reason: 'QA LEAKS' }, 'OPERATOR')).status).toBe(403);
    await ok('post', '/fleet/assets/bulk', { ...body, reason: 'QA LEAKS' });
    const { items } = await ok('get', `/fleet/assets/list?q=${asset}&status=OUT_OF_SERVICE`);
    expect(items[0]).toMatchObject({ exceptions: ['OUT_OF_SERVICE'] });
    expect((await ok('get', `/fleet/assets/${asset}`)).asset).toMatchObject({ notes: 'OUT OF SERVICE: QA LEAKS' });
  });

  it('saves only what was sent, and starts no calibration for a note or for going back in service', async () => {
    const calibrations = () => prisma.fleetCalibration.count({ where: { assetCode: asset } });
    await ok('patch', `/fleet/assets/${asset}`, { status: 'READY' });
    await ok('patch', `/fleet/assets/${asset}`, { calibrationRequired: 'YES' });
    const before = await calibrations();
    await ok('post', '/fleet/assets/bulk', { codes: [asset], action: 'OUT_OF_SERVICE', reason: 'QA AGAIN' });
    await prisma.fleetCalibration.deleteMany({ where: { assetCode: asset } });
    const saved = await ok('patch', `/fleet/assets/${asset}`, { notes: 'QA ONLY A NOTE' });
    expect(saved.asset).toMatchObject({ name: 'QA HOSE', home: yard, status: 'OUT OF SERVICE', notes: 'QA ONLY A NOTE' });
    expect((await ok('patch', `/fleet/assets/${asset}`, { status: 'READY' })).asset).toMatchObject({ status: 'READY', home: yard });
    expect([before, await calibrations()]).toEqual([1, 0]);
    expect((await call('patch', `/fleet/assets/${asset}`, { name: ' ' })).status).toBe(400);
  });

  it('lists a missing asset, filters it, and writes it off only with a reason', async () => {
    const { id } = await ok('post', '/fleet/unaccounted/report', { assetCode: asset, assetLabel: 'QA HOSE', lastTruck: truck });
    await countsMatch('/fleet/unaccounted', {});
    const open = await ok('get', `/fleet/unaccounted?truck=${truck}&status=OPEN`);
    expect(open.items).toMatchObject([{ assetCode: asset, lastTruck: truck }]);
    expect((await ok('get', `/fleet/unaccounted?truck=${truck}&to=2020-01-01&q=${asset}`)).total).toBe(0);
    expect((await call('post', `/fleet/unaccounted/${String(id)}/write-off`, { reason: ' ' })).status).toBe(400);
    await ok('post', `/fleet/unaccounted/${String(id)}/write-off`, { reason: 'QA RUN OVER' });
    const [row] = (await ok('get', `/fleet/unaccounted?truck=${truck}&status=WRITTEN_OFF`)).items;
    expect((row.history as Array<{ entry: string }>).at(-1)?.entry).toBe('WRITTEN OFF: QA RUN OVER');
  });

  it('says who counted a stock line and on which form, and keeps the form\'s answer when the office counts again', async () => {
    const lines = async (more = '') => (await ok('get', `/fleet/trucks/stock?truck=${truck}${more}`)).items;
    const href = `/forms/${encodeURIComponent(`asset~${form}`)}`;
    expect(await lines('&show=ON')).toMatchObject([{ countedBy: 'QA COUNTER', formNumber: form, formHref: href, countNote: '1/2 a roll' }]);
    expect(await lines('&show=OFF')).toHaveLength(1);
    const [line] = await lines('&show=ON');
    await ok('patch', `/fleet/trucks/${String(line.placeId)}/inventory/a-${tag}`, { qty: 4 });
    const [now] = await lines('&show=ON');
    expect(now).toMatchObject({ qty: 4, countNote: null, formHref: href, formCount: { qty: 1, note: '1/2 a roll', countedAt: '2099-01-04' } });
    expect(now.countedBy).not.toBe('QA COUNTER');
    await ok('patch', `/fleet/trucks/${String(line.placeId)}/inventory/b-${tag}`, { tracked: false });
    expect(await lines()).toHaveLength(1);
    expect(await lines('&show=UNTRACKED')).toMatchObject([{ id: `b-${tag}` }]);
    await countsMatch('/fleet/trucks/stock', {});
  });

  it('keeps every check of a customer\'s device, and counts the device once', async () => {
    const list = (more = '') => ok('get', `/fleet/customer-owned?q=${tag}${more}`);
    const before = await prisma.customerOwnedEquipment.findUniqueOrThrow({ where: { code: clientDevice } });
    const { total } = await ok('get', '/fleet/customer-owned?pageSize=1');
    expect((await list('&result=FAIL')).items).toMatchObject([{ code: clientDevice, clientRecord: true }]);
    const add = (id: string, body: object, as?: string) => call('post', `/fleet/customer-owned/${id}/checks`, body, as);
    expect((await add(before.id, { date: '2026-06-01', result: 'PASS' }, 'OPERATOR')).status).toBe(403);
    expect((await add(before.id, { date: '2026-06-01', result: 'MAYBE' })).status).toBe(400);
    const made = (await add(before.id, { date: '2026-06-01', result: 'PASS', notes: 'QA FIXED' })).data;
    expect((made.nextDueAt as string).slice(0, 10)).toBe('2027-06-01');
    // A second one on the new record, and one written down late: both belong to the same device.
    await add(String(made.id), { date: '2026-08-01', result: 'FAIL' });
    await add(before.id, { date: '2026-02-01', result: 'PASS' });

    expect(await prisma.customerOwnedEquipment.findUniqueOrThrow({ where: { code: clientDevice } })).toEqual(before);
    const shown = await list();
    expect(shown.items).toMatchObject([{ lastInspectionResult: 'FAIL', lastInspectionAt: '2026-08-01T00:00:00.000Z', serial: `Sn-${tag}` }]);
    expect((await ok('get', '/fleet/customer-owned?pageSize=1')).total).toBe(total);
    const { checks } = await ok('get', `/fleet/customer-owned/${String(shown.items[0].id)}`);
    expect((checks as Array<{ lastInspectionAt: string }>).map((check) => check.lastInspectionAt.slice(0, 10))).toEqual(['2026-08-01', '2026-06-01', '2026-02-01', '2026-01-05']);
    await countsMatch('/fleet/customer-owned', {}, { customer: 'customerId' });
  });

  it('gives a new device with a check its next date a year later', async () => {
    const made = await ok('post', '/fleet/customer-owned/records', { name: 'QA DETECTOR', customerName: 'QA Oil, LLC', serial: `NEW-${tag}`, lastInspected: '2024-02-29', lastResult: 'PASS' });
    expect((made.nextDueAt as string).slice(0, 10)).toBe('2025-02-28');
  });

  it('never changes a check, and on the client\'s device only the link, notes and service state', async () => {
    const before = await prisma.customerOwnedEquipment.findUniqueOrThrow({ where: { code: clientDevice } });
    const shown = { name: before.description, type: before.type!, customerName: before.customerName, serial: before.serial!, location: before.wellSite };
    const save = (body: object) => call('patch', `/fleet/customer-owned/${before.id}`, { ...shown, ...body });
    expect(await save({ serial: 'QA-OTHER' })).toMatchObject({ status: 409 });
    expect(await save({ lastInspected: '2026-09-09' })).toMatchObject({ status: 409 });
    expect(await save({ notes: 'QA NOTE', operationalStatus: 'OUT OF SERVICE' })).toMatchObject({ status: 200, data: { notes: 'QA NOTE', statusLabel: 'OUT OF SERVICE' } });
    expect(await prisma.customerOwnedEquipment.findUniqueOrThrow({ where: { code: clientDevice } })).toEqual(before);
  });
});
