/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-argument -- reads the API's JSON answers */
import { randomUUID } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { signInAs } from './test-users';

type Json = Record<string, any>;
const MINUTE = 60_000;

/** The office sends a job, the technician answers it or not, over HTTP as the dashboard and the phone do. */
describeWithDatabase('answers to an assignment', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let tech: string;
  let office: string;
  let admin: string;
  let employeeId: string;
  let otherId: string;
  let customerId: string;
  let minutesBefore: number | undefined;
  const start = new Date();
  const code = `QA-ANS-${randomUUID().slice(0, 8)}`;
  const day = new Date(Date.now() + 40 * 86_400_000).toISOString().slice(0, 10);

  async function call(method: 'get' | 'post' | 'patch', path: string, body?: object, token = office) {
    const res = await request(app.getHttpServer() as Parameters<typeof request>[0])
      [method](path)
      .set('Authorization', `Bearer ${token}`)
      .send(body);
    return { status: res.status, data: (res.body as Json).data as Json, error: (res.body as Json).error as Json };
  }
  const phone = (method: 'get' | 'post', path: string, body?: object) => call(method, `/mobile/v1${path}`, body, tech);

  /** A job made and posted to the technician's phone. */
  async function posted(extra: object = {}) {
    const made = await call('post', '/crm/work-orders', { customerId, title: 'QA answer', status: 'OPEN', serviceDate: day, ...extra });
    expect(made.status).toBe(201);
    const sent = await call('post', '/operations/dispatch/assign', { workOrderId: made.data.id, employeeId, scheduledDate: day, postToMobile: true, overrideReason: 'QA' });
    expect(sent.status).toBe(201);
    const row = await prisma.dispatchAssignment.findFirstOrThrow({ where: { workOrderId: made.data.id } });
    return { workOrderId: made.data.id as string, code: made.data.code as string, id: row.id };
  }
  /** As if it was posted three hours ago. */
  const runOut = (id: string) =>
    prisma.dispatchAssignment.update({ where: { id }, data: { postedAt: new Date(Date.now() - 180 * MINUTE), respondBy: new Date(Date.now() - 60 * MINUTE) } });
  const history = async (id: string) => (await call('get', `/history/WORK_ORDER/${id}`)).data.items as Json[];
  const bell = async () => (await call('get', '/crm/dashboard/notifications')).data;
  const inTab = async (tab: string, id: string) => (await phone('get', `/jobs?tab=${tab}&pageSize=100`)).data.items.find((item: Json) => item.assignmentId === id);

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    [tech, office, admin] = [await signInAs(app, 'TECHNICIAN'), await signInAs(app, 'SUPERVISOR'), await signInAs(app, 'ADMIN')];
    employeeId = (await prisma.employee.findUniqueOrThrow({ where: { code: 'QA-TECH-ONE' } })).id;
    minutesBefore = (await prisma.globalDefaults.findUnique({ where: { id: 'default' } }))?.dispatchResponseMinutes;
    if (minutesBefore !== undefined) await prisma.globalDefaults.update({ where: { id: 'default' }, data: { dispatchResponseMinutes: 120 } });
    customerId = (await prisma.customer.create({ data: { code, name: code } })).id;
    otherId = (await prisma.employee.create({ data: { code, firstName: 'QA', lastName: 'Second', status: 'ACTIVE', roleTitle: 'Technician' } })).id;
  });

  afterAll(async () => {
    if (customerId) {
      await prisma.supervisorMessage.deleteMany({ where: { employeeId } });
      await prisma.workOrder.deleteMany({ where: { customerId } });
      await prisma.customer.delete({ where: { id: customerId } });
      await prisma.employee.deleteMany({ where: { id: otherId } });
      await prisma.recordEvent.deleteMany({ where: { recordType: 'SETTING', createdAt: { gte: start } } });
      await prisma.globalDefaults.updateMany({ where: { id: 'default' }, data: { dispatchResponseMinutes: minutesBefore ?? 120 } });
    }
    await app?.close();
  });

  it('shows the time to answer, the priority and who to call', async () => {
    const job = await posted({ highPriority: true });
    const { data } = await phone('get', `/jobs/${job.id}`);
    expect(data).toMatchObject({ outcome: null, priority: 'HIGH', responseWindowMinutes: 120, decline: null, reassigned: null, dispatchContact: { name: 'Dispatch office' } });
    expect(new Date(data.respondBy).getTime() - new Date(data.assignedAt).getTime()).toBe(120 * MINUTE);
    expect(await inTab('ASSIGNED', job.id)).toMatchObject({ priority: 'HIGH', respondBy: data.respondBy });
    const notice = await prisma.mobileNotification.findFirstOrThrow({ where: { dedupeKey: { startsWith: `job:${job.id}` } } });
    expect(notice.body).toBe(`${job.code} needs your response. High priority.`);
    expect((await call('get', `/crm/work-orders/${job.workOrderId}`)).data.highPriority).toBe(true);
  });

  it('keeps a changed priority in the history', async () => {
    const job = await posted();
    expect((await phone('get', `/jobs/${job.id}`)).data.priority).toBe('NORMAL');
    expect((await call('patch', `/crm/work-orders/${job.workOrderId}`, { highPriority: true })).status).toBe(200);
    expect((await phone('get', `/jobs/${job.id}`)).data.priority).toBe('HIGH');
    expect((await history(job.workOrderId)).map((event) => event.action)).toContain('PRIORITY_HIGH');
  });

  it('gives a declined job back with its reason, and tells the office', async () => {
    const before = (await bell()).items?.find((item: Json) => item.id === 'jobs-declined');
    const job = await posted();
    expect((await phone('post', `/jobs/${job.id}/decline`, { reason: 'CERTIFICATION_ISSUE', notes: ' H2S card has run out ' })).status).toBe(200);
    expect((await phone('get', `/jobs/${job.id}`)).data).toMatchObject({ outcome: 'DECLINED', respondBy: null, decline: { reason: 'CERTIFICATION_ISSUE', notes: 'H2S card has run out', declinedAt: expect.any(String) } });
    expect(await inTab('RECENT', job.id)).toMatchObject({ outcome: 'DECLINED' });
    expect((await history(job.workOrderId)).find((event) => event.action === 'DECLINE')).toMatchObject({ reason: 'Certification issue: H2S card has run out' });
    expect((await call('get', `/operations/dispatch/${job.id}`)).data.declineReason).toBe('Certification issue: H2S card has run out');
    const count = (item?: Json) => Number(/^\d+/.exec(item?.title ?? '0')![0]);
    const after = (await bell()).items.find((item: Json) => item.id === 'jobs-declined');
    expect(count(after)).toBe(count(before) + 1);
    // A second answer is refused.
    expect((await phone('post', `/jobs/${job.id}/accept`, {})).error.code).toBe('INVALID_STATE');
  });

  it('refuses an answer after the time has passed, until the office posts the job again', async () => {
    const job = await posted();
    expect((await call('post', `/operations/dispatch/${job.id}/post-again`)).error).toBeTruthy();
    await runOut(job.id);
    expect((await phone('get', `/jobs/${job.id}`)).data).toMatchObject({ outcome: 'EXPIRED', responseWindowMinutes: 120 });
    expect(await inTab('ASSIGNED', job.id)).toBeUndefined();
    expect(await inTab('RECENT', job.id)).toMatchObject({ outcome: 'EXPIRED' });
    for (const answer of ['accept', 'decline']) {
      const refused = await phone('post', `/jobs/${job.id}/${answer}`, { ...(answer === 'decline' ? { reason: 'NOT_AVAILABLE' } : {}) });
      expect([refused.status, refused.error.code]).toEqual([409, 'ASSIGNMENT_EXPIRED']);
    }
    expect((await phone('post', `/jobs/${job.id}/request-help`, { issueType: 'OTHER', note: 'Can I still take it?' })).status).toBe(201);

    expect((await call('get', `/operations/dispatch/${job.id}`)).data).toMatchObject({ status: 'POSTED', shownStatus: 'NO_RESPONSE' });
    expect((await call('get', `/crm/work-orders/${job.workOrderId}/packet`)).data.nextStep.text).toContain('did not answer in time');
    expect((await bell()).items.map((item: Json) => item.id)).toContain('jobs-not-answered');
    expect((await call('get', `/crm/work-orders?exceptions=NOT%20ANSWERED%20IN%20TIME&q=${job.code}`)).data.total).toBe(1);
    expect((await call('get', `/operations/dispatch/schedule?from=${day}&to=${day}&q=${job.code}`)).data).toMatchObject({ all: 1, choices: { state: [{ value: 'NO_RESPONSE', n: 1 }] } });

    expect((await call('post', `/operations/dispatch/${job.id}/post-again`)).data).toMatchObject({ shownStatus: 'POSTED' });
    expect((await phone('get', `/jobs/${job.id}`)).data.outcome).toBeNull();
    expect((await phone('post', `/jobs/${job.id}/accept`, {})).status).toBe(200);
    expect((await phone('get', `/jobs/${job.id}`)).data).toMatchObject({ outcome: 'ACCEPTED', respondBy: null });
  });

  it('says who took a reassigned job over, and when', async () => {
    const job = await posted();
    const moved = await call('post', `/operations/dispatch/${job.id}/reassign`, { employeeId: otherId, note: 'QA', overrideReason: 'QA' });
    expect(moved.status).toBe(201);
    const { data } = await phone('get', `/jobs/${job.id}`);
    expect(data).toMatchObject({ outcome: 'REASSIGNED', assignedAt: expect.any(String), reassigned: { newTechnician: 'QA Second', reassignedAt: expect.any(String) } });
    expect(await inTab('RECENT', job.id)).toMatchObject({ outcome: 'REASSIGNED' });
  });

  it('lets an admin change the time to answer, for the jobs posted after it', async () => {
    const before = await posted();
    expect((await call('patch', '/settings/dispatch-checks/response-time', { minutes: 30 })).status).toBe(403);
    expect((await call('patch', '/settings/dispatch-checks/response-time', { minutes: -1 }, admin)).status).toBe(400);
    expect((await call('patch', '/settings/dispatch-checks/response-time', { minutes: 30 }, admin)).data.responseMinutes).toBe(30);
    const after = await posted();
    expect((await phone('get', `/jobs/${before.id}`)).data.responseWindowMinutes).toBe(120);
    expect((await phone('get', `/jobs/${after.id}`)).data.responseWindowMinutes).toBe(30);
    await call('patch', '/settings/dispatch-checks/response-time', { minutes: 0 }, admin);
    const open = await posted();
    expect((await phone('get', `/jobs/${open.id}`)).data).toMatchObject({ outcome: null, responseWindowMinutes: null, respondBy: `${day}T00:00:00.000Z` });
  });
});
