import { Controller, Get, Logger, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { Prisma, type UserRole } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { tmpdir } from 'os';
import request from 'supertest';
import { AuthController } from '../../auth/auth.controller';
import { AuthService } from '../../auth/auth.service';
import { AdminGuard, ManagerGuard } from '../../auth/guards/admin.guard';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import { MailService } from '../../auth/mail.service';
import { forgetUser } from '../../auth/session-user';
import { JwtStrategy } from '../../auth/strategies/jwt.strategy';
import { TokenService } from '../../auth/token.service';
import { applyAppSetup } from '../../common/app-setup';
import { RecordEventsController } from '../../common/record-events.controller';
import { RecordEventsService } from '../../common/services/record-events.service';
import { UploadsService } from '../../common/services/uploads.service';
import { hashToken } from '../../common/utils/token.util';
import { MobileAuthController } from '../../mobile/mobile-auth.controller';
import { MobileAuthService } from '../../mobile/mobile-auth.service';
import { MobileContext } from '../../mobile/mobile-context.service';
import { MobileRoleGuard } from '../../mobile/mobile-role.guard';
import { MobileTimeService } from '../../mobile/mobile-time.service';
import { MobileTimeController } from '../../mobile/mobile.controllers';
import { PrismaService } from '../../prisma/prisma.service';
import { EmployeeAccessController } from './employee-access.controller';
import { EmployeeAccessService } from './employee-access.service';

type Row = Record<string, unknown>;
type Args = { where?: Row; data?: Row; orderBy?: Row | Row[]; take?: number };

const JWT_SECRET = 'unit-test-only-value-'.repeat(2);
const OWN = 'Unit-Test-Own-1!';
const EMAIL = 'new.person@example.com';
const DAY = 86_400_000;

const TABLES = [
  'user',
  'employee',
  'mobileOtpCode',
  'mobileDevice',
  'fieldDevice',
  'passwordResetToken',
  'invite',
  'recordEvent',
  'handoffRecord',
] as const;
type Table = (typeof TABLES)[number];
let rows: Record<Table, Row[]>;

/** The few Prisma filters these services use. */
function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([key, want]) => {
    if (key === 'OR') return (want as Row[]).some((w) => matches(row, w));
    if (key === 'employeeProfile')
      return !rows.employee.some((e) => e.userId === row.id);
    const has = row[key] ?? null;
    if (want === undefined) return true;
    if (want === null || typeof want !== 'object') return has === want;
    const test = want as Row;
    if ('in' in test) return (test.in as unknown[]).includes(has);
    if ('not' in test) return has !== test.not;
    if ('gt' in test) return (has as Date) > (test.gt as Date);
    return (
      (has as string | null)?.toLowerCase() ===
      (test.equals as string).toLowerCase()
    );
  });
}

let made = 0;
function table(name: Table) {
  const all = ({ where, orderBy, take }: Args = {}) => {
    const found = rows[name].filter((row) => matches(row, where));
    if (orderBy) found.reverse();
    return found.slice(0, take ?? found.length).map((row) => ({ ...row }));
  };
  const change = ({ where, data }: Args) => {
    const found = rows[name].filter((row) => matches(row, where));
    for (const row of found) Object.assign(row, data);
    return found;
  };
  return {
    findUnique: (args: Args) => Promise.resolve(all(args)[0] ?? null),
    findFirst: (args: Args) => Promise.resolve(all(args)[0] ?? null),
    findMany: (args: Args) => Promise.resolve(all(args)),
    count: (args: Args) => Promise.resolve(all(args).length),
    updateMany: (args: Args) => Promise.resolve({ count: change(args).length }),
    update: (args: Args) => {
      const [row] = change(args);
      return row
        ? Promise.resolve({ ...row })
        : Promise.reject(
            new Prisma.PrismaClientKnownRequestError('gone', {
              code: 'P2025',
              clientVersion: 'x',
            }),
          );
    },
    create: ({ data }: Args) => {
      const row = { id: `new${++made}`, createdAt: new Date(), ...data };
      rows[name].push(row);
      return Promise.resolve({ ...row });
    },
  };
}

