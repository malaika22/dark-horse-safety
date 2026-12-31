import { randomUUID } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Prisma, WorkOrder } from '@prisma/client';
import request from 'supertest';
import { yardTodayYmd } from '../src/common/utils/yard-time.util';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { signInAs } from './test-users';

type Role = 'ADMIN' | 'SUPERVISOR' | 'OPERATOR' | 'TECHNICIAN';
type Choices = { total: number; items: Array<{ id: string; name: string; match: { days: number; same: Array<{ item: string; samePrice: boolean }> } | null; onQuote: string | null }> };
type Answer<T = Record<string, unknown>> = { status: number; code?: string; message?: string; data: T };
const { hashTable } = jest.requireActual<{ hashTable: (db: unknown, name: string) => Promise<{ rows: number; checksum: string }> }>('../scripts/history-fingerprint.cjs');

/** A manager links a quote and a work order by hand, and takes the link off (P6-S15). Everything is invented. */
describeWithDatabase('a quote and its work orders', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let tokens: Record<Role, string>;
  let customerId: string;
  let otherId: string;
  const customers: string[] = [];
  const customer = async () => {
    const { id } = await prisma.customer.create({ data: { code: `${tag}-C${customers.length}`, name: `${tag} NAME ${customers.length}` } });
    customers.push(id);
    return id;
  };
  let made = 0;
  const tag = `QA-LINK-${randomUUID()}`.toUpperCase();
  const date = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);
  const lines = [{ item: '300-0001 AIR TRUCK (PER DAY)', unitPrice: 500 }, { item: 'MILEAGE', unitPrice: 2 }];

  const call = async <T = Record<string, unknown>>(role: Role, method: 'get' | 'post' | 'patch', path: string, body?: object): Promise<Answer<T>> => {
    const sent = request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${tokens[role]}`);
    const answer = await (body ? sent.send(body) : sent);
    const { data, error } = answer.body as { data: T; error?: { code: string; message: string } };
    return { status: answer.status, code: error?.code, message: error?.message, data };
  };
  const office = <T = Record<string, unknown>>(method: 'get' | 'post' | 'patch', path: string, body?: object) => call<T>('SUPERVISOR', method, path, body);
  const link = (quoteId: string, jobId: string, role: Role = 'SUPERVISOR') => call(role, 'post', `/crm/quotes/${quoteId}/work-orders/${jobId}`);
  const unlink = (quoteId: string, jobId: string, body: object, role: Role = 'SUPERVISOR') => call(role, 'post', `/crm/quotes/${quoteId}/work-orders/${jobId}/unlink`, body);
  const quote = (more: Partial<Prisma.QuoteUncheckedCreateInput> = {}) =>
    prisma.quote.create({
      data: {
        quoteNumber: `${tag}-Q${(made += 1)}`, customerId, status: 'SENT', amount: 502, createdAt: date('2026-03-01'),
        lineItems: { create: [{ item: 'AIR TRUCK', quantity: 1, rate: 500, amount: 500 }, { item: 'MILEAGE', quantity: 1, rate: 2, amount: 2, sortOrder: 1 }] }, ...more,
      },
    });
  /** A job as the loader leaves it. Its charges come from the client's ticket of the same number. */
  const clientJob = async (day: string, charged = lines, more: Partial<Prisma.WorkOrderUncheckedCreateInput> = {}) => {
    const code = `${tag}-J${(made += 1)}`;
    await prisma.handoffRecord.create({
      data: { dataset: 'work_order', recordKey: code, payload: { sales_ticket_numbers: ['1'], sales_line_items: charged.map(({ item, unitPrice }) => ({ item, unit_price: unitPrice, quantity: 1, amount: unitPrice })) } },
    });
    return prisma.workOrder.create({ data: { code, submissionNumber: code, recordKind: 'work_order', customerId, status: 'COMPLETE', serviceDate: date(day), ...more } });
  };
  const events = (type: string, recordId: string) => prisma.recordEvent.findMany({ where: { recordType: type, recordId }, orderBy: { createdAt: 'asc' } });
  const job = (id: string) => prisma.workOrder.findUniqueOrThrow({ where: { id } });
  const plain = ({ quoteId: _quote, quoteLinkSource: _source, ...rest }: WorkOrder) => rest;

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    tokens = { ADMIN: await signInAs(app, 'ADMIN'), SUPERVISOR: await signInAs(app, 'SUPERVISOR'), OPERATOR: await signInAs(app, 'OPERATOR'), TECHNICIAN: await signInAs(app, 'TECHNICIAN') };
    customerId = await customer();
    otherId = await customer();
  });

  afterAll(async () => {
    if (prisma) {
      const own = { customerId: { in: customers } };
      const ids = [...(await prisma.workOrder.findMany({ where: own, select: { id: true } })), ...(await prisma.quote.findMany({ where: own, select: { id: true } }))].map((row) => row.id);
      await prisma.recordEvent.deleteMany({ where: { recordId: { in: ids } } });
      await prisma.handoffRecord.deleteMany({ where: { recordKey: { startsWith: tag } } });
      await prisma.salesActivity.deleteMany({ where: own });
      await prisma.workOrder.deleteMany({ where: own });
      await prisma.quote.deleteMany({ where: own });
      await prisma.customer.deleteMany({ where: { id: { in: customers } } });
    }
    await app?.close();
  });

  it('suggests only jobs with an item of the quote at the same price, and finds the rest by a search', async () => {
    const { id, quoteNumber } = await quote();
    const near = await clientJob('2026-03-05');
    const far = await clientJob('2026-05-05');
    const before = await clientJob('2026-02-27');
    const price = await clientJob('2026-03-06', [{ item: 'AIR TRUCK', unitPrice: 450 }]);
    const dateOnly = await clientJob('2026-03-02', [{ item: 'MILEAGE', unitPrice: 2 }]);
    await clientJob('2026-03-03', lines, { customerId: otherId });

    const offered = (await office<Choices>('get', `/crm/quotes/${id}/job-choices`)).data;
    expect(offered.items.map((item) => item.id)).toEqual([near.id, far.id]);
    expect(offered.items[0].match).toMatchObject({ days: 4, same: [{ item: 'AIR TRUCK', samePrice: true }, { item: 'MILEAGE' }] });
    const page = (await office<{ possibleJobs: Array<{ id: string }> }>('get', `/crm/quotes/${id}/overview`)).data;
    expect(page.possibleJobs.map((one) => one.id)).toEqual([near.id, far.id]);

    // A search finds any job of the same customer, and claims a reason only where there is one.
    const all = (await office<Choices>('get', `/crm/quotes/${id}/job-choices?q=${tag}`)).data;
    expect(all.total).toBe(5);
    expect(all.items.filter((item) => !item.match).map((item) => item.id).sort()).toEqual([before.id, price.id, dateOnly.id].sort());
    expect((await office<Choices>('get', `/crm/quotes/${id}/job-choices?date=2026-03-02`)).data.items).toEqual([expect.objectContaining({ id: dateOnly.id, match: null })]);
    expect((await office('get', `/crm/quotes/${id}/job-choices?date=soon`)).status).toBe(400);

    // The same from the job's side.
    const quotes = async (jobId: string, search = '') => (await office<Choices>('get', `/crm/quotes/for-work-order/${jobId}${search}`)).data.items.map((item) => item.name);
    expect(await quotes(near.id)).toEqual([quoteNumber]);
    expect(await quotes(dateOnly.id)).toEqual([]);
    expect(await quotes(dateOnly.id, `?q=${quoteNumber}`)).toEqual([quoteNumber]);
  });

  it("stores the link and nothing else on the client's rows, and says it in both histories", async () => {
    const sent = await quote();
    const { id: jobId } = await clientJob('2026-03-05');
    const [was, wasQuote, hash] = [await job(jobId), await prisma.quote.findUniqueOrThrow({ where: { id: sent.id } }), await hashTable(prisma, 'WorkOrder')];

    expect((await link(sent.id, jobId)).status).toBe(201);
    const linked = await job(jobId);
    expect(linked).toMatchObject({ quoteId: sent.id, quoteLinkSource: 'OFFICE' });
    expect(plain(linked)).toEqual(plain(was));
    expect(await prisma.quote.findUniqueOrThrow({ where: { id: sent.id } })).toEqual(wasQuote);
    expect(await hashTable(prisma, 'WorkOrder')).toEqual(hash);
    const page = (await office<{ workOrders: object[]; possibleJobs: object[] }>('get', `/crm/quotes/${sent.id}/overview`)).data;
    expect(page).toMatchObject({ workOrders: [{ id: jobId, quoteLinkSource: 'OFFICE' }], possibleJobs: [] });
    expect((await office('get', `/crm/work-orders/${jobId}/packet`)).data).toMatchObject({ quote: { id: sent.id }, quoteLinkSource: 'OFFICE' });

    // A reason is asked, and an empty one is refused.
    for (const body of [{}, { reason: '  ' }]) expect(await unlink(sent.id, jobId, body)).toMatchObject({ status: 400, code: 'REASON_REQUIRED' });
    expect((await job(jobId)).quoteId).toBe(sent.id);
    expect((await unlink(sent.id, jobId, { reason: 'QA wrong site' })).status).toBe(201);
    expect(await job(jobId)).toEqual(was);
    expect(await unlink(sent.id, jobId, { reason: 'QA' })).toMatchObject({ status: 409, code: 'NOT_LINKED' });

    for (const [type, recordId, does] of [['WORK_ORDER', jobId, ['QUOTE_LINKED', 'QUOTE_UNLINKED']], ['QUOTE', sent.id, ['JOB_LINKED', 'JOB_UNLINKED']]] as const) {
      const said = await events(type, recordId);
      expect(said.map((event) => event.action)).toEqual(does);
      expect(said.every((event) => event.userName && event.createdAt)).toBe(true);
      expect(said.map((event) => event.reason)).toEqual([null, 'QA wrong site']);
    }
    expect((await call('OPERATOR', 'get', `/history/QUOTE/${sent.id}`)).data).toMatchObject({ total: 2 });
    expect((await call('TECHNICIAN', 'get', `/history/QUOTE/${sent.id}`)).status).toBe(403);
  });

  it('is only for managers', async () => {
    const { id } = await quote();
    const { id: jobId } = await clientJob('2026-03-05');
    for (const role of ['OPERATOR', 'TECHNICIAN'] as const) expect((await link(id, jobId, role)).status).toBe(403);
    expect((await link(id, jobId, 'ADMIN')).status).toBe(201);
    for (const role of ['OPERATOR', 'TECHNICIAN'] as const) expect((await unlink(id, jobId, { reason: 'QA' }, role)).status).toBe(403);
    expect((await job(jobId)).quoteId).toBe(id);
  });

  it("refuses another customer's job, a second quote on a job, a draft and a cancelled job", async () => {
    const [one, two, draft] = [await quote(), await quote(), await quote({ status: 'DRAFT' })];
    const mine = await clientJob('2026-03-05');
    const theirs = await clientJob('2026-03-05', lines, { customerId: otherId });
    const gone = await prisma.workOrder.create({ data: { code: `${tag}-GONE`, customerId, status: 'ARCHIVED', archivedAt: new Date(), serviceDate: date('2026-03-05') } });
    expect(await link(one.id, theirs.id)).toMatchObject({ status: 400, code: 'QUOTE_OF_OTHER_CUSTOMER' });
    expect(await link(draft.id, mine.id)).toMatchObject({ status: 409, code: 'QUOTE_IS_DRAFT' });
    expect(await link(one.id, gone.id)).toMatchObject({ status: 409, code: 'JOB_CANCELLED' });
    expect((await link(one.id, randomUUID())).status).toBe(404);

    // Two people at once: one link.
    const answers = await Promise.all([link(one.id, mine.id), link(two.id, mine.id)]);
    expect(answers.map((answer) => answer.status).sort()).toEqual([201, 409]);
    const { quoteId } = await job(mine.id);
    const [winner, loser] = quoteId === one.id ? [one, two] : [two, one];
    const refused = await link(loser.id, mine.id);
    expect(refused).toMatchObject({ status: 409, code: 'JOB_HAS_QUOTE' });
    expect(refused.message).toContain(winner.quoteNumber);
    // It is found by a search, and says where it is.
    expect((await office<Choices>('get', `/crm/quotes/${loser.id}/job-choices?q=${mine.code}`)).data.items).toEqual([expect.objectContaining({ id: mine.id, onQuote: winner.quoteNumber })]);

    // A quote may have several jobs, and keeps its customer while it has one.
    const second = await clientJob('2026-03-07');
    expect((await link(winner.id, second.id)).status).toBe(201);
    expect(await office('patch', `/crm/quotes/${winner.id}`, { customerId: otherId })).toMatchObject({ status: 409, code: 'QUOTE_HAS_JOB' });
  });

  it('makes a second job from a quote only when asked for one, and opens the quote again when the last is taken off', async () => {
    const today = yardTodayYmd();
    const { id } = await quote({ status: 'WON' });
    const make = (more: object = {}) => office<{ id: string; code: string }>('post', '/crm/work-orders', { customerId, quoteId: id, status: 'OPEN', serviceDate: today, ...more });
    const status = async () => (await prisma.quote.findUniqueOrThrow({ where: { id } })).status;
    const first = (await make()).data;
    expect(await make()).toMatchObject({ status: 409, code: 'ALREADY_CONVERTED' });
    expect((await office('get', `/crm/quotes/${id}/convert-eligibility`)).data).toMatchObject({ alreadyConverted: true, canConvert: false, blockerMessage: null, jobs: [{ id: first.id, code: first.code }] });
    const second = await make({ anotherJob: true });
    expect(second.status).toBe(201);
    expect(Number((await job(second.data.id)).amount)).toBe(502);
    expect(await prisma.salesActivity.count({ where: { linkedQuoteId: id } })).toBe(1);
    expect((await events('QUOTE', id)).map((event) => [event.action, event.old])).toEqual([['BECAME_JOB', { quoteStatus: 'WON' }], ['BECAME_JOB', null]]);

    // A job linked by hand does not count as made from it.
    const hand = await clientJob('2026-03-05');
    await link(id, hand.id);
    expect((await unlink(id, first.id, { reason: 'QA' })).data).toMatchObject({ quoteOpen: false });
    expect(await status()).toBe('CONVERTED');
    expect((await unlink(id, second.data.id, { reason: 'QA' })).data).toMatchObject({ quoteOpen: true });
    expect(await status()).toBe('WON');
    expect((await job(hand.id)).quoteId).toBe(id);
  });

  it('says on the form what saving an edit would say, and saves nothing', async () => {
    const today = yardTodayYmd();
    const expired = await prisma.customer.update({ where: { id: otherId }, data: { msaOnFile: true, msaExpiry: date('2020-01-01') } });
    const own = await prisma.workOrder.create({ data: { code: `${tag}-EDIT`, customerId, status: 'OPEN', serviceDate: date(today), highPriority: true } });
    const check = (body: object, role: Role = 'SUPERVISOR') => call<{ refused: string | null; stop: string | null; people: object[] }>(role, 'post', `/crm/work-orders/${own.id}/check-edit`, body);
    expect((await check({ title: 'QA' })).data).toEqual({ refused: null, stop: null, people: [] });
    expect((await check({ customerId: expired.id })).data.stop).toContain('MSA');
    expect((await check({ serviceDate: today, serviceEndDate: '2020-01-01' })).data.refused).toBe('The end is before the job start.');
    expect((await check({ title: 'QA' }, 'OPERATOR')).status).toBe(403);
    expect(await job(own.id)).toEqual(own);
    expect((await office('get', `/crm/work-orders/${own.id}/edit`)).data).toMatchObject({ highPriority: true, quoteNumber: null });

    const { id } = await quote();
    await link(id, own.id);
    expect((await check({ customerId: otherId })).data.refused).toContain('is linked to a quote');
    // Making a job refuses the same end.
    expect(await office('post', '/crm/work-orders', { customerId, serviceDate: today, scheduledStart: `${today}T09:00`, scheduledEnd: `${today}T08:00` })).toMatchObject({ status: 400, code: 'END_BEFORE_START' });
  });

  it('links by itself only the pairs that leave no doubt, and only when the owner confirms the list', async () => {
    type Pair = { quoteId: string; quoteNumber: string; jobId: string; days: number; shared: Array<{ item: string; price: number; jobsAtPrice: number }> };
    type Ran = { pairs: Pair[]; linked: number };
    const { run } = jest.requireActual<{ run: (db: unknown, options: object) => Promise<Ran> }>('../scripts/match-quotes.cjs');
    // The script reads the same file from the built API.
    const matching = jest.requireActual<object>('../src/crm/quotes/quote-data-match');
    const charged = [{ item: 'DHS-1099 QA DATA MONITORS (PER DAY)', unitPrice: 123.45 }, { item: 'MILEAGE', unitPrice: 2 }];
    const sent = (of: string, more: Partial<Prisma.QuoteUncheckedCreateInput> = {}) =>
      quote({ customerId: of, lineItems: { create: [{ item: 'QA Data Monitor', quantity: 1, rate: 123.45, amount: 123.45 }, { item: 'MILEAGE', quantity: 1, rate: 2, amount: 2, sortOrder: 1 }] }, ...more });
    const done = (of: string, day: string, more: Partial<Prisma.WorkOrderUncheckedCreateInput> = {}, lines = charged) => clientJob(day, lines, { customerId: of, ...more });

    // The one that leaves no doubt. A cancelled job, a draft and a job with mileage only don't make it doubtful.
    const safe = await customer();
    const [safeQuote, safeJob] = [await sent(safe), await done(safe, '2026-03-06')];
    await done(safe, '2026-03-07', { archivedAt: new Date() });
    await done(safe, '2026-03-08', {}, [{ item: 'MILEAGE', unitPrice: 2 }]);
    await sent(safe, { status: 'DRAFT' });
    // One quote, two jobs.
    const twoJobs = await customer();
    await sent(twoJobs);
    await done(twoJobs, '2026-03-06');
    await done(twoJobs, '2026-03-20');
    // Two quotes, one job.
    const twoQuotes = await customer();
    await sent(twoQuotes);
    await sent(twoQuotes);
    await done(twoQuotes, '2026-03-06');
    // The only job, but four months later.
    const late = await customer();
    await sent(late);
    await done(late, '2026-07-01');
    // The customer had the same item at the same price before the quote.
    const usual = await customer();
    await sent(usual);
    await done(usual, '2026-03-06');
    await done(usual, '2025-01-10');
    // The office linked this pair and took it apart again.
    const refused = await customer();
    const [refusedQuote, refusedJob] = [await sent(refused), await done(refused, '2026-03-06')];
    await link(refusedQuote.id, refusedJob.id);
    await unlink(refusedQuote.id, refusedJob.id, { reason: 'QA not this job' });

    const own = { customerId: { in: [safe, twoJobs, twoQuotes, late, usual, refused] } };
    const state = async () => ({
      jobs: await prisma.workOrder.findMany({ where: own, orderBy: { id: 'asc' } }),
      quotes: await prisma.quote.findMany({ where: own, orderBy: { id: 'asc' } }),
      events: await prisma.recordEvent.count(),
      hash: await hashTable(prisma, 'WorkOrder'),
    });
    const before = await state();
    const said: string[] = [];

    // Listing changes nothing, and neither does confirming another number than the list has.
    const listed = await run(prisma, { matching, log: (line: string) => said.push(line) });
    expect(listed.pairs.filter((pair) => before.quotes.some((one) => one.id === pair.quoteId))).toEqual([expect.objectContaining({ quoteId: safeQuote.id, jobId: safeJob.id, days: 5, shared: [{ item: 'QA Data Monitor', price: 123.45, jobsAtPrice: 9 }] })]);
    expect(listed.linked).toBe(0);
    const text = said.join('\n');
    expect(text).toContain(`Quote ${safeQuote.quoteNumber} -> work order ${safeJob.code}: 5 days after the quote. Both have QA Data Monitor at $123.45 (9 work orders of all customers have it at that price)`);
    expect(text).toContain(`node scripts/match-quotes.cjs --confirm=${listed.pairs.length}`);
    expect(text).not.toContain('NAME');
    expect((await run(prisma, { matching, confirm: listed.pairs.length + 1, log: () => undefined })).linked).toBe(0);
    expect(await state()).toEqual(before);

    // Confirmed: the link and where it came from, and nothing else on the client's row or on the quote.
    expect((await run(prisma, { matching, confirm: listed.pairs.length, log: () => undefined })).linked).toBe(listed.pairs.length);
    const after = await state();
    expect(after.jobs.filter((one) => one.quoteId)).toEqual([expect.objectContaining({ id: safeJob.id, quoteId: safeQuote.id, quoteLinkSource: 'DATA' })]);
    expect(after.jobs.map(plain)).toEqual(before.jobs.map(plain));
    expect(after.quotes).toEqual(before.quotes);
    expect(after.hash).toEqual(before.hash);
    for (const [type, recordId, action] of [['WORK_ORDER', safeJob.id, 'QUOTE_LINKED'], ['QUOTE', safeQuote.id, 'JOB_LINKED']] as const) {
      expect(await events(type, recordId)).toEqual([expect.objectContaining({ action, userId: null, userName: 'Matched from data', reason: 'The only match both ways: QA Data Monitor at $123.45, 5 days after the quote' })]);
    }
    expect((await office<{ workOrders: object[] }>('get', `/crm/quotes/${safeQuote.id}/overview`)).data.workOrders).toMatchObject([{ id: safeJob.id, quoteLinkSource: 'DATA' }]);

    // A second run has nothing left.
    const again = await run(prisma, { matching, confirm: 0, log: () => undefined });
    expect(again).toMatchObject({ pairs: [], linked: 0 });
    expect(await state()).toEqual(after);

    // The office takes it apart: it stays apart.
    expect((await unlink(safeQuote.id, safeJob.id, { reason: 'QA not from this quote' })).status).toBe(201);
    expect(await run(prisma, { matching, confirm: 1, log: () => undefined })).toMatchObject({ pairs: [], linked: 0 });
    expect(await job(safeJob.id)).toEqual(before.jobs.find((one) => one.id === safeJob.id));
  });
});
