import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { spawnSync } from 'child_process';
import { resolve } from 'path';
import { MobileAuthService } from '../mobile/mobile-auth.service';
import { MobileSettingsLink } from '../mobile/mobile-settings-link.service';
import { MobileContext } from '../mobile/mobile-context.service';
import type { UploadsService } from '../common/services/uploads.service';
import type { PrismaService } from '../prisma/prisma.service';
import { AuthService } from './auth.service';
import { MailService } from './mail.service';
import { TokenService } from './token.service';

type Row = Record<string, unknown>;
type Query = { where: Row };
type Write = Query & { data: Row };

const EMAIL = 'tech.person@example.com';
const PASSWORD = 'Unit-Test-1!';
const NEW_PASSWORD = 'Unit-Test-2!';

/** In-memory table with the few lookups these services use. */
function table(rows: Row[]) {
  const matches = (row: Row, where: Row): boolean =>
    Object.entries(where).every(([key, want]) => {
      if (key === 'OR') return (want as Row[]).some((w) => matches(row, w));
      if (want === undefined) return true;
      const test: { in?: unknown[]; gt?: Date } = want ?? {};
      if (test.in) return test.in.includes(row[key]);
      if (test.gt) return (row[key] as Date) > test.gt;
      return (row[key] ?? null) === want;
    });
  const find = ({ where }: Query) =>
    Promise.resolve([...rows].reverse().find((r) => matches(r, where)) ?? null);
  const update = jest.fn(async (args: Write) => {
    const row = await find(args);
    return { ...Object.assign(row!, args.data) };
  });
  return {
    rows,
    // Only used here for accounts that already exist.
    upsert: ({ where, update: data }: Query & { update: Row }) =>
      update({ where, data }),
    findUnique: jest.fn(find),
    findFirst: jest.fn(find),
    findMany: jest.fn(({ where }: Query) =>
      Promise.resolve(rows.filter((r) => matches(r, where))),
    ),
    create: jest.fn(({ data }: Pick<Write, 'data'>) => {
      const row = {
        id: `r${rows.length + 1}`,
        createdAt: new Date(),
        attempts: 0,
        failedLoginAttempts: 0,
        ...data,
      };
      rows.push(row);
      return Promise.resolve({ ...row });
    }),
    update,
  };
}

function setup(users: Row[] = [], employees: Row[] = []) {
  const user = table(users);
  const resets = table([]);
  const prisma = {
    user,
    employee: table(employees),
    invite: table([]),
    mobileOtpCode: table([]),
    passwordResetToken: {
      ...resets,
      findUnique: async (args: Query) => {
        const row = await resets.findUnique(args);
        return (
          row && {
            ...row,
            user: await user.findUnique({ where: { id: row.userId } }),
          }
        );
      },
    },
    $transaction: (work: unknown[] | ((tx: unknown) => unknown)): unknown =>
      typeof work === 'function' ? work(prisma) : Promise.all(work),
  };
  const db = prisma as unknown as PrismaService;
  const config = {
    get: (_key: string, fallback?: unknown) => fallback,
  } as unknown as ConfigService;
  const tokens = new TokenService(
    new JwtService({ secret: 'unit-test-only-value-'.repeat(2) }),
    config,
  );
  const mail = {
    sendPasswordReset: jest.fn().mockResolvedValue({ sent: true }),
    sendInvite: jest.fn().mockResolvedValue({ sent: true }),
    notifyInviteRequest: jest.fn(),
    sendCrmEmail: jest.fn(),
  };
  const mailer = mail as unknown as MailService;
  return {
    prisma,
    mail,
    auth: new AuthService(db, tokens, mailer, config),
    mobile: new MobileAuthService(db, tokens, mailer, new MobileSettingsLink(db)),
    context: new MobileContext(
      db,
      {} as MobileSettingsLink,
      {} as UploadsService,
    ),
  };
}

const account = (status: string, more: Row = {}): Row => ({
  id: 'u1',
  email: EMAIL,
  phone: null,
  role: 'TECHNICIAN',
  status,
  failedLoginAttempts: 0,
  lockedUntil: null,
  googleId: null,
  passwordHash: bcrypt.hashSync(PASSWORD, 4),
  ...more,
});
const google = { googleId: 'g1', email: EMAIL, firstName: 'T' };
/** The code or link token out of the last mail. */
const otpIn = (mail: ReturnType<typeof setup>['mail']) =>
  /\d{5}(?=<)/.exec(
    (mail.sendCrmEmail.mock.lastCall as [{ bodyHtml: string }])[0].bodyHtml,
  )![0];