const prisma = {
  ...(Object.fromEntries(TABLES.map((name) => [name, table(name)])) as Record<
    Table,
    ReturnType<typeof table>
  >),
  $queryRaw: () => Promise.resolve([]),
  /** Puts everything back when the work fails, as the database does. */
  $transaction: async (work: unknown): Promise<unknown> => {
    if (typeof work !== 'function') return Promise.all(work as unknown[]);
    const before = Object.fromEntries(
      TABLES.map((name) => [name, rows[name].map((row) => ({ ...row }))]),
    ) as typeof rows;
    try {
      return await (work as (tx: unknown) => Promise<unknown>)(prisma);
    } catch (error) {
      rows = before;
      throw error;
    }
  },
};

@Controller('office')
@UseGuards(JwtAuthGuard)
class OfficeController {
  @Get()
  any() {
    return {};
  }
  @Get('manager')
  @UseGuards(ManagerGuard)
  manager() {
    return {};
  }
  @Get('admin')
  @UseGuards(AdminGuard)
  admin() {
    return {};
  }
}

type Login = {
  signInName: string;
  temporaryPassword: string;
  temporaryPasswordUntil: string;
};
type Answer = {
  data?: Record<string, unknown> & { tokens?: { accessToken: string } };
  error?: { code: string; message: string; details?: Row };
};

