import { randomUUID } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { yardTodayYmd } from '../src/common/utils/yard-time.util';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase, forgetOverrides } from './test-app';
import { signInAs } from './test-users';

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return */
type Answer = { status: number; body: any };

/** The one check service of dispatch (P4-S8): every way to put somebody on a job asks it. Every person, truck and job is invented. */
describeWithDatabase('the dispatch checks', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let supervisor: string;
  let operator: string;
  let phone: string;
  const tag = `QA-CHECKS-${randomUUID()}`.toUpperCase();
  const [good, failed, shop] = ['A', 'B', 'C'].map((end) => `QC-${tag.slice(-6)}-${end}`);
  const dayAfter = (days: number) => new Date(Date.parse(`${yardTodayYmd()}T00:00:00.000Z`) + days * 86_400_000).toISOString().slice(0, 10);
  const [day, awayDay, freeDay] = [dayAfter(20), dayAfter(21), dayAfter(22)];
  const date = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);
  const timeOff = (ymd: string) => ({ type: 'PTO' as const, status: 'APPROVED' as const, startDate: date(ymd), endDate: date(ymd), startLabel: ymd, endLabel: ymd, requestedLabel: ymd, reason: tag });
  let customerId: string;
  let poCustomerId: string;
  /** away: time off on awayDay. expired: a certificate that ran out. gone: not active. */
  let who: Record<'free' | 'spare' | 'away' | 'expired' | 'gone', string>;
  const jobIds: string[] = [];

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
  const refused = async (sent: Promise<Answer>, code: string, words?: RegExp) => {
    const { status, body } = await sent;
    expect({ status, code: body.error?.code }).toEqual({ status: 409, code });
    if (words) expect(body.error.message).toMatch(words);
    return body.error;
  };
  /** Refused, and the checks say which rule did it. */
  const blocked = async (sent: Promise<Answer>, ...keys: string[]) => {
    const { details } = await refused(sent, 'DISPATCH_BLOCKED');
    expect(details.checks.filter((check: any) => check.outcome === 'BLOCK').map((check: any) => check.key)).toEqual(keys);
  };
  const make = async (body: object = {}) => {
    const { id } = await ok(office('post', '/crm/work-orders', { customerId, status: 'OPEN', serviceDate: day, ...body }));
    jobIds.push(id);
    return id as string;
  };
  const rows = (workOrderId: string) => prisma.dispatchAssignment.findMany({ where: { workOrderId }, orderBy: { createdAt: 'asc' } });
  const assign = (workOrderId: string, employeeId: string, more: object = {}) => office('post', '/operations/dispatch/assign', { workOrderId, employeeId, scheduledDate: day, ...more });
  const overrides = async (id: string) => (await prisma.recordEvent.findMany({ where: { recordId: id, action: 'OVERRIDE' }, orderBy: { createdAt: 'asc' } })).map((event: any) => ({ reason: event.reason, blocks: event.new.blocks }));
  const check = (query: Record<string, string>) => ok(office('get', `/operations/dispatch/checks?${new URLSearchParams(query).toString()}`));
  const outcomes = (checks: any[]) => Object.fromEntries(checks.map((item) => [item.key, item.outcome]));

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    [supervisor, operator, phone] = [await signInAs(app, 'SUPERVISOR'), await signInAs(app, 'OPERATOR'), await signInAs(app, 'TECHNICIAN')];
    customerId = (await prisma.customer.create({ data: { code: tag, name: tag } })).id;
    poCustomerId = (await prisma.customer.create({ data: { code: `${tag}-PO`, name: `${tag} PO`, requiresPo: true } })).id;
    const person = async (name: string, more: object = {}) => (await prisma.employee.create({ data: { code: `${tag}-${name}`, firstName: 'QA', lastName: name, roleTitle: 'QA-Technician', ...more } })).id;
    who = {
      free: await person('FREEMAN'),
      spare: await person('SPARE'),
      away: await person('AWAY', { timeOffRequests: { create: timeOff(awayDay) } }),
      expired: await person('EXPIRED', { trainingRecords: { create: { topic: 'QA H2S', status: 'COMPLETE', completedAt: date('2020-01-01'), expiryAt: date('2021-01-01') } } }),
      gone: await person('GONE', { status: 'OFFLINE' }),
    };
    await prisma.handoffRecord.createMany({
      data: [good, failed, shop].map((truck) => ({ dataset: 'supp_truck_assignments', recordKey: `${tag}-${truck}`, payload: { vehicle_label: truck, asset_number: truck } })),
    });
    const inspection = (n: number, assetCode: string, parentTruck: string, result: 'PASS' | 'FAILED') => ({ code: `${tag}-${n}`, assetCode, assetLabel: assetCode, parentTruck, result, status: 'COMPLETE' as const, inspectedAt: new Date(), inspectorName: 'QA', type: 'TRUCK INSPECTION' });
    await prisma.fleetInspection.createMany({ data: [inspection(1, good, good, 'PASS'), inspection(2, failed, failed, 'FAILED'), inspection(3, `${tag}-GAUGE`, good, 'FAILED')] });
    await prisma.fleetCalibration.create({ data: { code: `${tag}-CAL`, assetCode: `${tag}-MONITOR`, assetLabel: 'QA GAS MONITOR', model: 'QA', parentTruck: good, lastCalAt: date('2020-01-01'), nextDueAt: date('2020-07-01'), result: 'PASS', status: 'OVERDUE' } });
    await prisma.fleetRepairRequest.create({ data: { code: `${tag}-REP`, assetCode: shop, assetLabel: shop, parentTruck: shop, issue: 'QA ENGINE', priority: 'HIGH' } });
  });

  // Everybody is free again for the next test.
  afterEach(() => prisma.dispatchAssignment.deleteMany({ where: { workOrder: { customerId } } }));

  // Only what this file made. A customer takes its jobs and their rows with it; an employee takes theirs.
  afterAll(async () => {
    if (prisma && customerId) {
      await forgetOverrides(prisma, jobIds);
      await prisma.recordEvent.deleteMany({ where: { recordId: { in: jobIds } } });
      await prisma.customer.deleteMany({ where: { id: { in: [customerId, poCustomerId] } } });
      await prisma.employee.deleteMany({ where: { code: { startsWith: tag } } });
      await prisma.fleetInspection.deleteMany({ where: { code: { startsWith: tag } } });
      await prisma.fleetCalibration.deleteMany({ where: { code: { startsWith: tag } } });
      await prisma.fleetRepairRequest.deleteMany({ where: { code: { startsWith: tag } } });
      await prisma.handoffRecord.deleteMany({ where: { recordKey: { startsWith: tag } } });
    }
    await app?.close();
  });

  it('answers a choice before it is saved, and never says OK for what nobody set up', async () => {
    const id = await make();
    const { refusal, checks } = await check({ workOrderId: id, employeeId: who.free, date: day, truck: good });
    expect(refusal).toBeNull();
    expect(outcomes(checks)).toEqual({
      TRUCK_EQUIPMENT: 'WARNING', TRUCK_CALIBRATION: 'WARNING',
      CERTIFICATE: 'NOT_CHECKED', CERTIFICATES_NEEDED: 'NOT_CHECKED', EQUIPMENT_NEEDED: 'NOT_CHECKED', FORMS_BEFORE_WORK: 'NOT_CHECKED',
      PERSON: 'OK', TIME_OFF: 'OK', OTHER_JOB: 'OK', INSPECTION: 'OK', CUSTOMER_PO: 'OK',
    });
    // One line for all of the truck's equipment. An overdue calibration warns, also on a gas monitor.
    expect(checks.slice(0, 2).map((item: any) => item.text)).toEqual([`Equipment on ${good}: 1 failed inspection.`, `The calibration of 1 item on ${good} is overdue.`]);
    // A form due before work that is not in: the technician sends it from the site, so it warns and stops nobody.
    const form = await prisma.safetyForm.create({ data: { code: tag, title: `${tag} FORM`, status: 'ACTIVE', definition: [] } });
    const rule = await ok(office('post', '/crm/form-rules', { customerId, jobType: null, formId: form.id, stage: 'BEFORE_WORK' }));
    const said = (await check({ workOrderId: id, employeeId: who.free, date: day })).checks.find((item: any) => item.key === 'FORMS_BEFORE_WORK');
    expect(said).toMatchObject({ outcome: 'WARNING', text: `Still to be sent in before work starts: ${tag} FORM.` });
    await ok(assign(id, who.free));
    await prisma.formRule.delete({ where: { id: rule.id } });
    await prisma.safetyForm.delete({ where: { id: form.id } });
    // A job that is not saved yet, for a customer who needs a PO.
    expect(outcomes((await check({ customerId: poCustomerId })).checks).CUSTOMER_PO).toBe('WARNING');
    expect(outcomes((await check({ customerId: poCustomerId, poNumber: 'QA-1' })).checks).CUSTOMER_PO).toBe('OK');
    // A finished job, and one of the client's, show none.
    const finished = await prisma.workOrder.create({ data: { code: `${tag}-DONE`, customerId, status: 'COMPLETE' } });
    const client = await prisma.workOrder.create({ data: { code: `${tag}-H`, customerId, status: 'OPEN', recordKind: 'work_order' } });
    for (const job of [finished, client]) {
      expect(await check({ workOrderId: job.id, employeeId: who.free, date: day })).toMatchObject({ refusal: expect.any(String), checks: [] });
      expect(await ok(office('get', `/operations/dispatch/eligibility/${job.id}`))).toMatchObject({ dispatchBlocked: expect.any(String), blocked: false, checks: [], technicians: [] });
    }
  });

  it('gives the same answer about one truck or item, for everybody who is signed in', async () => {
    const read = async (query: string) => ok(call(operator, 'get', `/fleet/readiness?${query}`));
    expect((await read(`truck=${good.toLowerCase()}`)).truck).toMatchObject({ name: good, outcome: 'WARNING' });
    expect((await read(`truck=${failed}`)).truck).toMatchObject({ outcome: 'BLOCK', checks: [{ key: 'FAILED_INSPECTION', href: expect.stringContaining('/fleet/inspections/') }, { key: 'TRUCK_EQUIPMENT', outcome: 'NOT_CHECKED' }] });
    expect((await read(`truck=${shop}`)).truck.checks[0]).toMatchObject({ key: 'OPEN_REPAIR', outcome: 'BLOCK', href: expect.stringContaining('/fleet/repair-requests/') });
    expect((await read(`asset=${tag}-GAUGE`)).asset.outcome).toBe('BLOCK');
    expect((await read(`asset=${tag}-MONITOR`)).asset.outcome).toBe('WARNING');
    expect((await call(operator, 'get', '/fleet/readiness?truck=QA-NO-SUCH')).status).toBe(404);
    expect((await call(operator, 'get', '/fleet/readiness')).status).toBe(400);
  });

  it('refuses each rule on assigning, saves nothing, and goes ahead with a written reason', async () => {
    const id = await make();
    await blocked(assign(id, who.away, { scheduledDate: awayDay }), 'TIME_OFF');
    await blocked(assign(id, who.expired), 'CERTIFICATE');
    await blocked(assign(id, who.gone), 'PERSON');
    await blocked(assign(id, who.free, { truck: failed }), 'FAILED_INSPECTION');
    await blocked(assign(id, who.free, { truck: shop }), 'OPEN_REPAIR');
    await blocked(assign(id, who.away, { scheduledDate: awayDay, overrideReason: '  ' }), 'TIME_OFF');
    expect(await rows(id)).toEqual([]);
    expect(await prisma.recordEvent.count({ where: { recordId: id, action: { not: 'CREATED' } } })).toBe(0);
    expect((await call(operator, 'post', '/operations/dispatch/assign', { workOrderId: id, employeeId: who.away, scheduledDate: awayDay, overrideReason: 'QA' })).status).toBe(403);

    await ok(assign(id, who.away, { scheduledDate: awayDay, overrideReason: ' QA agreed with him ' }));
    expect(await rows(id)).toMatchObject([{ status: 'TO_DISPATCH', conflictKind: 'NONE', overrideReason: 'QA agreed with him', overrideByName: expect.any(String), overriddenAt: expect.any(Date) }]);
    expect(await overrides(id)).toEqual([{ reason: 'QA agreed with him', blocks: [expect.stringMatching(/^TIME_OFF:/)] }]);
    // A reason nobody needed is not kept as an override.
    const plain = await make();
    const hours = { startTime: '06:00', endTime: '10:00' };
    await ok(assign(plain, who.spare, { ...hours, overrideReason: 'QA' }));
    expect([(await rows(plain))[0].overrideReason, await overrides(plain)]).toEqual([null, []]);
    // The other job at that time.
    await blocked(assign(id, who.spare, hours), 'OTHER_JOB');
  });

  it('refuses a new work order as a whole, and people added later', async () => {
    const before = await prisma.workOrder.count({ where: { customerId } });
    const body = { customerId, status: 'OPEN', serviceDate: awayDay, technicianIds: [who.free, who.away] };
    await blocked(office('post', '/crm/work-orders', body), 'TIME_OFF');
    expect(await prisma.workOrder.count({ where: { customerId } })).toBe(before);
    const id = await make({ serviceDate: awayDay, technicianIds: [who.free] });
    await blocked(office('patch', `/crm/work-orders/${id}`, { scope: 'QA', technicianIds: [who.free, who.away] }), 'TIME_OFF');
    expect((await prisma.workOrder.findUniqueOrThrow({ where: { id } })).scope).toBeNull();
    await ok(office('patch', `/crm/work-orders/${id}`, { technicianIds: [who.free, who.away], overrideReason: 'QA short of people' }));
    expect((await rows(id)).map((row) => [row.employeeId, row.overrideReason])).toEqual([[who.free, null], [who.away, 'QA short of people']]);
    expect(await overrides(id)).toHaveLength(1);
    // Someone already on the job is not asked about again.
    await ok(office('patch', `/crm/work-orders/${id}`, { technicianIds: [who.away] }));
    await ok(office('post', `/crm/work-orders/${id}/hold`, { reason: 'QA' }));
    await refused(office('patch', `/crm/work-orders/${id}`, { technicianIds: [who.spare] }), 'JOB_NOT_OPEN');
  });

  it('checks a move, a change of truck and a reassign the same way', async () => {
    const id = await make({ serviceDate: freeDay, technicianIds: [who.away], trucks: [{ technicianId: who.away, truck: good }] });
    const [row] = await rows(id);
    const move = (body: object) => office('post', `/operations/dispatch/${row.id}/reschedule`, { scheduledDate: awayDay, ...body });
    expect(outcomes((await ok(move({ force: false }))).checks).TIME_OFF).toBe('BLOCK');
    await blocked(move({ force: true, reason: 'QA RIG LATE' }), 'TIME_OFF');
    await blocked(office('patch', `/operations/dispatch/${row.id}/truck`, { truck: failed }), 'FAILED_INSPECTION');
    expect(await rows(id)).toEqual([row]);
    await ok(move({ force: true, reason: 'QA RIG LATE', overrideReason: 'QA agreed' }));
    expect((await rows(id))[0]).toMatchObject({ scheduledDate: date(awayDay), status: 'TO_DISPATCH', overrideReason: 'QA agreed' });
    // Only the truck is asked about when only the truck changes, although the person has the day off.
    await ok(office('patch', `/operations/dispatch/${row.id}/truck`, { truck: null }));
    await ok(office('patch', `/operations/dispatch/${row.id}/truck`, { truck: good }));
    // Moved to a day without a problem, the old override goes.
    await ok(move({ scheduledDate: freeDay, force: true, reason: 'QA BACK' }));
    expect((await rows(id))[0]).toMatchObject({ overrideReason: null, overriddenAt: null });

    const { candidates, declineReason } = await ok(office('get', `/operations/dispatch/${row.id}/reassign-candidates`));
    expect(declineReason).toBeNull();
    const of = (employeeId: string) => candidates.find((item: any) => item.employeeId === employeeId);
    expect(of(who.gone)).toBeUndefined();
    expect([of(who.expired).eligible, of(who.expired).detail]).toEqual([false, 'Q. Expired\'s certificate "QA H2S" expired on Jan 1, 2021.']);
    expect(of(who.spare).eligible).toBe(true);
    const give = (body: object) => office('post', `/operations/dispatch/${row.id}/reassign`, { employeeId: who.expired, ...body });
    await blocked(give({}), 'CERTIFICATE');
    await blocked(give({ employeeId: who.spare, truck: failed }), 'FAILED_INSPECTION');
    expect((await rows(id)).map((item) => item.status)).toEqual(['TO_DISPATCH']);
    await ok(give({ overrideReason: 'QA renewal is booked' }));
    expect((await rows(id)).map((item) => [item.employeeId, item.status, item.truckName, item.overrideReason])).toEqual([[who.away, 'REASSIGNED', good, null], [who.expired, 'POSTED', good, 'QA renewal is booked']]);
  });

  it('posts what passes, says what is left out and why, and does not ask twice about an override', async () => {
    const postDay = dayAfter(30);
    const [clear, twice, second, off, old, held] = [await make(), await make(), await make(), await make(), await make(), await make()];
    const put = async (workOrderId: string, employeeId: string, more: object = {}) =>
      (await prisma.dispatchAssignment.create({ data: { workOrderId, employeeId, scheduledDate: date(postDay), startTime: '06:00', endTime: '10:00', ...more } })).id;
    await prisma.timeOffRequest.create({ data: { employeeId: who.away, ...timeOff(postDay) } });
    const free = await put(clear, who.free);
    const [one, two] = [await put(twice, who.spare), await put(second, who.spare)];
    const away = await put(off, who.away);
    const conflict = await put(old, who.free, { status: 'CONFLICT', conflictKind: 'OVERLAP', conflictLabel: 'QA OLD CONFLICT' });
    const waiting = await put(held, who.expired);
    await prisma.workOrder.update({ where: { id: held }, data: { status: 'ON_HOLD' } });
    const preview = () => ok(office('get', `/operations/dispatch/post-to-mobile/preview?date=${postDay}`));
    const seen = await preview();
    expect(seen.assignmentIds).toEqual([free]);
    const why = new Map(seen.leftOut.map((row: any) => [row.assignmentId, row.reasons.map((reason: any) => reason.text).join(' ')]));
    expect([...why.keys()].sort()).toEqual([one, two, away, conflict, waiting].sort());
    expect(why.get(away)).toMatch(/approved time off/);
    // The job it was saved with a conflict on stays readable, and nobody else is stopped by it.
    expect(why.get(conflict)).toMatch(/already on|QA OLD CONFLICT/);
    expect(why.get(waiting)).toMatch(/on hold/);
    expect(why.get(one)).toMatch(/already on/);

    const send = (body: object = {}) => office('post', '/operations/dispatch/post-to-mobile', { date: postDay, ...body });
    expect(await ok(send())).toMatchObject({ jobs: 1, leftOut: expect.arrayContaining([expect.objectContaining({ assignmentId: away })]) });
    await blocked(send({ ids: [away] }), 'TIME_OFF');
    // The managers' older way still works: with a reason it is posted, and the pair of jobs is settled for both.
    await ok(office('post', `/operations/dispatch/${one}/override`, { reason: 'QA two short jobs' }));
    expect(await overrides(twice)).toEqual([{ reason: 'QA two short jobs', blocks: [`OTHER_JOB:${two}`] }]);
    expect((await preview()).assignmentIds).toEqual([two]);
    expect(await ok(send())).toMatchObject({ jobs: 1 });
    expect((await prisma.dispatchAssignment.findMany({ where: { id: { in: [free, one, two, away, conflict] } } })).filter((row) => row.status === 'POSTED').map((row) => row.id).sort()).toEqual([free, one, two].sort());
  });

  it('checks the people of a held job again before it goes on', async () => {
    const id = await make({ technicianIds: [who.free] });
    await ok(office('post', `/crm/work-orders/${id}/hold`, { reason: 'QA WEATHER' }));
    // Meanwhile the day is taken off.
    await prisma.timeOffRequest.create({ data: { employeeId: who.free, ...timeOff(day) } });
    const release = (body: object = {}) => office('post', `/crm/work-orders/${id}/release`, body);
    await blocked(release(), 'TIME_OFF');
    expect((await prisma.workOrder.findUniqueOrThrow({ where: { id } })).status).toBe('ON_HOLD');
    expect(await ok(release({ overrideReason: 'QA he comes in' }))).toMatchObject({ status: 'OPEN' });
    expect(await overrides(id)).toMatchObject([{ reason: 'QA he comes in' }]);
    // Held again: already answered.
    await ok(office('post', `/crm/work-orders/${id}/hold`, { reason: 'QA WEATHER' }));
    await ok(release());
    const { technicians, blocked: stops } = await ok(office('get', `/operations/dispatch/eligibility/${id}`));
    expect([stops, technicians.length]).toEqual([false, 1]);
  });

  it('is not for technicians', async () => {
    expect((await call(phone, 'post', '/operations/dispatch/assign', { workOrderId: jobIds[0], employeeId: who.free, scheduledDate: day })).status).toBe(403);
  });
});