const tokenIn = (send: jest.Mock) =>
  new URL((send.mock.lastCall as string[])[1]).searchParams.get('token')!;
const newPassword = (token: string) => ({
  token,
  password: NEW_PASSWORD,
  confirmPassword: NEW_PASSWORD,
});

describe('a self-made or disabled account stays shut', () => {
  const signUp = async () => {
    const s = setup();
    await s.auth.register({
      email: EMAIL,
      password: PASSWORD,
      confirmPassword: PASSWORD,
      role: 'technician',
    });
    return { ...s, user: s.prisma.user.rows[0] };
  };

  it('sign-up cannot sign in by password, code, refresh or Google', async () => {
    const { auth, mobile, mail, user } = await signUp();
    await expect(
      auth.login({ email: EMAIL, password: PASSWORD }),
    ).rejects.toThrow(/waiting for the office/);
    await mobile.requestOtp({ identifier: EMAIL, purpose: 'LOGIN' });
    await expect(
      mobile.verifyOtp({
        identifier: EMAIL,
        purpose: 'LOGIN',
        code: otpIn(mail),
      }),
    ).rejects.toThrow('Account is not active.');
    await expect(mobile.refresh(user.id as string)).rejects.toThrow(
      'Account is not active.',
    );
    await expect(auth.upsertGoogleUser(google)).rejects.toThrow(
      /waiting for the office/,
    );
    expect(user.status).toBe('INVITED');
  });

  it.each(['INVITED', 'DISABLED'])(
    'too many wrong passwords and a finished lock do not open a %s account',
    async (status) => {
      const user = account(status);
      const { auth } = setup([user]);
      for (let i = 0; i < 5; i += 1)
        await expect(
          auth.login({ email: EMAIL, password: 'wrong' }),
        ).rejects.toThrow();
      expect(user).toMatchObject({
        status,
        lockedUntil: expect.any(Date) as Date,
      });
      user.lockedUntil = new Date(Date.now() - 1000);
      await expect(
        auth.login({ email: EMAIL, password: PASSWORD }),
      ).rejects.toMatchObject({ status: 403 });
      expect(user.status).toBe(status);
    },
  );

  it.each(['INVITED', 'DISABLED'])(
    'asking for a reset sends nothing to a %s account, with the same answer as for an unknown email',
    async (status) => {
      const { auth, mobile, mail, prisma } = setup([account(status)]);
      for (const ask of ['forgotPassword', 'resendReset'] as const)
        expect(await auth[ask]({ email: EMAIL })).toEqual(
          await auth[ask]({ email: 'nobody@example.com' }),
        );
      const otp = (identifier: string) =>
        mobile.requestOtp({ identifier, purpose: 'RESET_PASSWORD' });
      expect(await otp(EMAIL)).toEqual(await otp('nobody@example.com'));
      expect(prisma.passwordResetToken.rows).toHaveLength(0);
      expect(prisma.mobileOtpCode.rows).toHaveLength(0);
      expect(mail.sendPasswordReset).not.toHaveBeenCalled();
      expect(mail.sendCrmEmail).not.toHaveBeenCalled();
    },
  );

  it.each(['INVITED', 'DISABLED'])(
    'a reset already under way is refused once the account is %s',
    async (status) => {
      const user = account('ACTIVE');
      const { auth, mobile, mail } = setup([user]);
      const reset = { identifier: EMAIL, purpose: 'RESET_PASSWORD' as const };
      await auth.forgotPassword({ email: EMAIL });
      await mobile.requestOtp(reset);
      const code = otpIn(mail);
      const before = { ...user, status };

      user.status = status;
      await expect(
        auth.resetPassword(newPassword(tokenIn(mail.sendPasswordReset))),
      ).rejects.toThrow('Reset link is invalid or expired');
      await expect(mobile.verifyOtp({ ...reset, code })).rejects.toThrow(
        'The code is incorrect or has expired.',
      );
      expect(user).toEqual(before);
    },
  );

  it.each(['INVITED', 'DISABLED'])(
    'a mobile reset token is refused once the account is %s',
    async (status) => {
      const user = account('ACTIVE');
      const { mobile, mail } = setup([user]);
      const reset = { identifier: EMAIL, purpose: 'RESET_PASSWORD' as const };
      await mobile.requestOtp(reset);
      const res = await mobile.verifyOtp({ ...reset, code: otpIn(mail) });
      const { resetToken } = res.data as { resetToken: string };
      user.status = status;
      const before = { ...user };
      const attempt = () =>
        mobile.resetPassword({ resetToken, newPassword: NEW_PASSWORD });
      await expect(attempt()).rejects.toThrow('The reset link has expired.');
      expect(user).toEqual(before);

      user.status = 'ACTIVE';
      await attempt();
      expect(
        bcrypt.compareSync(NEW_PASSWORD, user.passwordHash as string),
      ).toBe(true);
    },
  );

  it.each(['ACTIVE', 'LOCKED'])(
    'a reset still works for a %s account',
    async (status) => {
      const user = account(status);
      const { auth, mail } = setup([user]);
      await auth.forgotPassword({ email: EMAIL });
      await auth.resetPassword(newPassword(tokenIn(mail.sendPasswordReset)));
      expect(user.status).toBe('ACTIVE');
      await auth.login({ email: EMAIL, password: NEW_PASSWORD });
    },
  );
});

