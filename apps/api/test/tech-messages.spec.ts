import { randomUUID } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { qaEmail, signInAs } from './test-users';

type Row = {
  id: string; kind: string; kindLabel: string; safety: boolean; state: string; text: string | null; address: string | null; lat: number | null; note: string | null;
  handledBy: string | null; handledAt: string | null; replyCount: number; job: { id: string; code: string } | null; shift: { id: string; date: string } | null;
  replies: Array<{ text: string; by: string }>;
};
type List = { items: Row[]; total: number; open: number; people: Array<{ id: string }> };
type Answer = { status: number; body: { error?: { code?: string; message?: string }; data?: unknown } };

/** From the phone to the office and back, through the real routes. Every person and address is invented. */
describeWithDatabase('messages from technicians', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let admin: string;
  let boss: string;
  let phone: string;
  let other: string;
  let one: { id: string; userId: string };
  let customerId: string;
  let jobId: string;
  let assignmentId: string;
  let shiftId: string;
  const tag = `QA-SENT-${randomUUID()}`;
  const URL = '/operations/tech-messages';

  const call = async (token: string, method: 'get' | 'post', path: string, body?: object): Promise<Answer> => {
    const sent = request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${token}`);
    const answer = await (body ? sent.send(body) : sent);
    return { status: answer.status, body: answer.body as Answer['body'] };
  };
  const ok = async <T>(answer: Promise<Answer>) => {
    const { status, body } = await answer;
    if (status >= 300) throw new Error(`Refused with ${status} ${body.error?.code ?? ''}: ${String(body.error?.message)}`);
    return body.data as T;
  };
  const list = (token: string, query = '') => ok<List>(call(token, 'get', `${URL}?pageSize=100&employeeId=${one.id}${query}`));
  const notices = async (id: string) =>
    (await prisma.mobileNotification.findMany({ where: { userId: one.userId, dedupeKey: { startsWith: `sent:${id}:` } }, orderBy: { createdAt: 'asc' } })).map(({ type, body, requiresAction }) => ({ type, body, requiresAction }));
  const events = (recordId: string) => prisma.recordEvent.findMany({ where: { recordId }, orderBy: { createdAt: 'asc' } });

  const message = async (body = 'QA the gate is locked') => (await ok<{ id: string }>(call(phone, 'post', '/mobile/v1/supervisor/messages', { subject: 'QA gate', body, workOrderId: jobId }))).id;
  const help = async (issueType: string) => (await ok<{ id: string }>(call(phone, 'post', `/mobile/v1/jobs/${assignmentId}/request-help`, { issueType, note: `QA ${issueType}` }))).id;
  const home = async (address = '1 QA Street') =>
    (await ok<{ id: string }>(call(phone, 'post', '/mobile/v1/me/home-location/change-requests', { address, lat: 31.5, lng: -102.5, reason: 'QA moved' }))).id;
  const access = async () => (await ok<{ id: string }>(call(phone, 'post', '/mobile/v1/me/location-access-requests', { note: 'QA location is off' }))).id;

  const clean = async () => {
    const employeeId = one.id;
    await prisma.supervisorMessage.deleteMany({ where: { employeeId } });
    await prisma.homeLocationChangeRequest.deleteMany({ where: { employeeId } });
    await prisma.locationAccessRequest.deleteMany({ where: { employeeId } });
    await prisma.mobileNotification.deleteMany({ where: { userId: one.userId } });
    await prisma.recordEvent.deleteMany({ where: { recordType: { in: ['TECH_MESSAGE', 'HOME_ADDRESS_REQUEST'] } } });
    await prisma.mobileProfile.updateMany({ where: { userId: one.userId }, data: { homeAddress: null, homeLat: null, homeLng: null, homeLocationSetAt: null } });
  };

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    admin = await signInAs(app, 'ADMIN');
    boss = await signInAs(app, 'SUPERVISOR');
    phone = await signInAs(app, 'TECHNICIAN');
    other = await signInAs(app, 'TECHNICIAN_2');
    one = (await prisma.employee.findUniqueOrThrow({ where: { code: 'QA-TECH-ONE' }, select: { id: true, userId: true } })) as typeof one;
    customerId = (await prisma.customer.create({ data: { code: tag, name: tag } })).id;
    const day = new Date('2031-03-04T00:00:00.000Z');
    jobId = (await prisma.workOrder.create({ data: { code: tag, customerId, status: 'OPEN', serviceDate: day } })).id;
    assignmentId = (await prisma.dispatchAssignment.create({ data: { workOrderId: jobId, employeeId: one.id, status: 'ACCEPTED', scheduledDate: day } })).id;
    shiftId = (await prisma.onCallAssignment.create({ data: { date: day, employeeId: one.id } })).id;
  });
  beforeEach(clean);
  afterAll(async () => {
    if (prisma && one) {
      await clean();
      if (shiftId) await prisma.onCallAssignment.delete({ where: { id: shiftId } });
      if (customerId) await prisma.customer.delete({ where: { id: customerId } });
    }
    await app?.close();
  });

  it('lists all of it: open safety calls first, open before done, then the newest; a check-in is never open', async () => {
    const safety = await help('SAFETY_ISSUE');
    const done = await help('SAFETY_ISSUE');
    const plain = await message();
    await ok(call(phone, 'post', `/mobile/v1/on-call/shifts/${shiftId}/check-in`, { lat: 31.5, lng: -102.5 }));
    const where = await access();
    const address = await home();
    await ok(call(boss, 'post', `${URL}/${done}/done`));

    const { items, total, open, people } = await list(admin);
    expect(items.map((row) => row.id).slice(0, 4)).toEqual([safety, address, where, plain]);
    expect(items.slice(4).map((row) => row.kind)).toEqual(['CHECK_IN', 'HELP']);
    expect({ total, open }).toEqual({ total: 6, open: 4 });
    expect(people.map((person) => person.id)).toContain(one.id);
    expect(items[0]).toMatchObject({ kindLabel: 'Call for help: safety issue', safety: true, state: 'OPEN', text: 'QA SAFETY_ISSUE', job: { id: jobId, code: tag }, handledBy: null });
    expect(items[4]).toMatchObject({ state: 'NOTED', text: expect.stringMatching(/^Checked in/) as unknown, shift: { id: shiftId, date: '2031-03-04' } });

    const ids = async (query: string) => (await list(admin, query)).items.map((row) => row.id);
    expect(await ids('&state=done')).toEqual([done]);
    expect(await ids('&state=open&kind=HELP')).toEqual([safety]);
    expect(await ids(`&workOrderId=${jobId}`)).toEqual([safety, plain, done]);
    expect(await ids('&q=GATE%20IS')).toEqual([plain]);
    expect(await ids('&q=%25')).toEqual([]);
    const second = await ok<List>(call(admin, 'get', `${URL}?employeeId=${one.id}&pageSize=2&page=2`));
    expect({ ids: second.items.map((row) => row.id), total: second.total }).toEqual({ ids: [where, plain], total: 6 });
    expect((await call(admin, 'get', `${URL}?kind=OTHER`)).status).toBe(400);
  });

  it('answers: several stay, all are read on the phone, and done closes it once', async () => {
    const id = await help('EQUIPMENT_ISSUE');
    expect((await call(boss, 'post', `${URL}/${id}/reply`, { text: '  ' })).body.error?.code).toBe('TEXT_REQUIRED');
    expect(await ok<Row>(call(boss, 'post', `${URL}/${id}/reply`, { text: 'A spare is on its way', expectedReplies: 0 }))).toMatchObject({ state: 'OPEN', replies: [{ text: 'A spare is on its way', by: 'Q. QA-SUPERVISOR' }] });
    // Written while the first answer was not on the screen yet.
    expect(await call(admin, 'post', `${URL}/${id}/reply`, { text: 'Which one?', expectedReplies: 0 })).toMatchObject({ status: 409, body: { error: { code: 'ALREADY_ACTIONED' } } });
    expect(await ok<Row>(call(admin, 'post', `${URL}/${id}/reply`, { text: 'It left at noon', expectedReplies: 1 }))).toMatchObject({ state: 'OPEN', handledBy: null, replyCount: 2 });
    expect(await ok<Row>(call(admin, 'post', `${URL}/${id}/done`))).toMatchObject({ state: 'DONE', handledBy: 'Q. QA-ADMIN', note: null });
    expect(await call(boss, 'post', `${URL}/${id}/done`)).toMatchObject({ status: 409, body: { error: { message: 'Q. QA-ADMIN already marked this as done.' } } });
    // A later answer is still allowed.
    await ok(call(boss, 'post', `${URL}/${id}/reply`, { text: 'Did it arrive?' }));

    expect(await notices(id)).toEqual([
      { type: 'MESSAGE_ANSWERED', body: `The office answered your call for help on ${tag}: A spare is on its way`, requiresAction: false },
      { type: 'MESSAGE_ANSWERED', body: `The office answered your call for help on ${tag}: It left at noon`, requiresAction: false },
      { type: 'MESSAGE_DONE', body: `The office marked your call for help on ${tag} as done.`, requiresAction: false },
      { type: 'MESSAGE_ANSWERED', body: `The office answered your call for help on ${tag}: Did it arrive?`, requiresAction: false },
    ]);
    expect((await events(id)).map((event) => [event.action, event.userName])).toEqual(['ANSWERED', 'ANSWERED', 'DONE', 'ANSWERED'].map((action) => [action, expect.any(String) as unknown]));

    const mine = await ok<{ items: unknown[]; total: number }>(call(phone, 'get', '/mobile/v1/supervisor/messages'));
    expect(mine).toMatchObject({
      total: 1,
      items: [{ id, kind: 'JOB_HELP', issueType: 'EQUIPMENT_ISSUE', body: 'QA EQUIPMENT_ISSUE', workOrderCode: tag, assignmentId, status: 'DONE', doneBy: 'Q. QA-ADMIN', replies: [{ body: 'A spare is on its way' }, { body: 'It left at noon' }, { body: 'Did it arrive?' }] }],
    });
    expect(await ok(call(other, 'get', '/mobile/v1/supervisor/messages'))).toMatchObject({ total: 0 });
  });

  it('done with a note, and only one of two people at once', async () => {
    const id = await message();
    const both = await Promise.all([call(admin, 'post', `${URL}/${id}/done`, { note: 'Gate opened' }), call(boss, 'post', `${URL}/${id}/done`, { note: 'Gate opened' })]);
    expect(both.map((answer) => answer.status).sort()).toEqual([200, 409]);
    expect(await notices(id)).toEqual([{ type: 'MESSAGE_DONE', body: `The office marked your message "QA gate" about ${tag} as done: Gate opened`, requiresAction: false }]);
    expect(await events(id)).toHaveLength(1);
    expect((await call(boss, 'post', `${URL}/${id}/approve`)).body.error?.code).toBe('NOT_A_REQUEST');
  });

  it('a check-in cannot be marked as done', async () => {
    await ok(call(phone, 'post', `/mobile/v1/on-call/shifts/${shiftId}/check-in`, {}));
    const [row] = (await list(boss)).items;
    expect(row).toMatchObject({ kind: 'CHECK_IN', lat: null, text: 'Checked in, without a location' });
    expect((await call(boss, 'post', `${URL}/${row.id}/done`)).body.error?.code).toBe('NO_ANSWER_NEEDED');
    expect(await ok(call(phone, 'get', '/mobile/v1/supervisor/messages'))).toMatchObject({ items: [{ status: 'NO_ANSWER_NEEDED', shiftId, subject: null }] });
  });

  it('a home address is for admins only; approved, it is the home the clock-in check uses', async () => {
    const before = await prisma.employee.findUniqueOrThrow({ where: { id: one.id } });
    const id = await home();
    const waiting = await list(boss);
    expect({ total: waiting.total, items: waiting.items, open: waiting.open }).toEqual({ total: 0, items: [], open: (await list(admin)).open - 1 });
    expect((await call(boss, 'get', `${URL}/${id}`)).status).toBe(404);
    expect((await list(boss, '&q=QA%20Street')).total).toBe(0);
    for (const step of ['approve', 'reject', 'reply', 'done']) expect((await call(boss, 'post', `${URL}/${id}/${step}`, step === 'reject' ? { reason: 'QA' } : step === 'reply' ? { text: 'QA' } : {})).status).toBe(404);
    expect((await call(admin, 'post', `${URL}/${id}/done`)).body.error?.code).toBe('NOT_A_MESSAGE');

    expect(await ok<Row>(call(admin, 'post', `${URL}/${id}/approve`))).toMatchObject({ state: 'APPROVED', address: '1 QA Street', handledBy: 'Q. QA-ADMIN' });
    expect(await prisma.mobileProfile.findUnique({ where: { userId: one.userId } })).toMatchObject({ homeAddress: '1 QA Street', homeLat: 31.5, homeLng: -102.5, homeLocationSetAt: expect.any(Date) as unknown });
    // The address on the employee record is another field.
    expect(await prisma.employee.findUniqueOrThrow({ where: { id: one.id } })).toEqual(before);
    expect((await call(admin, 'post', `${URL}/${id}/reject`, { reason: 'QA late' })).status).toBe(409);
    expect(await notices(id)).toEqual([{ type: 'HOME_LOCATION_APPROVED', body: 'Your new home address was approved and is in use now.', requiresAction: false }]);
    const [event] = await events(id);
    expect(event).toMatchObject({ recordType: 'HOME_ADDRESS_REQUEST', action: 'APPROVED' });
    expect(JSON.stringify(event)).not.toContain('QA Street');
    expect((await call(boss, 'get', `/record-events?type=HOME_ADDRESS_REQUEST&id=${id}`)).status).toBeGreaterThanOrEqual(400);
  });

  it('an older address does not replace a newer approved one, and nothing of the attempt is saved', async () => {
    const old = await home('1 QA Street');
    const fresh = await home('2 QA Street');
    await ok(call(admin, 'post', `${URL}/${fresh}/approve`));
    expect((await call(admin, 'post', `${URL}/${old}/approve`)).body.error?.code).toBe('NEWER_ADDRESS');
    expect(await prisma.mobileProfile.findUnique({ where: { userId: one.userId } })).toMatchObject({ homeAddress: '2 QA Street' });
    expect(await prisma.homeLocationChangeRequest.findUnique({ where: { id: old } })).toMatchObject({ status: 'PENDING_REVIEW', decidedAt: null });
    expect(await notices(old)).toEqual([]);
  });

  it('rejecting needs a reason, which the phone gets', async () => {
    const [address, location] = [await home(), await access()];
    for (const id of [address, location]) {
      expect((await call(admin, 'post', `${URL}/${id}/reject`, { reason: ' ' })).body.error?.code).toBe('REASON_REQUIRED');
      expect((await call(admin, 'post', `${URL}/${id}/reject`)).status).toBe(400);
    }
    await ok(call(admin, 'post', `${URL}/${address}/reject`, { reason: 'QA send the full street' }));
    await ok(call(boss, 'post', `${URL}/${location}/reject`, { reason: 'QA call us first' }));
    expect(await prisma.mobileProfile.findUnique({ where: { userId: one.userId } })).toMatchObject({ homeAddress: null });
    expect(await ok(call(phone, 'get', '/mobile/v1/me/home-location/change-requests'))).toMatchObject({ items: [{ status: 'REJECTED', decisionNote: 'QA send the full street' }] });
    expect(await ok(call(phone, 'get', '/mobile/v1/me/location-access-requests'))).toMatchObject({ items: [{ status: 'DENIED', decisionNote: 'QA call us first' }] });
    expect(await notices(location)).toEqual([{ type: 'LOCATION_ACCESS_DENIED', body: 'Your request for location access was not approved: QA call us first', requiresAction: false }]);
  });

  it('a home address typed by hand is saved without a pin, and so is a change of it', async () => {
    const HOME = '/mobile/v1/me/home-location';
    const put = async (body: object) => {
      const answer = await request(app.getHttpServer()).put(HOME).set('Authorization', `Bearer ${phone}`).send(body);
      return { status: answer.status, body: answer.body as Answer['body'] };
    };
    expect((await put({ address: '1 QA Street', lat: 31.5 })).status).toBe(400);
    expect((await put({ address: '1 QA Street', lat: 91, lng: 0 })).status).toBe(400);
    expect((await put({ address: '  ' })).status).toBe(400);
    expect(await ok(put({ address: '1 QA Street' }))).toEqual({ homeLocation: { address: '1 QA Street', lat: null, lng: null }, status: 'ACTIVE' });
    expect(await ok(call(phone, 'get', '/mobile/v1/me'))).toMatchObject({ homeLocation: { address: '1 QA Street', lat: null, lng: null } });
    expect((await put({ address: '2 QA Street', lat: 31.5, lng: -102.5 })).body.error?.code).toBe('HOME_LOCATION_EXISTS');

    const { id } = await ok<{ id: string }>(call(phone, 'post', `${HOME}/change-requests`, { address: '3 QA Street' }));
    expect(await ok<Row>(call(admin, 'post', `${URL}/${id}/approve`))).toMatchObject({ state: 'APPROVED', address: '3 QA Street', lat: null });
    expect(await ok(call(phone, 'get', '/mobile/v1/me'))).toMatchObject({ homeLocation: { address: '3 QA Street', lat: null, lng: null } });
  });

  it('a locked-out technician reaches the office without signing in: once, and nobody learns who is locked', async () => {
    const two = await prisma.employee.findUniqueOrThrow({ where: { code: 'QA-TECH-TWO' }, select: { id: true, userId: true } });
    const where = { employeeId: two.id };
    const ask = async (identifier: string) => {
      const answer = await request(app.getHttpServer()).post('/mobile/v1/auth/contact-supervisor').send({ identifier });
      return { status: answer.status, body: answer.body as unknown };
    };
    const same = { status: 200, body: { data: { sent: true } } };
    const lock = (lockedUntil: Date | null) => prisma.user.update({ where: { id: two.userId! }, data: { status: lockedUntil ? 'LOCKED' : 'ACTIVE', lockedUntil } });
    await prisma.supervisorMessage.deleteMany({ where });
    try {
      expect(await ask(qaEmail('TECHNICIAN_2'))).toEqual(same);
      expect(await ask('nobody@qa.invalid')).toEqual(same);
      await lock(new Date(Date.now() - 1000));
      expect(await ask(qaEmail('TECHNICIAN_2'))).toEqual(same);
      expect(await prisma.supervisorMessage.count({ where })).toBe(0);

      await lock(new Date(Date.now() + 60_000));
      expect(await Promise.all([ask(qaEmail('TECHNICIAN_2')), ask(qaEmail('TECHNICIAN_2'))])).toEqual([same, same]);
      const { items } = await ok<List>(call(boss, 'get', `${URL}?employeeId=${two.id}`));
      expect(items).toMatchObject([{ kind: 'MESSAGE', subject: 'Account locked', state: 'OPEN' }]);
      // Handled, and still locked: they may ask again.
      await ok(call(boss, 'post', `${URL}/${items[0].id}/done`));
      await ask(qaEmail('TECHNICIAN_2'));
      expect(await prisma.supervisorMessage.count({ where })).toBe(2);
    } finally {
      await lock(null);
      await prisma.supervisorMessage.deleteMany({ where });
      await prisma.mobileNotification.deleteMany({ where: { userId: two.userId!, type: 'MESSAGE_DONE' } });
    }
  });

  it('operators and technicians cannot read or answer', async () => {
    const id = await message();
    for (const token of [await signInAs(app, 'OPERATOR'), phone]) {
      expect((await call(token, 'get', URL)).status).toBe(403);
      expect((await call(token, 'get', `${URL}/${id}`)).status).toBe(403);
      expect((await call(token, 'post', `${URL}/${id}/reply`, { text: 'QA' })).status).toBe(403);
    }
  });

  it('a message needs words, and a job the technician has or had', async () => {
    const send = (body: object, token = phone) => call(token, 'post', '/mobile/v1/supervisor/messages', body);
    expect((await send({ body: ' \n ' })).status).toBe(400);
    expect((await send({ body: 'QA', workOrderId: randomUUID() })).status).toBe(404);
    expect((await send({ body: 'QA', workOrderId: jobId }, other)).status).toBe(404);
    expect((await list(boss)).items).toEqual([]);
    await ok(send({ subject: ' ', body: ' QA words ', workOrderId: jobId }));
    // Declined, they may still say why.
    const { status } = await prisma.dispatchAssignment.findUniqueOrThrow({ where: { id: assignmentId } });
    await prisma.dispatchAssignment.update({ where: { id: assignmentId }, data: { status: 'DECLINED' } });
    try {
      await ok(send({ body: 'QA after', workOrderId: jobId }));
    } finally {
      await prisma.dispatchAssignment.update({ where: { id: assignmentId }, data: { status } });
    }
    expect((await list(boss)).items.map((row) => row.text).sort()).toEqual(['QA after', 'QA words']);
  });

  it('the same request sent again while the first one still runs makes one message', async () => {
    const body = { body: 'QA once', workOrderId: jobId, clientRequestId: randomUUID() };
    const sent = await Promise.all(Array.from({ length: 5 }, () => ok<{ id: string }>(call(phone, 'post', '/mobile/v1/supervisor/messages', body))));
    expect(new Set(sent.map((row) => row.id)).size).toBe(1);
    expect((await list(boss)).total).toBe(1);
  });

  it('the bell says how many messages wait, to managers only, until they are done', async () => {
    const bell = async (token: string) => (await ok<{ items: Array<{ id: string; title: string }> }>(call(token, 'get', '/crm/dashboard/notifications'))).items.find((item) => item.id === 'tech-messages');
    const count = async () => Number((await bell(boss))?.title.match(/^(\d+) open messages? from technicians$/)?.[1] ?? 0);
    const before = await count();
    const id = await message();
    expect(await count()).toBe(before + 1);
    expect(await bell(await signInAs(app, 'OPERATOR'))).toBeUndefined();
    await ok(call(boss, 'post', `${URL}/${id}/done`));
    expect(await count()).toBe(before);
  });

  it('the bell says how many calls for help wait, to managers only', async () => {
    await help('SAFETY_ISSUE');
    const bell = async (token: string) => (await ok<{ items: Array<{ id: string; title: string }> }>(call(token, 'get', '/crm/dashboard/notifications'))).items.find((item) => item.id === 'help-calls');
    expect((await bell(boss))?.title).toMatch(/^\d+ open calls? for help from technicians, \d+ about safety$/);
    expect(await bell(await signInAs(app, 'OPERATOR'))).toBeUndefined();
  });
});
