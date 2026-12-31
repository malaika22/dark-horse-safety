import { randomUUID } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { yardTodayYmd } from '../src/common/utils/yard-time.util';
import { addDaysYmd } from '../src/operations/dispatch/job-date';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase, forgetOverrides } from './test-app';
import { signInAs } from './test-users';

type Answer<T = Record<string, unknown>> = { status: number; code?: string; message?: string; data: T };
type SeriesPage = {
  id: string; code: string; status: string; nextDay: string | null; made: number; endsAfter: number; repeats: string;
  site: { id: string } | null; crew: Array<{ id: string; name: string; truck: string | null }>; customer: { stop: string | null };
  workOrders: Array<{ id: string; code: string; plannedDay: string; day: string; status: string; shownStatus: string; crew: Array<{ id: string }> }>;
};
type Made = { id: string; code: string; seriesId: string; day: string };

/** A series makes one work order for each planned day, when a manager presses (P7-S8). Everything is invented. */
describeWithDatabase('recurring series', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let tokens: Record<'SUPERVISOR' | 'ADMIN' | 'OPERATOR', string>;
  let customerId: string;
  let locationId: string;
  let otherSite: string;
  let contactId: string;
  let who: Record<'one' | 'two' | 'gone', string>;
  const tag = `QA-SERIES-${randomUUID()}`.toUpperCase();
  const truck = `QS-${tag.slice(-6)}-A`;
  const today = yardTodayYmd();
  const jobIds: string[] = [];
  /** Every series starts further on, so the same people are never on two of them at once. */
  let start = addDaysYmd(today, 10);

  const call = async <T = Record<string, unknown>>(role: keyof typeof tokens, method: 'get' | 'post' | 'patch', path: string, body?: object): Promise<Answer<T>> => {
    const sent = request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${tokens[role]}`);
    const answer = await (body ? sent.send(body) : sent);
    const { data, error } = answer.body as { data: T; error?: { code: string; message: string } };
    return { status: answer.status, code: error?.code, message: error?.message, data };
  };
  const office = <T = Record<string, unknown>>(method: 'get' | 'post' | 'patch', path: string, body?: object) => call<T>('SUPERVISOR', method, path, body);
  const ok = async <T>(sent: Promise<Answer<T>>) => {
    const answer = await sent;
    if (answer.status >= 300) throw new Error(`Refused with ${answer.status} ${answer.code ?? ''}: ${answer.message}`);
    return answer.data;
  };
  const SERIES = '/operations/recurring-series';
  /** A weekly series of 4 whose first work order is on `start`, with nobody on it unless said. */
  const begin = async (job: object = {}, more: object = {}) => {
    start = addDaysYmd(start, 1);
    const made = await ok(office<Made>('post', SERIES, {
      job: { customerId, locationId, contactId, category: 'HOT WORK', title: 'QA tank', scope: 'QA scope', status: 'OPEN', serviceDate: start, scheduledStart: `${start}T06:00`, scheduledEnd: `${start}T14:00`, ...job },
      frequency: 'WEEKLY', endsAfterOccurrences: 4, ...more,
    }));
    jobIds.push(made.id);
    return { ...made, start, week: (n: number) => addDaysYmd(start, 7 * n) };
  };
  const page = (id: string) => ok(office<SeriesPage>('get', `${SERIES}/${id}`));
  const next = async (id: string, day: string, body: object = {}) => {
    const answer = await office<Made>('post', `${SERIES}/${id}/make-next`, { day, ...body });
    if (answer.status < 300) jobIds.push(answer.data.id);
    return answer;
  };
  const events = (recordId: string) => prisma.recordEvent.findMany({ where: { recordId }, orderBy: { createdAt: 'asc' } });
  const jobsOf = (seriesId: string) => prisma.workOrder.count({ where: { seriesId } });

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    tokens = { ADMIN: await signInAs(app, 'ADMIN'), SUPERVISOR: await signInAs(app, 'SUPERVISOR'), OPERATOR: await signInAs(app, 'OPERATOR') };
    customerId = (await prisma.customer.create({ data: { code: tag, name: tag } })).id;
    const site = async (name: string) => (await prisma.location.create({ data: { code: `${tag}-${name}`, name: `${tag} ${name}`, customerId } })).id;
    [locationId, otherSite] = [await site('S1'), await site('S2')];
    contactId = (await prisma.contact.create({ data: { code: `${tag}-C`, fullName: 'QA Contact', primaryCustomerId: customerId } })).id;
    const person = async (name: string, more: object = {}) => (await prisma.employee.create({ data: { code: `${tag}-${name}`, firstName: 'QA', lastName: name, roleTitle: 'QA-Technician', ...more } })).id;
    who = { one: await person('ONE', { assignedTruck: truck }), two: await person('TWO'), gone: await person('GONE') };
  });

  afterAll(async () => {
    if (prisma && customerId) {
      const series = await prisma.recurringWorkOrderSeries.findMany({ where: { customerId }, select: { id: true } });
      await forgetOverrides(prisma, jobIds);
      await prisma.recordEvent.deleteMany({ where: { recordId: { in: [...jobIds, ...series.map((one) => one.id)] } } });
      await prisma.customer.deleteMany({ where: { id: customerId } });
      await prisma.contact.deleteMany({ where: { code: { startsWith: tag } } });
      await prisma.employee.deleteMany({ where: { code: { startsWith: tag } } });
    }
    await app?.close();
  });

  it('starts with its first work order, and makes each next one from what that one was given', async () => {
    const { id, seriesId, start: first, week } = await begin({ technicianIds: [who.one, who.two], trucks: [{ technicianId: who.one, truck }], poNumber: 'QA-PO-1' });
    expect(await page(seriesId)).toMatchObject({ status: 'ACTIVE', made: 1, nextDay: week(1), site: { id: locationId }, workOrders: [{ id, plannedDay: first, day: first }] });
    expect((await page(seriesId)).crew).toEqual([{ id: who.one, name: 'QA ONE', truck }, { id: who.two, name: 'QA TWO', truck: null }]);

    const made = await ok(next(seriesId, week(1), { leaveOut: [who.two] }));
    const job = await prisma.workOrder.findUniqueOrThrow({ where: { id: made.id }, include: { dispatchAssignments: true } });
    expect(job).toMatchObject({
      code: expect.stringMatching(/^WO-/) as string, status: 'OPEN', customerId, locationId, contactId, category: 'HOT WORK', title: 'QA tank', scope: 'QA scope',
      seriesId, scheduledStart: `${week(1)}T06:00`, scheduledEnd: `${week(1)}T14:00`,
      // The PO number of the first job was that job's.
      poNumber: null, dispatchAssignments: [{ employeeId: who.one, truckName: truck, status: 'TO_DISPATCH', startTime: '06:00', endTime: '14:00' }],
    });
    expect([job.serviceDate, job.seriesDay]).toEqual([new Date(week(1)), new Date(week(1))]);

    // Each page names the other, and both histories say it.
    expect(await ok(office('get', `/crm/work-orders/${made.id}/packet`))).toMatchObject({ series: { id: seriesId } });
    expect((await events(seriesId)).map((event) => event.action)).toEqual(['SERIES_STARTED', 'SERIES_JOB_MADE']);
    expect((await events(made.id)).map((event) => event.action)).toEqual(expect.arrayContaining(['CREATED', 'IN_SERIES']));

    // Four in all, then no more.
    await ok(next(seriesId, week(2)));
    await ok(next(seriesId, week(3)));
    expect(await page(seriesId)).toMatchObject({ made: 4, nextDay: null });
    expect(await next(seriesId, week(4))).toMatchObject({ status: 409, code: 'SERIES_DONE' });
  });

  it('makes neither the job nor the series when one of them is refused', async () => {
    const count = () => Promise.all([prisma.workOrder.count({ where: { customerId } }), prisma.recurringWorkOrderSeries.count({ where: { customerId } })]);
    const before = await count();
    const job = { customerId, category: 'HOT WORK', serviceDate: addDaysYmd(today, 5) };
    const send = (body: object) => office('post', SERIES, { job, frequency: 'WEEKLY', endsAfterOccurrences: 2, ...body });
    expect(await send({ job: { ...job, serviceDate: undefined } })).toMatchObject({ status: 400, code: 'SERIES_JOB_INCOMPLETE' });
    expect(await send({ job: { ...job, category: ' ' } })).toMatchObject({ status: 400, code: 'SERIES_JOB_INCOMPLETE' });
    expect((await send({ job: { ...job, locationId: randomUUID() } })).status).toBe(400);
    for (const body of [{ job: undefined }, { frequency: 'DAILY' }, { endsAfterOccurrences: 0 }]) expect((await send(body)).status).toBe(400);
    expect(await count()).toEqual(before);
  });

  it('makes one work order a day, also when two people press at once or one looks at an old page', async () => {
    const { seriesId, week } = await begin({ technicianIds: [who.one] });
    const both = await Promise.all([next(seriesId, week(1)), next(seriesId, week(1))]);
    expect(both.map((answer) => answer.status).sort()).toEqual([201, 409]);
    expect(both.find((answer) => answer.status === 409)?.code).toBe('SERIES_DAY_TAKEN');
    expect(await jobsOf(seriesId)).toBe(2);
    expect(await next(seriesId, week(1))).toMatchObject({ status: 409, code: 'SERIES_DAY_TAKEN' });
    expect(await jobsOf(seriesId)).toBe(2);
    // The database itself refuses a second one, whatever code asks.
    const day = new Date(week(1));
    await expect(prisma.workOrder.create({ data: { code: `${tag}-TWICE`, customerId, seriesId, seriesDay: day } })).rejects.toMatchObject({ code: 'P2002' });
  });

  it('never makes a day again: not for a cancelled work order, nor for one moved to another day', async () => {
    const { seriesId, week } = await begin();
    const cancelled = await ok(next(seriesId, week(1)));
    await ok(office('post', `/crm/work-orders/${cancelled.id}/cancel`, { reason: 'QA CALLED OFF' }));
    expect(await page(seriesId)).toMatchObject({ made: 2, nextDay: week(2) });
    const moved = await ok(next(seriesId, week(2)));
    await ok(office('patch', `/crm/work-orders/${moved.id}`, { serviceDate: week(3) }));
    const now = await page(seriesId);
    expect(now).toMatchObject({ made: 3, nextDay: week(3) });
    expect(now.workOrders.map(({ plannedDay, day, status }) => [plannedDay, day, status])).toEqual([
      [week(2), week(3), 'OPEN'], [week(1), week(1), 'ARCHIVED'], [week(0), week(0), 'OPEN'],
    ]);
    // A job of the series can't go to another customer.
    const other = await prisma.customer.create({ data: { code: `${tag}-B`, name: `${tag} B` } });
    expect(await office('patch', `/crm/work-orders/${moved.id}`, { customerId: other.id, locationId: null, contactId: null })).toMatchObject({ status: 409, code: 'CUSTOMER_FIXED' });
    await prisma.customer.delete({ where: { id: other.id } });
  });

  it('skips a planned day that passed', async () => {
    const { seriesId } = await begin();
    await ok(office('patch', `${SERIES}/${seriesId}`, { startDate: addDaysYmd(today, -8) }));
    expect((await page(seriesId)).nextDay).toBe(addDaysYmd(today, 6));
    await ok(office('patch', `${SERIES}/${seriesId}`, { startDate: addDaysYmd(today, -7) }));
    expect((await page(seriesId)).nextDay).toBe(today);
  });

  it('makes nothing while it is paused or once it has ended, and asks a reason for both', async () => {
    const { seriesId, week } = await begin();
    for (const what of ['pause', 'cancel']) expect(await office('post', `${SERIES}/${seriesId}/${what}`, { reason: '  ' })).toMatchObject({ status: 400, code: 'REASON_REQUIRED' });
    expect(await ok(office('post', `${SERIES}/${seriesId}/pause`, { reason: 'QA rig is down' }))).toMatchObject({ status: 'PAUSED', nextDay: null });
    expect(await next(seriesId, week(1))).toMatchObject({ status: 409, code: 'SERIES_NOT_ACTIVE' });
    expect(await office('post', `${SERIES}/${seriesId}/pause`, { reason: 'QA' })).toMatchObject({ status: 409, code: 'INVALID_MOVE' });
    expect(await ok(office('post', `${SERIES}/${seriesId}/resume`))).toMatchObject({ status: 'ACTIVE', nextDay: week(1) });
    await ok(next(seriesId, week(1)));
    expect(await ok(office('post', `${SERIES}/${seriesId}/cancel`, { reason: 'QA contract over' }))).toMatchObject({ status: 'ENDED', nextDay: null, made: 2 });
    expect(await next(seriesId, week(2))).toMatchObject({ status: 409, code: 'SERIES_NOT_ACTIVE' });
    expect(await office('patch', `${SERIES}/${seriesId}`, { title: 'QA' })).toMatchObject({ status: 409, code: 'SERIES_ENDED' });
    expect(await office('post', `${SERIES}/${seriesId}/resume`)).toMatchObject({ status: 409, code: 'INVALID_MOVE' });
    expect((await events(seriesId)).map((event) => [event.action, event.reason])).toEqual([
      ['SERIES_STARTED', null], ['SERIES_PAUSED', 'QA rig is down'], ['SERIES_RESUMED', null], ['SERIES_JOB_MADE', null], ['SERIES_ENDED', 'QA contract over'],
    ]);
  });

  it('asks a written reason for an expired MSA, and keeps it on the job', async () => {
    const { seriesId, week } = await begin();
    await prisma.customer.update({ where: { id: customerId }, data: { msaExpiry: new Date('2026-01-01') } });
    try {
      expect((await page(seriesId)).customer.stop).toMatch(/MSA expired/);
      for (const body of [{}, { overrideReason: '  ' }]) expect(await next(seriesId, week(1), body)).toMatchObject({ status: 403, code: 'CUSTOMER_BLOCKED' });
      expect(await jobsOf(seriesId)).toBe(1);
      const made = await ok(next(seriesId, week(1), { overrideReason: 'QA renewal is signed' }));
      expect((await events(made.id)).find((event) => event.action === 'OVERRIDE')).toMatchObject({ reason: 'QA renewal is signed' });
    } finally {
      await prisma.customer.update({ where: { id: customerId }, data: { msaExpiry: null } });
    }
  });

  it('runs the dispatch checks on its people', async () => {
    const { seriesId, week } = await begin({ technicianIds: [who.two, who.gone] });
    // Somebody else gave one of them work at that time.
    const other = await ok(office<{ id: string }>('post', '/crm/work-orders', { customerId, status: 'OPEN', serviceDate: week(1), scheduledStart: `${week(1)}T08:00`, scheduledEnd: `${week(1)}T10:00`, technicianIds: [who.two] }));
    jobIds.push(other.id);
    expect(await next(seriesId, week(1))).toMatchObject({ status: 409, code: 'DISPATCH_BLOCKED' });
    // Left out this time, or let past with a reason.
    await ok(next(seriesId, week(1), { leaveOut: [who.two] }));
    // No reason gets past somebody who doesn't work here any more.
    await prisma.employee.update({ where: { id: who.gone }, data: { status: 'OFFLINE', terminatedAt: new Date('2026-01-01') } });
    expect(await next(seriesId, week(2), { overrideReason: 'QA' })).toMatchObject({ status: 409, code: 'DISPATCH_BLOCKED' });
    expect(await jobsOf(seriesId)).toBe(2);
    await ok(office('patch', `${SERIES}/${seriesId}`, { crew: [{ technicianId: who.two, truck }] }));
    const made = await ok(next(seriesId, week(2)));
    expect(await prisma.dispatchAssignment.findMany({ where: { workOrderId: made.id } })).toMatchObject([{ employeeId: who.two, truckName: truck }]);
  });

  it('changes only the work orders to come, and says old and new', async () => {
    const { id, seriesId, start: first } = await begin();
    const change = { frequency: 'MONTHLY', endsAfterOccurrences: 2, locationId: otherSite, contactId: null, startTime: '20:00', endTime: '04:00', jobDays: 2, poNumber: 'QA-BLANKET', title: '' };
    expect(await office('patch', `${SERIES}/${seriesId}`, { ...change, jobDays: 1 })).toMatchObject({ status: 400, code: 'END_BEFORE_START' });
    const { nextDay } = await ok(office<SeriesPage>('patch', `${SERIES}/${seriesId}`, change));
    expect(nextDay?.slice(0, 7)).toBe(addDaysYmd(`${first.slice(0, 7)}-28`, 5).slice(0, 7));
    const made = await ok(next(seriesId, nextDay!));
    expect(await prisma.workOrder.findUnique({ where: { id: made.id } })).toMatchObject({
      locationId: otherSite, contactId: null, title: null, poNumber: 'QA-BLANKET', serviceEndDate: new Date(addDaysYmd(nextDay!, 1)), scheduledStart: `${nextDay}T20:00`, scheduledEnd: `${addDaysYmd(nextDay!, 1)}T04:00`,
    });
    expect(await prisma.workOrder.findUnique({ where: { id } })).toMatchObject({ locationId, title: 'QA tank' });
    const edited = (await events(seriesId)).find((event) => event.action === 'SERIES_EDITED');
    expect(edited?.old).toMatchObject({ startTime: '06:00', endsAfter: '4', site: `${tag} S1` });
    expect(edited?.new).toMatchObject({ startTime: '20:00', endsAfter: '2', site: `${tag} S2`, poNumber: 'QA-BLANKET' });
    expect(edited?.new).not.toHaveProperty('jobType');
    expect(await office('patch', `${SERIES}/${seriesId}`, { endsAfterOccurrences: 1 })).toMatchObject({ status: 400, code: 'SERIES_ENDS_BEFORE_MADE' });
    for (const bad of [{ startDate: '2027-02-30' }, { startTime: '25:00' }, { locationId: randomUUID() }, { crew: [{ technicianId: who.two, truck: 'QA-NO-TRUCK' }] }]) {
      expect((await office('patch', `${SERIES}/${seriesId}`, bad)).status).toBe(400);
    }
  });

  it('lists what is planned next first, and is changed by managers only', async () => {
    const [later, sooner] = [await begin(), await begin()];
    await ok(office('patch', `${SERIES}/${sooner.seriesId}`, { startDate: today }));
    await ok(office('post', `${SERIES}/${later.seriesId}/pause`, { reason: 'QA' }));
    const list = await ok(call<{ items: SeriesPage[]; total: number; counts: Record<string, number> }>('OPERATOR', 'get', `${SERIES}?q=${tag}&pageSize=100`));
    expect(list.items[0]).toMatchObject({ id: sooner.seriesId, nextDay: today, made: 1 });
    // Nothing is planned in a paused one, so it comes last.
    expect(list.items.at(-1)?.nextDay).toBeNull();
    expect(list.counts.ALL).toBe(list.total);
    expect(list.counts.PAUSED).toBe(1);
    expect((await ok(office<{ items: SeriesPage[] }>('get', `${SERIES}?q=${tag}&status=PAUSED`))).items.map((one) => one.id)).toEqual([later.seriesId]);
    expect((await call('OPERATOR', 'get', `${SERIES}/${sooner.seriesId}`)).status).toBe(200);
    for (const [method, path] of [['post', '/make-next'], ['post', '/pause'], ['post', '/resume'], ['post', '/cancel'], ['patch', '']] as const) {
      expect((await call('OPERATOR', method, `${SERIES}/${sooner.seriesId}${path}`, { reason: 'QA', day: today })).status).toBe(403);
    }
  });
});
