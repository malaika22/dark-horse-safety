import { randomUUID } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { yardTodayYmd } from '../src/common/utils/yard-time.util';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase, forgetOverrides } from './test-app';
import { signInAs } from './test-users';

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return */
type Method = 'get' | 'post' | 'patch' | 'delete';

/** Two things the design has: deciding an on-call swap, and the equipment a job needs. Every name is invented. */
describeWithDatabase('on-call swaps and equipment readiness', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let supervisor: string;
  let operator: string;
  let one: string;
  let two: string;

  const call = async (method: Method, path: string, body?: object, token = supervisor) => {
    const sent = request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${token}`);
    const answer = await (body ? sent.send(body) : sent);
    return { status: answer.status, data: answer.body.data, message: String(answer.body.error?.message ?? '') };
  };

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    [supervisor, operator] = [await signInAs(app, 'SUPERVISOR'), await signInAs(app, 'OPERATOR')];
    const tech = async (code: string) => (await prisma.employee.findUniqueOrThrow({ where: { code }, select: { id: true } })).id;
    [one, two] = [await tech('QA-TECH-ONE'), await tech('QA-TECH-TWO')];
  });
  afterAll(() => app?.close());

  describe('swaps', () => {
    // Years ahead: no other test and no real rotation is there.
    const day = new Date('2042-05-10T00:00:00.000Z');
    let shiftId: string;
    let titles: Array<{ id: string; roleTitle: string }> = [];
    // Only field roles take on-call.
    beforeAll(async () => {
      titles = await prisma.employee.findMany({ where: { id: { in: [one, two] } }, select: { id: true, roleTitle: true } });
      await prisma.employee.updateMany({ where: { id: { in: [one, two] } }, data: { roleTitle: 'Technician' } });
    });
    afterAll(async () => {
      for (const { id, roleTitle } of titles) await prisma.employee.update({ where: { id }, data: { roleTitle } });
    });
    const shift = () => prisma.onCallAssignment.findUniqueOrThrow({ where: { id: shiftId } });
    const ask = (more: object = {}) => call('post', '/hr/on-call/swaps', { assignmentId: shiftId, toEmployeeId: two, reason: 'QA', ...more });
    const decide = (id: string, decision: string, token?: string) => call('post', `/hr/on-call/swaps/${id}/${decision}`, { note: ' QA note ' }, token);

    beforeEach(async () => {
      shiftId = (await prisma.onCallAssignment.create({ data: { date: day, employeeId: one, status: 'CONFIRMED', published: true } })).id;
    });
    afterEach(async () => {
      await prisma.onCallAssignment.delete({ where: { id: shiftId } });
      await prisma.timeOffRequest.deleteMany({ where: { employeeId: two, startDate: day } });
    });

    it('hands the shift over once approved, and only once', async () => {
      const { data: swap } = await ask();
      expect((await shift()).status).toBe('PENDING_SWAP');
      expect((await ask()).status).toBe(409);
      expect((await call('get', '/hr/on-call/swaps')).data.pending).toContainEqual(expect.objectContaining({ id: swap.id, date: '2042-05-10', reason: 'QA', from: expect.objectContaining({ id: one }), to: expect.objectContaining({ id: two }) }));
      expect((await decide(swap.id, 'approve', operator)).status).toBe(403);
      // Two managers at once: one of them is told it is done.
      const answers = await Promise.all([decide(swap.id, 'approve'), decide(swap.id, 'decline')]);
      expect(answers.map((answer) => answer.status).sort()).toEqual([201, 409]);
      const approved = answers[0].status === 201;
      expect(await shift()).toMatchObject({ employeeId: approved ? two : one, status: 'CONFIRMED', published: true });
      const { pending, decided } = (await call('get', '/hr/on-call/swaps')).data;
      expect(pending.map((row: any) => row.id)).not.toContain(swap.id);
      expect(decided.find((row: any) => row.id === swap.id)).toMatchObject({ decisionNote: 'QA note', decidedByName: expect.any(String), decidedAt: expect.any(String) });
    });

    it('keeps the shift on a declined swap, and makes the other one the backup on a partial swap', async () => {
      const first = await ask();
      expect((await decide(first.data.id, 'decline')).data.status).toBe('REJECTED');
      expect(await shift()).toMatchObject({ employeeId: one, status: 'CONFIRMED' });
      const second = await ask({ swapType: 'PARTIAL_SHIFT' });
      expect((await decide(second.data.id, 'approve')).status).toBe(201);
      expect(await shift()).toMatchObject({ employeeId: one, backupId: two, status: 'CONFIRMED' });
    });

    it('does not leave the backup who takes the shift as their own backup', async () => {
      await prisma.onCallAssignment.update({ where: { id: shiftId }, data: { backupId: two } });
      await decide((await ask()).data.id, 'approve');
      expect(await shift()).toMatchObject({ employeeId: two, backupId: null });
    });

    it('refuses who cannot take it, and a shift that changed since', async () => {
      expect((await ask({ toEmployeeId: one })).message).toContain('already has the shift');
      expect((await ask({ toEmployeeId: undefined })).status).toBe(400);
      expect((await ask({ toEmployeeId: randomUUID() })).status).toBe(400);
      const { data: swap } = await ask();
      await prisma.timeOffRequest.create({ data: { employeeId: two, type: 'PTO', status: 'APPROVED', startDate: day, endDate: day, startLabel: 'May 10', endLabel: 'May 10', requestedLabel: 'May 1' } });
      expect(await decide(swap.id, 'approve')).toMatchObject({ status: 409, message: expect.stringContaining('time off') });
      await prisma.timeOffRequest.deleteMany({ where: { employeeId: two, startDate: day } });
      await prisma.onCallAssignment.update({ where: { id: shiftId }, data: { employeeId: two } });
      expect(await decide(swap.id, 'approve')).toMatchObject({ status: 409, message: expect.stringContaining('Somebody else') });
      expect((await decide(swap.id, 'decline')).status).toBe(201);
      expect((await decide(randomUUID(), 'decline')).status).toBe(404);
    });
  });

  it('checks the equipment the rules ask for against the truck and the job', async () => {
    const tag = `QA-EQ-${randomUUID().slice(0, 8)}`.toUpperCase();
    const truck = `QE-${tag.slice(-6)}`;
    const customer = await prisma.customer.create({ data: { code: tag, name: tag } });
    let jobId = '';
    try {
      await prisma.handoffRecord.create({ data: { dataset: 'supp_truck_assignments', recordKey: tag, payload: { vehicle_label: truck, asset_number: truck } } });
      const inspected = (end: string, assetLabel: string, result: 'PASS' | 'FAILED') => ({ code: `${tag}-${end}`, assetCode: `${tag}-${end}`, assetLabel, parentTruck: truck, result, status: 'COMPLETE' as const, inspectedAt: new Date(), inspectorName: 'QA', type: 'GENERAL' });
      await prisma.fleetInspection.createMany({ data: [inspected('GAS', 'QA 4-GAS MONITOR', 'PASS'), inspected('SCBA', 'QA SCBA SET', 'FAILED')] });
      const rule = (equipment: string) => call('post', '/fleet/equipment-rules', { equipment, jobType: tag });
      const gas = await rule('4 gas monitors');
      await rule('SCBA set');
      await rule('Air trailer');
      const made = await call('post', '/crm/work-orders', { customerId: customer.id, status: 'OPEN', category: tag.toLowerCase(), serviceDate: yardTodayYmd(), technicianIds: [one], trucks: [{ technicianId: one, truck }], overrideReason: 'QA' });
      jobId = made.data.id;
      const path = `/crm/work-orders/${jobId}/equipment-readiness`;
      // A job made in the app keeps its type in the category.
      expect((await call('get', path)).data.required).toHaveLength(3);
      // A job without a type has no rules.
      await prisma.workOrder.update({ where: { id: jobId }, data: { jobType: null, category: null } });
      expect((await call('get', path, undefined, operator)).data).toMatchObject({ trucks: [{ name: truck }], required: [] });
      await prisma.workOrder.update({ where: { id: jobId }, data: { jobType: `OTHER; ${tag}` } });
      const { data } = await call('get', path);
      expect(data.required).toMatchObject([
        { equipment: '4 GAS MONITORS', state: 'READY', label: 'ON TRUCK · READY', assets: [`${tag}-GAS`] },
        { equipment: 'AIR TRAILER', state: 'NOT_FOUND', assets: [] },
        { equipment: 'SCBA SET', state: 'BLOCKED', label: 'FAILED INSPECTION', assets: [`${tag}-SCBA`] },
      ]);
      const test = await call('post', `/fleet/equipment-rules/${gas.data.id}/test`, { workOrderId: jobId });
      expect(test.data).toMatchObject({ applies: true, result: expect.stringContaining('ON TRUCK · READY') });
      expect((await call('get', `/crm/work-orders/${randomUUID()}/equipment-readiness`)).status).toBe(404);
    } finally {
      if (jobId) {
        await forgetOverrides(prisma, [jobId]);
        await prisma.recordEvent.deleteMany({ where: { recordType: 'WORK_ORDER', recordId: jobId } });
      }
      await prisma.equipmentRule.deleteMany({ where: { jobType: tag } });
      await prisma.fleetInspection.deleteMany({ where: { code: { startsWith: tag } } });
      await prisma.handoffRecord.deleteMany({ where: { recordKey: tag } });
      await prisma.customer.delete({ where: { id: customer.id } });
    }
  });
});
