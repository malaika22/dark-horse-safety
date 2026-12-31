import { Controller, Get, INestApplication, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import type { AccountStatus, User } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { createHash } from 'crypto';
import request from 'supertest';
import type { App } from 'supertest/types';
import { MobileAuthController } from '../mobile/mobile-auth.controller';
import { MobileAuthService } from '../mobile/mobile-auth.service';
import { MobileClockService } from '../mobile/mobile-clock.service';
import { MobileContext } from '../mobile/mobile-context.service';
import { MobileFleetController } from '../mobile/mobile-fleet.controller';
import { MobileFleetService } from '../mobile/mobile-fleet.service';
import { MobileFormsService } from '../mobile/mobile-forms.service';
import { MobileJobTabsService } from '../mobile/mobile-job-tabs.service';
import { MobileJobsService } from '../mobile/mobile-jobs.service';
import { MobileNotificationsService } from '../mobile/mobile-notifications.service';
import { MobileProfileService } from '../mobile/mobile-profile.service';
import { MobileRoleGuard } from '../mobile/mobile-role.guard';
import { MobileTimeService } from '../mobile/mobile-time.service';
import {
  MobileClockController,
  MobileFormsController,
  MobileJobsController,
  MobileNotificationsController,
  MobileProfileController,
  MobileTimeController,
} from '../mobile/mobile.controllers';
import { PrismaService } from '../prisma/prisma.service';
import { sessionUser, forgetUser } from './session-user';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { AdminGuard, isActiveAdmin, ManagerGuard } from './guards/admin.guard';
import { JwtAuthGuard } from './guards/auth.guards';
import { JwtStrategy } from './strategies/jwt.strategy';
import { TokenService } from './token.service';

const JWT_SECRET = 'unit-test-only-value-'.repeat(2);
const PASSWORD = 'Unit-Test-1!';
const EMAIL = 'person@example.com';
const PHONE_ROUTE = '/mobile/v1/timesheet/edit-reasons';

@Controller('office')
@UseGuards(JwtAuthGuard)
class OfficeController {
  @Get()
  any() {
    return {};
  }
  @Get('admin')
  @UseGuards(AdminGuard)
  admin() {
    return {};
  }
  @Get('manager')
  @UseGuards(ManagerGuard)
  manager() {
    return {};
  }
}

/** The real guards, JWT strategy and phone services; only the database is faked. */
describe('ended means ended', () => {
  let app: INestApplication<App>;
  let tokens: TokenService;
  let user: User | null;
  let employee: Record<string, unknown> | null;
  const findUser = jest.fn(() =>
    Promise.resolve(user && { ...user, employeeProfile: employee }),
  );
  const prisma = {
    user: {
      findUnique: findUser,
      update: jest.fn(({ data }: { data: Partial<User> }) =>
        Promise.resolve({ ...Object.assign(user!, data) }),
      ),
    },
    employee: { findUnique: jest.fn(() => Promise.resolve(employee)) },
    mobileOtpCode: {
      findFirst: jest.fn(),
      update: jest.fn(),
    },
  };

  beforeAll(async () => {
    const config = {
      get: (key: string, fallback?: unknown) =>
        key === 'JWT_SECRET' ? JWT_SECRET : fallback,
    };
    const module = await Test.createTestingModule({
      imports: [PassportModule, JwtModule.register({ secret: JWT_SECRET })],
      controllers: [
        OfficeController,
        AuthController,
        MobileAuthController,
        MobileProfileController,
        MobileClockController,
        MobileJobsController,
        MobileFormsController,
        MobileTimeController,
        MobileNotificationsController,
        MobileFleetController,
      ],
      providers: [
        AuthService,
        TokenService,
        JwtStrategy,
        MobileAuthService,
        MobileContext,
        MobileProfileService,
        MobileClockService,
        MobileJobsService,
        MobileJobTabsService,
        MobileFormsService,
        MobileTimeService,
        MobileNotificationsService,
        MobileFleetService,
        { provide: APP_GUARD, useClass: MobileRoleGuard },
        { provide: ConfigService, useValue: config },
        { provide: PrismaService, useValue: prisma },
      ],
    })
      .useMocker(() => ({}))
      .compile();
    app = module.createNestApplication({ logger: false });
    // One listening port for the whole file. Without it each request opens its own, and under a busy
    // test run a request can land on another worker's app.
    await app.listen(0, '127.0.0.1');
    tokens = module.get(TokenService);
  });
  afterAll(() => app.close());

  beforeEach(() => {
    user = {
      id: 'u1',
      email: EMAIL,
      phone: null,
      role: 'OPERATOR',
      status: 'ACTIVE',
      passwordHash: bcrypt.hashSync(PASSWORD, 4),
      failedLoginAttempts: 0,
      lockedUntil: null,
    } as User;
    employee = {
      id: 'e1',
      userId: 'u1',
      mobileAppAccess: true,
      archivedAt: null,
    };
    forgetUser(prisma, 'u1');
    jest.clearAllMocks();
  });
  afterEach(() => jest.restoreAllMocks());

  /** A change made through the API: the row, then the cache. */
  const change = (data: Partial<User>) => {
    Object.assign(user!, data);
    forgetUser(prisma, 'u1');
  };
  const tokenNow = () => tokens.signAccessToken(user!).accessToken;
  const status = async (path: string, token: string) =>
    (
      await request(app.getHttpServer())
        .get(path)
        .set('Authorization', `Bearer ${token}`)
    ).status;
  const refresh = (token: string) =>
    request(app.getHttpServer())
      .post('/mobile/v1/auth/refresh')
      .set('Authorization', `Bearer ${token}`);
  const login = (password: string) =>
    request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: EMAIL, password });

  it.each<AccountStatus>(['DISABLED', 'INVITED', 'PENDING_PASSWORD'])(
    'a token stops working on web and phone once the account is %s',
    async (ended) => {
      const token = tokenNow();
      change({ role: 'ADMIN' });
      const paths = ['/office', '/office/admin', '/auth/me', PHONE_ROUTE];
      for (const path of paths) expect(await status(path, token)).toBe(200);
      await refresh(token).expect(200);

      change({ status: ended });
      for (const path of paths) expect(await status(path, token)).toBe(401);
      await refresh(token).expect(401);
    },
  );

  it('a token of a deleted user is refused', async () => {
    const token = tokenNow();
    user = null;
    for (const path of ['/office', PHONE_ROUTE])
      expect(await status(path, token)).toBe(401);
  });

  it('a demotion and a promotion count on the next request, with the same token', async () => {
    change({ role: 'ADMIN' });
    const token = tokenNow();
    const seen = async () => [
      await status('/office', token),
      await status('/office/manager', token),
      await status('/office/admin', token),
    ];
    expect(await seen()).toEqual([200, 200, 200]);
    change({ role: 'SUPERVISOR' });
    expect(await seen()).toEqual([200, 200, 403]);
    change({ role: 'OPERATOR' });
    expect(await seen()).toEqual([200, 403, 403]);
    change({ role: 'TECHNICIAN' });
    expect(await seen()).toEqual([403, 403, 403]);
    change({ role: 'ADMIN' });
    expect(await seen()).toEqual([200, 200, 200]);
  });

  it('too many wrong passwords stop new sign-ins, not a session that is already open', async () => {
    change({ role: 'ADMIN' });
    const token = tokenNow();
    for (let i = 0; i < 5; i += 1) await login('wrong');
    expect(user!.status).toBe('LOCKED');
    for (const path of [
      '/office',
      '/office/manager',
      '/office/admin',
      '/auth/me',
      PHONE_ROUTE,
    ])
      expect(await status(path, token)).toBe(200);
    await refresh(token).expect(200);
    await login(PASSWORD).expect(423);
    // As before: a locked admin cannot create accounts.
    expect(await isActiveAdmin(prisma, 'u1')).toBe(false);

    user!.lockedUntil = new Date(Date.now() - 1000);
    await login(PASSWORD).expect(201);
    expect(user!.status).toBe('ACTIVE');
    expect(await isActiveAdmin(prisma, 'u1')).toBe(true);
  });

  it('a phone code signs in during a password lock, and after it', async () => {
    const auth = app.get(MobileAuthService);
    const enter = () => {
      prisma.mobileOtpCode.findFirst.mockResolvedValue({
        id: 'c1',
        attempts: 0,
        createdAt: new Date(0),
        expiresAt: new Date(Date.now() + 60_000),
        codeHash: createHash('sha256').update(`${EMAIL}:12345`).digest('hex'),
      });
      return auth.verifyOtp({
        identifier: EMAIL,
        purpose: 'LOGIN',
        code: '12345',
      });
    };
    change({ status: 'LOCKED', lockedUntil: new Date(Date.now() + 60_000) });
    const locked = (await enter()).data as { accessToken: string };
    expect(await status(PHONE_ROUTE, locked.accessToken)).toBe(200);
    change({ lockedUntil: new Date(Date.now() - 1000) });
    const { accessToken } = (await enter()).data as { accessToken: string };
    expect(await status(PHONE_ROUTE, accessToken)).toBe(200);
  });

  describe('the lookup', () => {
    it('is one read per 30 seconds, and again after a clear', async () => {
      const token = tokenNow();
      const now = jest.spyOn(Date, 'now');
      const start = new Date().getTime();
      now.mockReturnValue(start);
      const read = () => sessionUser(prisma, 'u1');
      expect(await status('/office/manager', token)).toBe(403);
      expect(findUser).toHaveBeenCalledTimes(1);

      user!.status = 'DISABLED';
      now.mockReturnValue(start + 29_999);
      expect(await read()).toMatchObject({ status: 'ACTIVE' });
      expect(findUser).toHaveBeenCalledTimes(1);
      now.mockReturnValue(start + 30_000);
      expect(await read()).toBeNull();
      expect(findUser).toHaveBeenCalledTimes(2);

      user!.status = 'ACTIVE';
      expect(await read()).toBeNull();
      forgetUser(prisma, 'u1');
      expect(await read()).toMatchObject({ status: 'ACTIVE' });
    });

    it('does not keep a read that was under way during a change, nor a failed one', async () => {
      const slow = sessionUser(prisma, 'u1');
      change({ status: 'DISABLED' });
      await slow;
      expect(await sessionUser(prisma, 'u1')).toBeNull();

      change({ status: 'ACTIVE' });
      findUser.mockRejectedValueOnce(new Error('database away'));
      await expect(sessionUser(prisma, 'u1')).rejects.toThrow('database away');
      expect(await sessionUser(prisma, 'u1')).not.toBeNull();
    });
  });

  describe('phone access', () => {
    it.each(['TECHNICIAN', 'OPERATOR', 'SUPERVISOR', 'ADMIN'] as const)(
      'a tied %s gets through',
      async (role) => {
        change({ role });
        expect(await status(PHONE_ROUTE, tokenNow())).toBe(200);
      },
    );

    it.each([
      // Asking for the access is the one thing left to them; an archived person cannot do that either.
      ['with phone access off', { mobileAppAccess: false }, ['/mobile/v1/me/access-requests']],
      ['who is archived', { archivedAt: new Date() }, []],
    ])(
      'every phone route refuses an employee %s, and leaves the switch as it is',
      async (_who, off, asking) => {
        change({ role: 'TECHNICIAN' });
        Object.assign(employee!, off);
        const before = { ...employee };
        const token = tokenNow();
        await refresh(token).expect(403);

        const { router } = app.getHttpAdapter().getInstance() as {
          router: {
            stack: {
              route?: { path: string; methods: Record<string, boolean> };
            }[];
          };
        };
        const routes = router.stack.flatMap(({ route }) =>
          route &&
          route.path.startsWith('/mobile/v1/') &&
          !route.path.startsWith('/mobile/v1/auth/')
            ? [
                {
                  method: Object.keys(route.methods)[0] as 'get',
                  path: route.path.replace(/:\w+/g, 'x'),
                },
              ]
            : [],
        );
        expect(routes.length).toBeGreaterThan(70);
        const open: string[] = [];
        for (const { method, path } of routes) {
          const res = await request(app.getHttpServer())
            [method](path)
            .set('Authorization', `Bearer ${token}`)
            .query({ workOrderId: 'w1', lat: 1, lng: 1 })
            .send({ events: [] });
          if (res.status !== 403) open.push(path);
        }
        expect([...new Set(open)]).toEqual(asking);
        expect(employee).toEqual(before);
      },
    );

    it('an untied office user is refused', async () => {
      employee = null;
      expect(await status(PHONE_ROUTE, tokenNow())).toBe(403);
    });
  });
});
