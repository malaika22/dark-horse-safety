import { randomUUID } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import type { AuthUser } from '../src/common/decorators/current-user.decorator';
import { EmployeeAccessService } from '../src/hr/employees/employee-access.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { qaEmail, signInAs } from './test-users';

type Login = {
  id: string;
  status: string;
  marks: string[];
  employee: { id: string } | null;
  history: { action: string }[];
};
type Body = { data?: Record<string, unknown>; error?: { message: string } };

/** Settings → Users on the real database, for QA logins and one QA employee made here and removed again. */
describeWithDatabase('Settings → Users: the real logins', () => {
  const code = `QA-LOGINS-${randomUUID()}`;
  const tail = `${code.toLowerCase()}@qa.invalid`;
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let admin: string;
  let employeeId: string;

  const call = async (
    method: 'get' | 'post',
    path: string,
    body?: object,
    token = admin,
  ) => {
    const res = await request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token}`)
      .send(body);
    return { status: res.status, ...(res.body as Body) };
  };
  const create = async (name: string, role: string) => {
    const signInName = `${name.toLowerCase()}-${tail}`;
    const body = { firstName: code, lastName: name, signInName, role };
    const res = await call('post', '/settings/logins', body);
    expect(res.status).toBe(201);
    const user = await prisma.user.findUniqueOrThrow({
      where: { email: signInName },
    });
    return user.id;
  };

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    admin = await signInAs(app, 'ADMIN');
    ({ id: employeeId } = await prisma.employee.create({
      data: {
        code,
        firstName: 'QA',
        lastName: 'QA-Logins',
        roleTitle: 'QA',
        mobileAppAccess: false,
      },
    }));
  });

  afterAll(async () => {
    if (prisma) {
      // Whatever a failed test left: the QA admin is an active admin again.
      await prisma.user.update({
        where: { email: qaEmail('ADMIN') },
        data: { role: 'ADMIN', status: 'ACTIVE' },
      });
      const users = await prisma.user.findMany({
        where: { email: { endsWith: tail } },
        select: { id: true, email: true },
      });
      const ids = users.map(({ id }) => id);
      await prisma.employee.deleteMany({ where: { code } });
      const qaAdmin = await prisma.employee.findFirst({
        where: { user: { email: qaEmail('ADMIN') } },
        select: { id: true },
      });
      const { id: adminId } = await prisma.user.findUniqueOrThrow({
        where: { email: qaEmail('ADMIN') },
      });
      await prisma.recordEvent.deleteMany({
        where: {
          OR: [
            { recordId: { in: [...ids, employeeId] } },
            {
              userId: { in: ids },
              recordId: { in: [adminId, qaAdmin?.id ?? adminId] },
            },
          ],
        },
      });
      await prisma.mobileOtpCode.deleteMany({
        where: { identifier: { in: ids } },
      });
      await prisma.user.deleteMany({ where: { id: { in: ids } } });
    }
    await app?.close();
  });

  it('lists them with attention first, page by page', async () => {
    await create('One', 'OPERATOR');
    const pages: Login[] = [];
    let total = 1;
    for (let page = 1; pages.length < total; page += 1) {
      const res = await call('get', `/settings/logins?page=${page}&pageSize=2`);
      expect(res.status).toBe(200);
      const data = res.data as { items: Login[]; total: number };
      expect(data.items.length).toBeGreaterThan(0);
      pages.push(...data.items);
      total = data.total;
    }
    expect(total).toBe(await prisma.user.count());
    expect(new Set(pages.map(({ id }) => id)).size).toBe(total);
    const marked = pages.map(({ marks }) => marks.length > 0);
    expect(marked).toEqual([...marked].sort().reverse());

    const found = await call(
      'get',
      `/settings/logins?q=${code}%20one&employee=none&state=PENDING_PASSWORD&role=OPERATOR`,
    );
    expect(found.data).toMatchObject({
      total: 1,
      items: [{ marks: ['NO_EMPLOYEE', 'NEVER_SIGNED_IN'] }],
    });
  });

  it('ties, turns off, unties, and keeps one history', async () => {
    const id = await create('Two', 'OPERATOR');
    const change = (action: string, body: object = {}) =>
      call('post', `/settings/logins/${id}/${action}`, body);
    expect((await change('tie', { employeeId })).data).toMatchObject({
      employee: { id: employeeId },
    });
    expect((await change('tie', { employeeId })).status).toBe(409);
    expect((await change('disable', { reason: 'QA' })).status).toBe(201);
    const { data } = await change('untie');
    const login = data as unknown as Login;
    expect(login).toMatchObject({ status: 'DISABLED', employee: null });
    expect(login.history.map(({ action }) => action)).toEqual([
      'UNTIE_LOGIN',
      'DISABLE',
      'TIE_LOGIN',
      'CREATE_LOGIN',
    ]);
  });

  it('a refused sign-up only waits again when turned on', async () => {
    const { id } = await prisma.user.create({
      data: {
        email: `sign-up-${tail}`,
        passwordHash: 'x',
        role: 'TECHNICIAN',
      },
    });
    const change = (action: string) =>
      call('post', `/settings/logins/${id}/${action}`, {});
    expect((await change('refuse')).data).toMatchObject({
      status: 'DISABLED',
      refusedSignUp: true,
    });
    expect((await change('enable')).data).toMatchObject({ status: 'WAITING' });
  });

  it('two admins turning each other off at once leave one', async () => {
    const { id: first } = await prisma.user.findUniqueOrThrow({
      where: { email: qaEmail('ADMIN') },
    });
    const others = await prisma.user.count({
      where: { role: 'ADMIN', status: 'ACTIVE', id: { not: first } },
    });
    // With a third admin both would rightly succeed.
    expect(others).toBe(0);
    const second = await create('Admin', 'ADMIN');
    await prisma.user.update({
      where: { id: second },
      data: { status: 'ACTIVE' },
    });
    await call('post', `/settings/logins/${second}/tie`, { employeeId });
    const access = app.get(EmployeeAccessService);
    const as = (id: string) => ({ id }) as AuthUser;
    const blocked = async (count: number) => {
      const [{ n }] = await prisma.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int n FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'
          AND query LIKE '%role = ''ADMIN'' OR id =%FOR UPDATE%'`;
      if (n < count) {
        await new Promise((done) => setTimeout(done, 20));
        await blocked(count);
      }
    };
    // Both have passed the first check and wait for the same lock: one from the employee page, one from Settings → Users.
    const waiting: Promise<void>[] = [];
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE role = 'ADMIN' FOR UPDATE`;
      waiting.push(access.disable({ employeeId }, undefined, as(first)));
      await blocked(1);
      waiting.push(
        access.changeRole({ userId: first }, 'OPERATOR', as(second)),
      );
      await blocked(2);
    });
    const [off, demoted] = await Promise.allSettled(waiting);
    expect(off.status).toBe('fulfilled');
    expect(demoted).toMatchObject({
      reason: { message: expect.stringMatching(/last active admin/) as string },
    });
    expect(
      await prisma.user.count({ where: { role: 'ADMIN', status: 'ACTIVE' } }),
    ).toBe(1);
  });

  it('makes a technician from a phone sign-up, and shows the admin what the phone sent', async () => {
    const email = `signup-${tail}`;
    const sent = await call('post', '/auth/register', {
      email,
      phone: `+1432${String(Date.now()).slice(-7)}`,
      firstName: 'Typed',
      lastName: 'Person',
      role: 'technician',
      password: 'Qa-signup-1',
      confirmPassword: 'Qa-signup-1',
    });
    expect(sent.status).toBe(201);
    const { id, phone } = await prisma.user.findUniqueOrThrow({
      where: { email },
    });
    expect((await call('get', `/settings/logins/${id}`)).data).toMatchObject({
      status: 'WAITING',
      firstName: 'Typed',
      lastName: 'Person',
      email,
      phone,
    });

    const body = {
      signInName: email,
      firstName: 'Typed',
      lastName: 'Person',
      roleTitle: 'Field Technician',
    };
    const path = `/settings/logins/${id}/approve-new`;
    const people = () => prisma.employee.count({ where: { email } });
    const supervisor = await signInAs(app, 'SUPERVISOR');
    expect((await call('post', path, body, supervisor)).status).toBe(403);
    // The wrong address, or a supervisor who does not exist: no employee is left behind.
    expect(
      (await call('post', path, { ...body, signInName: 'other@qa.invalid' }))
        .status,
    ).toBe(400);
    expect(
      (await call('post', path, { ...body, supervisorId: 'nobody' })).status,
    ).toBe(400);
    expect(await people()).toBe(0);

    // Twice at once: one technician.
    const both = await Promise.all([
      call('post', path, body),
      call('post', path, body),
    ]);
    expect(both.map(({ status }) => status).sort()).toEqual([201, 404]);
    expect(await people()).toBe(1);
    const made = both.find(({ status }) => status === 201)!.data!;
    const personId = made.employeeId as string;
    try {
      expect(made.temporaryPassword).toEqual(expect.any(String));
      const personal = (
        await call('get', `/hr/employees/${personId}/restricted`)
      ).data as { available: boolean; fields: { key: string; value: string }[] };
      // Kept sealed when the server has the data key, else handed back to the admin.
      expect(made.phoneNotSaved).toBe(personal.available ? null : phone);
      if (personal.available)
        expect(
          personal.fields.find(({ key }) => key === 'personal_phone')?.value,
        ).toBe(phone);

      await prisma.mobileProfile.create({
        data: {
          userId: id,
          homeAddress: '1 QA Street',
          homeLat: 31.5,
          homeLng: -102.5,
          homeLocationSetAt: new Date(),
        },
      });
      await prisma.mobileDevice.create({
        data: {
          userId: id,
          deviceId: code,
          platform: 'android',
          pushToken: 'qa-secret-token',
          locationPermission: 'WHILE_USING',
        },
      });
      await prisma.homeLocationChangeRequest.create({
        data: { userId: id, employeeId: personId, address: '2 QA Street' },
      });
      await prisma.locationAccessRequest.create({
        data: { userId: id, employeeId: personId, note: 'QA off' },
      });
      await prisma.supervisorMessage.create({
        data: {
          userId: id,
          employeeId: personId,
          kind: 'ONCALL_CHECKIN',
          body: 'On-call check-in at 32.1,-101.9 (inside the area)',
        },
      });
      await prisma.timeEntry.create({
        data: {
          employeeId: personId,
          workDate: new Date('2026-12-03T00:00:00Z'),
          cycleLabel: 'QA',
          clockIn: '07:05',
          clockInLat: 31.9,
          clockInLng: -102.1,
          clockInDistanceMi: 0.2,
          workOrderCode: 'QA-WO',
        },
      });
      const phoneApp = `/hr/employees/${personId}/phone-app`;
      expect((await call('get', phoneApp, undefined, supervisor)).status).toBe(403);
      const shown = await call('get', phoneApp);
      expect(shown.data).toMatchObject({
        phoneApp: true,
        login: { name: 'Typed Person', email, phone: null, signUp: {} },
        home: { address: '1 QA Street', lat: 31.5, lng: -102.5 },
        homeRequests: [
          { address: '2 QA Street', lat: null, status: 'PENDING_REVIEW' },
        ],
        accessRequests: [{ text: 'QA off', status: 'SENT' }],
        phones: [{ platform: 'android', locationPermission: 'WHILE_USING' }],
        places: [
          { kind: 'CHECK_IN', lat: 32.1, lng: -101.9 },
          {
            kind: 'CLOCK_IN',
            at: '2026-12-03T13:05:00.000Z',
            lat: 31.9,
            distanceMi: 0.2,
            job: 'QA-WO',
          },
        ],
        morePlaces: false,
      });
      expect(JSON.stringify(shown)).not.toContain('qa-secret-token');
    } finally {
      const mine = { where: { userId: id } };
      await prisma.mobileProfile.deleteMany(mine);
      await prisma.mobileDevice.deleteMany(mine);
      await prisma.homeLocationChangeRequest.deleteMany(mine);
      await prisma.locationAccessRequest.deleteMany(mine);
      await prisma.supervisorMessage.deleteMany(mine);
      await prisma.recordEvent.deleteMany({ where: { recordId: personId } });
      const { code: number } = await prisma.employee.delete({
        where: { id: personId },
      });
      await prisma.restrictedRecord.deleteMany({ where: { recordKey: number } });
      await prisma.accessAuditEvent.deleteMany({
        where: { target: `EMPLOYEE ${number}` },
      });
    }
  });
});
