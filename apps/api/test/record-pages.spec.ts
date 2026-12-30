import { randomBytes } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { recordPages, type RecordPages } from '../src/fleet/common/record-pages';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { signInAs } from './test-users';

/** The links of records that hold names and numbers only, against real rows. All values are invented. */
describeWithDatabase('pages of what a record names', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const tag = randomBytes(6).toString('hex').toUpperCase();
  const names = { one: `QA PAGES ${tag}`, shared: `QA SHARED ${tag}`, site: `QA PAD ${tag}`, person: `TESTER, ANA ${tag}`, asset: `QA-RP-${tag}`, job: `QA-RPJ-${tag}` };
  const made = { customers: [] as string[], employee: '', job: '', site: '', repair: '' };

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    for (const [index, name] of [names.one, names.shared, names.shared].entries())
      made.customers.push((await prisma.customer.create({ data: { code: `QA-RP${index}-${tag}`, name }, select: { id: true } })).id);
    const [one, other] = made.customers;
    made.site = (await prisma.location.create({ data: { code: `QA-RPL-${tag}`, name: names.site, customerId: one }, select: { id: true } })).id;
    made.employee = (await prisma.employee.create({ data: { code: `QA-RPE-${tag}`, firstName: 'ANA', lastName: 'TESTER', displayName: names.person, roleTitle: 'Technician' }, select: { id: true } })).id;
    made.job = (await prisma.workOrder.create({ data: { code: names.job, customerId: other }, select: { id: true } })).id;
    await prisma.$executeRaw`INSERT INTO "FleetAssetProfile" (id, "assetCode", profile, "updatedAt") VALUES (${`qa-${names.asset}`}, ${names.asset}, '{}'::jsonb, NOW())`;
    made.repair = (
      await prisma.fleetRepairRequest.create({
        data: { code: `REP-${tag}`, assetCode: names.asset, assetLabel: 'QA MONITOR', issue: 'QA ISSUE', reportedAt: new Date('2026-09-02T00:00:00Z'), status: 'OPEN', priority: 'MEDIUM', assignedName: names.person },
        select: { id: true },
      })
    ).id;
  });

  afterAll(async () => {
    await prisma.fleetRepairRequest.deleteMany({ where: { id: made.repair } });
    await prisma.$executeRaw`DELETE FROM "FleetAssetProfile" WHERE "assetCode" = ${names.asset}`;
    await prisma.workOrder.deleteMany({ where: { id: made.job } });
    await prisma.employee.deleteMany({ where: { id: made.employee } });
    await prisma.location.deleteMany({ where: { id: made.site } });
    await prisma.customer.deleteMany({ where: { id: { in: made.customers } } });
    await app.close();
  });

  it('finds each by its exact name or number, whatever the case', async () => {
    const pages = await recordPages(prisma, { job: names.job, customer: names.one.toLowerCase(), site: names.site.toLowerCase(), assets: [names.asset, 'QA-NONE'], people: [names.person] });
    expect(pages).toEqual({
      job: `/operations/work-orders/${made.job}`,
      customer: `/crm/accounts/${made.customers[0]}`,
      jobCustomer: null,
      site: `/crm/locations/${made.site}`,
      assets: { [names.asset]: `/fleet/assets/${names.asset}` },
      people: { [names.person]: `/hr/employees/${made.employee}` },
    });
  });

  it('never picks one of two customers with the same name, but knows the customer of the job', async () => {
    const pages = await recordPages(prisma, { job: names.job, customer: names.shared, site: names.site });
    expect(pages).toMatchObject({ customer: null, site: null, jobCustomer: { name: names.shared, href: `/crm/accounts/${made.customers[1]}` } });
  });

  it('comes with a repair request', async () => {
    const token = await signInAs(app, 'SUPERVISOR');
    const answer = await request(app.getHttpServer()).get(`/fleet/repair-requests/${made.repair}`).set('Authorization', `Bearer ${token}`);
    expect(answer.status).toBe(200);
    expect((answer.body as { data: { links: RecordPages } }).data.links.people).toEqual({ [names.person]: `/hr/employees/${made.employee}` });
  });
});
