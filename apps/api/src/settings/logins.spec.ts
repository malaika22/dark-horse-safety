import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { UserRole } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { tmpdir } from 'os';
import request from 'supertest';
import { emptyRows, loginsDb, type Row } from '../../test/logins-db';
import { AuthController } from '../auth/auth.controller';
import { AuthService } from '../auth/auth.service';
import { MailService } from '../auth/mail.service';
import { forgetUser } from '../auth/session-user';
import { JwtStrategy } from '../auth/strategies/jwt.strategy';
import { TokenService } from '../auth/token.service';
import { applyAppSetup } from '../common/app-setup';
import { RecordEventsController } from '../common/record-events.controller';
import { RecordEventsService } from '../common/services/record-events.service';
import { UploadsService } from '../common/services/uploads.service';
import { EmployeeAccessController } from '../hr/employees/employee-access.controller';
import { EmployeeAccessService } from '../hr/employees/employee-access.service';
import { RestrictedService } from '../hr/employees/restricted.service';
import { MobileContext } from '../mobile/mobile-context.service';
import { MobileRoleGuard } from '../mobile/mobile-role.guard';
import { MobileTimeService } from '../mobile/mobile-time.service';
import { MobileTimeController } from '../mobile/mobile.controllers';
import { PrismaService } from '../prisma/prisma.service';
import { LoginsController } from './logins.controller';
import { LoginsService } from './logins.service';
import { OverrideLogService } from './override-log.service';
import { SettingsController } from './settings.controller';
import { SettingsService } from './settings.service';

const db = loginsDb();
const { prisma } = db;

const JWT_SECRET = 'unit-test-only-value-'.repeat(2);
const OWN = 'Unit-Test-Own-1!';
const DAY = 86_400_000;
const OFFICE = {
  firstName: 'Office',
  lastName: 'Person',
  signInName: 'office.person@example.com',
  role: 'OPERATOR',
};

type Login = Row & {
  id: string;
  marks: string[];
  employee: Row | null;
  history: { action: string }[];
};
type Answer = {
  data?: Row;
  error?: { message: string; details?: Row };
};

