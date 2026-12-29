import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { login, qaEmail, signInAs, type QaName } from './test-users';

// Both only read. The payroll and pay cycle pages would add missing pay cycles.
const OFFICE_PAGE = '/crm/lookups/customers?q=QA-none';
const ADMIN_PAGE = '/hr/employees/QA-none/pay-checks';

describeWithDatabase('test users', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await createDatabaseTestApp();
  });

  afterAll(() => app?.close());

  const get = (path: string, token: string) =>
    request(app.getHttpServer())
      .get(path)
      .set('Authorization', `Bearer ${token}`);

  it.each<[QaName, number, number]>([
    // name, an office page, an admin-only page (let in, then: no such employee)
    ['ADMIN', 200, 404],
    ['SUPERVISOR', 200, 403],
    ['OPERATOR', 200, 403],
    ['TECHNICIAN', 403, 403],
    ['TECHNICIAN_2', 403, 403],
  ])(
    '%s signs in and gets the pages of the role',
    async (name, office, admin) => {
      const token = await signInAs(app, name);
      expect((await get('/auth/me', token)).status).toBe(200);
      expect((await get(OFFICE_PAGE, token)).status).toBe(office);
      expect((await get(ADMIN_PAGE, token)).status).toBe(admin);
    },
  );

  it('refuses the disabled user', async () => {
    const answer = await login(app, 'DISABLED');
    expect(answer.status).toBe(403);
    expect(answer.body).toMatchObject({ error: { code: 'FORBIDDEN' } });
  });

  it.each<[QaName, string]>([
    ['TECHNICIAN', 'QA-TECH-ONE'],
    ['TECHNICIAN_2', 'QA-TECH-TWO'],
  ])('ties %s to its own employee', async (name, code) => {
    const user = await app.get(PrismaService).user.findUnique({
      where: { email: qaEmail(name) },
      select: { employeeProfile: { select: { code: true } } },
    });
    expect(user?.employeeProfile?.code).toBe(code);
  });
});
