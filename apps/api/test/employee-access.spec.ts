import { randomUUID } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { signInAs } from './test-users';

type Body = {
  data?: Record<string, unknown>;
  error?: { code: string; details?: { ticket: string[] } };
};

/** The whole path on the real database, for a QA employee made here and removed again. */
describeWithDatabase('app access from the employee page', () => {
  const code = `QA-ACCESS-${randomUUID()}`;
  const email = `${code.toLowerCase()}@qa.invalid`;
  const phone = `1999${Date.now()}`.slice(0, 15);
  const signUpEmail = `sign-up-${email}`;
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let admin: string;
  let id: string;

  const call = async (
    method: 'get' | 'post',
    path: string,
    body?: object,
    token = '',
  ) => {
    const res = await request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token}`)
      .send(body);
    return { status: res.status, ...(res.body as Body) };
  };
  const access = (action: string, body: object = {}) =>
    call('post', `/hr/employees/${id}/login${action}`, body, admin);
  const signIn = (password: string) =>
    call('post', '/auth/login', { email, password });
  const own = `Own1!${randomUUID()}`;
  const choose = async (temporary: unknown, password: string) => {
    const refused = await signIn(temporary as string);
    expect(refused).toMatchObject({
      status: 403,
      error: { code: 'PASSWORD_CHANGE_REQUIRED' },
    });
    return call('post', '/auth/first-password', {
      ticket: refused.error!.details!.ticket[0],
      password,
      confirmPassword: password,
    });
  };

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    admin = await signInAs(app, 'ADMIN');
    ({ id } = await prisma.employee.create({
      data: {
        code,
        firstName: 'QA',
        lastName: 'QA-Access',
        roleTitle: 'QA',
        mobileAppAccess: false,
      },
    }));
  });

  afterAll(async () => {
    if (id) {
      const users = await prisma.user.findMany({
        where: { email: { in: [email, signUpEmail] } },
        select: { id: true },
      });
      const ids = users.map((user) => user.id);
      await prisma.recordEvent.deleteMany({ where: { recordId: id } });
      await prisma.mobileDevice.deleteMany({ where: { userId: { in: ids } } });
      await prisma.mobileOtpCode.deleteMany({
        where: { identifier: { in: [...ids, email, signUpEmail] } },
      });
      await prisma.employee.delete({ where: { id } });
      await prisma.user.deleteMany({ where: { id: { in: ids } } });
    }
    await app?.close();
  });

  it('is given, used, turned off and on, reset and changed', async () => {
    const created = await access('', { signInName: email, role: 'TECHNICIAN' });
    expect(created.status).toBe(201);
    expect(
      (await access('', { signInName: email, role: 'TECHNICIAN' })).status,
    ).toBe(409);
    expect((await choose(created.data!.temporaryPassword, own)).status).toBe(
      201,
    );

    const signedIn = await signIn(own);
    const { accessToken } = signedIn.data!.tokens as { accessToken: string };
    const phoneRoute = '/mobile/v1/timesheet/edit-reasons';
    const onPhone = async () =>
      (await call('get', phoneRoute, undefined, accessToken)).status;
    expect(await onPhone()).toBe(200);

    const { userId } = await prisma.employee.findUniqueOrThrow({
      where: { id },
    });
    await prisma.mobileDevice.create({
      data: { userId: userId!, deviceId: code, platform: 'qa', pushToken: 'x' },
    });
    expect((await access('/disable')).data).toMatchObject({
      status: 'DISABLED',
    });
    expect(await onPhone()).toBe(401);
    expect(
      await prisma.mobileDevice.findUnique({ where: { deviceId: code } }),
    ).toMatchObject({ pushToken: null, pushEnabled: false });

    expect((await access('/enable', { phoneApp: true })).data).toMatchObject({
      status: 'ACTIVE',
      phoneApp: true,
      lastSignInAt: expect.any(String) as string,
    });
    expect((await signIn(own)).status).toBe(201);
    expect((await access('/role', { role: 'OPERATOR' })).status).toBe(201);
    const reset = await access('/reset');
    expect((await signIn(own)).status).toBe(401);
    expect(
      (await choose(reset.data!.temporaryPassword, `${own}2`)).status,
    ).toBe(201);

    const history = await call(
      'get',
      `/history/EMPLOYEE_ACCESS/${id}`,
      undefined,
      admin,
    );
    const { items } = history.data as { items: { action: string }[] };
    expect(items.map(({ action }) => action)).toEqual([
      'RESET_PASSWORD',
      'CHANGE_ROLE',
      'ENABLE',
      'DISABLE',
      'CREATE_LOGIN',
    ]);
    const stored = JSON.stringify([
      history,
      await prisma.recordEvent.findMany({ where: { recordId: id } }),
      await prisma.mobileOtpCode.findMany({ where: { identifier: userId! } }),
    ]);
    for (const secret of [created, reset].map(
      ({ data }) => data!.temporaryPassword as string,
    ))
      expect(stored).not.toContain(secret);
  });

  it('a waiting sign-up is listed and tied by choice', async () => {
    // The first test tied its own login; a sign-up needs an employee without one.
    await prisma.employee.update({ where: { id }, data: { userId: null } });
    const signUp = await call('post', '/auth/register', {
      email: signUpEmail,
      phone,
      password: own,
      confirmPassword: own,
      role: 'technician',
      firstName: 'Typed',
      lastName: 'Name',
    });
    expect(signUp.status).toBe(201);
    const shown = await call(
      'get',
      `/hr/employees/${id}/login`,
      undefined,
      admin,
    );
    const { signUps } = shown.data as {
      signUps: { id: string; typedName: string; signInName: string }[];
    };
    const found = signUps.find(({ typedName }) => typedName === 'Typed Name');
    expect(found?.signInName).toBe('s***@qa.invalid');
    const approved = await access('/approve', {
      signUpId: found!.id,
      signInName: signUpEmail,
      role: 'TECHNICIAN',
    });
    expect(approved.status).toBe(201);
    expect(await prisma.employee.findUnique({ where: { id } })).toMatchObject({
      userId: found!.id,
      mobileAppAccess: true,
    });
  });
});
