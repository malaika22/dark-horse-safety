import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import type { User } from '@prisma/client';
import request from 'supertest';
import type { App } from 'supertest/types';
import { PrismaService } from '../prisma/prisma.service';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { MailService } from './mail.service';
import { JwtStrategy } from './strategies/jwt.strategy';
import { TokenService } from './token.service';

const JWT_SECRET = 'unit-test-only-value-'.repeat(2);

/** The real routes, guard, JWT strategy and validation; only the database is faked. */
describe('account creation routes', () => {
  let app: INestApplication<App>;
  let tokens: TokenService;
  const roles: Record<string, string> = {
    admin1: 'ADMIN',
    disabledAdmin: 'ADMIN',
    demoted: 'OPERATOR',
    tech1: 'TECHNICIAN',
    sup1: 'SUPERVISOR',
  };
  const create = jest.fn(({ data }: { data: object }) =>
    Promise.resolve({ id: 'new', ...data }),
  );
  const invites: Array<Record<string, unknown>> = [];
  const upsert = jest.fn().mockResolvedValue({});
  const userUpdate = jest.fn();
  const inviteCreate = jest.fn().mockResolvedValue({});
  const inviteUpdate = jest.fn().mockResolvedValue({});
  const mail = { sendInvite: jest.fn().mockResolvedValue({ sent: true }), notifyInviteRequest: jest.fn() };
  const prisma = {
    // Nobody's sessions were ended.
    mobileOtpCode: { findFirst: () => Promise.resolve(null) },
    user: {
      findUnique: jest.fn(
        ({ where }: { where: { id?: string; email?: string } }) =>
          Promise.resolve(
            where.id
              ? {
                  role: roles[where.id],
                  status: where.id === 'disabledAdmin' ? 'DISABLED' : 'ACTIVE',
                }
              : where.email === 'active@example.com'
                ? { id: 'u9', role: 'ADMIN', status: 'ACTIVE' }
                : null,
          ),
      ),
      create,
      upsert,
      update: userUpdate,
    },
    invite: {
      findFirst: jest.fn(
        ({ where }: { where: { email: string; status: { in: string[] } } }) =>
          Promise.resolve(
            invites.find(
              (i) =>
                i.email === where.email &&
                where.status.in.includes(i.status as string),
            ) ?? null,
          ),
      ),
      create: inviteCreate,
      update: inviteUpdate,
    },
  };

  beforeAll(async () => {
    const config = {
      get: (key: string, fallback?: unknown) =>
        key === 'JWT_SECRET' ? JWT_SECRET : fallback,
    };
    const module = await Test.createTestingModule({
      imports: [PassportModule, JwtModule.register({ secret: JWT_SECRET })],
      controllers: [AuthController],
      providers: [
        AuthService,
        TokenService,
        JwtStrategy,
        { provide: MailService, useValue: mail },
        { provide: ConfigService, useValue: config },
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();
    app = module.createNestApplication();
    // Same options as main.ts.
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    // One listening port for the whole file. Without it each request opens its own, and under a busy
    // test run a request can land on another worker's app.
    await app.listen(0, '127.0.0.1');
    tokens = module.get(TokenService);
  });
  afterAll(() => app.close());
  beforeEach(() => {
    jest.clearAllMocks();
    invites.length = 0;
  });

  const post = (body: object, token?: string) => {
    const req = request(app.getHttpServer()).post('/auth/register');
    if (token) void req.set('Authorization', `Bearer ${token}`);
    return req.send({
      email: 'new.user@example.com',
      password: 'Password123!',
      confirmPassword: 'Password123!',
      ...body,
    });
  };
  const tokenOf = (id: string, role: string) =>
    tokens.signAccessToken({ id, role, status: 'ACTIVE' } as User).accessToken;

  it('refuses an admin without a token', async () => {
    const res = await post({ role: 'admin' }).expect(403);
    expect(res.body).toMatchObject({
      message: 'Only an admin can create an admin account.',
    });
    expect(create).not.toHaveBeenCalled();
  });

  it.each([
    ['technician', 'tech1', 'TECHNICIAN'],
    ['supervisor', 'sup1', 'SUPERVISOR'],
    ['former admin whose token still says ADMIN', 'demoted', 'ADMIN'],
    ['disabled admin', 'disabledAdmin', 'ADMIN'],
  ])('refuses an admin created by a %s', async (_who, id, role) => {
    await post({ role: 'admin' }, tokenOf(id, role)).expect(403);
    expect(create).not.toHaveBeenCalled();
  });

  it('refuses an admin with a forged token', async () => {
    await post({ role: 'admin' }, `${tokenOf('admin1', 'ADMIN')}x`).expect(403);
    expect(create).not.toHaveBeenCalled();
  });

  it('lets an admin create an admin', async () => {
    await post({ role: 'admin' }, tokenOf('admin1', 'ADMIN')).expect(201);
    expect(create.mock.calls[0][0].data).toMatchObject({
      role: 'ADMIN',
      status: 'ACTIVE',
    });
  });

  it.each([undefined, 'expired-or-bad-token'])(
    'technician sign-up makes an account that waits for the office (token: %s)',
    async (token) => {
      const res = await post({ role: 'technician' }, token).expect(201);
      expect(create.mock.calls[0][0].data).toMatchObject({
        role: 'TECHNICIAN',
        status: 'INVITED',
      });
      expect(res.body).toMatchObject({
        data: {
          message:
            'Account created. The office must approve it before you can sign in.',
          user: { role: 'technician', status: 'invited' },
        },
      });
    },
  );

  it.each([
    { role: 'ADMIN' },
    { role: 'Admin' },
    { role: ' admin' },
    { role: ['admin'] },
    { role: 'technician', status: 'ACTIVE' },
    { role: 'technician', userRole: 'ADMIN' },
  ])('rejects a smuggled role: %j', async (body) => {
    await post(body).expect(400);
    expect(create).not.toHaveBeenCalled();
  });

  const resend = (email: string, token?: string) => {
    const req = request(app.getHttpServer()).post('/auth/invite/resend');
    if (token) void req.set('Authorization', `Bearer ${token}`);
    return req.send({ email });
  };
  const expectNoAccountWrites = () => {
    for (const write of [create, upsert, userUpdate, inviteCreate])
      expect(write).not.toHaveBeenCalled();
  };

  it.each([
    ['no token', undefined, ''],
    ['a supervisor', 'sup1', 'SUPERVISOR'],
    ['a disabled admin', 'disabledAdmin', 'ADMIN'],
  ])(
    'invite resend creates and changes nothing without an invite (%s)',
    async (_who, id, role) => {
      const token = id && tokenOf(id, role);
      // An unknown email and an active user's email.
      for (const email of ['nobody@example.com', 'active@example.com']) {
        await resend(email, token).expect(201);
        expect(mail.notifyInviteRequest).toHaveBeenCalledWith(email);
      }
      expectNoAccountWrites();
      expect(inviteUpdate).not.toHaveBeenCalled();
      expect(mail.sendInvite).not.toHaveBeenCalled();
    },
  );

  it.each(['PENDING', 'EXPIRED'])(
    'invite resend refreshes a %s invite, with the same answer as without one',
    async (status) => {
      invites.push({ id: 'i1', email: 'invited@example.com', status });
      const known = await resend('invited@example.com').expect(201);
      const [[update]] = inviteUpdate.mock.calls as [[object]];
      expect(update).toMatchObject({
        where: { id: 'i1' },
        data: { status: 'PENDING' },
      });
      expect(mail.sendInvite).toHaveBeenCalledTimes(1);
      expectNoAccountWrites();

      const unknown = await resend('nobody@example.com').expect(201);
      const answer = (res: request.Response) => ({
        ...(res.body as { data: object }).data,
        email: '',
      });
      expect(answer(known)).toEqual(answer(unknown));
      expect(known.body).not.toHaveProperty('data.expiresAt');
    },
  );

  it('lets an admin create a new invite, but not for an active account', async () => {
    const token = tokenOf('admin1', 'ADMIN');
    const res = await resend('new@example.com', token).expect(201);
    expect(res.body).toHaveProperty('data.expiresAt');
    expect(inviteCreate).toHaveBeenCalledTimes(1);
    expect(upsert).toHaveBeenCalledTimes(1);
    expect(mail.sendInvite).toHaveBeenCalledTimes(1);

    await resend('active@example.com', token).expect(409);
    expect(inviteCreate).toHaveBeenCalledTimes(1);
    expect(upsert).toHaveBeenCalledTimes(1);
  });

  it('invite request only emails the administrator', async () => {
    await request(app.getHttpServer())
      .post('/auth/invite/request')
      .send({ email: 'active@example.com' })
      .expect(201);
    expect(mail.notifyInviteRequest).toHaveBeenCalledTimes(1);
    expectNoAccountWrites();
  });
});
