import { randomUUID } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { yardTodayYmd } from '../src/common/utils/yard-time.util';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { signInAs, type QaName } from './test-users';

type Row = { id: string; code: string; name: string; status: string; notes: string | null; customer: { id: string } };
type List<T = Row> = { items: T[]; total: number };

/** What a customer asks for, on the customer's Rules tab and under Customers → Requirements. Every name is invented. */
describeWithDatabase('customer rules', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const tokens: Partial<Record<QaName, string>> = {};
  const tag = `QA-CR-${randomUUID().slice(0, 8)}`.toUpperCase();
  let one: string;
  let two: string;

  const call = async (name: QaName, method: 'get' | 'post' | 'patch', path: string, body?: object) => {
    const answer = await request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${tokens[name]}`).send(body);
    return { status: answer.status, body: answer.body as { data: unknown; error?: { code?: string } } };
  };
  /** As the office manager, who may do everything. */
  const ok = async <T>(method: 'get' | 'post' | 'patch', path: string, body?: object) => {
    const answer = await call('SUPERVISOR', method, path, body);
    if (answer.status >= 300) throw new Error(`${method} ${path}: ${answer.status} ${answer.body.error?.code ?? ''}`);
    return answer.body.data as T;
  };
  /** What the customer's page counts. */
  const onTab = async (id: string) => (await ok<{ counts: { requirements: number } }>('get', `/crm/customers/${id}/overview`)).counts.requirements;
  const names = async (query: string) => (await ok<List>('get', `/crm/requirements?${query}`)).items.map((row) => row.name).sort();

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    for (const name of ['SUPERVISOR', 'OPERATOR', 'TECHNICIAN'] as const) tokens[name] = await signInAs(app, name);
    [one, two] = await Promise.all(['ONE', 'TWO'].map(async (n) => (await prisma.customer.create({ data: { code: `${tag}-${n}`, name: `${tag} ${n}` } })).id));
    await prisma.contact.create({ data: { code: `${tag}-C`, fullName: `${tag} Contact`, primaryCustomerId: one } });
    await prisma.workOrder.create({ data: { code: `${tag}-W`, customerId: one } });
  });

  // Only what this file made.
  afterAll(async () => {
    if (prisma) {
      const code = { startsWith: tag };
      const customerId = { in: [one, two].filter(Boolean) };
      await prisma.customerRequirement.deleteMany({ where: { customerId } });
      await prisma.workOrder.deleteMany({ where: { code } });
      await prisma.contact.deleteMany({ where: { code } });
      await prisma.customer.deleteMany({ where: { code } });
    }
    await app?.close();
  });

  describe('requirements', () => {
    const made: Record<string, Row> = {};
    beforeAll(async () => {
      const add = async (customerId: string, name: string, more: object = {}) => {
        made[name] = await ok<Row>('post', '/crm/requirements', { customerId, name, ...more });
      };
      await add(one, 'MET', { status: 'ACTIVE', enforcementLevel: 'ADVISORY', requirementType: 'Training', notes: `${tag} NOTE` });
      await add(one, 'MISSING', { status: 'ACTIVE', enforcementLevel: 'HARD_GATE', requirementType: 'Certificate', docsRequired: true });
      await add(one, 'EXPIRING', { status: 'ACTIVE', enforcementLevel: 'SOFT_GATE', dueDate: yardTodayYmd() });
      await add(one, 'REVIEW', { status: 'NEEDS_REVIEW' });
      await add(two, 'OTHER', { status: 'ACTIVE' });
    });

    it('shows a customer its own, with figures that add up to the count on the tab', async () => {
      expect(await names(`customerId=${one}`)).toEqual(['EXPIRING', 'MET', 'MISSING', 'REVIEW']);
      expect(await names(`q=${tag}`)).toEqual(['EXPIRING', 'MET', 'MISSING', 'OTHER', 'REVIEW']);
      expect(await onTab(one)).toBe(4);
      expect(await ok('get', `/crm/requirements/kpi?customerId=${one}`)).toEqual({ total: 4, needsReview: 1, expiring: 1, missingDocs: 1 });
      expect(await ok('get', `/crm/requirements/kpi?customerId=${two}`)).toMatchObject({ total: 1, missingDocs: 0 });
      const all = await ok<{ total: number }>('get', '/crm/requirements/kpi');
      expect(all.total).toBe((await ok<List>('get', '/crm/requirements?pageSize=1')).total);
    });

    it('shows whose contacts and work orders they touch, for one customer or all', async () => {
      type Affected = { technicians: Array<{ fails: string | null }>; workOrders: Array<{ workOrder: string; blockedBy: string | null }>; requirementStatus: Array<{ id: string; count: number }>; blockedActions: unknown[] };
      const own = await ok<Affected>('get', `/crm/requirements/affected-summary?customerId=${one}`);
      expect(own.technicians).toHaveLength(1);
      expect(own.workOrders).toEqual([expect.objectContaining({ workOrder: `${tag}-W - ${tag} ONE`, blockedBy: 'EXPIRING' })]);
      expect(Object.fromEntries(own.requirementStatus.map((row) => [row.id, row.count]))).toEqual({ met: 1, needsReview: 1, expiring: 1, missing: 1 });
      expect(own.blockedActions).toHaveLength(4);
      expect((await ok<Affected>('get', `/crm/requirements/affected-summary?customerId=${two}`)).workOrders).toEqual([]);
      // Every one counts, also past the first hundred.
      const total = (await ok<List>('get', '/crm/requirements?pageSize=1')).total;
      expect((await ok<Affected>('get', '/crm/requirements/affected-summary')).requirementStatus.reduce((sum, row) => sum + row.count, 0)).toBe(total);
      expect((await call('SUPERVISOR', 'get', '/crm/requirements/kpi?customerId=nobody')).status).toBe(400);
    });

    it('filters, sorts and exports as before, inside one customer too', async () => {
      const own = `customerId=${one}`;
      expect(await names(`${own}&enforcementLevel=HARD_GATE`)).toEqual(['MISSING']);
      expect(await names(`${own}&requirementType=Training`)).toEqual(['MET']);
      expect(await names(`${own}&status=NEEDS_REVIEW`)).toEqual(['REVIEW']);
      expect(await names(`${own}&q=${encodeURIComponent(`${tag} note`)}`)).toEqual(['MET']);
      const sorted = await ok<List>('get', `/crm/requirements?${own}&sort=name&direction=desc`);
      expect(sorted.items.map((row) => row.name)).toEqual(['REVIEW', 'MISSING', 'MET', 'EXPIRING']);
      const { csv } = await ok<{ csv: string }>('get', `/crm/requirements/export?${own}`);
      expect(csv.trim().split('\n')).toHaveLength(5);
      expect(csv).not.toContain('OTHER');
      for (const format of ['xlsx', 'pdf']) expect((await ok<Record<string, string>>('get', `/crm/requirements/export?${own}&format=${format}`))[format]).toBeTruthy();
      expect((await ok<{ csv: string }>('get', `/crm/requirements/export?ids=${made.OTHER.id}`)).csv).toContain('OTHER');
    });

    it('is changed and removed by managers only; removed ones leave every count', async () => {
      for (const name of ['OPERATOR', 'TECHNICIAN'] as const) {
        expect((await call(name, 'post', '/crm/requirements', { customerId: one, name: 'NO' })).status).toBe(403);
        expect((await call(name, 'patch', `/crm/requirements/${made.MET.id}`, { name: 'NO' })).status).toBe(403);
        expect((await call(name, 'post', `/crm/requirements/${made.MET.id}/archive`)).status).toBe(403);
      }
      expect((await call('OPERATOR', 'get', `/crm/requirements?customerId=${one}`)).status).toBe(200);
      expect(await ok('patch', `/crm/requirements/${made.MET.id}`, { enforcementLevel: 'HARD_GATE' })).toMatchObject({ enforcementLevel: 'HARD_GATE', notes: `${tag} NOTE` });
      // No address on file: nothing is sent.
      expect((await call('OPERATOR', 'post', `/crm/requirements/${made.MET.id}/request`)).body.error?.code).toBe('NO_RECIPIENT');
      await ok('post', `/crm/requirements/${made.MET.id}/archive`);
      await ok('post', '/crm/requirements/bulk/delete', { ids: [made.REVIEW.id] });
      expect(await names(`customerId=${one}`)).toEqual(['EXPIRING', 'MISSING']);
      expect(await ok('get', `/crm/requirements/kpi?customerId=${one}`)).toMatchObject({ total: 2 });
      expect(await onTab(one)).toBe(2);
      // Kept in the records.
      expect(await prisma.customerRequirement.count({ where: { customerId: one } })).toBe(4);
    });

    it('stays on the page of a customer that is archived', async () => {
      await prisma.customer.update({ where: { id: two }, data: { status: 'ARCHIVED', archivedAt: new Date() } });
      expect(await onTab(two)).toBe(1);
      expect(await names(`customerId=${two}`)).toEqual(['OTHER']);
      expect(await names(`q=${tag}`)).toContain('OTHER');
    });
  });
});