describe('invites', () => {
  const accept = (s: ReturnType<typeof setup>, inviteToken: string) =>
    s.auth.acceptInvite({
      inviteToken,
      password: NEW_PASSWORD,
      confirmPassword: NEW_PASSWORD,
    });
  const admin = { id: 'admin', role: 'ADMIN', status: 'ACTIVE' };

  it('an old invite cannot reopen a disabled account; an admin sending it again can', async () => {
    const user = account('INVITED', { role: 'OPERATOR' });
    const s = setup([user, admin]);
    await s.auth.resendInvite({ email: EMAIL }, 'admin');
    user.status = 'DISABLED';
    await expect(accept(s, tokenIn(s.mail.sendInvite))).rejects.toThrow(
      'This invite link has expired',
    );
    await s.auth.resendInvite({ email: EMAIL });
    expect(s.mail.sendInvite).toHaveBeenCalledTimes(1);
    expect(user.status).toBe('DISABLED');

    await s.auth.resendInvite({ email: EMAIL }, 'admin');
    await accept(s, tokenIn(s.mail.sendInvite));
    expect(user.status).toBe('ACTIVE');
  });

  it('needs a real token, and keeps a self-made technician a technician', async () => {
    const user = account('INVITED');
    const s = setup([user, admin]);
    await s.auth.resendInvite({ email: EMAIL }, 'admin');
    await expect(accept(s, 'f'.repeat(64))).rejects.toThrow(/expired/);
    expect(user.status).toBe('INVITED');
    await accept(s, tokenIn(s.mail.sendInvite));
    expect(user).toMatchObject({ status: 'ACTIVE', role: 'TECHNICIAN' });
  });
});

describe('Google sign-in', () => {
  it('refuses an unknown email and creates nobody', async () => {
    const { auth, prisma } = setup();
    await expect(auth.upsertGoogleUser(google)).rejects.toThrow(
      /not recognised/,
    );
    expect(prisma.user.rows).toHaveLength(0);
  });

  it.each(['INVITED', 'LOCKED', 'DISABLED', 'PENDING_PASSWORD'])(
    'refuses and does not change a %s account',
    async (status) => {
      const user = account(status);
      const before = { ...user };
      const { auth } = setup([user]);
      await expect(auth.upsertGoogleUser(google)).rejects.toMatchObject({
        status: 403,
      });
      expect(user).toEqual(before);
    },
  );

  it('signs in an active account', async () => {
    const user = account('ACTIVE', { role: 'OPERATOR' });
    const { auth } = setup([user]);
    const res = await auth.upsertGoogleUser(google);
    expect(res.data.tokens.accessToken).toBeTruthy();
    expect(user).toMatchObject({ googleId: 'g1', status: 'ACTIVE' });
  });
});

