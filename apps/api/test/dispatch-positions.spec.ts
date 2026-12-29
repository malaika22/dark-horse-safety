import { randomUUID } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { signInAs } from './test-users';

type Job = { id: string; code: string };
type Day = {
  day: string;
  technicians: Array<{ id: string; name: string; source: string; at: string; place: { lat: number; lng: number }; job: (Job & { siteName: string }) | null; milesToSite: number | null }>;
  withoutPosition: Array<{ id: string; nearHome: boolean; jobs: Job[] }>;
  jobs: Array<Job & { siteName: string; place: { lat: number; lng: number } | null; technicians: string[] }>;
};
type Answer = { status: number; body: { error?: { code?: string; message?: string }; data?: unknown } };

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

/** The last known positions of a day, sent through the phone's own routes. Every person, job and place is invented. */
describeWithDatabase('last known positions', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let boss: string;
  let phone: string;
  let one: { id: string; userId: string };
  let two: { id: string };
  let customerId: string;
  let formId: string;
  let clientFormId: string;
  let shiftId: string;
  let job: Job;
  let bare: Job;
  let assignmentId: string;
  const tag = `QA-PLACE-${randomUUID()}`;
  const DAY = '2019-03-05';
  const date = new Date(`${DAY}T00:00:00.000Z`);
  /** A Texas clock time on that day (UTC-6). */
  const at = (clock: string) => new Date(`${DAY}T${clock}:00.000-06:00`).toISOString();
  const SITE = { lat: 31.5, lng: -102.5 };
  const NEAR = { lat: 31.501, lng: -102.5 };
  const HOME = { lat: 31.912, lng: -102.134 };

  const call = async (token: string, method: 'get' | 'post' | 'put', path: string, body?: object): Promise<Answer> => {
    const sent = request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${token}`);
    const answer = await (body ? sent.send(body) : sent);
    return { status: answer.status, body: answer.body as Answer['body'] };
  };
  const ok = async <T>(answer: Promise<Answer>) => {
    const { status, body } = await answer;
    if (status >= 300) throw new Error(`Refused with ${status} ${body.error?.code ?? ''}: ${String(body.error?.message)}`);
    return body.data as T;
  };
  const read = (query = '', day = DAY) => ok<Day>(call(boss, 'get', `/operations/dispatch/positions?day=${day}${query}`));
  const positionOf = async (id = one.id) => (await read()).technicians.find((person) => person.id === id);
  const send = <T>(path: string, body: object, method: 'post' | 'put' = 'post') => ok<T>(call(phone, method, `/mobile/v1${path}`, body));

  const clockIn = (clock: string, place: object = {}) => send('/clock/in', { workOrderId: job.id, capturedAt: at(clock), ...place });
  const clockOut = (clock: string, place: object = {}) => send('/clock/out', { capturedAt: at(clock), ...place });
  const photo = (clock: string, place: object) => send(`/jobs/${assignmentId}/photos`, { photo: { fileName: 'site.png', mimeType: 'image/png', contentBase64: PNG }, capturedAt: at(clock), ...place });
  const form = async (clock: string, place: object, workOrderId: string | null = job.id, draft = false) =>
    (await send<{ submissionId: string }>(`/forms/${formId}/${draft ? 'draft' : 'submissions'}`, { workOrderId: workOrderId ?? undefined, values: { note: 'QA' }, capturedAt: at(clock), ...place }, draft ? 'put' : 'post')).submissionId;

  const clean = async () => {
    await prisma.timeEntry.deleteMany({ where: { employeeId: { in: [one.id, two.id] }, workDate: date } });
    await prisma.hrGpsFlag.deleteMany({ where: { employeeId: one.id } });
    await prisma.workOrderPhoto.deleteMany({ where: { workOrder: { customerId } } });
    await prisma.supervisorMessage.deleteMany({ where: { employeeId: one.id } });
    await prisma.safetyFormSubmission.deleteMany({ where: { formId: { in: [formId, clientFormId] } } });
    await prisma.mobileNotification.deleteMany({ where: { userId: one.userId } });
    await prisma.mobileProfile.updateMany({ where: { userId: one.userId }, data: { homeAddress: null, homeLat: null, homeLng: null, homeLocationSetAt: null } });
  };

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    [boss, phone] = [await signInAs(app, 'SUPERVISOR'), await signInAs(app, 'TECHNICIAN')];
    one = (await prisma.employee.findUniqueOrThrow({ where: { code: 'QA-TECH-ONE' }, select: { id: true, userId: true } })) as typeof one;
    two = await prisma.employee.findUniqueOrThrow({ where: { code: 'QA-TECH-TWO' }, select: { id: true } });
    customerId = (await prisma.customer.create({ data: { code: tag, name: tag } })).id;
    const site = await prisma.location.create({ data: { code: tag, name: 'QA Pad 1', customerId, latitude: SITE.lat, longitude: SITE.lng } });
    const make = (end: string, more: object = {}) => prisma.workOrder.create({ data: { code: `${tag}-${end}`, customerId, status: 'OPEN', serviceDate: date, ...more }, select: { id: true, code: true } });
    job = await make('A', { locationId: site.id });
    bare = await make('B', { title: 'QA yard work' });
    const assign = (workOrderId: string, employeeId: string, status: 'ACCEPTED' | 'DECLINED' | 'CANCELLED' = 'ACCEPTED') => prisma.dispatchAssignment.create({ data: { workOrderId, employeeId, status, scheduledDate: date } });
    assignmentId = (await assign(job.id, one.id)).id;
    await assign(bare.id, two.id);
    await assign((await make('OFF')).id, two.id, 'CANCELLED');
    await assign((await make('TEST', { isTest: true, locationId: site.id })).id, two.id);
    const definition = { sections: [{ id: 'main', title: 'QA section', fields: [{ id: 'note', type: 'TEXT', label: 'QA note', required: true }] }] };
    formId = (await prisma.safetyForm.create({ data: { code: tag, title: `${tag} FORM`, status: 'ACTIVE', definition } })).id;
    clientFormId = (await prisma.safetyForm.create({ data: { code: `SF-HANDOFF-${tag}`, title: tag, status: 'ARCHIVED', definition: [] } })).id;
    shiftId = (await prisma.onCallAssignment.create({ data: { date, employeeId: one.id } })).id;
  });

  afterEach(clean);

  // Only what this file made. The customer takes its jobs, site, assignments and photos with it.
  afterAll(async () => {
    if (prisma && shiftId) {
      const jobs = (await prisma.workOrder.findMany({ where: { customerId }, select: { id: true } })).map((row) => row.id);
      await prisma.recordEvent.deleteMany({ where: { recordId: { in: jobs } } });
      await prisma.onCallAssignment.delete({ where: { id: shiftId } });
      await prisma.safetyForm.deleteMany({ where: { id: { in: [formId, clientFormId] } } });
      await prisma.customer.delete({ where: { id: customerId } });
    }
    await app?.close();
  });

  it('gives the newest one, whatever sent it, with the job and the distance to its site', async () => {
    await clockIn('07:04', NEAR);
    expect(await positionOf()).toEqual({
      id: one.id, name: 'QA QA-Tech-One', source: 'CLOCK_IN', at: at('07:04'), place: NEAR, milesToSite: 0.07,
      job: { id: job.id, code: job.code, customerName: tag, siteName: 'QA Pad 1' },
    });
    await form('14:00', SITE);
    await photo('12:00', NEAR);
    expect(await positionOf()).toMatchObject({ source: 'FORM', at: at('14:00'), milesToSite: 0 });
    await photo('15:00', NEAR);
    expect(await positionOf()).toMatchObject({ source: 'PHOTO', at: at('15:00') });
    await send(`/on-call/shifts/${shiftId}/check-in`, { lat: 32.5, lng: -102.5 });
    await prisma.supervisorMessage.updateMany({ where: { employeeId: one.id }, data: { createdAt: at('16:00') } });
    // Sent for no job: measured to the one job of the day.
    expect(await positionOf()).toMatchObject({ source: 'CHECK_IN', at: at('16:00'), place: { lat: 32.5, lng: -102.5 }, job: { id: job.id }, milesToSite: 69.09 });
    await clockOut('17:30', NEAR);
    expect(await positionOf()).toMatchObject({ source: 'CLOCK_OUT', at: at('17:30') });
    for (const day of ['2019-03-04', '2019-03-06']) expect(await read('', day)).toEqual({ day, technicians: [], withoutPosition: [], jobs: [] });
  });

  it('names who is on a job without a position, and every site of the day', async () => {
    await clockIn('07:00', SITE);
    const day = await read();
    expect(day.technicians.map(({ id }) => id)).toEqual([one.id]);
    expect(day.withoutPosition).toEqual([{ id: two.id, name: 'QA QA-Tech-Two', nearHome: false, jobs: [bare] }]);
    expect(day.jobs.map(({ id, siteName, place, technicians }) => ({ id, siteName, place, technicians })).sort((a, b) => a.siteName.localeCompare(b.siteName))).toEqual([
      { id: job.id, siteName: 'QA Pad 1', place: SITE, technicians: ['QA QA-Tech-One'] },
      { id: bare.id, siteName: 'QA yard work', place: null, technicians: ['QA QA-Tech-Two'] },
    ]);
    const found = await read(`&q=${bare.code}`);
    expect([found.technicians, found.withoutPosition.length, found.jobs.length]).toEqual([[], 1, 1]);
  });

  it('never shows a home, nor a place near a clock-in from home', async () => {
    await prisma.mobileProfile.upsert({ where: { userId: one.userId }, create: { userId: one.userId, homeLat: HOME.lat, homeLng: HOME.lng }, update: { homeLat: HOME.lat, homeLng: HOME.lng } });
    await clockIn('06:30', HOME);
    expect(await prisma.hrGpsFlag.count({ where: { employeeId: one.id, eventType: 'CLOCK-IN FROM HOME' } })).toBe(1);
    await clockOut('18:00', { lat: HOME.lat + 0.001, lng: HOME.lng });
    const day = await read();
    expect(day.technicians).toEqual([]);
    expect(day.withoutPosition.find(({ id }) => id === one.id)).toMatchObject({ nearHome: true });
    expect(JSON.stringify(day)).not.toMatch(/31\.91|102\.13/);
    await photo('12:00', SITE);
    expect(await positionOf()).toMatchObject({ source: 'PHOTO', place: SITE });
  });

  it('gives a form that was sent again without a place the time of the place', async () => {
    const id = await form('09:00', SITE);
    await ok(call(boss, 'post', `/forms/${id}/return`, { reason: 'QA NAME THE HAZARD' }));
    // Days later the technician corrects it at home, with location off.
    await send(`/forms/submissions/${id}/resubmit`, { values: { note: 'QA AGAIN' }, capturedAt: '2019-03-07T20:00:00.000Z' });
    expect(await positionOf()).toMatchObject({ source: 'FORM', at: at('09:00') });
    expect((await read('', '2019-03-07')).technicians).toEqual([]);
  });

  it('counts a form for no job only while clocked in, and a draft never', async () => {
    await form('10:00', SITE, null);
    await form('10:30', SITE, job.id, true);
    expect(await positionOf()).toBeUndefined();
    await clockIn('08:00');
    expect(await positionOf()).toMatchObject({ source: 'FORM', at: at('10:00') });
  });

  it('leaves out broken places, imported rows and test jobs', async () => {
    await clockIn('07:00', { lat: 0, lng: 0 });
    await clockOut('17:00', { lat: 131.5, lng: -102.5 });
    const entry = { employeeId: two.id, workDate: date, cycleLabel: 'QA', clockIn: '07:00', clockOut: '17:00', clockInLat: SITE.lat, clockInLng: SITE.lng, clockOutLat: SITE.lat, clockOutLng: SITE.lng };
    await prisma.timeEntry.createMany({
      data: [
        { ...entry, source: 'IMPORTED', clockInAt: at('07:00') },
        // A row of the demo seed: a place, but no time of a phone.
        { ...entry, source: 'MOBILE' },
        { ...entry, source: 'MOBILE', clockInAt: at('07:00'), workOrderCode: `${tag}-TEST` },
        { ...entry, source: 'MOBILE', clockInAt: at('07:00'), archivedAt: new Date() },
      ],
    });
    await prisma.workOrderPhoto.create({ data: { workOrderId: job.id, storageKey: `${tag}.jpg`, capturedAt: at('12:00'), ...SITE } });
    await prisma.safetyFormSubmission.create({
      data: { code: tag, formId: clientFormId, status: 'LOCKED', submittedById: two.id, submittedAt: at('12:00'), values: {}, meta: { source: 'GoCanvas handoff', capturedAt: at('12:00'), gps: SITE } },
    });
    const day = await read();
    expect(day.technicians).toEqual([]);
    expect(day.withoutPosition.map(({ id, nearHome }) => [id, nearHome])).toEqual(expect.arrayContaining([[one.id, false], [two.id, false]]));
    expect(day.jobs.map(({ code }) => code)).not.toContain(`${tag}-TEST`);
  });

  it('is for admins and supervisors, and opens today', async () => {
    const url = '/operations/dispatch/positions';
    const status = async (name: 'ADMIN' | 'SUPERVISOR' | 'OPERATOR' | 'TECHNICIAN') => (await call(await signInAs(app, name), 'get', url)).status;
    expect([await status('ADMIN'), await status('SUPERVISOR'), await status('OPERATOR'), await status('TECHNICIAN')]).toEqual([200, 200, 403, 403]);
    expect((await call('', 'get', url)).status).toBe(401);
    expect((await call(boss, 'get', `${url}?day=soon`)).status).toBe(400);
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
    expect((await ok<Day>(call(boss, 'get', url))).day).toBe(today);
  });
});
