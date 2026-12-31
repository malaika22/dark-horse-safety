import { randomUUID } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { signInAs, type QaName } from './test-users';

type Choices = { all: number; choices: Record<string, { value: string; n: number }[]> };
type List = { items: { id: string; name?: string; fullName?: string; code: string; jobs?: number; imported?: boolean }[]; total: number };
type Overview = {
  counts: Record<string, number>;
  billed: { total: number; jobs: number };
  latestJobs: { id: string }[];
  neighbors: { position: number; total: number };
  clockIn: { ft: number; source: string };
};

/** The contact page, the site page and their lists: what a page counts is what the list behind it holds. Every name is invented. */
describeWithDatabase('contacts and sites', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const tokens: Partial<Record<QaName, string>> = {};
  const tag = `QA-CS-${randomUUID().slice(0, 8)}`.toUpperCase();
  const clientSite = `LOC-${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const id: Record<string, string> = {};

  const call = async (name: QaName, method: 'get' | 'post' | 'patch', path: string, body?: object) => {
    const answer = await request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${tokens[name]}`).send(body);
    return { status: answer.status, body: answer.body as { data: unknown; error?: { code?: string } } };
  };
  const ok = async <T>(method: 'get' | 'post' | 'patch', path: string, body?: object) => {
    const answer = await call('SUPERVISOR', method, path, body);
    if (answer.status >= 300) throw new Error(`${method} ${path}: ${answer.status} ${answer.body.error?.code ?? ''}`);
    return answer.body.data as T;
  };
  const total = async (path: string) => (await ok<List>('get', path)).total;
  const codes = async (path: string) => (await ok<List>('get', path)).items.map((row) => row.code.replace(`${tag}-`, '')).sort();

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    for (const name of ['SUPERVISOR', 'OPERATOR'] as const) tokens[name] = await signInAs(app, name);
    for (const n of ['ONE', 'TWO']) id[n] = (await prisma.customer.create({ data: { code: `${tag}-${n}`, name: `${tag} ${n}` } })).id;
    const site = async (key: string, data: object, code = `${tag}-${key}`) => {
      id[key] = (await prisma.location.create({ data: { code, name: `${tag} ${key}`, customerId: id.ONE, ...data } })).id;
    };
    await site('WELL', { latitude: 32, longitude: -102, state: 'TX', county: 'QA MIDLAND' });
    // The stored word says set; without coordinates it is not.
    await site('PAD', { state: 'NM', county: 'QA LEA', gpsStatus: 'Set' });
    await site('YARD', { customerId: id.TWO, latitude: 33 }, clientSite);
    const contact = async (key: string, data: object, code = `${tag}-${key}`) => {
      id[key] = (await prisma.contact.create({ data: { code, fullName: `${tag} ${key}`, primaryCustomerId: id.ONE, ...data } })).id;
    };
    await contact('ANN', { mobile: '4325550100', email: 'ann@qa.invalid', isPrimary: true });
    await contact('BOB', { officePhone: '4325550101' });
    await contact('CAL', { primaryCustomerId: id.TWO }, `CON-H-${tag}`);
    await prisma.contactCustomer.create({ data: { contactId: id.BOB, customerId: id.TWO } });
    // 30 jobs at the well for Ann, two of them billed; a test job there, and one at the pad.
    for (let n = 1; n <= 30; n += 1) {
      const job = await prisma.workOrder.create({
        data: { code: `${tag}-W${n}`, customerId: id.ONE, locationId: id.WELL, contactId: id.ANN, serviceDate: new Date(Date.UTC(2026, 0, n)), status: 'COMPLETE' },
      });
      if (n <= 2)
        await prisma.salesTicket.create({
          data: { code: `${tag}-T${n}`, workOrderId: job.id, customerId: id.ONE, serviceItem: 'QA RENTAL', status: 'APPROVED', submittedRate: 0, submittedHours: 0, submittedValue: 100 * n, amount: 100 * n },
        });
      if (n === 1) id.JOB = job.id;
    }
    await prisma.workOrder.create({ data: { code: `${tag}-TEST`, customerId: id.ONE, locationId: id.WELL, contactId: id.ANN, isTest: true } });
    await prisma.workOrder.create({ data: { code: `${tag}-P1`, customerId: id.ONE, locationId: id.PAD } });
    const quote = await prisma.quote.create({ data: { quoteNumber: `${tag}-Q1`, customerId: id.ONE, contactId: id.ANN, amount: 500 } });
    await prisma.quote.create({ data: { quoteNumber: `${tag}-Q2`, customerId: id.ONE, amount: 70 } });
    await prisma.workOrder.update({ where: { id: id.JOB }, data: { quoteId: quote.id } });
  });

  // Only what this file made.
  afterAll(async () => {
    if (prisma) {
      const code = { startsWith: tag };
      const customerId = { in: [id.ONE, id.TWO].filter(Boolean) };
      await prisma.recordEvent.deleteMany({ where: { recordId: { in: Object.values(id) } } });
      await prisma.salesTicket.deleteMany({ where: { code } });
      await prisma.workOrder.deleteMany({ where: { code } });
      await prisma.quote.deleteMany({ where: { customerId } });
      await prisma.contactCustomer.deleteMany({ where: { customerId } });
      await prisma.contact.deleteMany({ where: { fullName: code } });
      await prisma.routeRule.deleteMany({ where: { customerId } });
      await prisma.location.deleteMany({ where: { customerId } });
      await prisma.customer.deleteMany({ where: { code } });
    }
    await app?.close();
  });

  it('counts on a site page what its lists hold, with the one billed total', async () => {
    const page = await ok<Overview>('get', `/crm/locations/${id.WELL}/overview`);
    expect(page.counts).toMatchObject({ jobs: 30, quotes: 1, customerQuotes: 2, activities: 0, rules: 0, history: 0 });
    expect(page.billed).toEqual({ total: 300, jobs: 2 });
    expect(page.latestJobs).toHaveLength(5);
    expect(page.clockIn).toMatchObject({ ft: 500, source: 'DEFAULT' });
    const second = await ok<List>('get', `/crm/work-orders?locationId=${id.WELL}&page=2&pageSize=25`);
    expect([second.total, second.items.length]).toEqual([page.counts.jobs, 5]);
    expect(await total(`/crm/quotes?locationId=${id.WELL}`)).toBe(page.counts.quotes);
    expect(await total(`/crm/sales-activities?locationId=${id.WELL}`)).toBe(page.counts.activities);
  });

  it('counts on a contact page what its lists hold', async () => {
    const page = await ok<Overview & { quoted: number }>('get', `/crm/contacts/${id.ANN}/overview`);
    expect(page.counts).toMatchObject({ jobs: 30, quotes: 1, activities: 0, history: 0 });
    expect([page.billed, page.quoted]).toEqual([{ total: 300, jobs: 2 }, 500]);
    const second = await ok<List>('get', `/crm/work-orders?contactId=${id.ANN}&page=2&pageSize=25`);
    expect([second.total, second.items.length]).toEqual([page.counts.jobs, 5]);
    expect(await total(`/crm/quotes?contactId=${id.ANN}`)).toBe(page.counts.quotes);
    expect((await call('SUPERVISOR', 'get', `/crm/contacts/${randomUUID()}/overview`)).status).toBe(404);
  });

  it('filters sites by coordinates, state and work orders, and every choice says how many it gives', async () => {
    const q = `/crm/locations?q=${tag}`;
    expect(await codes(`${q}&gps=missing`)).toEqual([clientSite, 'PAD'].sort());
    expect(await codes(`${q}&state=none`)).toEqual([clientSite]);
    expect(await codes(`${q}&workOrders=none`)).toEqual([clientSite]);
    expect((await ok<List>('get', `${q}&gps=set`)).items).toMatchObject([{ code: `${tag}-WELL`, jobs: 30, imported: false }]);
    await everyChoice('locations');
    const pins = await ok<{ id: string }[]>('get', `/crm/locations/map-pins?q=${tag}&workOrders=any`);
    expect(pins.map((pin) => pin.id).sort()).toEqual([id.WELL, id.PAD].sort());
  });

  it('filters contacts the same way', async () => {
    const q = `/crm/contacts?q=${tag}`;
    expect(await codes(`${q}&hasPhone=false`)).toEqual([`CON-H-${tag}`]);
    expect(await codes(`${q}&hasEmail=true`)).toEqual(['ANN']);
    // Bob also works for the second customer.
    expect(await codes(`${q}&customerId=${id.TWO}`)).toEqual(['BOB', `CON-H-${tag}`]);
    await everyChoice('contacts');
  });

  const everyChoice = async (kind: 'locations' | 'contacts') => {
    const { all, choices } = await ok<Choices>('get', `/crm/${kind}/filters?q=${tag}`);
    expect(all).toBe(3);
    for (const [key, list] of Object.entries(choices))
      for (const { value, n } of list) expect([key, value, await total(`/crm/${kind}?q=${tag}&${key}=${encodeURIComponent(value)}`)]).toEqual([key, value, n]);
  };

  it('keeps who changed a contact, without its phone number, and lets a manager take it off a customer', async () => {
    await ok('patch', `/crm/contacts/${id.BOB}`, { mobile: '4325550199', roleTitle: 'QA PUMPER' });
    expect((await call('OPERATOR', 'post', `/crm/contacts/${id.BOB}/unlink`, { customerId: id.TWO })).status).toBe(403);
    await ok('post', `/crm/contacts/${id.BOB}/unlink`, { customerId: id.TWO });
    expect(await total(`/crm/contacts?customerId=${id.TWO}`)).toBe(1);
    const events = await prisma.recordEvent.findMany({ where: { recordId: id.BOB } });
    expect(events).toHaveLength(2);
    expect(JSON.stringify(events)).toContain('QA PUMPER');
    expect(JSON.stringify(events)).not.toContain('5550199');
    expect((await ok<Overview>('get', `/crm/contacts/${id.BOB}/overview`)).counts.history).toBe(2);
  });

  it("archives the app's own contacts and sites for managers only, never the client's", async () => {
    for (const [kind, own, client] of [['contacts', 'BOB', 'CAL'], ['locations', 'PAD', 'YARD']] as const) {
      expect((await call('OPERATOR', 'post', `/crm/${kind}/${id[own]}/archive`)).status).toBe(403);
      expect(await call('SUPERVISOR', 'post', `/crm/${kind}/${id[client]}/archive`)).toMatchObject({ status: 409, body: { error: { code: 'CLIENT_RECORD' } } });
      expect((await call('SUPERVISOR', 'post', `/crm/${kind}/bulk/archive`, { ids: [id[own], id[client]] })).status).toBe(409);
      expect(await total(`/crm/${kind}?q=${tag}`)).toBe(3);
      await ok('post', `/crm/${kind}/${id[own]}/archive`);
      expect(await total(`/crm/${kind}?q=${tag}`)).toBe(2);
    }
  });
});
