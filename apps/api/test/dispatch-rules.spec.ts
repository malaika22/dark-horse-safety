import { randomUUID } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Prisma } from '@prisma/client';
import request from 'supertest';
import { yardTodayYmd } from '../src/common/utils/yard-time.util';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase, forgetOverrides } from './test-app';
import { signInAs } from './test-users';

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return */
type Answer = { status: number; body: any };

/** Overlapping hours, off / warn / block, and two managers at once (P4-S9). Every person, truck and job is invented. */
describeWithDatabase('the rules of dispatch', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let admin: string;
  let supervisor: string;
  let operator: string;
  let customerId: string;
  let who: Record<'one' | 'two' | 'away' | 'gone', string>;
  /** What was set before this file; put back at the end. */
  let before: { dispatchChecks: Prisma.JsonValue } | null;
  const tag = `QA-RULES-${randomUUID()}`.toUpperCase();
  const jobIds: string[] = [];
  const dayAfter = (days: number) => new Date(Date.parse(`${yardTodayYmd()}T00:00:00.000Z`) + days * 86_400_000).toISOString().slice(0, 10);
  const [eve, day, next, last] = [39, 40, 41, 42].map(dayAfter);
  const date = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);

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
  const blocked = async (sent: Promise<Answer>, ...keys: string[]) => {
    const { status, body } = await sent;
    expect({ status, code: body.error?.code }).toEqual({ status: 409, code: 'DISPATCH_BLOCKED' });
    expect(body.error.details.checks.filter((check: any) => check.outcome === 'BLOCK').map((check: any) => check.key)).toEqual(keys);
    return body.error.message as string;
  };
  const make = async (body: object = {}) => {
    const { id } = await ok(office('post', '/crm/work-orders', { customerId, status: 'OPEN', serviceDate: day, ...body }));
    jobIds.push(id);
    return id as string;
  };
  const hours = (from: string, to: string, start = day, end = start) => ({ serviceDate: start, serviceEndDate: end, scheduledStart: `${start}T${from}`, scheduledEnd: `${end}T${to}` });
  const assign = (workOrderId: string, employeeId: string, more: object = {}) => office('post', '/operations/dispatch/assign', { workOrderId, employeeId, scheduledDate: day, ...more });
  const at = (startTime: string, endTime: string) => ({ startTime, endTime });
  const otherJob = async (query: Record<string, string>) => {
    const { checks } = await ok(office('get', `/operations/dispatch/checks?${new URLSearchParams(query).toString()}`));
    return checks.filter((check: any) => check.key === 'OTHER_JOB').map((check: any) => [check.outcome, check.text]);
  };
  const set = (id: string, level: string, token = admin) => call(token, 'patch', '/settings/dispatch-checks', { id, level });
  const keys = async (query: Record<string, string>) => {
    const { checks } = await ok(office('get', `/operations/dispatch/checks?${new URLSearchParams(query).toString()}`));
    return Object.fromEntries(checks.map((check: any) => [check.key, check.outcome]));
  };

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    [admin, supervisor, operator] = [await signInAs(app, 'ADMIN'), await signInAs(app, 'SUPERVISOR'), await signInAs(app, 'OPERATOR')];
    before = await prisma.globalDefaults.findUnique({ where: { id: 'default' }, select: { dispatchChecks: true } });
    customerId = (await prisma.customer.create({ data: { code: tag, name: tag } })).id;
    const person = async (name: string, more: object = {}) => (await prisma.employee.create({ data: { code: `${tag}-${name}`, firstName: 'QA', lastName: name, roleTitle: 'QA-Technician', ...more } })).id;
    who = {
      one: await person('ONE'),
      two: await person('TWO'),
      away: await person('AWAY', { timeOffRequests: { create: { type: 'PTO', status: 'APPROVED', startDate: date(day), endDate: date(day), startLabel: day, endLabel: day, requestedLabel: day, reason: tag } } }),
      gone: await person('GONE', { status: 'OFFLINE', terminatedAt: new Date() }),
    };
  });

  afterEach(() => prisma.dispatchAssignment.deleteMany({ where: { workOrder: { customerId } } }));

  afterAll(async () => {
    if (prisma && customerId) {
      await forgetOverrides(prisma, jobIds);
      await prisma.recordEvent.deleteMany({ where: { OR: [{ recordId: { in: jobIds } }, { recordType: 'SETTING', recordId: 'dispatch-checks' }] } });
      await prisma.globalDefaults.updateMany({ where: { id: 'default' }, data: { dispatchChecks: before?.dispatchChecks ?? Prisma.DbNull } });
      await prisma.customer.deleteMany({ where: { id: customerId } });
      await prisma.employee.deleteMany({ where: { code: { startsWith: tag } } });
    }
    await app?.close();
  });

  it('blocks hours that overlap and nothing else on that day', async () => {
    const [first, second, third] = [await make(), await make(), await make(hours('10:30', '12:00'))];
    await ok(assign(first, who.one, at('06:00', '11:00')));
    expect(await blocked(assign(second, who.one, at('10:59', '15:00')), 'OTHER_JOB')).toMatch(/already on WO-?\S* at that time, 6:00 AM to 11:00 AM\./);
    // The job's own hours count when the assignment names none, and are saved as a time.
    await blocked(assign(third, who.one), 'OTHER_JOB');
    await ok(assign(third, who.two));
    expect(await prisma.dispatchAssignment.findFirst({ where: { workOrderId: third } })).toMatchObject({ startTime: '10:30', endTime: '12:00' });
    // Ends at 11:00, starts at 11:00.
    expect(await otherJob({ workOrderId: second, employeeId: who.one, date: day, ...at('11:00', '15:00') })).toEqual([['OK', expect.stringMatching(/^Q\. One is also on \S+, 6:00 AM to 11:00 AM, which does not overlap\.$/)]]);
    await ok(assign(second, who.one, at('11:00', '15:00')));
    // A time that is missing warns, and it goes ahead.
    const open = await make();
    expect((await otherJob({ workOrderId: open, employeeId: who.one, date: day })).map(([outcome]: string[]) => outcome)).toEqual(['WARNING', 'WARNING']);
    await ok(assign(open, who.one));
  });

  it('counts real moments: past midnight, and a job over several days', async () => {
    const night = await make({ ...hours('22:00', '06:00', eve, day), technicianIds: [who.one] });
    const morning = await make();
    await blocked(assign(morning, who.one, at('05:30', '10:00')), 'OTHER_JOB');
    await ok(assign(morning, who.one, at('06:00', '10:00')));
    // Three days: every day in it is taken, also from another start.
    const long = { ...hours('06:00', '14:00', day, last), technicianIds: [who.two] };
    await make(long);
    const middle = await make({ serviceDate: next });
    await blocked(assign(middle, who.two, { scheduledDate: next, ...at('16:00', '18:00') }), 'OTHER_JOB');
    await ok(assign(middle, who.two, { scheduledDate: dayAfter(43), ...at('06:00', '08:00') }));
    // And the other way round: a new long job over a day that is taken, before it is saved too.
    const asked = { customerId, employeeId: who.one, date: eve, startTime: '05:00', endTime: '09:00' };
    expect((await otherJob({ ...asked, endDate: day })).map(([outcome]: string[]) => outcome)).toEqual(['BLOCK', 'BLOCK']);
    expect((await otherJob(asked)).map(([outcome]: string[]) => outcome)).toEqual(['OK']);
    await blocked(office('post', '/crm/work-orders', { customerId, status: 'OPEN', ...hours('05:00', '09:00', eve, day), technicianIds: [who.one] }), 'OTHER_JOB', 'OTHER_JOB');
    // An override given on the day before settles the pair for both.
    const [row] = await prisma.dispatchAssignment.findMany({ where: { workOrderId: night } });
    const clash = await make();
    await ok(assign(clash, who.one, { ...at('04:00', '05:00'), overrideReason: 'QA short stop' }));
    const { assignmentIds } = await ok(office('get', `/operations/dispatch/post-to-mobile/preview?date=${eve}`));
    expect(assignmentIds).toContain(row.id);
  });

  it('is asked again at posting and when a held job goes on', async () => {
    const [first, second] = [await make({ ...hours('06:00', '11:00'), technicianIds: [who.one] }), await make({ ...hours('11:00', '15:00') })];
    await ok(assign(second, who.one));
    const rows = await prisma.dispatchAssignment.findMany({ where: { workOrderId: { in: [first, second] } }, orderBy: { startTime: 'asc' } });
    const ready = async () => (await ok(office('get', `/operations/dispatch/post-to-mobile/preview?date=${day}`))).assignmentIds.filter((id: string) => rows.some((row) => row.id === id)).length;
    expect(await ready()).toBe(2);
    await prisma.dispatchAssignment.update({ where: { id: rows[1].id }, data: { startTime: '10:00' } });
    expect(await ready()).toBe(0);
    await ok(office('post', `/crm/work-orders/${first}/hold`, { reason: 'QA WEATHER' }));
    // On hold it takes nobody's hours... until it goes on again.
    expect(await ready()).toBe(1);
    await blocked(office('post', `/crm/work-orders/${first}/release`, {}), 'OTHER_JOB');
    await ok(office('post', `/crm/work-orders/${first}/release`, { overrideReason: 'QA they agreed' }));
    expect(await ready()).toBe(2);
  });

  it('lets an admin set each check, and keeps who changed what', async () => {
    const standard = await ok(call(operator, 'get', '/settings/dispatch-checks'));
    expect(standard.items.map((item: any) => [item.id, item.level])).toEqual([
      ['overlap', 'BLOCK'], ['timeOff', 'BLOCK'], ['certificate', 'BLOCK'], ['truckInspection', 'BLOCK'], ['truckInShop', 'BLOCK'],
      ['truckEquipment', 'WARNING'], ['calibration', 'WARNING'], ['customerPo', 'WARNING'], ['formsBeforeWork', 'WARNING'],
    ]);
    expect((await set('timeOff', 'OFF', supervisor)).status).toBe(403);
    expect((await set('person', 'OFF')).status).toBe(400);
    expect((await set('timeOff', 'MAYBE')).status).toBe(400);
    expect((await set('formsBeforeWork', 'BLOCK')).body.error).toMatchObject({ code: 'LEVEL_NOT_POSSIBLE' });
    expect(await prisma.recordEvent.count({ where: { recordType: 'SETTING' } })).toBe(0);

    const id = await make();
    const asked = { workOrderId: id, employeeId: who.away, date: day };
    await blocked(assign(id, who.away), 'TIME_OFF');
    await ok(set('timeOff', 'WARNING'));
    expect((await keys(asked)).TIME_OFF).toBe('WARNING');
    await ok(set('timeOff', 'OFF'));
    expect(await keys(asked)).not.toHaveProperty('TIME_OFF');
    await ok(assign(id, who.away, at('06:00', '10:00')));
    // Overlap off: the second look inside the transaction goes by it too.
    await ok(set('overlap', 'OFF'));
    await ok(assign(await make(), who.away, at('06:00', '10:00')));
    // PO on block.
    await ok(set('customerPo', 'BLOCK'));
    const po = await make({ poRequired: true });
    await blocked(assign(po, who.one), 'CUSTOMER_PO');
    await ok(assign(po, who.one, { overrideReason: 'QA PO is coming' }));

    for (const [name, level] of [['timeOff', 'BLOCK'], ['overlap', 'BLOCK'], ['customerPo', 'WARNING']]) await ok(set(name, level));
    // Set to what it is already: no line.
    await ok(set('overlap', 'BLOCK'));
    const { items } = await ok(call(operator, 'get', '/history/SETTING/dispatch-checks?pageSize=20'));
    expect(items).toHaveLength(7);
    expect(items.at(-1)).toMatchObject({ action: 'SETTING_CHANGED', old: { level: 'Block' }, new: { check: 'Approved time off, or on leave', level: 'Warn' }, userName: expect.any(String) });
  });

  it('never puts somebody who no longer works here on a job, reason or not', async () => {
    const id = await make();
    await blocked(assign(id, who.gone), 'PERSON');
    expect(await blocked(assign(id, who.gone, { overrideReason: 'QA' }), 'PERSON')).toMatch(/no longer works here/);
    // They left while the job was planned: the older way to override does not help either.
    const row = await prisma.dispatchAssignment.create({ data: { workOrderId: id, employeeId: who.gone, scheduledDate: date(day) } });
    await blocked(office('post', `/operations/dispatch/${row.id}/override`, { reason: 'QA' }), 'PERSON');
    await ok(office('post', `/crm/work-orders/${id}/hold`, { reason: 'QA' }));
    await blocked(office('post', `/crm/work-orders/${id}/release`, { overrideReason: 'QA' }), 'PERSON');
    expect(await prisma.recordEvent.count({ where: { recordId: id, action: 'OVERRIDE' } })).toBe(0);
  });

  it('two managers at once do not give somebody two jobs at the same time', async () => {
    const both = async (...sent: Promise<Answer>[]) => (await Promise.all(sent)).map(({ status, body }) => body.error?.code ?? (status < 300 ? 'SAVED' : status)).sort();
    const once = ['DISPATCH_BLOCKED', 'SAVED'];
    const taken = () => prisma.dispatchAssignment.count({ where: { employeeId: who.one, workOrder: { customerId }, status: { not: 'REASSIGNED' } } });
    const free = () => prisma.dispatchAssignment.deleteMany({ where: { workOrder: { customerId } } });
    const morning = at('06:00', '10:00');
    for (let round = 0; round < 5; round += 1) {
      const [a, b] = [await make(), await make()];
      expect(await both(assign(a, who.one, morning), assign(b, who.one, morning))).toEqual(once);
      expect(await taken()).toBe(1);
      await free();
    }
    // A new job, somebody added to one, and one given over, against an assign.
    const crew = { ...hours('06:00', '10:00'), technicianIds: [who.one] };
    const count = await prisma.workOrder.count({ where: { customerId } });
    expect(await both(office('post', '/crm/work-orders', { customerId, status: 'OPEN', ...crew }), office('post', '/crm/work-orders', { customerId, status: 'OPEN', ...crew }))).toEqual(once);
    expect([await taken(), await prisma.workOrder.count({ where: { customerId } })]).toEqual([1, count + 1]);
    await free();
    const [a, b] = [await make(hours('06:00', '10:00')), await make()];
    expect(await both(office('patch', `/crm/work-orders/${a}`, { technicianIds: [who.one] }), assign(b, who.one, morning))).toEqual(once);
    expect(await taken()).toBe(1);
    await free();
    const [c, d] = [await make({ ...hours('06:00', '10:00'), technicianIds: [who.two] }), await make()];
    const [row] = await prisma.dispatchAssignment.findMany({ where: { workOrderId: c } });
    expect(await both(office('post', `/operations/dispatch/${row.id}/reassign`, { employeeId: who.one }), assign(d, who.one, morning))).toEqual(once);
    expect(await taken()).toBe(1);
  });

  it('changes the hours of one technician, checked before and while saving', async () => {
    const [first, second] = [await make(), await make(hours('11:00', '15:00'))];
    await ok(assign(first, who.one, at('06:00', '10:00')));
    const { id } = await ok(assign(second, who.one, { postToMobile: true }));
    // The dialog fills in the job's own hours.
    expect((await ok(office('get', `/operations/dispatch/options?jobId=${second}`))).workOrders.find((job: any) => job.value === second)).toMatchObject(at('11:00', '15:00'));
    const move = (body: object) => office('post', `/operations/dispatch/${id}/reschedule`, { scheduledDate: day, ...body });
    const outcome = async (body: object) => (await ok(move(body))).checks.find((check: any) => check.key === 'OTHER_JOB').outcome;
    expect([await outcome(at('09:00', '15:00')), await outcome(at('10:00', '15:00')), await outcome(at('', ''))]).toEqual(['BLOCK', 'OK', 'WARNING']);
    const save = { force: true, reason: 'QA starts early' };
    await blocked(move({ ...save, ...at('09:00', '15:00') }), 'OTHER_JOB');
    expect((await move({ ...save, startTime: '9 o\'clock' })).status).toBe(400);
    expect((await move({ ...save, reason: ' ', ...at('10:00', '15:00') })).status).toBe(400);
    const saved = () => prisma.dispatchAssignment.findUniqueOrThrow({ where: { id } });
    expect(await saved()).toMatchObject(at('11:00', '15:00'));
    await ok(move({ ...save, ...at('10:00', '15:00') }));
    expect(await saved()).toMatchObject({ ...at('10:00', '15:00'), status: 'POSTED', notes: expect.stringMatching(new RegExp(`^\\[CHANGED ${day} .*QA starts early$`)) });
    // The whole job to the next day, this one with hours of their own; left out they stay.
    await ok(move({ ...save, scheduledDate: next, moveJob: true, startTime: '12:00' }));
    expect(await saved()).toMatchObject({ scheduledDate: date(next), ...at('12:00', '15:00') });
    expect(await prisma.workOrder.findUniqueOrThrow({ where: { id: second } })).toMatchObject({ serviceDate: date(next), scheduledStart: expect.stringContaining('11:00') });
    await blocked(move({ ...save, ...at('08:00', '09:00'), overrideReason: ' ' }), 'OTHER_JOB');
    await ok(move({ ...save, ...at('08:00', '09:00'), overrideReason: 'QA short stop' }));
    expect(await saved()).toMatchObject({ overrideReason: 'QA short stop', overrideByName: expect.any(String) });
  });

  it('asks somebody else for their own answer when an accepted job is moved to them', async () => {
    for (const moveJob of [false, true]) {
      const { id } = await ok(assign(await make(), who.one, at('06:00', '10:00')));
      await prisma.dispatchAssignment.update({ where: { id }, data: { status: 'ACCEPTED', postedAt: new Date(0), acceptedAt: new Date(0), responseMinutes: 5 } });
      const move = (body: object) => ok(office('post', `/operations/dispatch/${id}/reschedule`, { force: true, reason: 'QA', moveJob, ...body }));
      const saved = () => prisma.dispatchAssignment.findUniqueOrThrow({ where: { id } });
      await move({ scheduledDate: next });
      expect(await saved()).toMatchObject({ employeeId: who.one, status: 'ACCEPTED', responseMinutes: 5 });
      await move({ scheduledDate: last, employeeId: who.two });
      const now = await saved();
      expect(now).toMatchObject({ employeeId: who.two, status: 'POSTED', acceptedAt: null, responseMinutes: null });
      expect(now.postedAt!.getTime()).toBeGreaterThan(0);
      await prisma.dispatchAssignment.deleteMany({ where: { id } });
    }
  });

  it('shows who gets what before the day is posted; a warning stops nothing', async () => {
    const [plain, off] = [await make({ highPriority: true, poRequired: true }), await make()];
    const mine = await ok(assign(plain, who.one, at('06:00', '10:00')));
    const away = await prisma.dispatchAssignment.create({ data: { workOrderId: off, employeeId: who.away, scheduledDate: date(day) } });
    const preview = async () => ok(office('get', `/operations/dispatch/post-to-mobile/preview?date=${day}`));
    const { ready, leftOut } = await preview();
    const row = ready.find((one: any) => one.assignmentId === mine.id);
    expect(row).toMatchObject({ workOrderId: plain, employeeId: who.one, technician: 'Q. One', highPriority: true, ...at('06:00', '10:00') });
    expect(row.warnings.map((warning: any) => warning.text).join(' ')).toMatch(/PO/);
    expect(leftOut.find((one: any) => one.assignmentId === away.id)).toMatchObject({ reasons: [{ text: expect.stringMatching(/time off/) }] });
    // Next to the reason a manager can send it anyway.
    await ok(office('post', `/operations/dispatch/${away.id}/override`, { reason: 'QA comes in' }));
    expect((await prisma.dispatchAssignment.findUniqueOrThrow({ where: { id: away.id } })).status).toBe('POSTED');
    const result = await ok(office('post', '/operations/dispatch/post-to-mobile', { date: day, ids: [mine.id] }));
    expect(result).toMatchObject({ jobs: 1, scheduleDate: day, posted: [{ assignmentId: mine.id }] });
    expect((await preview()).ready.some((one: any) => one.assignmentId === mine.id)).toBe(false);
  });
});
