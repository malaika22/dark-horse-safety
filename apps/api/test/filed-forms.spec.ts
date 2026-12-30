import { randomUUID } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { signInAs, type QaName } from './test-users';

type Row = { kind: string; number: string; type: string; status: string; href: string; workOrder: { id: string | null; code: string } | null; customer: { id: string | null; name: string } | null };
type List = { items: Row[]; total: number; summary: { all: number; waiting: number } };

/** Safety & Compliance -> Safety Forms: what the phone sends is on the list, whatever kind of form it is. */
describeWithDatabase('the Safety Forms list', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const tag = `QA-FILED-${randomUUID()}`.toUpperCase();
  let customerId: string;
  let jobId: string;
  const filed: Record<string, string> = {};

  const get = async <T>(path: string, role: QaName = 'OPERATOR') => {
    const answer = await request(app.getHttpServer()).get(path).set('Authorization', `Bearer ${await signInAs(app, role)}`);
    expect({ path, status: answer.status }).toEqual({ path, status: 200 });
    return (answer.body as { data: T }).data;
  };

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    const customer = await prisma.customer.create({ data: { code: `${tag}-C`, name: `${tag} CUSTOMER` } });
    customerId = customer.id;
    jobId = (await prisma.workOrder.create({ data: { code: `${tag}-W`, title: tag, customerId } })).id;
    for (const [name, title] of [['jsa', 'Job Safety Analysis'], ['permit', 'Hot Work Permit'], ['other', 'Site visit']]) {
      const form = await prisma.safetyForm.create({ data: { code: `${tag}-${name}`, title, status: 'ACTIVE', definition: [] } });
      for (const status of ['SUBMITTED', 'DRAFT'] as const) {
        const { id } = await prisma.safetyFormSubmission.create({
          data: { code: `${tag}-${name}-${status}`, formId: form.id, status, submittedAt: new Date(), values: {}, workOrderId: jobId, workOrderCode: `${tag}-W`, customerName: customer.name },
        });
        if (status === 'SUBMITTED') filed[name] = id;
      }
    }
  });
  afterAll(async () => {
    await prisma.safetyFormSubmission.deleteMany({ where: { code: { startsWith: tag } } });
    await prisma.safetyForm.deleteMany({ where: { code: { startsWith: tag } } });
    await prisma.workOrder.deleteMany({ where: { id: jobId } });
    await prisma.customer.deleteMany({ where: { id: customerId } });
    await app.close();
  });

  it('shows every kind of form from the phone, not the drafts, with its links', async () => {
    const list = await get<List>(`/safety/filed-forms?q=${tag}`);
    expect(Object.fromEntries(list.items.map((row) => [row.kind, [row.type, row.status, row.href]]))).toEqual({
      jsa: ['JOB SAFETY ANALYSIS', 'PENDING', `/forms/${filed.jsa}`],
      permit: ['HOT WORK PERMIT', 'PENDING', `/forms/${filed.permit}`],
      other: ['SITE VISIT', 'PENDING', `/forms/${filed.other}`],
    });
    expect(list.total).toBe(3);
    for (const row of list.items) expect(row).toMatchObject({ workOrder: { id: jobId, code: `${tag}-W` }, customer: { id: customerId } });
    for (const row of list.items) await get(row.href);
    expect((await get<List>(`/safety/filed-forms?q=${tag}&kind=other`)).items.map((row) => row.href)).toEqual([`/forms/${filed.other}`]);
  });

  it('exports what the filters leave', async () => {
    const { csv } = await get<{ csv: string }>(`/safety/filed-forms/export?q=${tag}&kind=jsa,other`);
    expect(csv.trim().split('\n')).toHaveLength(3);
    expect(csv).toContain('Other form');
    expect(csv).not.toContain('HOT WORK');
  });

  it('refuses an unknown filter, and people who are not signed in', async () => {
    const answer = await request(app.getHttpServer()).get('/safety/filed-forms?kind=paper').set('Authorization', `Bearer ${await signInAs(app, 'OPERATOR')}`);
    expect(answer.status).toBe(400);
    expect((await request(app.getHttpServer()).get('/safety/filed-forms')).status).toBe(401);
  });
});
