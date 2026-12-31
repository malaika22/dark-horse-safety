/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- reads the API's JSON answers */
import { randomBytes, randomUUID } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Prisma } from '@prisma/client';
import { hash } from 'bcrypt';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { signInAs } from './test-users';

type Json = Record<string, any>;
const day = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);

/** From the clock on the phone to the file for ADP. The cycle is in 2001, long before the client's data. */
describeWithDatabase('time and payroll', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const tokens: Record<string, string> = {};
  const tag = `QA-PAY-${randomUUID().slice(0, 8)}`;
  const people: string[] = [];
  let userId: string;
  let customerId: string;
  let jobId: string;
  let cycleId: string;
  const savedKey = process.env.RESTRICTED_DATA_KEY;

  async function call(who: string, method: 'get' | 'post' | 'patch', path: string, body?: object) {
    const res = await request(app.getHttpServer() as Parameters<typeof request>[0])
      [method](path)
      .set('Authorization', `Bearer ${tokens[who]}`)
      .send(body);
    return { status: res.status, data: (res.body as Json).data as Json, error: (res.body as Json).error as Json, text: res.text };
  }
  const ok = async (answer: ReturnType<typeof call>) => {
    const { status, data, error } = await answer;
    expect([status < 300, error]).toEqual([true, undefined]);
    return data;
  };
  const makePerson = async (n: number, more: Partial<Prisma.EmployeeUncheckedCreateInput> = {}) => {
    const { id } = await prisma.employee.create({ data: { code: `${tag}-${n}`, firstName: `Qa${n}`, lastName: 'Payroll', roleTitle: 'QA-Technician', status: 'ACTIVE', payRate: 10, ...more } });
    people.push(id);
    return id;
  };
  const makeEntry = (employeeId: string, more: Partial<Prisma.TimeEntryUncheckedCreateInput> = {}) =>
    prisma.timeEntry.create({ data: { employeeId, workDate: day('2001-02-06'), cycleLabel: tag, clockIn: '07:00', clockOut: '15:00', hours: 8, workHours: 8, billableHours: 8, billable: true, status: 'APPROVED', ...more } });
  const makeRequest = (employeeId: string, more: Partial<Prisma.TimeEditRequestUncheckedCreateInput> = {}) =>
    prisma.timeEditRequest.create({ data: { employeeId, workDate: day('2001-02-06'), dateLabel: 'FEB 6', cycleLabel: tag, type: 'CLOCK_OUT_CHANGE', deltaLabel: '+1h', ...more } });
  const entryOf = (id: string) => prisma.timeEntry.findUniqueOrThrow({ where: { id } });
  const exportNow = () => call('ADMIN', 'post', `/hr/payroll-export/export?cycleId=${cycleId}`);
  const confirm = () => ok(call('ADMIN', 'get', `/hr/payroll-export/confirm?cycleId=${cycleId}`));

  beforeAll(async () => {
    process.env.RESTRICTED_DATA_KEY = randomBytes(32).toString('base64');
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    for (const name of ['ADMIN', 'SUPERVISOR', 'OPERATOR', 'TECHNICIAN'] as const) tokens[name] = await signInAs(app, name);
    const [email, password] = [`${tag.toLowerCase()}@qa.invalid`, `Qa1!${randomUUID()}`];
    userId = (await prisma.user.create({ data: { email, firstName: 'QA', lastName: tag, role: 'TECHNICIAN', status: 'ACTIVE', passwordHash: await hash(password, 10) } })).id;
    await makePerson(1, { adpEmployeeId: 'QA1', email, userId, mobileAppAccess: true });
    const signedIn = await request(app.getHttpServer() as Parameters<typeof request>[0]).post('/auth/login').send({ email, password });
    tokens.phone = (signedIn.body as Json).data.tokens.accessToken as string;
    customerId = (await prisma.customer.create({ data: { code: tag, name: tag } })).id;
    jobId = (await prisma.workOrder.create({ data: { code: tag, customerId, status: 'OPEN' } })).id;
    cycleId = (await prisma.payCycle.create({ data: { code: tag, label: tag, cycleNumber: 1, startDate: day('2001-02-04'), endDate: day('2001-02-17'), status: 'OPEN' } })).id;
  });

  afterEach(async () => {
    await prisma.hrGpsFlag.deleteMany({ where: { employeeId: { in: people } } });
    await prisma.timeEditRequest.deleteMany({ where: { employeeId: { in: people } } });
    await prisma.timeEntryPause.deleteMany({ where: { employeeId: { in: people } } });
    await prisma.timeEntry.deleteMany({ where: { employeeId: { in: people } } });
    await prisma.payrollExport.deleteMany({ where: { cycleId } });
  });

  afterAll(async () => {
    if (savedKey === undefined) delete process.env.RESTRICTED_DATA_KEY;
    else process.env.RESTRICTED_DATA_KEY = savedKey;
    if (cycleId) await prisma.payCycle.delete({ where: { id: cycleId } });
    if (customerId) {
      await prisma.workOrder.deleteMany({ where: { customerId } });
      await prisma.customer.delete({ where: { id: customerId } });
    }
    await prisma.employee.deleteMany({ where: { id: { in: people } } });
    if (userId) await prisma.user.delete({ where: { id: userId } });
    await app?.close();
  });

  it('a night shift with a break counts the same hours in the list, the job and payroll, also after an approved change', async () => {
    const [one] = people;
    // 22:00 to 06:00 in Texas (UTC-6), with half an hour off after midnight.
    const entry = await makeEntry(one, {
      clockIn: '22:00', clockOut: '06:00', clockInAt: new Date('2001-02-07T04:00:00Z'), clockOutAt: new Date('2001-02-07T12:00:00Z'),
      hours: 7.5, workHours: 7.5, billableHours: 7.5, workOrderId: jobId, workOrderCode: tag, status: 'PENDING',
    });
    await prisma.timeEntryPause.create({ data: { timeEntryId: entry.id, employeeId: one, reason: 'BREAK', startedAt: new Date('2001-02-07T07:00:00Z'), endedAt: new Date('2001-02-07T07:30:00Z') } });
    const seen = async () => {
      const list = await ok(call('SUPERVISOR', 'get', `/hr/time-entries?cycle=${cycleId}`));
      const pay = await ok(call('ADMIN', 'get', `/hr/payroll-review?cycleId=${cycleId}`));
      const onJob = await prisma.timeEntry.aggregate({ where: { workOrderId: jobId }, _sum: { hours: true } });
      return [Number((list.items as Json[])[0].hours), Number(onJob._sum.hours), (pay.items as Json[])[0].jobHours as number, (pay.items as Json[])[0].gross as number];
    };
    expect((await ok(call('SUPERVISOR', 'patch', '/hr/time-entries/bulk-approve', { ids: [entry.id] }))).updated).toBe(1);
    expect(await seen()).toEqual([7.5, 7.5, 7.5, 75]);
    expect((await ok(call('SUPERVISOR', 'get', `/hr/time-entries/${entry.id}`))).decided).toMatchObject({ by: 'QA QA-Supervisor' });

    // Two hours more, asked for on the phone: the break stays out of them.
    const sent = await ok(call('phone', 'post', '/mobile/v1/time-edit-requests', { timeEntryId: entry.id, requestedClockOut: '08:00', reasonCode: 'OTHER' }));
    expect(Number((await prisma.timeEditRequest.findUniqueOrThrow({ where: { id: String(sent.id) } })).requestedHours)).toBe(9.5);
    const approved = await ok(call('SUPERVISOR', 'post', `/hr/time-edit-requests/${String(sent.id)}/approve`));
    expect(approved.decidedByName).toBe('QA QA-Supervisor');
    expect(await entryOf(entry.id)).toMatchObject({ clockOut: '08:00', clockOutAt: new Date('2001-02-07T14:00:00Z'), status: 'APPROVED' });
    expect(await seen()).toEqual([9.5, 9.5, 9.5, 95]);
  });

  it('a decision against the technician needs its reason in words', async () => {
    const [one] = people;
    const { id } = await makeRequest(one);
    const locked = await makeRequest(one, { lockedCycle: true });
    const { id: entryId } = await makeEntry(one, { status: 'PENDING' });
    for (const [path, body, who] of [
      [`/hr/time-edit-requests/${id}/reject`, { reason: ' ' }, 'SUPERVISOR'],
      [`/hr/time-edit-requests/${id}/clarify`, {}, 'SUPERVISOR'],
      [`/hr/time-edit-requests/${locked.id}/admin-override`, {}, 'ADMIN'],
    ] as const)
      expect([path, (await call(who, 'post', path, body)).status]).toEqual([path, 400]);
    expect((await call('SUPERVISOR', 'post', `/hr/time-entries/${entryId}/request-correction`, { reason: ' ' })).status).toBe(400);
    expect(await prisma.timeEditRequest.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'PENDING', decidedByName: null });
  });

  it('a file sent with an answer stays with the request', async () => {
    const { id } = await makeRequest(people[0], { status: 'NEEDS_CLARIFICATION', needsClarification: true });
    const attachment = { fileName: 'qa.png', mimeType: 'image/png', contentBase64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==' };
    await ok(call('phone', 'post', `/mobile/v1/time-edit-requests/${id}/respond`, { message: 'QA see photo', attachment }));
    const { messages } = await ok(call('SUPERVISOR', 'get', `/hr/time-edit-requests/${id}`));
    expect((messages as Json[]).at(-1)).toMatchObject({ from: 'EMPLOYEE', attachmentUrl: expect.stringMatching(/\S/), at: expect.stringMatching(/^\d{4}-/) });
  });

  it('a clock-in on a job of somebody else is flagged, never refused, and decided once', async () => {
    const clock = await ok(call('phone', 'post', '/mobile/v1/clock/in', { workOrderId: jobId, category: 'REGULAR', lat: 31.9, lng: -102.1 }));
    const id = clock.assignmentFlag.id as string;
    expect(clock.assignmentFlag).toMatchObject({ raised: true, type: 'NOT_ASSIGNED' });
    await ok(call('phone', 'post', '/mobile/v1/clock/out', { lat: 31.9, lng: -102.1 }));
    const entryId = clock.timeEntryId as string;
    expect(await entryOf(entryId)).toMatchObject({ gpsFlagged: true, workOrderId: jobId });
    expect((await ok(call('SUPERVISOR', 'get', `/hr/time-entries/${entryId}`))).gpsFlags).toContainEqual(expect.objectContaining({ id, notAssigned: true }));

    // Both at once: one decides, the other is told.
    const decide = (decision: string) => call('SUPERVISOR', 'post', `/hr/gps-flags/${id}/decision`, { decision, rejectReason: 'POLICY_VIOLATION' });
    const answers = await Promise.all([decide('ACCEPTED'), decide('REJECTED')]);
    expect(answers.filter((a) => a.status < 300)).toHaveLength(1);
    const overview = await ok(call('SUPERVISOR', 'get', '/hr/gps-flags'));
    expect((overview.flags as Json[]).map((f) => f.id)).not.toContain(id);
    expect((overview.decided as Json[]).find((f) => f.id === id)).toMatchObject({ decidedBy: 'QA QA-Supervisor', decidedAt: expect.any(String) });
    // Payroll has no second way to decide.
    expect((await call('ADMIN', 'post', `/hr/payroll-review/resolve/gps/${entryId}`, { action: 'confirm' })).status).toBe(404);
  });

  it('exports who is ready, names the others, and the second file holds only them', async () => {
    const [one] = people;
    const noNumber = await makePerson(2);
    const waiting = await makePerson(3, { adpEmployeeId: 'QA3' });
    const noHours = await makePerson(4, { adpEmployeeId: 'QA4' });
    await makeEntry(one);
    await makeEntry(noNumber);
    await makeEntry(waiting);
    const pending = await makeEntry(waiting, { workDate: day('2001-02-07'), status: 'PENDING' });
    await makeEntry(noHours, { billable: false, category: 'NON_BILLABLE', billableHours: 0 });

    const before = await confirm();
    expect(before).toMatchObject({ cyclePeople: 4, exportableCount: 1, already: [], grossTotal: '$80.00' });
    expect(Object.fromEntries((before.leftOut as Json[]).map((p) => [p.employeeId, p.reason]))).toEqual({
      [noNumber]: 'No ADP employee ID',
      [waiting]: '1 not approved',
      [noHours]: 'No approved job time or leave to pay',
    });

    // Pressed twice at once: one file, never the same person twice.
    const pressed = await Promise.all([exportNow(), exportNow()]);
    expect(pressed.map((a) => a.status).sort()).toEqual([201, 400]);
    const first = pressed.find((a) => a.status === 201)!.data;
    expect(first).toMatchObject({ number: 1, employees: 1, others: 3, filename: `PAYROLL_${tag}_EXPORT-1.CSV` });
    expect((first.csv as string).split('\n').slice(1)).toEqual([expect.stringMatching(/,QA1,.*,8\.0,0\.0,0\.0,0\.0,80\.00,.*,1$/)]);

    await prisma.employee.update({ where: { id: noNumber }, data: { adpEmployeeId: 'QA2' } });
    await ok(call('ADMIN', 'patch', '/hr/time-entries/bulk-approve', { ids: [pending.id] }));
    // More time for somebody who is exported: said, not paid again.
    await makeEntry(one, { workDate: day('2001-02-08') });
    const between = await confirm();
    expect(between).toMatchObject({ exportableCount: 2, already: [{ employeeId: one, number: 1, reason: expect.stringContaining('now 16') }], leftOut: [{ employeeId: noHours }] });
    const second = await ok(exportNow());
    expect(second).toMatchObject({ number: 2, employees: 2, others: 2, grossTotal: '$240.00' });
    expect(second.csv).not.toContain('QA1');

    const files = (await ok(call('ADMIN', 'get', `/hr/payroll-export/exports?cycleId=${cycleId}`))) as Json[];
    expect(files.map((f) => [f.number, f.kept, (f.people as Json[]).map((p) => p.employeeId as string).sort()])).toEqual([
      [2, true, [noNumber, waiting].sort()],
      [1, true, [one]],
    ]);
    // The first file again, as it was; its pay is stored sealed.
    expect((await ok(call('ADMIN', 'get', `/hr/payroll-export/exports/${String(files[1].id)}/file`))).csv).toBe(first.csv);
    expect(JSON.stringify(await prisma.payrollExport.findMany({ where: { cycleId } }))).not.toContain('80.00');
    const rows = (await ok(call('ADMIN', 'get', `/hr/payroll-review?cycleId=${cycleId}`))).items as Json[];
    expect(rows.filter((r) => r.status === 'EXPORTED')).toHaveLength(3);
  });

  it('a cycle that is still running is not exported', async () => {
    const soon = await prisma.payCycle.create({ data: { code: `${tag}-RUN`, label: tag, cycleNumber: 1, startDate: day('2098-01-01'), endDate: day('2098-01-14'), status: 'OPEN' } });
    try {
      expect(await call('ADMIN', 'post', `/hr/payroll-export/export?cycleId=${soon.id}`)).toMatchObject({ status: 409, error: { code: 'CYCLE_RUNNING' } });
    } finally {
      await prisma.payCycle.delete({ where: { id: soon.id } });
    }
  });

  it('an off-cycle run shows what it does, and does only that after a yes', async () => {
    const [one] = people;
    const entry = await makeEntry(one, { status: 'LOCKED', locked: true });
    const ready = await makeRequest(one, { lockedCycle: true, deltaHours: 1.5, timeEntryId: entry.id });
    const asked = await makeRequest(one, { lockedCycle: true, status: 'NEEDS_CLARIFICATION' });
    const preview = await ok(call('ADMIN', 'get', '/hr/payroll-review/off-cycle/preview'));
    expect((preview.ready as Json[]).find((r) => r.id === ready.id)).toMatchObject({ hours: 1.5, pay: 15 });
    // The list gives the same amount as the question before the run.
    const list = await ok(call('ADMIN', 'get', `/hr/payroll-review/off-cycle?q=${tag}`));
    expect((list.items as Json[]).find((r) => r.id === ready.id)).toMatchObject({ dollarImpact: '$15.00' });
    expect((preview.notReady as Json[]).map((r) => r.id)).toContain(asked.id);

    const process = (body: object) => call('ADMIN', 'post', '/hr/payroll-review/off-cycle/process', body);
    for (const body of [{}, { ids: [ready.id] }, { ids: [ready.id], confirm: false }, { ids: [], confirm: true }]) expect((await process(body)).status).toBe(400);
    // One of them is not ready: nothing at all is processed.
    expect((await process({ ids: [ready.id, asked.id], confirm: true })).status).toBe(409);
    expect((await prisma.timeEditRequest.findUniqueOrThrow({ where: { id: ready.id } })).status).toBe('PENDING');
    expect((await ok(process({ ids: [ready.id], confirm: true }))).processed).toBe(1);
    expect(await prisma.timeEditRequest.findUniqueOrThrow({ where: { id: ready.id } })).toMatchObject({ status: 'APPROVED', decidedByName: expect.stringMatching(/\S/) });
    expect(Number((await entryOf(entry.id)).hours)).toBe(8);
  });

  it('the pay cycles say how many people each holds', async () => {
    await makeEntry(people[0]);
    // The list is by the year in the code.
    await prisma.payCycle.update({ where: { id: cycleId }, data: { code: `2001-${tag}` } });
    try {
      const { cycles } = await ok(call('ADMIN', 'get', '/hr/pay-cycle?year=2001'));
      expect((cycles as Json[]).find((c) => c.id === cycleId)).toMatchObject({ people: 1, checkDate: null });
    } finally {
      await prisma.payCycle.update({ where: { id: cycleId }, data: { code: tag } });
    }
  });

  it('pay is for admins only', async () => {
    const [one] = people;
    const entry = await makeEntry(one);
    const { id } = await makeRequest(one, { timeEntryId: entry.id, dollarDelta: 1234.56 });
    const pay = [
      `/hr/payroll-review?cycleId=${cycleId}`, `/hr/payroll-review/kpi?cycleId=${cycleId}`, `/hr/payroll-review/report?cycleId=${cycleId}`,
      '/hr/payroll-review/off-cycle', '/hr/payroll-review/off-cycle/preview', `/hr/payroll-export/confirm?cycleId=${cycleId}`,
      `/hr/payroll-export/exports?cycleId=${cycleId}`, '/hr/payroll-export/exports/x/file', '/hr/pay-cycle',
    ];
    for (const who of ['SUPERVISOR', 'OPERATOR', 'TECHNICIAN'])
      for (const path of pay) expect([who, path, (await call(who, 'get', path)).status]).toEqual([who, path, 403]);
    expect((await call('SUPERVISOR', 'post', `/hr/payroll-export/export?cycleId=${cycleId}`)).status).toBe(403);
    expect((await call('SUPERVISOR', 'post', '/hr/payroll-review/off-cycle/process', { ids: ['x'], confirm: true })).status).toBe(403);
    for (const path of [`/hr/time-entries?cycle=${cycleId}`, `/hr/time-entries/${entry.id}`, `/hr/time-edit-requests/${id}`, '/hr/gps-flags', '/hr/dashboard/cockpit', '/operations/dashboard']) {
      const answer = await call('SUPERVISOR', 'get', path);
      expect([path, answer.status]).toEqual([path, 200]);
      expect(answer.text).not.toMatch(/1,?234\.56|"payRate"|"gross":\{/);
    }
  });
});