describe('app access from the employee page', () => {
  let app: NestExpressApplication;
  let tokens: TokenService;
  const logged: string[] = [];
  const mail = { sendPasswordReset: jest.fn(), sendCrmEmail: jest.fn() };

  beforeAll(async () => {
    const config = {
      get: (key: string, fallback?: unknown) =>
        key === 'JWT_SECRET'
          ? JWT_SECRET
          : key === 'FRONTEND_URL'
            ? 'https://web.example.com'
            : fallback,
    };
    const module = await Test.createTestingModule({
      imports: [PassportModule, JwtModule.register({ secret: JWT_SECRET })],
      controllers: [
        OfficeController,
        AuthController,
        MobileAuthController,
        MobileTimeController,
        EmployeeAccessController,
        RecordEventsController,
      ],
      providers: [
        AuthService,
        TokenService,
        JwtStrategy,
        MobileAuthService,
        MobileContext,
        MobileTimeService,
        EmployeeAccessService,
        RecordEventsService,
        { provide: APP_GUARD, useClass: MobileRoleGuard },
        { provide: ConfigService, useValue: config },
        { provide: PrismaService, useValue: prisma },
        { provide: MailService, useValue: mail },
        { provide: UploadsService, useValue: { root: () => tmpdir() } },
      ],
    })
      .useMocker(() => ({}))
      .compile();
    app = module.createNestApplication<NestExpressApplication>({
      logger: false,
    });
    applyAppSetup(app);
    // One listening port for the whole file.
    await app.listen(0, '127.0.0.1');
    tokens = module.get(TokenService);
  });
  afterAll(() => app.close());

  const user = (id: string, role: UserRole, more: Row = {}): Row => ({
    id,
    email: `${id}@example.com`,
    phone: null,
    role,
    status: 'ACTIVE',
    passwordHash: bcrypt.hashSync(OWN, 4),
    googleId: null,
    firstName: 'Qa',
    lastName: id,
    failedLoginAttempts: 0,
    lockedUntil: null,
    lastSignInAt: null,
    createdAt: new Date(),
    ...more,
  });
  const employee = (id: string, more: Row = {}): Row => ({
    id,
    code: `EMP-${id}`,
    firstName: 'New',
    lastName: 'Person',
    displayName: null,
    email: null,
    archivedAt: null,
    mobileAppAccess: false,
    userId: null,
    ...more,
  });

  beforeEach(() => {
    rows = Object.fromEntries(TABLES.map((n) => [n, []])) as never;
    rows.user = [
      user('boss', 'ADMIN'),
      user('second', 'ADMIN'),
      user('super', 'SUPERVISOR'),
      user('operator', 'OPERATOR'),
      user('tech', 'TECHNICIAN'),
    ];
    rows.employee = [
      employee('e1'),
      employee('boss-e', { userId: 'boss' }),
      employee('second-e', { userId: 'second' }),
      employee('tech-e', { userId: 'tech', mobileAppAccess: true }),
    ];
    for (const { id } of rows.user) forgetUser(prisma as never, id as string);
    logged.length = 0;
    jest.clearAllMocks();
    const log = (...args: unknown[]) => void logged.push(args.join(' '));
    for (const level of ['log', 'warn', 'error', 'debug'] as const) {
      jest.spyOn(console, level).mockImplementation(log);
      jest.spyOn(Logger.prototype, level).mockImplementation(log);
    }
    jest.spyOn(process.stdout, 'write').mockImplementation((text) => {
      log(text);
      return true;
    });
  });
  afterEach(() => jest.restoreAllMocks());

  const row = (id: string) => rows.user.find((u) => u.id === id)!;
  const person = (id = 'e1') => rows.employee.find((e) => e.id === id)!;
  const tokenOf = (id: string) =>
    tokens.signAccessToken(row(id) as never).accessToken;
  /** A token from before anything the test does: a token only knows whole seconds. */
  const oldTokenOf = (id: string) =>
    app
      .get(JwtService)
      .sign({ sub: id, iat: Math.floor(Date.now() / 1000) - 60 });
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
    return { status: res.status, ...(res.body as Answer), text: res.text };
  };
  const access = (action = '', body: object = {}, id = 'e1', as = 'boss') =>
    call('post', `/hr/employees/${id}/login${action}`, body, tokenOf(as));
  const show = async (id = 'e1') =>
    (await call('get', `/hr/employees/${id}/login`, undefined, tokenOf('boss')))
      .data!;
  const signIn = (password: string, email = EMAIL) =>
    call('post', '/auth/login', { email, password });
  const ticketFor = async (password: string) =>
    (await signIn(password)).error!.details!.ticket as string[];
  const setPassword = (ticket: string, password = OWN) =>
    call('post', '/auth/first-password', {
      ticket,
      password,
      confirmPassword: password,
    });
  const create = async (role: UserRole = 'TECHNICIAN') => {
    const res = await access('', { signInName: EMAIL, role });
    expect(res.status).toBe(201);
    return res.data as unknown as Login;
  };
  /** A login that is past its first password. */
  const working = async (role?: UserRole) => {
    const { temporaryPassword } = await create(role);
    const [ticket] = await ticketFor(temporaryPassword);
    expect((await setPassword(ticket)).status).toBe(201);
    return person().userId as string;
  };
  const events = () => rows.recordEvent.map((e) => e.action);

  const ROUTES = [
    ['get', ''],
    ['post', ''],
    ['post', '/approve'],
    ['post', '/reset'],
    ['post', '/disable'],
    ['post', '/enable'],
    ['post', '/role'],
  ] as const;

  it.each(ROUTES)('%s login%s is for admins only', async (method, action) => {
    const before = JSON.stringify(rows);
    const path = `/hr/employees/e1/login${action}`;
    for (const id of ['super', 'operator', 'tech'])
      expect((await call(method, path, {}, tokenOf(id))).status).toBe(403);
    expect((await call(method, path, {})).status).toBe(401);
    expect(JSON.stringify(rows)).toBe(before);
  });

  it('its history is for admins only', async () => {
    await create();
    const path = '/history/EMPLOYEE_ACCESS/e1';
    for (const id of ['super', 'operator'])
      expect((await call('get', path, undefined, tokenOf(id))).status).toBe(
        403,
      );
    const res = await call('get', path, undefined, tokenOf('boss'));
    expect(res.data).toMatchObject({
      total: 1,
      items: [{ action: 'CREATE_LOGIN', userName: 'Q. BOSS' }],
    });
  });

  it('a locked admin cannot give access', async () => {
    Object.assign(row('boss'), { status: 'LOCKED' });
    const res = await access('', { signInName: EMAIL, role: 'OPERATOR' });
    expect(res.status).toBe(403);
    expect(rows.user).toHaveLength(5);
  });

  describe('the temporary password', () => {
    it('gives no session on the web or the phone, only a ticket', async () => {
      const { temporaryPassword } = await create();
      expect(temporaryPassword).toMatch(/^([a-z2-9]{4}-){3}[a-z2-9]{4}$/);
      const res = await signIn(temporaryPassword);
      expect(res.status).toBe(403);
      expect(res.data).toBeUndefined();
      expect(res.text).not.toMatch(/accessToken/);
      // What a technician reads on the phone, which signs in through the same route.
      expect(res.error).toMatchObject({
        code: 'PASSWORD_CHANGE_REQUIRED',
        message: expect.stringMatching(
          /Set your own password first.*https:\/\/web\.example\.com/,
        ) as string,
      });
      expect((await show()).lastSignInAt).toBeUndefined();
    });

    it('cannot be stepped around with a one-time code', async () => {
      await create();
      const code = '12345';
      for (const purpose of ['LOGIN', 'RESET_PASSWORD']) {
        await call('post', '/mobile/v1/auth/otp/request', {
          identifier: EMAIL,
          purpose,
        });
        rows.mobileOtpCode = rows.mobileOtpCode.filter(
          (r) => r.identifier !== EMAIL,
        );
        rows.mobileOtpCode.push({
          id: 'code',
          identifier: EMAIL,
          purpose,
          codeHash: hashToken(`${EMAIL}:${code}`),
          expiresAt: new Date(Date.now() + 60_000),
          attempts: 0,
          consumedAt: null,
        });
        const res = await call('post', '/mobile/v1/auth/otp/verify', {
          identifier: EMAIL,
          purpose,
          code,
        });
        expect(res.status).toBe(purpose === 'LOGIN' ? 401 : 400);
        expect(res.data).toBeUndefined();
        if (purpose === 'LOGIN')
          expect(res.error).toMatchObject({
            code: 'FORBIDDEN',
            message: expect.stringMatching(/Set your own password/) as string,
          });
      }
      await call('post', '/auth/forgot-password', { email: EMAIL });
      expect(mail.sendPasswordReset).not.toHaveBeenCalled();
    });

    it('stops working after 7 days, and a reset starts it again', async () => {
      const first = await create();
      expect(
        Math.round(
          (Date.parse(first.temporaryPasswordUntil) - Date.now()) / DAY,
        ),
      ).toBe(7);
      const limit = rows.mobileOtpCode.find(
        (r) => r.purpose === 'TEMP_PASSWORD',
      )!;
      limit.expiresAt = new Date(Date.now() - 1);
      expect((await signIn(first.temporaryPassword)).error).toMatchObject({
        code: 'TEMPORARY_PASSWORD_EXPIRED',
      });
      const second = (await access('/reset')).data as unknown as Login;
      expect((await signIn(first.temporaryPassword)).status).toBe(401);
      const [ticket] = await ticketFor(second.temporaryPassword);
      expect((await setPassword(ticket)).status).toBe(201);
    });

    it('wrong tries count toward the lock, and do not open the account', async () => {
      const { temporaryPassword } = await create();
      const seen: number[] = [];
      for (let i = 0; i < 5; i += 1)
        seen.push((await signIn('wrong-password-1')).status);
      expect(seen).toEqual([401, 401, 401, 401, 423]);
      expect((await signIn(temporaryPassword)).status).toBe(423);
      expect(row(person().userId as string).status).toBe('PENDING_PASSWORD');
    });
  });

  describe('the ticket', () => {
    it('sets the password once; after that the login works', async () => {
      const { temporaryPassword } = await create();
      const [ticket] = await ticketFor(temporaryPassword);
      expect((await setPassword(ticket)).data).toEqual({
        message: expect.any(String) as string,
      });
      expect((await setPassword(ticket, 'Unit-Test-Other-1!')).status).toBe(
        400,
      );
      expect((await signIn(temporaryPassword)).status).toBe(401);
      const res = await signIn(OWN);
      expect(res.status).toBe(201);
      const token = res.data!.tokens!.accessToken;
      expect((await call('get', '/auth/me', undefined, token)).status).toBe(
        200,
      );
      expect(await show()).toMatchObject({
        status: 'ACTIVE',
        lastSignInAt: expect.any(String) as string,
      });
    });

    it('works once when used twice at the same moment', async () => {
      const [ticket] = await ticketFor((await create()).temporaryPassword);
      const both = await Promise.all([
        setPassword(ticket),
        setPassword(ticket, 'Unit-Test-Other-1!'),
      ]);
      expect(both.map((r) => r.status).sort()).toEqual([201, 400]);
    });

    it.each([
      ['is over', () => 10 * 60_000 + 1000],
      ['is not over', () => 9 * 60_000],
    ])('after its 10 minutes: %s', async (what, passed) => {
      const [ticket] = await ticketFor((await create()).temporaryPassword);
      const saved = rows.mobileOtpCode.find(
        (r) => r.purpose === 'FIRST_PASSWORD',
      )!;
      saved.expiresAt = new Date(
        (saved.expiresAt as Date).getTime() - passed(),
      );
      const res = await setPassword(ticket);
      expect(res.status).toBe(what === 'is over' ? 400 : 201);
    });

    it('is stored only as a hash and opens nothing else', async () => {
      const { temporaryPassword } = await create();
      const [ticket] = await ticketFor(temporaryPassword);
      expect(JSON.stringify(rows)).not.toContain(ticket);
      const passwords = { password: OWN, confirmPassword: OWN };
      for (const [path, body] of [
        ['/auth/reset-password', { token: ticket, ...passwords }],
        ['/auth/invite/accept', { inviteToken: ticket, ...passwords }],
        [
          '/mobile/v1/auth/reset-password',
          { resetToken: ticket, newPassword: OWN },
        ],
      ] as const)
        expect((await call('post', path, body)).status).toBeGreaterThan(399);
      for (const path of [
        '/office',
        '/auth/me',
        '/mobile/v1/timesheet/edit-reasons',
        '/hr/employees/e1/login',
      ])
        expect((await call('get', path, undefined, ticket)).status).toBe(401);
      expect(
        (await call('post', '/mobile/v1/auth/refresh', {}, ticket)).status,
      ).toBe(401);
      expect(row(person().userId as string).status).toBe('PENDING_PASSWORD');
      expect((await setPassword(ticket)).status).toBe(201);
    });

    it('other tokens are not tickets', async () => {
      await create();
      const reset = { ...rows.mobileOtpCode[0], id: 'x', consumedAt: null };
      rows.mobileOtpCode.push({
        ...reset,
        purpose: 'RESET_TOKEN',
        codeHash: hashToken('a'.repeat(64)),
        expiresAt: new Date(Date.now() + DAY),
      });
      expect((await setPassword('a'.repeat(64))).status).toBe(400);
    });

    it.each([
      ['a reset', '/reset'],
      ['turning the login off', '/disable'],
    ])('is gone after %s', async (_what, action) => {
      const [ticket] = await ticketFor((await create()).temporaryPassword);
      expect((await access(action)).status).toBe(201);
      expect((await setPassword(ticket)).status).toBe(400);
    });

    it('asks for a strong password that is not the temporary one, and survives a refusal', async () => {
      const { temporaryPassword } = await create();
      const [ticket] = await ticketFor(temporaryPassword);
      for (const weak of ['short1', 'onlyletters', temporaryPassword])
        expect((await setPassword(ticket, weak)).status).toBe(400);
      expect((await setPassword(ticket)).status).toBe(201);
    });
  });

  describe('turning a login off and on', () => {
    it('ends open sessions and phones at once; on again needs a new sign-in', async () => {
      const id = await working();
      const phone = { userId: id, deviceId: 'd1', pushToken: 'p' };
      rows.mobileDevice = [
        { ...phone, pushEnabled: true },
        { userId: 'tech', deviceId: 'd2', pushToken: 'p', pushEnabled: true },
      ];
      rows.fieldDevice = [{ deviceId: 'd1', sessionLabel: 'SIGNED IN' }];
      const token = oldTokenOf(id);
      // The old token is from before the login was given; count it as given after.
      rows.mobileOtpCode = rows.mobileOtpCode.filter(
        (r) => r.purpose !== 'SESSIONS_ENDED',
      );
      forgetUser(prisma as never, id);
      const paths = ['/auth/me', '/mobile/v1/timesheet/edit-reasons'];
      const seen = () =>
        Promise.all(
          paths.map(
            async (p) => (await call('get', p, undefined, token)).status,
          ),
        );
      expect(await seen()).toEqual([200, 200]);

      expect((await access('/disable')).data).toMatchObject({
        status: 'DISABLED',
        phoneApp: false,
      });
      expect(await seen()).toEqual([401, 401]);
      expect((await signIn(OWN)).status).toBe(403);
      expect(rows.mobileDevice).toMatchObject([
        { pushToken: null, pushEnabled: false },
        { pushToken: 'p', pushEnabled: true },
      ]);
      expect(rows.fieldDevice).toMatchObject([{ sessionLabel: 'SIGNED OUT' }]);

      const on = await access('/enable', { phoneApp: true });
      expect(on.data).toMatchObject({ status: 'ACTIVE', phoneApp: true });
      expect(await seen()).toEqual([401, 401]);
      const again = (await signIn(OWN)).data!.tokens!.accessToken;
      expect((await call('get', paths[1], undefined, again)).status).toBe(200);
    });

    it('does not turn the phone app on by itself', async () => {
      await working();
      await access('/disable');
      await access('/enable');
      expect(person().mobileAppAccess).toBe(false);
    });

    it('an unchanged temporary password still has to be changed afterwards', async () => {
      const { temporaryPassword } = await create();
      await access('/disable');
      expect((await signIn(temporaryPassword)).status).toBe(403);
      expect((await access('/reset')).status).toBe(409);
      await access('/enable');
      expect((await show()).status).toBe('PENDING_PASSWORD');
      expect((await signIn(temporaryPassword)).error).toMatchObject({
        code: 'PASSWORD_CHANGE_REQUIRED',
      });
    });

    it('a sign-in under way cannot turn it on again', async () => {
      const id = await working();
      const { update } = prisma.user;
      jest.spyOn(prisma.user, 'update').mockImplementationOnce((args) => {
        row(id).status = 'DISABLED';
        return update(args);
      });
      expect((await signIn(OWN)).status).toBe(401);
      expect(row(id).status).toBe('DISABLED');
    });
  });

  it('a reset ends old sessions for good, and old links and invites', async () => {
    const id = await working();
    rows.mobileOtpCode = rows.mobileOtpCode.filter(
      (r) => r.purpose !== 'SESSIONS_ENDED',
    );
    forgetUser(prisma as never, id);
    const token = oldTokenOf(id);
    const open = async () =>
      (await call('get', '/auth/me', undefined, token)).status;
    expect(await open()).toBe(200);
    rows.passwordResetToken = [{ id: 'l1', userId: id, usedAt: null }];
    rows.invite = [{ id: 'i1', email: EMAIL, status: 'PENDING' }];

    const { temporaryPassword } = (await access('/reset'))
      .data as unknown as Login;
    expect(await open()).toBe(401);
    expect(rows.passwordResetToken[0].usedAt).toBeInstanceOf(Date);
    expect(rows.invite[0].status).toBe('REVOKED');
    const [ticket] = await ticketFor(temporaryPassword);
    await setPassword(ticket, 'Unit-Test-Other-1!');
    expect(await open()).toBe(401);
  });

  it('every way of signing in sets the last sign-in', async () => {
    const id = await working();
    const seen = () => {
      const at = row(id).lastSignInAt;
      row(id).lastSignInAt = null;
      return at;
    };
    expect(seen()).toBeFalsy();
    await signIn(OWN);
    expect(seen()).toBeInstanceOf(Date);
    await app
      .get(AuthService)
      .upsertGoogleUser({ googleId: 'g1', email: EMAIL });
    expect(seen()).toBeInstanceOf(Date);
    rows.mobileOtpCode.push({
      id: 'code',
      identifier: EMAIL,
      purpose: 'LOGIN',
      codeHash: hashToken(`${EMAIL}:12345`),
      expiresAt: new Date(Date.now() + 60_000),
      attempts: 0,
      consumedAt: null,
    });
    const code = { identifier: EMAIL, purpose: 'LOGIN', code: '12345' };
    const res = await call('post', '/mobile/v1/auth/otp/verify', code);
    expect(res.data).toMatchObject({
      accessToken: expect.any(String) as string,
    });
    expect(seen()).toBeInstanceOf(Date);
  });

  it('a role change counts on the next request, with the same token', async () => {
    const id = await working('OPERATOR');
    const token = tokenOf(id);
    const seen = async () => [
      (await call('get', '/office', undefined, token)).status,
      (await call('get', '/office/manager', undefined, token)).status,
      (await call('get', '/office/admin', undefined, token)).status,
    ];
    expect(await seen()).toEqual([200, 403, 403]);
    await access('/role', { role: 'ADMIN' });
    expect(await seen()).toEqual([200, 200, 200]);
    await access('/role', { role: 'SUPERVISOR' });
    expect(await seen()).toEqual([200, 200, 403]);
    await access('/role', { role: 'TECHNICIAN' });
    expect(await seen()).toEqual([403, 403, 403]);
    expect((await access('/role', { role: 'BOSS' })).status).toBe(400);
    expect(person().mobileAppAccess).toBe(false);
  });

  describe('admins are protected', () => {
    it.each([
      ['/disable', {}],
      ['/role', { role: 'OPERATOR' }],
      ['/reset', {}],
    ])('from themselves: %s', async (action, body) => {
      expect((await access(action, body, 'boss-e')).status).toBe(400);
      expect(row('boss')).toMatchObject({ role: 'ADMIN', status: 'ACTIVE' });
      expect(events()).toEqual([]);
    });

    it.each([
      ['/disable', {}],
      ['/role', { role: 'OPERATOR' }],
      ['/reset', {}],
    ])('when only one is left: %s', async (action, body) => {
      // The acting admin gets disabled by someone else at the same moment.
      const lock = jest.spyOn(prisma, '$queryRaw').mockImplementation(() => {
        row('boss').status = 'DISABLED';
        return Promise.resolve([]);
      });
      const res = await access(action, body, 'second-e');
      expect(res.status).toBe(409);
      expect(res.error!.message).toMatch(/last active admin/);
      expect(lock).toHaveBeenCalledTimes(1);
      expect(row('second')).toMatchObject({ role: 'ADMIN', status: 'ACTIVE' });
      expect(events()).toEqual([]);
    });

    it('but another admin can be turned off', async () => {
      expect((await access('/disable', {}, 'second-e')).status).toBe(201);
    });
  });

  describe('is refused', () => {
    const refused = async (id: string, signInName = EMAIL) => {
      const before = JSON.stringify(rows);
      const res = await access('', { signInName, role: 'TECHNICIAN' }, id);
      expect(JSON.stringify(rows)).toBe(before);
      return res.status;
    };

    it('to a person who has one, an archived one, an EXT- person and nobody', async () => {
      rows.employee.push(
        employee('ext', { code: 'EXT-SOMEONE' }),
        employee('old', { archivedAt: new Date() }),
      );
      expect(await refused('tech-e')).toBe(409);
      expect(await refused('ext')).toBe(400);
      expect(await refused('old')).toBe(400);
      expect(await refused('nobody')).toBe(404);
    });

    it('with an email or phone another login uses, however it is written', async () => {
      row('tech').phone = '15550101234';
      expect(await refused('e1', 'TECH@Example.com')).toBe(409);
      expect(await refused('e1', '(555) 010-1234')).toBe(409);
      expect(await refused('e1', '+1 555 010 1234')).toBe(409);
      expect(await refused('e1', 'not a name')).toBe(400);
    });
  });

  it('turns the phone app on for a technician only', async () => {
    await create('OPERATOR');
    expect(person().mobileAppAccess).toBe(false);
    rows.employee.push(employee('e2'));
    await access(
      '',
      { signInName: 'two@example.com', role: 'TECHNICIAN' },
      'e2',
    );
    expect(person('e2').mobileAppAccess).toBe(true);
  });

  describe('a waiting sign-up', () => {
    const typed = { firstName: 'New', lastName: 'Person' };
    beforeEach(() => {
      rows.user.push(
        user('waiting', 'TECHNICIAN', {
          ...typed,
          email: EMAIL,
          phone: '15550109999',
          status: 'INVITED',
        }),
        user('invited', 'OPERATOR', { status: 'INVITED', passwordHash: null }),
      );
    });

    it('is shown with a masked address, and never tied by its name or email', async () => {
      Object.assign(person(), { email: EMAIL });
      expect(await show()).toMatchObject({
        status: 'NONE',
        signUps: [
          {
            id: 'waiting',
            typedName: 'New Person',
            signInName: 'n***@example.com',
            signedUpAt: expect.any(String) as string,
          },
        ],
      });
      expect(person().userId).toBeNull();
    });

    it('is tied by choice, with the address typed in full and a new password', async () => {
      const approve = (signInName: string) =>
        access('/approve', {
          signUpId: 'waiting',
          signInName,
          role: 'TECHNICIAN',
        });
      expect((await approve('someone.else@example.com')).status).toBe(400);
      expect((await approve('15550109999')).status).toBe(400);
      expect(person().userId).toBeNull();

      const { temporaryPassword } = (await approve(EMAIL))
        .data as unknown as Login;
      expect(person()).toMatchObject({
        userId: 'waiting',
        mobileAppAccess: true,
      });
      expect(row('waiting')).toMatchObject({
        status: 'PENDING_PASSWORD',
        phone: null,
      });
      expect(events()).toEqual(['APPROVE_SIGN_UP']);
      // The password chosen at sign-up is worth nothing any more.
      expect((await signIn(OWN)).status).toBe(401);
      expect(await ticketFor(temporaryPassword)).toHaveLength(1);
    });

    it('nothing but a waiting sign-up can be chosen', async () => {
      for (const id of ['tech', 'invited', 'operator', 'nobody'])
        expect(
          (
            await access('/approve', {
              signUpId: id,
              signInName: `${id}@example.com`,
              role: 'TECHNICIAN',
            })
          ).status,
        ).toBe(404);
      expect(events()).toEqual([]);
    });
  });

  it('suggests the email of the client list for that payroll person only', async () => {
    rows.handoffRecord = ['A', 'B', 'C'].map((name) => ({
      dataset: 'supp_login_users',
      payload: {
        person_key: `PERSON, ${name}`,
        user_name: `${name} Person`,
        login: name === 'A' ? 'a@example.com' : 'both@example.com',
      },
    }));
    const suggested = async (more: Row) => {
      Object.assign(person(), more);
      return (await show()).suggestion;
    };
    const code = 'PAY-0001';
    expect(await suggested({ code, displayName: 'PERSON, A' })).toEqual({
      email: 'a@example.com',
      listedAs: 'A Person',
      shared: false,
    });
    expect(await suggested({ displayName: 'PERSON, B' })).toMatchObject({
      shared: true,
    });
    expect(await suggested({ displayName: 'PERSON, X' })).toBeNull();
    expect(
      await suggested({ code: 'EMP-1', displayName: 'PERSON, A' }),
    ).toBeNull();
  });

  it('each action leaves one event, and no secret in any answer, log or row', async () => {
    const answers: string[] = [];
    const secrets: string[] = [];
    const step = async (action: string, body: object = {}) => {
      const res = await access(action, body);
      expect(res.status).toBe(201);
      const secret = (res.data as Partial<Login>).temporaryPassword;
      if (secret) {
        secrets.push(secret);
        // The one answer that has it.
        expect(res.text.split(secret)).toHaveLength(2);
      } else answers.push(res.text);
      return secret!;
    };
    const read = async () => {
      answers.push(
        (
          await call(
            'get',
            '/history/EMPLOYEE_ACCESS/e1',
            undefined,
            tokenOf('boss'),
          )
        ).text,
        JSON.stringify(await show()),
      );
    };
    const use = async (password: string, own: string) => {
      const res = await signIn(password);
      answers.push(res.text);
      answers.push(
        (await setPassword((res.error!.details!.ticket as string[])[0], own))
          .text,
      );
      answers.push((await signIn(own)).text);
      secrets.push(own);
    };

    await use(await step('', { signInName: EMAIL, role: 'TECHNICIAN' }), OWN);
    await read();
    await step('/role', { role: 'SUPERVISOR' });
    await step('/disable');
    await step('/enable', { phoneApp: true });
    await use(await step('/reset'), 'Unit-Test-Other-1!');
    await read();
    expect(events()).toEqual([
      'CREATE_LOGIN',
      'CHANGE_ROLE',
      'DISABLE',
      'ENABLE',
      'RESET_PASSWORD',
    ]);
    // Refusals leave none.
    await access('/enable');
    await access('/role', { role: 'SUPERVISOR' });
    expect(events()).toHaveLength(5);
    expect(rows.recordEvent).toMatchObject(
      Array(5).fill({
        recordType: 'EMPLOYEE_ACCESS',
        recordId: 'e1',
        userId: 'boss',
      }),
    );

    const hashes = rows.user.map((u) => u.passwordHash as string);
    expect(secrets).toHaveLength(4);
    for (const secret of secrets) {
      expect(answers.join()).not.toContain(secret);
      expect(logged.join()).not.toContain(secret);
      expect(JSON.stringify(rows)).not.toContain(secret);
    }
    for (const hash of hashes) {
      expect(answers.join()).not.toContain(hash);
      expect(JSON.stringify(rows.recordEvent)).not.toContain(hash);
    }
  });

  it('a phone number in the history is only "changed"', async () => {
    await access('', { signInName: '555 010 7777', role: 'TECHNICIAN' });
    expect(rows.recordEvent[0].new).toMatchObject({ phone: 'changed' });
    expect(JSON.stringify(rows.recordEvent)).not.toContain('5550107777');
    expect((await show()).signInName).toBe('•••• 7777');
  });
});
