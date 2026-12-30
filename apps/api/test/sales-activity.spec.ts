import { randomUUID } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Prisma } from '@prisma/client';
import request from 'supertest';
import { yardTodayYmd } from '../src/common/utils/yard-time.util';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { qaEmail, signInAs } from './test-users';

type Data = Record<string, unknown>;
type Counted = { all: number; ways: { way: string; n: number }[]; shows: Record<string, number>; choices: Record<string, { value: string; n: number }[]> };
type Summary = {
  total: number;
  byRep: { id: string; total: number; ways: { way: string; n: number }[]; companies: number; potential: number }[];
  nextSteps: { next: string; total: number; open: number }[];
  callBack: { total: number; rows: { id: string }[] };
};

/** Sales holds what the reps did. What the app writes itself stays out of it, and out of every figure. Everything is invented. */
describeWithDatabase('sales activity', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let supervisor: string;
  let repId: string;
  const tag = `QA-SALES-${randomUUID()}`.toUpperCase();
  const today = yardTodayYmd();
  const at = (day: string) => new Date(`${day}T18:00:00.000Z`);
  const customerIds: string[] = [];
  let n = 0;

  const send = async (method: 'get' | 'post', path: string, body?: object) => {
    const sent = request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${supervisor}`);
    const answer = await (body ? sent.send(body) : sent);
    return { status: answer.status, data: (answer.body as { data?: Data }).data };
  };
  const get = async <T>(path: string) => {
    const { status, data } = await send('get', path);
    expect({ path, status }).toEqual({ path, status: 200 });
    return data as T;
  };
  const total = async (query: string) => (await get<{ total: number }>(`/crm/sales-activities?pageSize=1&${query}`)).total;
  const customer = async () => {
    const code = `${tag}-${(n += 1)}`;
    const { id } = await prisma.customer.create({ data: { code, name: code } });
    customerIds.push(id);
    return id;
  };
  const quote = (customerId: string) => prisma.quote.create({ data: { quoteNumber: `${tag}-Q${(n += 1)}`, customerId, status: 'SENT', amount: 100 } });
  const activity = (data: Partial<Prisma.SalesActivityUncheckedCreateInput>) =>
    prisma.salesActivity.create({ data: { activityCode: `${tag}-A${(n += 1)}`, type: 'CALL', activityAt: at(today), repName: tag, notes: tag, ...data } });
  /** The client's call log keeps what the rep typed next to the activity. */
  const log = (activityCode: string, payload: object) =>
    prisma.handoffRecord.create({ data: { dataset: 'supp_sales_activity', recordKey: activityCode, payload: { activityCode, ...payload } } });
  /** Everything the page counts, over all dates. */
  const figures = async () => [await total('period=all'), await get<Counted>('/crm/sales-activities/filters?period=all'), await get<Summary>('/crm/sales-activities/summary?period=all')];

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    supervisor = await signInAs(app, 'SUPERVISOR');
    repId = (await prisma.user.findUniqueOrThrow({ where: { email: qaEmail('OPERATOR') } })).id;
  });

  afterAll(async () => {
    if (prisma) {
      const jobs = await prisma.workOrder.findMany({ where: { customerId: { in: customerIds } }, select: { id: true } });
      await prisma.recordEvent.deleteMany({ where: { recordId: { in: jobs.map((job) => job.id) } } });
      await prisma.salesActivity.deleteMany({ where: { OR: [{ customerId: { in: customerIds } }, { activityCode: { startsWith: tag } }, { notes: { contains: tag } }] } });
      await prisma.handoffRecord.deleteMany({ where: { recordKey: { startsWith: tag } } });
      await prisma.workOrder.deleteMany({ where: { customerId: { in: customerIds } } });
      await prisma.quote.deleteMany({ where: { customerId: { in: customerIds } } });
      await prisma.customer.deleteMany({ where: { id: { in: customerIds } } });
    }
    await app?.close();
  });

  it.each([null, 'QA agreed by phone'])('making a job from a quote is no sales activity, and shows on the quote and the job (override: %s)', async (overrideReason) => {
    const customerId = await customer();
    if (overrideReason) await prisma.customer.update({ where: { id: customerId }, data: { msaOnFile: true, msaExpiry: new Date('2020-01-01') } });
    const { id, quoteNumber } = await quote(customerId);
    await activity({ customerId });
    const before = await figures();

    const made = await send('post', '/crm/work-orders', { customerId, quoteId: id, status: 'OPEN', category: 'QA TYPE', serviceDate: today, ...(overrideReason ? { overrideReason } : {}) });
    expect(made.status).toBe(201);
    const jobId = made.data!.id as string;

    expect(await figures()).toEqual(before);
    expect(await total(`period=all&customerId=${customerId}`)).toBe(1);
    expect((await get<{ workOrders: { id: string }[] }>(`/crm/quotes/${id}/overview`)).workOrders).toEqual([expect.objectContaining({ id: jobId })]);
    const onQuote = await get<Data>(`/crm/quotes/${id}`);
    expect(onQuote).toMatchObject({ status: 'CONVERTED', conversionOverrideReason: overrideReason, convertedBy: { email: qaEmail('SUPERVISOR') } });
    expect(onQuote.convertedAt).toBeTruthy();
    expect(await prisma.recordEvent.findMany({ where: { recordId: jobId, action: 'MADE_FROM_QUOTE' } })).toEqual([expect.objectContaining({ new: { quote: quoteNumber }, reason: overrideReason })]);

    // The note itself is kept, and an old link to it still opens.
    const note = await prisma.salesActivity.findFirstOrThrow({ where: { linkedQuoteId: id } });
    expect(note).toMatchObject({ automatic: true, outcome: overrideReason ? 'OVERRIDE' : 'WON' });
    expect(await get(`/crm/sales-activities/${note.id}`)).toMatchObject({ id: note.id, automatic: true });
    expect(await get(`/crm/sales-activities/${note.id}/overview`)).toMatchObject({ after: { linkedJobs: [jobId] } });
  });

  it('a reminder reaches the rep and the bell, and stays out of the figures', async () => {
    const before = await figures();
    const waiting = await total('period=all&automatic=waiting');
    const ofRep = await total(`period=all&automatic=all&repId=${repId}`);
    const sent = await send('post', '/crm/accountability/remind', { targets: [{ repId, kind: 'EOD', label: 'QA DAY' }], message: tag, viaEmail: false, viaPush: true });
    expect(sent.status).toBe(201);

    expect(await figures()).toEqual(before);
    expect(await total('period=all&automatic=waiting')).toBe(waiting + 1);
    // The follow-up list of the rep's daily report asks for these.
    expect(await total(`period=all&automatic=all&repId=${repId}`)).toBe(ofRep + 1);
    const bell = JSON.stringify((await send('get', '/crm/dashboard/notifications')).data);
    expect(bell).toContain(`${waiting + 1} in-app reminder(s) to reps still open`);
  });

  it('the migration marks what the app wrote and nothing of the client or a rep', async () => {
    const old = (subject: string, more: Partial<Prisma.SalesActivityUncheckedCreateInput> = {}) => activity({ type: 'OTHER', subject, ...more });
    const byApp = await Promise.all([
      old('Conversion override · QA-1', { outcome: 'OVERRIDE' }),
      old('Converted QA-1 to WO-1', { outcome: 'WON' }),
      old('EOD Push · QA'),
      old('EOD Detail Request · QA'),
      old('Reminder · EOD report · QA'),
      old('Reminder · Weekly report · QA'),
      old('Reminder · Book club entry · QA'),
      old('Receipt requested · QA'),
    ]);
    const clients = await old('EOD Push · QA');
    await log(clients.activityCode, {});
    const byRep = await Promise.all([old('Reminder · bring samples'), old('Converted a lead'), old('Conversion override · QA', { outcome: 'WON' }), activity({ subject: 'EOD Push · QA' })]);

    const sql = readFileSync(join(__dirname, '../prisma/migrations/20270120010000_automatic_activity/migration.sql'), 'utf8');
    await prisma.$executeRawUnsafe(sql.slice(sql.indexOf('UPDATE "SalesActivity"')));
    const marked = await prisma.salesActivity.findMany({ where: { id: { in: [...byApp, clients, ...byRep].map(({ id }) => id) }, automatic: true }, select: { id: true } });
    expect(marked.map(({ id }) => id).sort()).toEqual(byApp.map(({ id }) => id).sort());
  });

  it('every number equals the list it opens', async () => {
    const [sold, waiting] = [await customer(), await customer()];
    const scored = async (outcome: string, more: Partial<Prisma.SalesActivityUncheckedCreateInput>, channel = '') => {
      const made = await activity({ outcome, activityAt: at('2026-02-10'), nextAction: 'QA CALL BACK', ...more });
      await log(made.activityCode, { fields: { 'POTENTIAL OPPORTUNITY': outcome }, call_type_raw: channel, customer_raw: more.customerId ? '' : `${tag} PROSPECT` });
    };
    await scored('5', { customerId: sold });
    await scored('5', { customerId: waiting });
    await scored('4', { customerId: waiting, type: 'OTHER', activityAt: at('2026-02-12') }, 'LINKEDIN');
    await scored('2', { type: 'OTHER', nextAction: 'NOT A FIT' }, 'TEXT');
    await prisma.quote.create({ data: { quoteNumber: `${tag}-Q${(n += 1)}`, customerId: sold, status: 'SENT', amount: 100, createdAt: at('2026-02-11') } });

    const mine = `period=all&repId=${tag}`;
    for (const base of ['period=all', mine, `${mine},unassigned`, `${mine}&nextAction=qa%20call%20back`, `from=2026-02-10&to=2026-02-11&repId=${tag}`]) {
      const counted = await get<Counted>(`/crm/sales-activities/filters?${base}`);
      const summary = await get<Summary>(`/crm/sales-activities/summary?${base}`);
      expect(await total(base)).toBe(counted.all);
      expect(summary.total).toBe(counted.all);
      expect(counted.ways.reduce((sum, way) => sum + way.n, 0)).toBe(counted.all);
      for (const { way, n: found } of counted.ways) expect([way, await total(`${base}&way=${way}`)]).toEqual([way, found]);
      for (const [show, found] of Object.entries(counted.shows)) expect([show, await total(`${base}&show=${show}`)]).toEqual([show, found]);
      expect(summary.callBack.total).toBe(counted.shows.callBack);
      expect(summary.byRep.reduce((sum, rep) => sum + rep.total, 0)).toBe(counted.all);
      for (const rep of summary.byRep) expect(rep.ways.reduce((sum, way) => sum + way.n, 0)).toBe(rep.total);
    }

    const days = `from=2026-02-10&to=2026-02-12&repId=${tag}`;
    const counted = await get<Counted>(`/crm/sales-activities/filters?${days}`);
    expect(counted).toMatchObject({ all: 4, shows: { companies: 3, potential: 3, callBack: 1 } });
    expect(counted.ways).toEqual([{ way: 'CALL', n: 2 }, { way: 'LINKEDIN', n: 1 }, { way: 'TEXT', n: 1 }]);
    // One of the three has a quote since, one a later contact.
    expect((await get<Summary>(`/crm/sales-activities/summary?${days}`)).nextSteps).toEqual([{ next: 'QA CALL BACK', total: 3, open: 1 }]);
    expect(await total(`${days}&nextAction=QA%20CALL%20BACK&show=open`)).toBe(1);
  });

  it('opens on the latest days that have activity', async () => {
    const { period } = await get<{ period: { id: string; to: string; today: string } }>('/crm/sales-activities/filters?period=90d');
    const last = await prisma.salesActivity.findFirstOrThrow({ where: { automatic: false, archivedAt: null }, orderBy: { activityAt: 'desc' } });
    expect(period.id).toBe('90d');
    expect(new Date(`${period.to}T23:59:59Z`) >= new Date(last.activityAt.toISOString().slice(0, 10))).toBe(true);
    expect(await total('period=90d')).toBeGreaterThan(0);
  });

  it('puts the linked quote and its job first, though both are older than the activity', async () => {
    const customerId = await customer();
    const linked = await prisma.quote.create({ data: { quoteNumber: `${tag}-Q${(n += 1)}`, customerId, status: 'CONVERTED', amount: 100, createdAt: at('2026-01-05') } });
    const later = await prisma.quote.create({ data: { quoteNumber: `${tag}-Q${(n += 1)}`, customerId, status: 'SENT', amount: 100, createdAt: at('2026-03-05') } });
    const job = (day: string, quoteId?: string) => prisma.workOrder.create({ data: { code: `${tag}-W${(n += 1)}`, customerId, quoteId, status: 'OPEN', serviceDate: at(day) } });
    const [made, other] = [await job('2026-01-10', linked.id), await job('2026-03-10')];
    const { id } = await activity({ customerId, linkedQuoteId: linked.id, activityAt: at('2026-02-01') });
    const { after, account } = await get<{ account: Data; after: { linkedJobs: string[]; quotes: { id: string }[]; jobs: { total: number; first: { id: string }[] } } }>(`/crm/sales-activities/${id}/overview`);
    expect(account).toMatchObject({ lastJobBefore: null, quotesBefore: 0 });
    expect(after.linkedJobs).toEqual([made.id]);
    expect(after.quotes.map((row) => row.id)).toEqual([linked.id, later.id]);
    expect(after.jobs.total).toBe(2);
    expect(after.jobs.first.map((row) => row.id)).toEqual([made.id, other.id]);
  });
});
