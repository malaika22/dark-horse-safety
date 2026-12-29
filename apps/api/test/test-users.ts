import { randomBytes } from 'crypto';
import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import type { INestApplication } from '@nestjs/common';
import type { AccountStatus, PrismaClient, UserRole } from '@prisma/client';
import { hash } from 'bcrypt';
import request from 'supertest';
import { assertSafeTestEnv, assertTestDatabase } from './test-env';

type QaUser = { lastName: string; role: UserRole; status?: AccountStatus };

const QA_USERS = {
  ADMIN: { lastName: 'QA-Admin', role: 'ADMIN' },
  SUPERVISOR: { lastName: 'QA-Supervisor', role: 'SUPERVISOR' },
  OPERATOR: { lastName: 'QA-Operator', role: 'OPERATOR' },
  TECHNICIAN: { lastName: 'QA-Tech-One', role: 'TECHNICIAN' },
  TECHNICIAN_2: { lastName: 'QA-Tech-Two', role: 'TECHNICIAN' },
  DISABLED: { lastName: 'QA-Disabled', role: 'OPERATOR', status: 'DISABLED' },
} satisfies Record<string, QaUser>;

export type QaName = keyof typeof QA_USERS;

const PASSWORD_FILE = join(__dirname, '.qa-passwords.json');

export const qaEmail = (name: QaName) =>
  `${QA_USERS[name].lastName.toLowerCase()}@qa.invalid`;

/** Creates the test users, or resets the ones already there, with new passwords. Runs once per test run (global-setup.ts). */
export async function ensureQaUsers(prisma: PrismaClient) {
  assertSafeTestEnv();
  await assertTestDatabase(prisma);
  const passwords: Partial<Record<QaName, string>> = {};
  for (const [name, qa] of Object.entries(QA_USERS) as [QaName, QaUser][]) {
    const password = `Qa1!${randomBytes(18).toString('base64url')}`;
    passwords[name] = password;
    const email = qaEmail(name);
    const data = {
      firstName: 'QA',
      lastName: qa.lastName,
      role: qa.role,
      status: qa.status ?? 'ACTIVE',
      passwordHash: await hash(password, 10),
      failedLoginAttempts: 0,
      lockedUntil: null,
    };
    const user = await prisma.user.upsert({
      where: { email },
      create: { email, ...data },
      update: data,
    });
    if (qa.role !== 'TECHNICIAN') continue;
    const employee = {
      userId: user.id,
      status: 'ACTIVE' as const,
      mobileAppAccess: true,
      archivedAt: null,
    };
    await prisma.employee.upsert({
      where: { code: qa.lastName.toUpperCase() },
      create: {
        code: qa.lastName.toUpperCase(),
        firstName: 'QA',
        lastName: qa.lastName,
        displayName: qa.lastName,
        roleTitle: 'QA-Technician',
        email,
        ...employee,
      },
      update: employee,
    });
  }
  writeFileSync(PASSWORD_FILE, JSON.stringify(passwords, null, 2), {
    mode: 0o600,
  });
}

/** The answer of the app's own login route for a test user. */
export function login(app: INestApplication, name: QaName) {
  const passwords = JSON.parse(readFileSync(PASSWORD_FILE, 'utf8')) as Record<
    QaName,
    string
  >;
  return request(app.getHttpServer() as Parameters<typeof request>[0])
    .post('/auth/login')
    .send({ email: qaEmail(name), password: passwords[name] });
}

/** Signs a test user in and returns the access token. */
export async function signInAs(app: INestApplication, name: QaName) {
  const answer = await login(app, name);
  const body = answer.body as { data?: { tokens?: { accessToken?: string } } };
  const token = body.data?.tokens?.accessToken;
  if (!token) throw new Error(`${name} could not sign in (${answer.status})`);
  return token;
}
