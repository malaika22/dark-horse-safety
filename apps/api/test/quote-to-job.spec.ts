import { randomUUID } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { yardTodayYmd } from '../src/common/utils/yard-time.util';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { signInAs } from './test-users';

type Answer = { status: number; body: { error?: { code?: string }; data?: Record<string, unknown> } };

/** The create form with a quote on it: one save makes the job and closes the quote, or neither. Everything is invented. */
describeWithDatabase('a job made from a quote', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let supervisor: string;
  const tag = `QA-QUOTE-${randomUUID()}`.toUpperCase();
  const today = yardTodayYmd();
  const customerIds: string[] = [];

  const send = async (method: 'get' | 'post', path: string, body?: object): Promise<Answer> => {
    const sent = request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${supervisor}`);
    const answer = await (body ? sent.send(body) : sent);
    return { status: answer.status, body: answer.body as Answer['body'] };
  };
  const seen = (answer: Answer) => ({ status: answer.status, code: answer.body.error?.code });
  const customer = async (name: string, data: object = {}) => {
    const { id } = await prisma.customer.create({ data: { code: `${tag}-${name}`, name: `${tag} ${name}`, ...data } });
    customerIds.push(id);
    return id;
  };
  const quote = (customerId: string, name: string) =>
    prisma.quote.create({
      data: { quoteNumber: `${tag}-${name}`, customerId, status: 'SENT', amount: 500, lineItems: { create: [{ item: 'QA SERVICE', quantity: 2, rate: 250, amount: 500 }] } },
    });
  const make = (customerId: string, quoteId: string, more: object = {}) =>
    send('post', '/crm/work-orders', { customerId, quoteId, status: 'OPEN', category: 'QA TYPE', serviceDate: today, scheduledStart: `${today}T08:00`, scheduledEnd: `${today}T12:00`, ...more });

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    supervisor = await signInAs(app, 'SUPERVISOR');
  });

  afterAll(async () => {
    if (prisma) {
      const jobs = await prisma.workOrder.findMany({ where: { customerId: { in: customerIds } }, select: { id: true } });
      await prisma.recordEvent.deleteMany({ where: { recordId: { in: jobs.map((job) => job.id) } } });
      await prisma.salesActivity.deleteMany({ where: { customerId: { in: customerIds } } });
      await prisma.workOrder.deleteMany({ where: { customerId: { in: customerIds } } });
      await prisma.quote.deleteMany({ where: { customerId: { in: customerIds } } });
      await prisma.customer.deleteMany({ where: { id: { in: customerIds } } });
    }
    await app?.close();
  });

  it('keeps the times, takes the prices, closes the quote and works without an MSA on file', async () => {
    const customerId = await customer('A');
    const { id } = await quote(customerId, 'A');
    const eligibility = (await send('get', `/crm/quotes/${id}/convert-eligibility`)).body.data!;
    expect(eligibility).toMatchObject({ canConvert: true, blockerMessage: null });
    expect(eligibility.checks).toEqual(expect.arrayContaining([expect.objectContaining({ key: 'msa', ok: false, stops: false, detail: 'Not on file' })]));

    const made = await make(customerId, id);
    expect(seen(made)).toEqual({ status: 201, code: undefined });
    const job = await prisma.workOrder.findUniqueOrThrow({ where: { id: made.body.data!.id as string } });
    expect(job).toMatchObject({ quoteId: id, status: 'OPEN', scheduledStart: `${today}T08:00`, scheduledEnd: `${today}T12:00` });
    expect(Number(job.amount)).toBe(500);
    expect(job.lineItemsSnapshot).toEqual([{ item: 'QA SERVICE', quantity: 2, rate: 250, amount: 500 }]);
    expect(await prisma.quote.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'CONVERTED', conversionOverrideReason: null });
    expect(await prisma.salesActivity.count({ where: { linkedQuoteId: id, outcome: 'WON' } })).toBe(1);
    // "Made from quote ..." says who made it; no second "created" line.
    expect((await prisma.recordEvent.findMany({ where: { recordId: job.id } })).map((event) => event.action)).toEqual(['MADE_FROM_QUOTE']);

    expect(seen(await make(customerId, id))).toEqual({ status: 409, code: 'ALREADY_CONVERTED' });
    expect(await prisma.workOrder.count({ where: { quoteId: id } })).toBe(1);
  });

  it('makes one job when two people save the same quote at once', async () => {
    const customerId = await customer('B');
    const { id } = await quote(customerId, 'B');
    const answers = await Promise.all([make(customerId, id), make(customerId, id)]);
    expect(answers.map((answer) => answer.status).sort()).toEqual([201, 409]);
    expect(await prisma.workOrder.count({ where: { quoteId: id } })).toBe(1);
  });

  it("refuses another customer's quote and leaves it open", async () => {
    const [owner, other] = [await customer('C'), await customer('D')];
    const { id } = await quote(owner, 'C');
    expect(seen(await make(other, id))).toEqual({ status: 400, code: 'QUOTE_OF_OTHER_CUSTOMER' });
    expect(await prisma.quote.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'SENT', convertedAt: null });
  });

  it('fills the form in from a quote in any status, and needs no location', async () => {
    const customerId = await customer('F');
    const { id } = await quote(customerId, 'F');
    await prisma.quote.update({ where: { id }, data: { status: 'DRAFT', hasPo: true, poNumber: 'QA-PO-1' } });
    const byLink = async () => (await send('get', `/crm/work-orders/form-options/search?kind=quote&id=${id}`)).body.data as unknown as object[];
    expect(await byLink()).toEqual([expect.objectContaining({ value: id, customerId, status: 'DRAFT', poNumber: 'QA-PO-1', contactId: null })]);
    // The list to pick from still holds only quotes that can become a job.
    expect((await send('get', `/crm/work-orders/form-options/search?kind=quote&customerId=${customerId}`)).body.data).toEqual([]);

    expect(seen(await make(customerId, id))).toEqual({ status: 403, code: 'CONVERT_BLOCKED' });
    expect((await make(customerId, id, { overrideReason: 'QA agreed by phone' })).status).toBe(201);
    expect(await prisma.workOrder.findFirstOrThrow({ where: { quoteId: id } })).toMatchObject({ locationId: null });
    expect(await byLink()).toEqual([expect.objectContaining({ status: 'CONVERTED' })]);
  });

  it('asks a reason when the MSA has run out, and keeps it', async () => {
    const customerId = await customer('E', { msaOnFile: true, msaExpiry: new Date('2020-01-01') });
    const { id } = await quote(customerId, 'E');
    expect(seen(await make(customerId, id))).toEqual({ status: 403, code: 'CONVERT_BLOCKED' });
    expect(await prisma.workOrder.count({ where: { quoteId: id } })).toBe(0);
    expect((await make(customerId, id, { overrideReason: 'QA renewal is signed' })).status).toBe(201);
    expect(await prisma.quote.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'CONVERTED', conversionOverrideReason: 'QA renewal is signed' });
  });
});
