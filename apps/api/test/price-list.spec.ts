import { randomUUID } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { signInAs, type QaName } from './test-users';

type Row = {
  id: string; name: string; category: string | null; unit: string | null; listPrice: number | null; priceFrom: string | null; netsuiteId: string | null;
  netsuitePrice: number | null; difference: number | null; compared: string | null; customerCount: number; customerPrices: { id: string }[]; sameNetsuiteItem: { name: string }[];
};
type Answer = { status: number; body: { error?: { code?: string; message?: string }; data?: Record<string, unknown> } };

/** CRM → Price List (P6-S5): two tables shown and changed as one list. Every name is invented. */
describeWithDatabase('price list', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const tokens: Partial<Record<QaName, string>> = {};
  const tag = `QA-PL-${randomUUID().slice(0, 8)}`.toUpperCase();
  const digits = String(parseInt(randomUUID().slice(0, 6), 16)).slice(0, 6);
  /** NetSuite IDs nobody else has. */
  const [ID_A, ID_B, ID_C] = ['901', '902', '903'].map((n) => `${n}${digits}`);
  const names = { client: `${tag} HARNESS (PER DAY)`, bare: `${tag} NO PRICE`, match: `${tag} GLOVES & BOOTS` };
  const customers: string[] = [];
  const ids: Record<string, string> = {};

  const call = async (name: QaName, method: 'get' | 'post' | 'patch', path: string, body?: object): Promise<Answer> => {
    const sent = request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${tokens[name]}`);
    const answer = await (body ? sent.send(body) : sent);
    return { status: answer.status, body: answer.body as Answer['body'] };
  };
  const office = (method: 'get' | 'post' | 'patch', path: string, body?: object) => call('SUPERVISOR', method, path, body);
  const ok = <T = Row>(answer: Answer) => {
    if (answer.status >= 300) throw new Error(`Refused with ${answer.status} ${answer.body.error?.code ?? ''}: ${String(answer.body.error?.message)}`);
    return answer.body.data as T;
  };
  const refused = (answer: Answer, status: number, code: string) => expect({ status: answer.status, code: answer.body.error?.code }).toEqual({ status, code });
  const list = async (query = '') => ok<{ items: Row[]; total: number; figures: Record<string, number> }>(await office('get', `/crm/price-list?q=${tag}${query}`));
  const tables = async (name: string) => {
    const where = { name, archivedAt: null };
    return { item: await prisma.netSuiteItemMapping.findFirst({ where }), price: await prisma.itemRateMapping.findFirst({ where }) };
  };

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    for (const name of ['ADMIN', 'SUPERVISOR', 'OPERATOR', 'TECHNICIAN'] as const) tokens[name] = await signInAs(app, name);
    for (const n of ['A', 'B']) customers.push((await prisma.customer.create({ data: { code: `${tag}-${n}`, name: `${tag} ${n}` } })).id);
    await prisma.netSuiteItemDirectory.createMany({
      data: [
        { netsuiteItemId: ID_A, name: names.client, category: 'QA', rate: 120 },
        { netsuiteItemId: ID_B, name: `${tag} GLOVES AND BOOTS`, category: 'QA', rate: 15.5 },
      ],
    });
    // As the client's load writes them.
    const client = await prisma.netSuiteItemMapping.create({ data: { code: `NSI-H-${tag}`, name: names.client, category: 'FIELD SERVICES', netsuiteItemId: ID_A, autoSync: false } });
    await prisma.itemRateMapping.create({
      data: { code: `IRM-H-${tag}`, name: names.client, dhsRate: 100, netsuiteItemId: ID_A, netsuiteRate: 120, effectiveDetail: '2023 LIST PRICE', autoSync: false },
    });
    const bare = await prisma.netSuiteItemMapping.create({ data: { code: `NSI-H-${tag}-2`, name: names.bare, category: 'UNCLASSIFIED', autoSync: false } });
    const match = await prisma.netSuiteItemMapping.create({ data: { code: `NSI-H-${tag}-3`, name: names.match, category: 'UNCLASSIFIED', autoSync: false } });
    Object.assign(ids, { client: client.id, bare: bare.id, match: match.id });
    await prisma.pricingRule.createMany({
      data: customers.map((customerId, index) => ({ code: `${tag}-R${index}`, customerId, serviceItem: names.client.toLowerCase(), rate: 90, status: 'ACTIVE' as const })),
    });
  });

  // Only what this file made.
  afterAll(async () => {
    if (prisma) {
      const name = { startsWith: tag };
      const items = await prisma.netSuiteItemMapping.findMany({ where: { name }, select: { id: true } });
      await prisma.recordEvent.deleteMany({ where: { recordId: { in: items.map((item) => item.id) } } });
      await prisma.pricingRule.deleteMany({ where: { customerId: { in: customers } } });
      await prisma.itemRateMapping.deleteMany({ where: { name } });
      await prisma.netSuiteItemMapping.deleteMany({ where: { name } });
      await prisma.netSuiteItemDirectory.deleteMany({ where: { netsuiteItemId: { in: [ID_A, ID_B, ID_C] } } });
      await prisma.customer.deleteMany({ where: { OR: [{ id: { in: customers } }, { code: { startsWith: tag } }] } });
    }
    await app?.close();
  });

  it('is read by the office, changed by managers, and closed to technicians', async () => {
    expect((await call('OPERATOR', 'get', `/crm/price-list/${ids.client}`)).status).toBe(200);
    expect((await call('TECHNICIAN', 'get', '/crm/price-list')).status).toBe(403);
    for (const name of ['OPERATOR', 'TECHNICIAN'] as const) {
      expect((await call(name, 'patch', `/crm/price-list/${ids.client}`, { listPrice: 1 })).status).toBe(403);
      expect((await call(name, 'post', '/crm/price-list', { name: `${tag} NO` })).status).toBe(403);
      expect((await call(name, 'post', `/crm/price-list/${ids.client}/archive`)).status).toBe(403);
      expect((await call(name, 'post', '/crm/price-list/auto-match')).status).toBe(403);
    }
    expect((await tables(names.client)).price).toMatchObject({ dhsRate: expect.objectContaining({}) });
  });

  it('counts and filters what the tables hold, and shows an item with no price', async () => {
    const live = { archivedAt: null };
    const whole = ok<{ total: number; figures: Record<string, number> }>(await office('get', '/crm/price-list'));
    const [items, prices] = await Promise.all([prisma.netSuiteItemMapping.count({ where: live }), prisma.itemRateMapping.findMany({ where: live, select: { name: true } })]);
    const known = new Set((await prisma.netSuiteItemMapping.findMany({ where: live, select: { name: true } })).map((item) => item.name.toUpperCase()));
    const priceOnly = prices.filter((price) => !known.has(price.name.toUpperCase())).length;
    expect(whole.total).toBe(items + priceOnly);
    expect(whole.figures.withPrice).toBe(prices.length);
    expect(whole.figures.withPrice + whole.figures.noPrice).toBe(whole.total);

    const { items: rows, total, figures } = await list();
    expect(total).toBe(3);
    expect(figures).toMatchObject({ all: 3, withPrice: 1, noPrice: 2, withNetsuite: 1, noNetsuite: 2, differs: 1 });
    expect(rows.find((row) => row.id === ids.bare)).toMatchObject({ listPrice: null, category: null });
    expect(rows.find((row) => row.id === ids.client)).toMatchObject({ listPrice: 100, netsuitePrice: 120, difference: 20, compared: 'DIFFERS', unit: 'DAY', customerCount: 2 });
    for (const [filter, n] of [['price=set', 1], ['price=none', 2], ['netsuite=yes', 1], ['netsuite=no', 2], ['compare=differs', 1], ['compare=same', 0], ['category=NONE', 2], ['category=field services', 1]] as const)
      expect({ filter, n: (await list(`&${filter}`)).total }).toEqual({ filter, n });
    expect((await office('get', '/crm/price-list?price=maybe')).status).toBe(400);
  });

  it('exports every column of the rows on screen', async () => {
    const { csv } = ok<{ csv: string }>(await office('get', `/crm/price-list/export?q=${tag}`));
    const lines = csv.split('\n');
    expect(lines[0]).toBe('Item,Category,Unit,List Price,Price From,NetSuite ID,NetSuite Price,Difference,Compared With NetSuite,Customers With Own Price,Item Code,Price Code');
    expect(lines).toHaveLength(4);
    expect(csv).toContain(`${names.client},FIELD SERVICES,DAY,100,2023 LIST PRICE,${ID_A},120,20,Differs,2,NSI-H-${tag},IRM-H-${tag}`);
    expect(csv).toContain(`${names.bare},,,No list price,`);
  });

  it('changes the price and the NetSuite ID in both tables at once, and keeps the old values in the history', async () => {
    const path = `/crm/price-list/${ids.client}`;
    expect(ok(await office('patch', path, { listPrice: 110 }))).toMatchObject({ listPrice: 110, difference: 10, priceFrom: null });
    expect(ok(await office('patch', path, { useNetsuitePrice: true }))).toMatchObject({ listPrice: 120, compared: 'SAME' });
    expect(ok(await office('patch', path, { netsuiteId: null }))).toMatchObject({ netsuiteId: null, netsuitePrice: null, listPrice: 120 });
    let both = await tables(names.client);
    expect([both.item!.netsuiteItemId, both.price!.netsuiteItemId, both.price!.netsuiteRate]).toEqual([null, null, null]);
    refused(await office('patch', path, { useNetsuitePrice: true }), 409, 'NO_NETSUITE_PRICE');
    expect(ok(await office('patch', path, { netsuiteId: ID_A, category: 'training services', unit: 'week' }))).toMatchObject({ netsuiteId: ID_A, netsuitePrice: 120, category: 'TRAINING SERVICES', unit: 'WEEK' });
    both = await tables(names.client);
    expect([both.item!.netsuiteItemId, both.price!.netsuiteItemId, Number(both.price!.netsuiteRate)]).toEqual([ID_A, ID_A, 120]);

    const history = ok<{ items: { action: string; old: Row | null; new: Row }[] }>(await call('OPERATOR', 'get', `/history/PRICE_ITEM/${ids.client}`));
    expect(history.items).toHaveLength(4);
    expect(history.items[3]).toMatchObject({ action: 'ITEM_CHANGED', old: { listPrice: 100, priceFrom: '2023 LIST PRICE' }, new: { listPrice: 110, priceFrom: null } });
    expect((await office('patch', path, { listPrice: -1 })).status).toBe(400);
    expect((await office('patch', path, { netsuiteId: 'abc' })).status).toBe(400);
  });

  it('gives an item without a price its price row, with what the item already has', async () => {
    refused(await office('patch', `/crm/price-list/${ids.bare}`, { unit: 'DAY' }), 400, 'NO_LIST_PRICE');
    expect(ok(await office('patch', `/crm/price-list/${ids.bare}`, { listPrice: 12.5, netsuiteId: ID_C }))).toMatchObject({ listPrice: 12.5, netsuiteId: ID_C, compared: 'NO_PRICE' });
    expect((await tables(names.bare)).price).toMatchObject({ netsuiteItemId: ID_C, code: expect.stringMatching(/^IRM-A-/) as string });
  });

  it('refuses an ID another item has, but not the same item with its code in front', async () => {
    refused(await office('patch', `/crm/price-list/${ids.match}`, { netsuiteId: ID_A }), 409, 'NETSUITE_ID_TAKEN');
    const twin = ok(await office('post', '/crm/price-list', { name: `${tag}-1 X`, netsuiteId: null }));
    expect(twin.netsuiteId).toBeNull();
    refused(await office('patch', `/crm/price-list/${twin.id}`, { netsuiteId: ID_C }), 409, 'NETSUITE_ID_TAKEN');
    ok(await office('post', `/crm/price-list/${twin.id}/archive`));
  });

  it('keeps client items: no rename, no archive', async () => {
    refused(await office('patch', `/crm/price-list/${ids.client}`, { name: `${tag} OTHER` }), 409, 'CLIENT_ITEM');
    refused(await office('post', `/crm/price-list/${ids.client}/archive`), 409, 'CLIENT_ITEM');
    expect((await tables(names.client)).item?.archivedAt).toBeNull();
  });

  it('adds an item, renames it with its customer prices, and archives it', async () => {
    const made = ok(await office('post', '/crm/price-list', { name: ` ${tag.toLowerCase()}  new item `, category: 'QA', listPrice: 30, unit: 'day' }));
    expect(made).toMatchObject({ name: `${tag} NEW ITEM`, listPrice: 30, unit: 'DAY', category: 'QA' });
    refused(await office('post', '/crm/price-list', { name: `${tag} New Item` }), 409, 'ITEM_EXISTS');
    expect((await office('post', '/crm/price-list', { name: '  ' })).status).toBe(400);
    expect((await office('post', '/crm/price-list', {})).status).toBe(400);

    const rule = await prisma.pricingRule.create({ data: { code: `${tag}-R9`, customerId: customers[0], serviceItem: `${tag} NEW ITEM`, rate: 25, status: 'ACTIVE' } });
    const renamed = ok(await office('patch', `/crm/price-list/${made.id}`, { name: `${tag} NEWER ITEM` }));
    expect(renamed).toMatchObject({ name: `${tag} NEWER ITEM`, customerCount: 1, customerPrices: [{ id: rule.id }] });
    const both = await tables(`${tag} NEWER ITEM`);
    expect(both.item && both.price).toBeTruthy();
    refused(await office('patch', `/crm/price-list/${made.id}`, { name: names.client }), 409, 'ITEM_EXISTS');

    // The customer prices list names the item and its list price.
    const rules = ok<{ items: Record<string, unknown>[] }>(await office('get', `/crm/pricing-rules?q=${tag}%20NEWER`));
    expect(rules.items).toEqual([expect.objectContaining({ id: rule.id, itemId: made.id, listPrice: '30' })]);

    refused(await office('post', `/crm/price-list/${made.id}/archive`), 409, 'HAS_CUSTOMER_PRICES');
    ok(await office('post', `/crm/pricing-rules/${rule.id}/archive`));
    ok(await office('post', `/crm/price-list/${made.id}/archive`));
    expect((await office('get', `/crm/price-list/${made.id}`)).status).toBe(404);
    expect(await tables(`${tag} NEWER ITEM`)).toEqual({ item: null, price: null });
    expect(await prisma.itemRateMapping.count({ where: { name: `${tag} NEWER ITEM` } })).toBe(1);
  });

  it('matches by name in both tables, and only counts first', async () => {
    const preview = ok<{ matched: number }>(await office('post', '/crm/price-list/auto-match?preview=true'));
    expect(preview.matched).toBeGreaterThanOrEqual(1);
    expect((await tables(names.match)).item!.netsuiteItemId).toBeNull();
    // Only this file's item may be written here: on a shared database another item could match too.
    expect(preview.matched).toBe(1);
    expect(ok<{ matched: number }>(await office('post', '/crm/price-list/auto-match')).matched).toBe(1);
    expect(ok(await office('get', `/crm/price-list/${ids.match}`))).toMatchObject({ netsuiteId: ID_B, netsuitePrice: 15.5 });
  });

  it('shows the NetSuite ID of customers: filter, search, numeric order, export, and who may change it', async () => {
    const [a, b] = customers;
    const map = (name: QaName, id: string, netsuiteId: string) => call(name, 'patch', `/crm/netsuite-customer-mapping/${id}/map`, { netsuiteId });
    expect((await map('OPERATOR', a, ID_A)).status).toBe(403);
    // 1000… sorts after 901… as a number, before it as text.
    const big = `1000${digits}`;
    ok(await map('SUPERVISOR', a, big));
    expect((await map('SUPERVISOR', b, big)).status).toBe(400);
    const find = async (query: string) => ok<{ items: { id: string }[] }>(await office('get', `/crm/customers?${query}`)).items.map((row) => row.id);
    expect(await find(`q=${tag}&netsuite=yes`)).toEqual([a]);
    expect(await find(`q=${tag}&netsuite=no`)).toEqual([b]);
    expect(await find(`q=${big}`)).toEqual([a]);
    ok(await map('SUPERVISOR', b, ID_A));
    expect(await find(`q=${tag}&sort=code&direction=asc`)).toEqual([b, a]);
    const { csv } = ok<{ csv: string }>(await office('get', `/crm/customers/export?ids=${a}`));
    expect(csv.split('\n')[0]).toContain('NetSuite ID,NetSuite Status,Customer Type');
    expect(csv).toContain(`${big},Has NetSuite ID`);
    ok(await office('post', `/crm/netsuite-customer-mapping/${a}/unmap`));
    expect(await find(`q=${tag}&netsuite=no`)).toEqual([a]);
  });
});