describe('Settings → Users: the real logins', () => {
  let app: NestExpressApplication;
  const logged: string[] = [];

  beforeAll(async () => {
    const config = {
      get: (key: string, fallback?: unknown) =>
        key === 'JWT_SECRET' ? JWT_SECRET : fallback,
    };
    const module = await Test.createTestingModule({
      imports: [PassportModule, JwtModule.register({ secret: JWT_SECRET })],
      controllers: [
        AuthController,
        MobileTimeController,
        EmployeeAccessController,
        LoginsController,
        SettingsController,
        RecordEventsController,
      ],
      providers: [
        AuthService,
        TokenService,
        JwtStrategy,
        MobileContext,
        MobileTimeService,
        EmployeeAccessService,
        { provide: RestrictedService, useValue: {} },
        LoginsService,
        RecordEventsService,
        { provide: APP_GUARD, useClass: MobileRoleGuard },
        { provide: ConfigService, useValue: config },
        { provide: PrismaService, useValue: prisma },
        { provide: MailService, useValue: {} },
        { provide: UploadsService, useValue: { root: () => tmpdir() } },
        {
          provide: OverrideLogService,
          useValue: {},
        },
        {
          provide: SettingsService,
          useFactory: () => {
            const settings = new SettingsService(prisma as never);
            // Its start-up steps fill tables this test does not have.
            settings.onModuleInit = () => undefined;
            return settings;
          },
        },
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
  });
  afterAll(() => app.close());

  const user = (id: string, role: UserRole, more: Row = {}): Row => ({
    id,
    email: `${id}@example.com`,
    phone: null,
    role,
    status: 'ACTIVE',
    passwordHash: bcrypt.hashSync(OWN, 4),
    googleId: `google-${id}`,
    firstName: 'Qa',
    lastName: id,
    failedLoginAttempts: 0,
    lockedUntil: null,
    lastSignInAt: new Date(),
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
    db.rows = emptyRows();
    db.rows.user = [
      user('boss', 'ADMIN'),
      user('second', 'ADMIN'),
      user('super', 'SUPERVISOR'),
      user('operator', 'OPERATOR'),
      user('tech', 'TECHNICIAN'),
      user('loose', 'OPERATOR'),
      user('waiting', 'TECHNICIAN', {
        status: 'INVITED',
        phone: '15550109999',
        lastSignInAt: null,
      }),
    ];
    db.rows.employee = [
      employee('e1'),
      employee('second-e', { userId: 'second' }),
      employee('super-e', { userId: 'super' }),
      employee('operator-e', { userId: 'operator' }),
      employee('tech-e', { userId: 'tech', mobileAppAccess: true }),
    ];
    for (const { id } of db.rows.user)
      forgetUser(prisma as never, id as string);
    logged.length = 0;
    const log = (...args: unknown[]) => void logged.push(args.join(' '));
    for (const level of ['log', 'warn', 'error', 'debug'] as const) {
      jest.spyOn(console, level).mockImplementation(log);
      jest.spyOn(Logger.prototype, level).mockImplementation(log);
    }
  });
  afterEach(() => jest.restoreAllMocks());

  const row = (id: string) => db.rows.user.find((u) => u.id === id)!;
  const person = (id = 'e1') => db.rows.employee.find((e) => e.id === id)!;
  /** From before anything the test does: a token only knows whole seconds. */
  const tokenOf = (id: string) =>
    app
      .get(JwtService)
      .sign({ sub: id, iat: Math.floor(Date.now() / 1000) - 60 });
  const call = async (
    method: 'get' | 'post',
    path: string,
    body?: object,
    as = 'boss',
  ) => {
    const res = await request(app.getHttpServer())
      [method](path)
      .set('Authorization', as ? `Bearer ${tokenOf(as)}` : '')
      .send(body);
    return { status: res.status, ...(res.body as Answer), text: res.text };
  };
  const change = (id: string, action: string, body: object = {}) =>
    call('post', `/settings/logins/${id}/${action}`, body);
  const show = async (id: string) =>
    (await call('get', `/settings/logins/${id}`)).data as Login;
  const list = async (query = '') => {
    const res = await call('get', `/settings/logins${query}`);
    expect(res.status).toBe(200);
    return res.data as {
      items: Login[];
      total: number;
      summary: { total: number; needAttention: number; marks: Row };
    };
  };
  const ids = async (query = '') => (await list(query)).items.map((i) => i.id);
  const events = () => db.rows.recordEvent.map((e) => e.action);
  const signIn = (id: string, password = OWN) =>
    call('post', '/auth/login', { email: row(id).email, password }, '');
  /** May this person's old token still be used? */
  const inside = async (id: string) =>
    (await call('get', '/auth/me', undefined, id)).status === 200;

  it.each([
    ['get', ''],
    ['post', ''],
    ['get', '/loose'],
    ['post', '/loose/reset'],
    ['post', '/loose/disable'],
    ['post', '/loose/enable'],
    ['post', '/loose/role'],
    ['post', '/loose/tie'],
    ['post', '/loose/untie'],
    ['post', '/waiting/refuse'],
  ] as const)('%s /settings/logins%s is for admins only', async (verb, end) => {
    const before = JSON.stringify(db.rows);
    const path = `/settings/logins${end}`;
    for (const id of ['super', 'operator', 'tech'])
      expect((await call(verb, path, {}, id)).status).toBe(403);
    expect((await call(verb, path, {}, '')).status).toBe(401);
    expect(JSON.stringify(db.rows)).toBe(before);
  });

  it('the old list is gone from the API', async () => {
    for (const path of ['users', 'roles', 'teams'])
      expect((await call('get', `/settings/access/${path}`)).status).toBe(404);
  });

  it('pickers get the names of working logins only', async () => {
    row('super').status = 'DISABLED';
    const res = await call('get', '/settings/staff-names', undefined, 'boss');
    expect(res.data).toEqual({
      items: ['boss', 'loose', 'operator', 'second', 'tech'].map((id) => ({
        id,
        name: `QA ${id.toUpperCase()}`,
      })),
    });
    expect(
      (await call('get', '/settings/staff-names', undefined, 'operator'))
        .status,
    ).toBe(200);
  });

  describe('the list', () => {
    it('has every login, with its employee or none', async () => {
      const { items, total, summary } = await list();
      expect(total).toBe(db.rows.user.length);
      expect(summary.total).toBe(total);
      const of = (id: string) => items.find((i) => i.id === id)!;
      expect(of('tech')).toMatchObject({
        name: 'Qa tech',
        signInName: 'tech@example.com',
        role: 'TECHNICIAN',
        status: 'ACTIVE',
        employee: { id: 'tech-e', code: 'EMP-tech-e', name: 'New Person' },
        marks: [],
        self: false,
      });
      expect(of('loose').employee).toBeNull();
      expect(of('boss').self).toBe(true);
    });

    it('never has a password hash, a Google id, a token or a code', async () => {
      await change('loose', 'reset');
      db.rows.passwordResetToken = [{ id: 'r', tokenHash: 'reset-hash' }];
      const { text } = await call('get', '/settings/logins');
      const one = await call('get', '/settings/logins/loose');
      const secrets = [
        ...db.rows.user.flatMap((u) => [u.passwordHash, u.googleId]),
        ...db.rows.mobileOtpCode.map((r) => r.codeHash).filter(Boolean),
        'reset-hash',
      ];
      expect(secrets.length).toBeGreaterThan(14);
      for (const secret of secrets) {
        expect(text).not.toContain(secret);
        expect(one.text).not.toContain(secret);
      }
      expect(text + one.text).not.toMatch(/passwordHash|googleId|codeHash/);
    });

    it('marks what needs attention and puts it first, on every page', async () => {
      const ago = (days: number) => new Date(Date.now() - days * DAY);
      const invited = { status: 'INVITED', passwordHash: null };
      const tied = (id: string) =>
        db.rows.employee.push(employee(`${id}-e`, { userId: id }));
      db.rows.user = [
        user('old-invite', 'OPERATOR', { ...invited, createdAt: ago(8) }),
        user('new-invite', 'OPERATOR', { ...invited, createdAt: ago(1) }),
        user('unused', 'OPERATOR', { lastSignInAt: null }),
        user('off', 'OPERATOR', { status: 'DISABLED', lastSignInAt: null }),
        ...db.rows.user,
      ];
      for (const id of ['old-invite', 'new-invite', 'unused', 'boss']) tied(id);
      const { items, summary } = await list();
      const marked = Object.fromEntries(items.map((i) => [i.id, i.marks]));
      expect(marked).toMatchObject({
        waiting: ['WAITING', 'NO_EMPLOYEE'],
        loose: ['NO_EMPLOYEE'],
        unused: ['NEVER_SIGNED_IN'],
        'old-invite': ['INVITED_LONG_AGO'],
        'new-invite': [],
        off: [],
        boss: [],
      });
      expect(summary).toMatchObject({
        needAttention: 4,
        marks: {
          WAITING: 1,
          NO_EMPLOYEE: 2,
          NEVER_SIGNED_IN: 1,
          INVITED_LONG_AGO: 1,
        },
      });
      const all = items.map((i) => i.id);
      expect(items.slice(0, 4).every((i) => i.marks.length)).toBe(true);
      expect(items.slice(4).some((i) => i.marks.length)).toBe(false);
      // The second page has the last marked one and the first others.
      const paged = [1, 2, 3, 4].map((n) => ids(`?page=${n}&pageSize=3`));
      expect((await Promise.all(paged)).flat()).toEqual(all);
    });

    it('is filtered and searched on the server', async () => {
      row('super').lockedUntil = new Date(Date.now() + DAY);
      row('super').status = 'LOCKED';
      row('operator').status = 'LOCKED';
      row('operator').lockedUntil = new Date(Date.now() - 1);
      person('tech-e').displayName = 'FIELD, ANN';
      expect(await ids('?state=LOCKED')).toEqual(['super']);
      expect(await ids('?state=ACTIVE&role=OPERATOR')).toEqual([
        'loose',
        'operator',
      ]);
      expect(await ids('?state=WAITING')).toEqual(['waiting']);
      expect(await ids('?employee=none')).toEqual(['waiting', 'loose', 'boss']);
      expect(await ids('?q=ann%20field')).toEqual(['tech']);
      expect(await ids('?q=LOOSE@example')).toEqual(['loose']);
      expect(await ids('?q=555%20010')).toEqual(['waiting']);
      expect(await ids('?q=nobody')).toEqual([]);
      for (const bad of ['role=BOSS', 'state=ON', 'employee=e1'])
        expect((await call('get', `/settings/logins?${bad}`)).status).toBe(400);
    });

    it('shows the address of a sign-up nobody approved', async () => {
      const seen = async () => (await show('waiting')).signInName;
      expect(await seen()).toBe('waiting@example.com');
      await change('waiting', 'refuse');
      expect(await seen()).toBe('waiting@example.com');
    });
  });

  // The same action on a login with an employee and on one without.
  describe.each([
    ['with an employee', 'operator', 'EMPLOYEE_ACCESS', 'operator-e'],
    ['without an employee', 'loose', 'LOGIN', 'loose'],
  ])('a login %s', (_what, id, recordType, recordId) => {
    const oneEvent = (action: string, more: Row = {}) => {
      expect(db.rows.recordEvent).toHaveLength(1);
      expect(db.rows.recordEvent[0]).toMatchObject({
        recordType,
        recordId,
        action,
        userId: 'boss',
        ...more,
      });
    };

    it('is turned off: refused on the next request, everywhere', async () => {
      db.rows.passwordResetToken = [{ id: 'l1', userId: id, usedAt: null }];
      expect(await inside(id)).toBe(true);
      const res = await change(id, 'disable', { reason: ' Left ' });
      expect(res.data).toMatchObject({ status: 'DISABLED', marks: [] });
      expect(await inside(id)).toBe(false);
      expect((await signIn(id)).status).toBe(403);
      expect(db.rows.passwordResetToken[0].usedAt).toBeInstanceOf(Date);
      oneEvent('DISABLE', { reason: 'Left' });
      expect((await change(id, 'disable')).status).toBe(409);
      expect(events()).toHaveLength(1);
    });

    it('is turned on again, with a new sign-in', async () => {
      Object.assign(row(id), { status: 'DISABLED' });
      const res = await change(id, 'enable');
      expect(res.data).toMatchObject({ status: 'ACTIVE' });
      expect((await signIn(id)).status).toBe(201);
      oneEvent('ENABLE');
      expect((await change(id, 'enable')).status).toBe(409);
    });

    it('gets a new temporary password, shown once', async () => {
      const res = await change(id, 'reset');
      expect(res.status).toBe(201);
      const secret = res.data!.temporaryPassword as string;
      expect(secret).toMatch(/^([a-z2-9]{4}-){3}[a-z2-9]{4}$/);
      expect(await inside(id)).toBe(false);
      expect((await signIn(id)).status).toBe(401);
      expect((await signIn(id, secret)).status).toBe(403);
      oneEvent('RESET_PASSWORD');
      const shown = await call('get', `/settings/logins/${id}`);
      expect(shown.data).toMatchObject({
        status: 'PENDING_PASSWORD',
        temporaryPasswordUntil: expect.any(String) as string,
      });
      for (const text of [shown.text, logged.join(), JSON.stringify(db.rows)])
        expect(text).not.toContain(secret);
    });

    it('gets another role at once', async () => {
      const mayManage = async () =>
        (await call('get', '/settings/logins', undefined, id)).status;
      expect(await mayManage()).toBe(403);
      const res = await change(id, 'role', { role: 'ADMIN' });
      expect(res.data).toMatchObject({
        role: 'ADMIN',
        history: [{ oldRole: 'OPERATOR', newRole: 'ADMIN' }],
      });
      expect(await mayManage()).toBe(200);
      oneEvent('CHANGE_ROLE');
      expect((await change(id, 'role', { role: 'BOSS' })).status).toBe(400);
    });
  });

  it('a technician role needs an employee', async () => {
    const role = { role: 'TECHNICIAN' };
    expect((await change('loose', 'role', role)).status).toBe(400);
    expect((await change('operator', 'role', role)).status).toBe(201);
    expect(events()).toEqual(['CHANGE_ROLE']);
  });

  it('a locked admin can look but not change', async () => {
    Object.assign(row('boss'), { status: 'LOCKED' });
    expect((await list()).total).toBe(7);
    expect((await change('loose', 'disable')).status).toBe(403);
    expect((await call('post', '/settings/logins', OFFICE)).status).toBe(403);
  });

  describe('admins are protected', () => {
    // An admin with an employee (either page) and one without.
    const actions = [
      ['disable', {}],
      ['role', { role: 'OPERATOR' }],
      ['reset', {}],
    ] as const;
    const places = [
      ['the employee page', 'second', '/hr/employees/second-e/login'],
      ['Settings → Users', 'second', '/settings/logins/second'],
      ['Settings → Users, no employee', 'third', '/settings/logins/third'],
    ] as const;
    const cases = places.flatMap(([place, id, path]) =>
      actions.map(([action, body]) => [place, action, id, path, body] as const),
    );

    it.each(cases)(
      'when only one is left, on %s: %s',
      async (_place, action, id, path, body) => {
        db.rows.user = db.rows.user.filter((u) => u.id !== 'second');
        db.rows.user.push(user(id, 'ADMIN'));
        // Someone else turns the acting admin off at the same moment.
        const lock = jest.spyOn(prisma, '$queryRaw').mockImplementation(() => {
          row('boss').status = 'DISABLED';
          return Promise.resolve([]);
        });
        const res = await call('post', `${path}/${action}`, body);
        expect(res.status).toBe(409);
        expect(res.error!.message).toMatch(/last active admin/);
        expect(lock).toHaveBeenCalledTimes(1);
        expect(row(id)).toMatchObject({ role: 'ADMIN', status: 'ACTIVE' });
        expect(events()).toEqual([]);
      },
    );

    it.each(actions)('from themselves: %s', async (action, body) => {
      for (const tied of [false, true]) {
        person().userId = tied ? 'boss' : null;
        expect((await change('boss', action, body)).status).toBe(400);
      }
      expect(row('boss')).toMatchObject({ role: 'ADMIN', status: 'ACTIVE' });
      expect(events()).toEqual([]);
    });
  });

  describe('tying a login to an employee', () => {
    const tie = (id: string, employeeId: string) =>
      change(id, 'tie', { employeeId });

    it('is done by choice, then the login is that employee’s', async () => {
      const res = await tie('loose', 'e1');
      expect(res.data).toMatchObject({
        employee: { id: 'e1' },
        marks: [],
        phoneApp: false,
        history: [{ action: 'TIE_LOGIN' }],
      });
      expect(person().userId).toBe('loose');
      expect(db.rows.recordEvent).toMatchObject([
        { recordType: 'EMPLOYEE_ACCESS', recordId: 'e1', action: 'TIE_LOGIN' },
      ]);
      // The employee page has it too.
      const page = await call('get', '/hr/employees/e1/login');
      expect(page.data).toMatchObject({ signInName: 'loose@example.com' });
    });

    it('is refused for a taken, archived, EXT- or unknown one', async () => {
      db.rows.employee.push(
        employee('old', { archivedAt: new Date() }),
        employee('ext', { code: 'EXT-SOMEONE' }),
      );
      const before = JSON.stringify(db.rows);
      expect((await tie('loose', 'tech-e')).status).toBe(409);
      expect((await tie('loose', 'old')).status).toBe(400);
      expect((await tie('loose', 'ext')).status).toBe(400);
      expect((await tie('loose', 'nobody')).status).toBe(404);
      expect((await tie('nobody', 'e1')).status).toBe(404);
      // Already tied, or never checked by anyone.
      expect((await tie('tech', 'e1')).status).toBe(409);
      expect((await tie('waiting', 'e1')).status).toBe(409);
      expect(JSON.stringify(db.rows)).toBe(before);
    });

    it('is never offered because of a name or email', async () => {
      Object.assign(person(), {
        firstName: 'Qa',
        lastName: 'loose',
        email: 'loose@example.com',
      });
      const { text } = await call('get', '/settings/logins/loose');
      expect(text).not.toContain('"e1"');
    });

    it('is undone at once, on the phone too', async () => {
      const phone = '/mobile/v1/timesheet/edit-reasons';
      const onPhone = async () =>
        (await call('get', phone, undefined, 'tech')).status;
      // This one reads the employee, which the fake answers without the rest of the timesheet.
      const actor = () => app.get(MobileContext).actor('tech');
      expect(await onPhone()).toBe(200);
      expect((await actor()).employee.id).toBe('tech-e');
      db.rows.mobileDevice = [
        { userId: 'tech', deviceId: 'd1', pushToken: 'p', pushEnabled: true },
      ];
      const res = await change('tech', 'untie');
      expect(res.data).toMatchObject({
        employee: null,
        marks: ['NO_EMPLOYEE'],
        history: [{ action: 'UNTIE_LOGIN' }],
      });
      await expect(actor()).rejects.toMatchObject({
        response: { code: 'EMPLOYEE_NOT_LINKED' },
      });
      expect(person('tech-e')).toMatchObject({
        userId: null,
        mobileAppAccess: false,
      });
      expect(db.rows.mobileDevice[0].pushToken).toBeNull();
      expect((await change('tech', 'untie')).status).toBe(409);

      // Tied to the right one, a technician has the phone again, and the login keeps its whole history.
      expect((await tie('tech', 'e1')).data).toMatchObject({
        phoneApp: true,
        history: [{ action: 'TIE_LOGIN' }, { action: 'UNTIE_LOGIN' }],
      });
      expect(events()).toEqual(['UNTIE_LOGIN', 'TIE_LOGIN']);
    });
  });

  describe('a login for someone who is not an employee', () => {
    const create = (more: object = {}) =>
      call('post', '/settings/logins', { ...OFFICE, ...more });

    it('gets the one-time password and no employee', async () => {
      const people = JSON.stringify(db.rows.employee);
      const res = await create({ firstName: ' Office ' });
      expect(res.status).toBe(201);
      const secret = res.data!.temporaryPassword as string;
      expect(res.text.split(secret)).toHaveLength(2);
      const made = db.rows.user.at(-1)!;
      expect(made).toMatchObject({
        firstName: 'Office',
        role: 'OPERATOR',
        status: 'PENDING_PASSWORD',
      });
      expect(JSON.stringify(db.rows.employee)).toBe(people);
      expect(db.rows.recordEvent).toMatchObject([
        { recordType: 'LOGIN', recordId: made.id, action: 'CREATE_LOGIN' },
      ]);
      expect(JSON.stringify(db.rows) + logged.join()).not.toContain(secret);
      expect((await signIn(made.id as string, secret)).status).toBe(403);
    });

    it('is refused for a technician, a used address or a missing name', async () => {
      const before = JSON.stringify(db.rows);
      const technician = await create({ role: 'TECHNICIAN' });
      expect(technician.status).toBe(400);
      expect(technician.text).toMatch(/employee's page/);
      const used = { signInName: 'LOOSE@example.com' };
      expect((await create(used)).status).toBe(409);
      expect((await create({ signInName: '555 010 9999' })).status).toBe(409);
      expect((await create({ firstName: ' ' })).status).toBe(400);
      expect((await create({ signInName: 'nobody' })).status).toBe(400);
      expect(JSON.stringify(db.rows)).toBe(before);
    });
  });

  describe('a waiting sign-up', () => {
    it('cannot be let in by a side door', async () => {
      const before = JSON.stringify(db.rows);
      for (const [action, body] of [
        ['reset', {}],
        ['disable', {}],
        ['role', { role: 'OPERATOR' }],
        ['tie', { employeeId: 'e1' }],
      ] as const)
        expect((await change('waiting', action, body)).status).toBe(409);
      expect(JSON.stringify(db.rows)).toBe(before);
    });

    it('is refused: turned off, kept, with one event', async () => {
      db.rows.invite = [
        { id: 'i', email: 'waiting@example.com', status: 'PENDING' },
      ];
      const kept = { ...row('waiting') };
      const res = await change('waiting', 'refuse', { reason: 'Unknown' });
      expect(res.data).toMatchObject({
        status: 'DISABLED',
        refusedSignUp: true,
        marks: [],
      });
      expect(row('waiting')).toEqual({ ...kept, status: 'DISABLED' });
      expect(db.rows.invite[0].status).toBe('REVOKED');
      expect((await signIn('waiting')).status).toBe(403);
      expect(db.rows.recordEvent).toMatchObject([
        {
          recordType: 'LOGIN',
          recordId: 'waiting',
          action: 'REFUSE_SIGN_UP',
          reason: 'Unknown',
        },
      ]);
      expect((await change('waiting', 'refuse')).status).toBe(404);
      expect(
        (await change('waiting', 'tie', { employeeId: 'e1' })).status,
      ).toBe(409);
      expect(events()).toHaveLength(1);
    });

    it('turned on after a refusal only waits again', async () => {
      await change('waiting', 'refuse');
      const res = await change('waiting', 'enable');
      expect(res.data).toMatchObject({
        status: 'WAITING',
        refusedSignUp: false,
      });
      // The password chosen by whoever signed up still opens nothing.
      expect((await signIn('waiting')).status).toBe(403);
      const approve = await call('post', '/hr/employees/e1/login/approve', {
        signUpId: 'waiting',
        signInName: 'waiting@example.com',
        role: 'TECHNICIAN',
      });
      expect(approve.status).toBe(201);
      // Approved: from now on, off and on is off and on.
      await change('waiting', 'disable');
      row('waiting').passwordHash = 'x';
      db.rows.mobileOtpCode = db.rows.mobileOtpCode.filter(
        (r) => r.purpose !== 'TEMP_PASSWORD',
      );
      expect((await change('waiting', 'enable')).data).toMatchObject({
        status: 'ACTIVE',
      });
      expect((await show('waiting')).history.map((e) => e.action)).toEqual([
        'ENABLE',
        'DISABLE',
        'APPROVE_SIGN_UP',
        'ENABLE',
        'REFUSE_SIGN_UP',
      ]);
    });

    it('only a waiting one can be refused', async () => {
      for (const id of ['loose', 'tech', 'boss', 'nobody'])
        expect((await change(id, 'refuse')).status).toBe(404);
      expect(events()).toEqual([]);
    });
  });

  it('an invite that was never used is turned on only as an invite', async () => {
    Object.assign(row('loose'), {
      status: 'DISABLED',
      passwordHash: null,
      googleId: null,
    });
    expect((await change('loose', 'enable')).data).toMatchObject({
      status: 'INVITED',
    });
  });

  it('no event has a secret or a phone number', async () => {
    const answers = [
      await call('post', '/settings/logins', {
        ...OFFICE,
        signInName: '555 010 7777',
      }),
      await change('loose', 'reset'),
      await change('tech', 'reset'),
    ];
    const stored = JSON.stringify(db.rows.recordEvent);
    expect(events()).toEqual([
      'CREATE_LOGIN',
      'RESET_PASSWORD',
      'RESET_PASSWORD',
    ]);
    for (const { data } of answers)
      expect(stored).not.toContain(data!.temporaryPassword);
    for (const { passwordHash } of db.rows.user)
      expect(stored).not.toContain(passwordHash);
    expect(stored).not.toContain('5550107777');
    const history = '/history/LOGIN/loose';
    expect((await call('get', history, undefined, 'super')).status).toBe(403);
    expect((await call('get', history)).data).toMatchObject({ total: 1 });
  });
});
