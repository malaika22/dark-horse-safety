import { randomUUID } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { yardTodayYmd } from '../src/common/utils/yard-time.util';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase, forgetOverrides } from './test-app';
import { signInAs } from './test-users';

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return */
type Answer = { status: number; body: any };

/** The truck of a job (P4-S7). Every name, number and person is invented. */
describeWithDatabase('a truck on the job', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let supervisor: string;
  let operator: string;
  let phone: string;
  let one: { id: string };
  let two: { id: string };
  const tag = `QA-TRUCKJOB-${randomUUID()}`.toUpperCase();
  const [first, second, oldTruck] = ['A', 'B', 'OLD'].map((end) => `QT-${tag.slice(-6)}-${end}`);
  const today = yardTodayYmd();
  let customerId: string;
  let truckBefore: string | null;
  const jobIds: string[] = [];
  /** These tests keep the same two people on several jobs today, which needs a reason (dispatch-checks.spec). */
  const twoJobs = { overrideReason: 'QA several jobs a day' };

  const call = async (token: string, method: 'get' | 'post' | 'patch', path: string, body?: object): Promise<Answer> => {
    const sent = request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${token}`);
    const answer = await (body ? sent.send(body) : sent);
    return { status: answer.status, body: answer.body };
  };
  const office = (method: 'get' | 'post' | 'patch', path: string, body?: object) => call(supervisor, method, path, body);
  const ok = async (sent: Promise<Answer>) => {
    const answer = await sent;
    if (answer.status >= 300) throw new Error(`Refused with ${answer.status} ${answer.body.error?.code ?? ''}: ${String(answer.body.error?.message)}`);
    return answer.body.data;
  };
  const refused = async (sent: Promise<Answer>, status: number, code?: string) => {
    const answer = await sent;
    expect({ status: answer.status, code: answer.body.error?.code }).toEqual({ status, code: code ?? answer.body.error?.code });
  };
  const make = async (body: object = {}) => {
    const { id } = await ok(office('post', '/crm/work-orders', { customerId, status: 'OPEN', serviceDate: today, ...twoJobs, ...body }));
    jobIds.push(id);
    return id as string;
  };
  const assignments = (workOrderId: string) => prisma.dispatchAssignment.findMany({ where: { workOrderId }, orderBy: { createdAt: 'asc' } });
  const truckOf = async (workOrderId: string, employeeId: string) => (await assignments(workOrderId)).find((row) => row.employeeId === employeeId && row.status !== 'REASSIGNED')?.truckName;
  const history = async (id: string) =>
    (await ok(office('get', `/history/WORK_ORDER/${id}?pageSize=100`))).items.filter((event: any) => event.action === 'TRUCK_CHANGED').map((event: any) => [event.old.truck, event.new.truck]).reverse();
  const packetTrucks = async (id: string) => (await ok(office('get', `/crm/work-orders/${id}/packet`))).trucks;
  /** How many jobs of this test's customer each screen gives the truck. */
  const jobsOf = async (truck: string) => {
    const list = await ok(office('get', `/crm/work-orders?customerId=${customerId}&truck=${truck}&pageSize=100`));
    const { choices } = await ok(office('get', `/crm/work-orders/filters?customerId=${customerId}`));
    const page = await ok(office('get', `/fleet/trucks/${truck}`));
    const jobs = await ok(office('get', `/fleet/assets/${truck}/jobs?pageSize=100`));
    const shown = list.items.every((row: any) => row.trucks.some((item: any) => item.name === truck));
    expect(shown).toBe(true);
    expect(jobs.items.map((row: any) => row.id).sort()).toEqual(list.items.map((row: any) => row.id).sort());
    return [list.total, choices.truck.find((choice: any) => choice.value === truck)?.n ?? 0, page.counts.jobs, jobs.total];
  };

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    [supervisor, operator, phone] = [await signInAs(app, 'SUPERVISOR'), await signInAs(app, 'OPERATOR'), await signInAs(app, 'TECHNICIAN')];
    const tech = (code: string) => prisma.employee.findUniqueOrThrow({ where: { code }, select: { id: true, assignedTruck: true } });
    [one, two] = [await tech('QA-TECH-ONE'), await tech('QA-TECH-TWO')];
    truckBefore = (await tech('QA-TECH-ONE')).assignedTruck;
    customerId = (await prisma.customer.create({ data: { code: tag, name: tag } })).id;
    const row = (dataset: string, recordKey: string, payload: object) => ({ dataset, recordKey: `${tag}-${recordKey}`, payload });
    await prisma.handoffRecord.createMany({
      data: [
        row('supp_truck_assignments', 'A', { vehicle_label: first, asset_number: first, model_year: '2021', model: 'QA ONE TON' }),
        row('supp_truck_assignments', 'B', { vehicle_label: second, asset_number: second }),
        row('fleet_asset', 'A', { asset_number: first, asset_type: 'TRUCK' }),
        row('fleet_asset', 'OLD', { asset_number: oldTruck, asset_type: 'TRUCKS & TRAILERS' }),
      ],
    });
    // An item with a problem on the first truck: it needs attention. The old number is only on a form.
    await prisma.fleetInspection.createMany({
      data: [
        { code: `${tag}-1`, assetCode: `${tag}-GAUGE`, assetLabel: 'QA GAUGE', parentTruck: first, result: 'FAILED', status: 'NEEDS_REVIEW', inspectedAt: new Date(), inspectorName: 'QA', type: 'GENERAL' },
        { code: `${tag}-2`, assetCode: `${tag}-HARNESS`, assetLabel: 'QA HARNESS', parentTruck: oldTruck, result: 'PASS', status: 'COMPLETE', inspectedAt: new Date(), inspectorName: 'QA', type: 'GENERAL' },
      ],
    });
  });

  // Only what this file made. A customer takes its jobs and their rows with it.
  afterAll(async () => {
    if (prisma && customerId) {
      await forgetOverrides(prisma, jobIds);
      await prisma.recordEvent.deleteMany({ where: { recordType: 'WORK_ORDER', recordId: { in: jobIds } } });
      await prisma.fleetInspection.deleteMany({ where: { code: { startsWith: tag } } });
      await prisma.handoffRecord.deleteMany({ where: { recordKey: { startsWith: tag } } });
      await prisma.employee.update({ where: { id: one.id }, data: { assignedTruck: truckBefore } });
      await prisma.customer.delete({ where: { id: customerId } });
    }
    await app?.close();
  });

  it('offers the current trucks only, and says what needs attention on one', async () => {
    const { items } = await ok(office('get', '/fleet/trucks/choices'));
    const names = items.map((truck: any) => truck.name);
    expect(names).toEqual(expect.arrayContaining([first, second]));
    expect(names).not.toContain(oldTruck);
    expect(items.find((truck: any) => truck.name === first)).toMatchObject({ model: '2021 QA ONE TON', status: { key: 'NEED_REVIEW' }, problems: { FAILED_INSPECTION: 1 } });
    expect(names).toHaveLength((await ok(office('get', '/fleet/trucks'))).cards.filter((card: any) => card.kind === 'TRUCK' && !card.old).length);
  });

  it('gives each technician of a new job their own truck, and saves no asset code', async () => {
    const id = await make({ technicianIds: [one.id, two.id], trucks: [{ technicianId: one.id, truck: first.toLowerCase() }, { technicianId: two.id, truck: second }] });
    expect([await truckOf(id, one.id), await truckOf(id, two.id)]).toEqual([first, second]);
    expect(await prisma.workOrderAsset.count({ where: { workOrderId: id } })).toBe(0);
    expect(await packetTrucks(id)).toEqual([{ name: first, old: false, people: [expect.any(String)] }, { name: second, old: false, people: [expect.any(String)] }]);
    expect((await history(id)).sort()).toEqual([[null, first], [null, second]]);
    // The truck counts as equipment on the job.
    await ok(office('patch', `/crm/work-orders/${id}`, { equipmentAssigned: true }));
    // The checks say what is on each truck, never that the job's equipment is "met".
    const { technicians, checks } = await ok(office('get', `/operations/dispatch/eligibility/${id}`));
    const said = technicians.map((person: any) => [person.truck, person.checks.find((check: any) => check.key === 'TRUCK_EQUIPMENT').outcome]);
    expect(said.sort()).toEqual([[first, 'WARNING'], [second, 'NOT_CHECKED']]);
    expect(checks.find((check: any) => check.key === 'EQUIPMENT_NEEDED').outcome).toBe('NOT_CHECKED');
  });

  it('refuses a truck that is not in the fleet, an old number, and a truck with nobody to take it', async () => {
    const before = await prisma.workOrder.count({ where: { customerId } });
    const create = (body: object) => office('post', '/crm/work-orders', { customerId, status: 'OPEN', serviceDate: today, ...body });
    for (const truck of ['QA-NO-SUCH-TRUCK', oldTruck]) {
      await refused(create({ technicianIds: [one.id], trucks: [{ technicianId: one.id, truck }] }), 400, 'TRUCK_NOT_FOUND');
    }
    await refused(create({ technicianIds: [one.id], trucks: [{ technicianId: two.id, truck: first }] }), 400, 'TRUCK_WITHOUT_TECHNICIAN');
    expect(await prisma.workOrder.count({ where: { customerId } })).toBe(before);
  });

  it('is picked, changed and taken off in dispatch, each written in the history', async () => {
    const id = await make();
    await refused(office('post', '/operations/dispatch/assign', { workOrderId: id, employeeId: one.id, scheduledDate: today, ...twoJobs, truck: oldTruck }), 400, 'TRUCK_NOT_FOUND');
    const card = await ok(office('post', '/operations/dispatch/assign', { workOrderId: id, employeeId: one.id, scheduledDate: today, ...twoJobs, truck: first, postToMobile: true }));
    expect(card).toMatchObject({ truck: first });
    const path = `/operations/dispatch/${card.id}/truck`;
    await refused(call(operator, 'patch', path, { truck: second }), 403);
    await refused(office('patch', path, {}), 400);
    await refused(office('patch', path, { truck: oldTruck }), 400, 'TRUCK_NOT_FOUND');
    expect(await ok(office('patch', path, { truck: second }))).toMatchObject({ truck: second, trucks: [{ name: second }] });
    // The same one again changes nothing and leaves no line.
    await ok(office('patch', path, { truck: second }));
    expect(await ok(office('patch', path, { truck: null }))).toMatchObject({ truck: null });
    expect(await history(id)).toEqual([[null, first], [first, second], [second, null]]);

    // A held job takes no new truck, but one can be taken off.
    await ok(office('patch', path, { truck: first }));
    await ok(office('post', `/crm/work-orders/${id}/hold`, { reason: 'QA weather' }));
    await refused(office('patch', path, { truck: second }), 409, 'JOB_NOT_OPEN');
    await ok(office('patch', path, { truck: null }));
  });

  it('stays with the job on a reassign unless another is picked, and the board shows it', async () => {
    const id = await make({ technicianIds: [one.id], trucks: [{ technicianId: one.id, truck: first }] });
    const [start] = await assignments(id);
    await ok(office('post', `/operations/dispatch/${start.id}/reassign`, { ...twoJobs, employeeId: two.id }));
    expect(await truckOf(id, two.id)).toBe(first);
    const second1 = (await assignments(id)).find((row) => row.employeeId === two.id)!;
    await ok(office('post', `/operations/dispatch/${second1.id}/reassign`, { ...twoJobs, employeeId: one.id, truck: second }));
    expect(await truckOf(id, one.id)).toBe(second);
    expect(await history(id)).toEqual([[null, first], [first, second]]);
    expect(await packetTrucks(id)).toEqual([{ name: second, old: false }]);
    const board = await ok(office('get', `/operations/dispatch/schedule?from=${today}&to=${today}&customerId=${customerId}`));
    const cards = board.rows.flatMap((row: any) => row.cells.flatMap((cell: any) => cell.cards)).filter((item: any) => item.workOrderId === id && item.status !== 'REASSIGNED');
    expect(cards.map((item: any) => item.trucks)).toEqual([[{ name: second, old: false }]]);
  });

  it("is on the technician's phone as an added field, apart from their usual truck", async () => {
    await prisma.employee.update({ where: { id: one.id }, data: { assignedTruck: second } });
    const id = await make({ technicianIds: [one.id], trucks: [{ technicianId: one.id, truck: first }] });
    const [{ id: assignmentId }] = await assignments(id);
    expect(await ok(call(phone, 'get', `/mobile/v1/jobs/${assignmentId}`))).toMatchObject({ jobTruck: first });
    expect(await ok(call(phone, 'get', `/mobile/v1/jobs/${assignmentId}/closeout`))).toMatchObject({ truck: second, jobTruck: first });
    // The fleet calls keep reading the usual truck.
    expect(await ok(call(phone, 'get', '/mobile/v1/fleet/truck'))).toMatchObject({ assignedTruck: second, truck: { card: { name: second } } });
    await ok(office('patch', `/operations/dispatch/${assignmentId}/truck`, { truck: null }));
    expect(await ok(call(phone, 'get', `/mobile/v1/jobs/${assignmentId}`))).toMatchObject({ jobTruck: null });
  });

  it('is read from an old job too, and every screen counts the same jobs', async () => {
    // A finished job of the client that names a listed truck and an old number.
    const old = await prisma.workOrder.create({
      data: { code: `${tag}-H`, customerId, status: 'COMPLETE', recordKind: 'work_order', serviceDate: new Date(`${today}T00:00:00Z`), assets: { create: [{ assetCode: first }, { assetCode: oldTruck }, { assetCode: `${tag}-GAUGE` }] } },
    });
    jobIds.push(old.id);
    const hash = async () => JSON.stringify(await prisma.workOrder.findUnique({ where: { id: old.id }, include: { assets: { orderBy: { assetCode: 'asc' } } } }));
    const before = await hash();
    expect(await packetTrucks(old.id)).toEqual([{ name: first, old: false }, { name: oldTruck, old: true }]);
    const counts = await jobsOf(first);
    expect(new Set(counts).size).toBe(1);
    expect(counts[0]).toBeGreaterThan(1);
    expect(await jobsOf(oldTruck)).toEqual([1, 1, 1, 1]);
    const { choices } = await ok(office('get', `/crm/work-orders/filters?customerId=${customerId}`));
    expect(choices.truck.find((choice: any) => choice.value === oldTruck).label).toBe(`${oldTruck} (not on the vehicle list)`);
    // Its gauge is kept on the first truck: the job is the truck's own, so it is not listed again as "only its equipment".
    expect((await ok(office('get', `/fleet/trucks/${first}/equipment-jobs`))).items.map((job: any) => job.id)).not.toContain(old.id);
    expect(await hash()).toBe(before);
  });

  it('keeps the assignment when the truck leaves the fleet', async () => {
    const id = await make({ technicianIds: [one.id], trucks: [{ technicianId: one.id, truck: second }] });
    const [before] = await assignments(id);
    await prisma.employee.update({ where: { id: one.id }, data: { assignedTruck: null } });
    await prisma.handoffRecord.deleteMany({ where: { recordKey: `${tag}-B` } });
    expect(await assignments(id)).toEqual([before]);
    expect(await packetTrucks(id)).toEqual([{ name: second, old: true }]);
    // It can stay on a reassign, but is no longer offered to another job.
    await ok(office('post', `/operations/dispatch/${before.id}/reassign`, { ...twoJobs, employeeId: two.id }));
    expect(await truckOf(id, two.id)).toBe(second);
    await refused(office('post', '/operations/dispatch/assign', { workOrderId: await make(), employeeId: one.id, scheduledDate: today, ...twoJobs, truck: second }), 400, 'TRUCK_NOT_FOUND');
  });
});
