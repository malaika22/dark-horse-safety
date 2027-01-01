import { randomBytes } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { signInAs } from './test-users';

type Answer = {
  status: number;
  body: { error?: { code?: string }; data?: unknown };
};
type Shown = Record<string, unknown>;

/** A client's fleet rows through the office's own routes: a move, an asset edit and a repair step never rewrite them. All values are invented. */
describeWithDatabase('client fleet rows stay as the client wrote them', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let token: string;
  const tag = randomBytes(6).toString('hex').toUpperCase();
  const client = `QA-CL-${tag}`;
  const own = `QA-AP-${tag}`;
  const codes = [client, own];
  const places = ['1', '2', '3'].map((n) => `QA-YARD-${tag}-${n}`);
  const [first, second, third] = places;
  let ids: { inspection: string; calibration: string; repair: string };

  const call = async (method: 'get' | 'post' | 'patch', path: string, body?: object): Promise<Answer> => {
    const sent = request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${token}`);
    const answer = await (body ? sent.send(body) : sent);
    return { status: answer.status, body: answer.body as Answer['body'] };
  };
  const ok = async (method: 'get' | 'post' | 'patch', path: string, body?: object) => {
    const answer = await call(method, path, body);
    if (answer.status >= 300) throw new Error(`${method} ${path.split('/').slice(0, 3).join('/')} was refused with ${answer.status} ${answer.body.error?.code ?? ''}`);
    return answer.body.data as Shown;
  };
  /** Every column of this asset's rows as Postgres prints them. */
  const rows = async (assetCode: string) => {
    const read = (table: string, without = '') =>
      prisma.$queryRawUnsafe<Array<{ row: string }>>(`SELECT (to_jsonb(t) ${without})::text AS row FROM "${table}" t WHERE "assetCode" = $1 AND code LIKE '%-H-%' ORDER BY id`, assetCode);
    return {
      inspections: await read('FleetInspection'),
      calibrations: await read('FleetCalibration'),
      // A repair's status, vendor and such are our own steps; what the client wrote is the rest.
      repairs: await read('FleetRepairRequest', `- ARRAY['status', 'updatedAt', 'priority', 'vendorName', 'assignedName', 'etaAt', 'etaLabel', 'purchaseOrder']`),
    };
  };

  const seed = async (assetCode: string, mark: string) => {
    const base = { assetCode, assetLabel: 'QA MONITOR', parentTruck: first };
    const inspection = await prisma.fleetInspection.create({
      data: { ...base, code: `INS-${mark}${tag}`, inspectorName: 'QA INSPECTOR', inspectedAt: new Date('2026-09-01T00:00:00Z'), result: 'FAILED', status: 'NEEDS_REVIEW' },
    });
    const calibration = await prisma.fleetCalibration.create({
      data: { ...base, code: `CAL-${mark}${tag}`, model: 'QA MODEL', serial: 'QA-SN-1', lastCalAt: new Date('2026-06-01T00:00:00Z'), nextDueAt: new Date('2026-07-02T00:00:00Z'), frequencyDays: 31, result: 'PASS', status: 'OVERDUE' },
    });
    const repair = await prisma.fleetRepairRequest.create({
      data: { ...base, code: `REP-${mark}${tag}`, issue: 'QA ISSUE', reportedAt: new Date('2026-09-02T00:00:00Z'), status: 'OPEN', priority: 'MEDIUM' },
    });
    await prisma.$executeRaw`INSERT INTO "FleetAssetProfile" (id, "assetCode", profile, "updatedAt")
      VALUES (${`qa-${assetCode}`}, ${assetCode}, ${JSON.stringify({ current_truck: first, serial_number: 'QA-SN-1' })}::jsonb, NOW())`;
    return { inspection: inspection.id, calibration: calibration.id, repair: repair.id };
  };

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    token = await signInAs(app, 'SUPERVISOR');
    // A move goes to a known place only.
    for (const name of places) await ok('post', '/fleet/trucks/locations', { name, type: 'YARD' });
    ids = await seed(client, 'H-');
    await seed(own, 'QA');
  });

  // Only what this file made.
  afterAll(async () => {
    if (prisma) {
      const where = { assetCode: { in: codes } };
      const of = async (table: 'fleetRepairRequest' | 'fleetCalibration') =>
        (table === 'fleetRepairRequest' ? await prisma.fleetRepairRequest.findMany({ where, select: { id: true } }) : await prisma.fleetCalibration.findMany({ where, select: { id: true } })).map((row) => row.id);
      await prisma.$executeRaw`DELETE FROM "FleetRepairDetail" WHERE "repairId" = ANY(${await of('fleetRepairRequest')}::text[])`;
      await prisma.$executeRaw`DELETE FROM "FleetCalibrationExtra" WHERE "calibrationId" = ANY(${await of('fleetCalibration')}::text[])`;
      await prisma.fleetRepairRequest.deleteMany({ where });
      await prisma.fleetCalibration.deleteMany({ where });
      await prisma.fleetInspection.updateMany({ where, data: { parentInspectionId: null, reInspectionId: null } });
      await prisma.fleetInspection.deleteMany({ where });
      await prisma.$executeRaw`DELETE FROM "FleetAssetProfile" WHERE "assetCode" = ANY(${codes}::text[])`;
      await prisma.$executeRaw`DELETE FROM "FleetTruckProfile" WHERE name = ANY(${places}::text[])`;
      await prisma.$executeRaw`DELETE FROM "FleetLocation" WHERE name = ANY(${places}::text[])`;
    }
    await app?.close();
  });

  const unchanged = async (step: () => Promise<unknown>) => {
    const before = await rows(client);
    expect([before.inspections.length, before.calibrations.length, before.repairs.length]).toEqual([1, 1, 1]);
    await step();
    expect(await rows(client)).toEqual(before);
  };
  const asset = async () => (await ok('get', `/fleet/assets/${client}`)).asset as Shown;
  /** The truck each screen shows for the client's asset now. */
  const shownOn = async (truck: string) => {
    expect(await asset()).toMatchObject({ home: truck });
    const { cards } = (await ok('get', '/fleet/trucks')) as { cards: Array<{ name: string; assets: number }> };
    expect(cards.filter((card) => places.includes(card.name) && card.assets).map((card) => [card.name, card.assets])).toContainEqual([truck, truck === first ? 2 : 1]);
    expect(await ok('get', `/fleet/calibration/${ids.calibration}`)).toMatchObject({ parentTruck: truck });
    const due = (await ok('get', `/fleet/calibration?asset=${client}&pageSize=50`)) as unknown as { items?: Shown[] } | Shown[];
    expect((Array.isArray(due) ? due : (due.items ?? [])).map((row) => row.parentTruck)).toEqual([truck]);
  };

  it('a move leaves them alone, and the asset and its due dates show the new truck', async () => {
    await unchanged(() => ok('post', `/fleet/assets/${client}/move`, { to: second, newParentTruck: second, reason: 'JOB ASSIGNMENT' }));
    await shownOn(second);
    expect(await ok('get', `/fleet/repair-requests/${ids.repair}`)).toMatchObject({ parentTruck: second, clientRecord: true });
    // The form keeps the truck written on it.
    expect(await ok('get', `/fleet/inspections/${ids.inspection}`)).toMatchObject({ parentTruck: first });
    await unchanged(() => ok('post', `/fleet/assets/${client}/move/undo`, { from: first, to: second }));
    await shownOn(first);
  });

  it('an asset edit leaves them alone, and a corrected date is kept beside the calibration', async () => {
    await unchanged(() =>
      ok('patch', `/fleet/assets/${client}`, { name: 'QA RENAMED', home: second, serial: 'QA-SN-2', model: 'QA OTHER', calibrationDate: '2026-06-03', nextCalibrationDue: '2027-06-03' }),
    );
    await shownOn(second);
    expect(await asset()).toMatchObject({ name: 'QA RENAMED', calibrationDate: '2026-06-03', nextCalibrationDue: '2027-06-03' });
    const calibration = await ok('get', `/fleet/calibration/${ids.calibration}`);
    expect(String(calibration.lastCalAt)).toMatch(/^2026-06-03/);
    expect(String(calibration.nextDueAt)).toMatch(/^2027-06-03/);
    expect(String(calibration.formDate)).toMatch(/2026-06-01/);
  });

  it("a move from a truck's own page leaves them alone too", async () => {
    const { cards } = (await ok('get', '/fleet/trucks')) as { cards: Array<{ id: string; name: string }> };
    const from = cards.find((card) => card.name === second)!.id;
    await unchanged(() => ok('post', `/fleet/trucks/${from}/move`, { assetCode: client, to: third }));
    await shownOn(third);
    await unchanged(() => ok('post', `/fleet/assets/${client}/move`, { to: second, newParentTruck: second, reason: 'JOB ASSIGNMENT' }));
  });

  it('a new interval and out of service are kept beside the calibration', async () => {
    await unchanged(async () => {
      await ok('post', `/fleet/calibration/${ids.calibration}/adjust-frequency`, { frequencyDays: 60 });
      await ok('post', '/fleet/assets/bulk', { codes: [client], action: 'OUT_OF_SERVICE', reason: 'QA BROKEN' });
      await ok('post', `/fleet/calibration/${ids.calibration}/out-of-service`, {});
    });
    expect(await ok('get', `/fleet/calibration/${ids.calibration}`)).toMatchObject({ frequencyDays: 60, status: 'OUT_OF_SERVICE' });
  });

  it('a note, a re-inspection and a repair raised from the inspection stay beside it', async () => {
    await unchanged(async () => {
      await ok('post', `/fleet/inspections/${ids.inspection}/notes`, { text: 'QA NOTE' });
      await ok('post', `/fleet/inspections/${ids.inspection}/reinspect`, { includeAll: true, inspectorName: 'QA INSPECTOR' });
      await ok('post', `/fleet/inspections/${ids.inspection}/repair`, { issue: 'QA FAULT' });
    });
    const shown = await ok('get', `/fleet/inspections/${ids.inspection}`);
    expect(shown).toMatchObject({ hasLinkedRepair: true, statusLabel: 'REPAIR RAISED' });
    expect(shown.repairCode).toEqual(expect.any(String));
    expect(shown.notes).toEqual([expect.objectContaining({ text: 'QA NOTE' })]);
  });

  it('refuses a change of what the client wrote on a repair', async () => {
    await unchanged(async () => {
      for (const body of [{ issue: 'QA OTHER' }, { category: 'QA OTHER' }])
        expect(await call('patch', `/fleet/repair-requests/${ids.repair}`, body)).toMatchObject({ status: 409, body: { error: { code: 'CLIENT_RECORD' } } });
    });
  });

  it("the repair's own steps are taken, and resolving it shows where the asset went", async () => {
    await unchanged(async () => {
      await ok('patch', `/fleet/repair-requests/${ids.repair}`, { status: 'IN_REPAIR', vendorName: 'QA SHOP' });
      await ok('post', `/fleet/repair-requests/${ids.repair}/resolve`, { resolution: 'REPAIRED', returnTo: third });
    });
    expect(await ok('get', `/fleet/repair-requests/${ids.repair}`)).toMatchObject({ status: 'CLOSED', vendorName: 'QA SHOP', returnTo: third });
    await shownOn(third);
  });

  it('rows made in the app still change with the asset', async () => {
    await ok('post', `/fleet/assets/${own}/move`, { to: second, newParentTruck: second, reason: 'JOB ASSIGNMENT' });
    const where = { assetCode: own };
    const trucks = async () => [
      (await prisma.fleetInspection.findFirstOrThrow({ where })).parentTruck,
      (await prisma.fleetCalibration.findFirstOrThrow({ where })).parentTruck,
      (await prisma.fleetRepairRequest.findFirstOrThrow({ where })).parentTruck,
    ];
    expect(await trucks()).toEqual([second, second, second]);
    await ok('patch', `/fleet/assets/${own}`, { name: 'QA RENAMED', home: third, calibrationDate: '2026-06-03' });
    expect(await trucks()).toEqual([third, third, third]);
    const calibration = await prisma.fleetCalibration.findFirstOrThrow({ where });
    expect(calibration.assetLabel).toBe('QA RENAMED');
    expect(calibration.lastCalAt?.toISOString()).toMatch(/^2026-06-03/);
  });

  it('every figure above the inspection list is the number of rows its filter gives', async () => {
    const kpi = (await ok('get', '/fleet/inspections/kpi')) as { cells?: Array<{ filterKey?: string; value: string | number }> };
    const cells = (kpi.cells ?? []).filter((cell) => cell.filterKey);
    expect(cells.length).toBeGreaterThan(1);
    for (const cell of cells) {
      const answer = await request(app.getHttpServer()).get(`/fleet/inspections?status=${cell.filterKey}&pageSize=1`).set('Authorization', `Bearer ${token}`);
      const body = answer.body as { meta?: { total?: number }; data?: { total?: number } };
      expect([cell.filterKey, body.meta?.total ?? body.data?.total]).toEqual([cell.filterKey, Number(String(cell.value).replace(/,/g, ''))]);
    }
  });
});