describe('mobile routes need an employee tied by id', () => {
  const lookalike = (more: Row = {}): Row => ({
    id: 'e1',
    email: EMAIL,
    firstName: 'T',
    lastName: 'Person',
    userId: null,
    mobileAppAccess: true,
    archivedAt: null,
    ...more,
  });

  it.each(['TECHNICIAN', 'OPERATOR'])(
    'refuses an untied %s, without matching by email or name or adding an employee',
    async (role) => {
      const employee = lookalike();
      const { context, prisma } = setup(
        [account('ACTIVE', { role, firstName: 'T', lastName: 'Person' })],
        [employee],
      );
      await expect(context.actor('u1')).rejects.toMatchObject({
        response: {
          code: 'EMPLOYEE_NOT_LINKED',
          message: expect.stringMatching(/Ask the office/) as string,
        },
      });
      expect(prisma.employee.rows).toEqual([lookalike()]);
      expect(prisma.employee.create).not.toHaveBeenCalled();
      expect(prisma.employee.update).not.toHaveBeenCalled();
    },
  );

  it('keeps working for a tied technician', async () => {
    const { context } = setup(
      [account('ACTIVE')],
      [lookalike({ userId: 'u1' })],
    );
    expect((await context.actor('u1')).employee.id).toBe('e1');
  });
});

describe('nothing secret in the log', () => {
  const logged: string[] = [];
  beforeEach(() => {
    logged.length = 0;
    for (const level of ['log', 'warn', 'error'] as const)
      jest
        .spyOn(Logger.prototype, level)
        .mockImplementation((...args: unknown[]) => {
          logged.push(args.join(' '));
        });
  });
  afterEach(() => jest.restoreAllMocks());

  const send = async (provider?: () => Promise<unknown>) => {
    const config = {
      get: (key: string, fallback?: unknown) =>
        key === 'ADMIN_EMAIL' ? 'boss@example.com' : fallback,
    } as unknown as ConfigService;
    const mail = new MailService(config);
    if (provider) Object.assign(mail, { smtp: { sendMail: provider } });
    const link = 'https://app.example.com/x?token=SECRET-TOKEN';
    await mail.sendPasswordReset(EMAIL, link);
    await mail.sendInvite(EMAIL, link);
    await mail.notifyInviteRequest(EMAIL);
    await mail.sendCrmEmail({
      to: EMAIL,
      subject: `Code 12345 for ${EMAIL}`,
      title: 'x',
      bodyHtml: '12345',
      kind: 'mobile-otp',
    });
    return logged.join('\n');
  };

  it.each([
    ['no provider', undefined],
    ['a working provider', () => Promise.resolve()],
    [
      'a failing provider',
      () =>
        Promise.reject(new Error(`550 <${EMAIL}> refused, boss@example.com`)),
    ],
  ])('mail logs the kind and a masked address only (%s)', async (_n, smtp) => {
    const text = await send(smtp);
    expect(text).toContain('[password-reset] recipient=t***@example.com');
    expect(text).toContain('[invite] recipient=t***@example.com');
    expect(text).not.toMatch(/SECRET|token|https?:|12345|tech\.person|boss/);
  });

  it('a code that cannot be delivered is not logged either', async () => {
    const { mobile, prisma } = setup([
      account('ACTIVE', { email: null, phone: '15550101234' }),
    ]);
    await mobile.requestOtp({ identifier: '15550101234', purpose: 'LOGIN' });
    expect(prisma.mobileOtpCode.rows).toHaveLength(1);
    expect(logged).toHaveLength(1);
    expect(logged[0]).not.toMatch(/\d/);
  });
});

describe('admin script', () => {
  it.each([
    {},
    { UPSERT_ADMIN_EMAIL: 'someone@example.com' },
    { UPSERT_ADMIN_PASSWORD: 'typed-in-secret' },
  ])('refuses to run without both variables: %j', (env) => {
    const run = spawnSync(
      process.execPath,
      [resolve(__dirname, '../../scripts/upsert-admin-user.cjs')],
      // An address nothing listens on, so a broken check could not reach a real database.
      {
        env: { DATABASE_URL: 'postgresql://x@127.0.0.1:1/none', ...env },
        encoding: 'utf8',
      },
    );
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/^Set UPSERT_ADMIN_EMAIL and/);
    expect(run.stdout + run.stderr).not.toMatch(/someone|typed-in/);
  });
});
