import { randomUUID } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { yardTodayYmd } from '../src/common/utils/yard-time.util';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { signInAs } from './test-users';

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-return */
type Answer = { status: number; body: any };
type Method = 'get' | 'post' | 'patch';
type Role = 'ADMIN' | 'SUPERVISOR' | 'OPERATOR' | 'TECHNICIAN';

/** Cancelling does what the dialog says, and the quote can be used again (P4-S14). Everything is invented. */
describeWithDatabase('a cancelled job', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let tokens: Record<Role, string>;
  let customerId: string;
  let employeeId: string;
  const tag = `QA-CANCEL-${randomUUID()}`.toUpperCase();
  const date = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);
  const today = yardTodayYmd();
  let made = 0;

  const call = async (role: Role, method: Method, path: string, body?: object): Promise<Answer> => {
    const sent = request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${tokens[role]}`);
    const answer = await (body ? sent.send(body) : sent);
    return { status: answer.status, body: answer.body };
  };
  const office = (method: Method, path: string, body?: object) => call('SUPERVISOR', method, path, body);
  const ok = async (sent: Promise<Answer>) => {
    const answer = await sent;
    if (answer.status >= 300) throw new Error(`Refused with ${answer.status} ${answer.body.error?.code ?? ''}: ${String(answer.body.error?.message)}`);
    return answer.body.data;
  };
  const make = (more: object = {}) => prisma.workOrder.create({ data: { code: `${tag}-${(made += 1)}`, customerId, status: 'OPEN', serviceDate: date(today), ...more } });
  const cancel = (id: string, body: object = {}) => office('post', `/crm/work-orders/${id}/cancel`, { reason: 'QA', ...body });
  const line = async (recordId: string) => (await prisma.recordEvent.findFirstOrThrow({ where: { recordId, action: 'CANCEL' } })).new;
  const time = (workOrderCode: string, more: object = {}) =>
    prisma.timeEntry.create({ data: { employeeId, workOrderCode, workDate: date(today), cycleLabel: tag, clockIn: '08:00', clockOut: '10:00', hours: 2, billable: true, billableHours: 2, status: 'PENDING', ...more } });
  const po = (code: string) => ({ code, status: 'APPROVED', amount: 100, vendor: 'QA VENDOR', received: false, billBack: true });
  const ticket = (workOrderId: string, codes: string[], more: object = {}) =>
    prisma.salesTicket.create({
      data: { code: `${tag}-ST-${(made += 1)}`, workOrderId, customerId, status: 'RETURNED', serviceItem: 'QA', submittedRate: 1, submittedHours: 1, submittedValue: 1, detailPacket: { kept: 'QA', vendorPos: { items: codes.map(po) } }, ...more },
    });

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    tokens = { ADMIN: await signInAs(app, 'ADMIN'), SUPERVISOR: await signInAs(app, 'SUPERVISOR'), OPERATOR: await signInAs(app, 'OPERATOR'), TECHNICIAN: await signInAs(app, 'TECHNICIAN') };
    customerId = (await prisma.customer.create({ data: { code: tag, name: tag } })).id;
    employeeId = (await prisma.employee.create({ data: { code: tag, firstName: 'QA', lastName: tag, roleTitle: 'Field Technician' } })).id;
  });

  afterAll(async () => {
    if (prisma && customerId) {
      const jobs = await prisma.workOrder.findMany({ where: { customerId }, select: { id: true } });
      await prisma.recordEvent.deleteMany({ where: { recordId: { in: jobs.map((row) => row.id) } } });
      await prisma.timeEntry.deleteMany({ where: { employeeId } });
      await prisma.payCycle.deleteMany({ where: { code: tag } });
      await prisma.salesActivity.deleteMany({ where: { customerId } });
      await prisma.salesTicket.deleteMany({ where: { customerId } });
      await prisma.workOrder.deleteMany({ where: { customerId } });
      await prisma.quote.deleteMany({ where: { customerId } });
      await prisma.customer.delete({ where: { id: customerId } });
      await prisma.employee.delete({ where: { id: employeeId } });
    }
    await app?.close();
  });

  describe('its hours', () => {
    it('are kept and marked not billable, and the decided, locked, client and shop ones stay as they were', async () => {
      const job = await make();
      const long = date('2019-01-05');
      await prisma.payCycle.create({ data: { code: tag, label: tag, cycleNumber: 1, startDate: date('2019-01-01'), endDate: date('2019-01-14'), status: 'CLOSED' } });
      const open = await time(job.code);
      const running = await time(job.code, { clockOut: null, hours: 0, billableHours: null });
      const left = [
        await time(job.code, { status: 'APPROVED' }),
        await time(job.code, { status: 'LOCKED', locked: true }),
        await time(job.code, { workDate: long }),
        await time(job.code, { source: 'IMPORTED', importKey: `${tag}-1` }),
        await time(job.code, { category: 'NON_BILLABLE', billable: false, billableHours: 0, nonBillableReason: 'SHOP' }),
      ];
      const preview = await ok(office('get', `/crm/work-orders/${job.id}/cancel-preview`));
      expect(preview).toMatchObject({ blocked: false, entriesOpen: 2, hoursOpen: 2, hoursFixed: 10 });

      const answer = await ok(cancel(job.id, { timeHandling: 'KEEP_NON_BILLABLE' }));
      expect(answer).toMatchObject({ ok: true, banner: '2 h marked not billable. 10 h left as they were.' });
      const now = (id: string) => prisma.timeEntry.findUniqueOrThrow({ where: { id } });
      const marked = await now(open.id);
      expect(marked).toMatchObject({ billable: false, nonBillableReason: 'Job cancelled', status: 'PENDING', archivedAt: null });
      expect([marked.hours, marked.billableHours, marked.nonBillableHours].map(Number)).toEqual([2, 0, 2]);
      expect(marked.editHistory).toEqual([expect.objectContaining({ label: `Marked not billable: ${job.code} was cancelled` })]);
      expect(await now(running.id)).toMatchObject({ billable: false, billableHours: null });
      for (const entry of left) expect(await now(entry.id)).toEqual(entry);
      expect(await line(job.id)).toMatchObject({ status: 'ARCHIVED', hours: 2, hoursMarked: 'not billable' });
    });

    it('are billable by default, also one marked otherwise before', async () => {
      const job = await make();
      const [as, was] = [await time(job.code), await time(job.code, { billable: false, billableHours: 0, nonBillableHours: 2, nonBillableReason: 'QA' })];
      expect((await ok(cancel(job.id))).banner).toBe('4 h marked billable.');
      expect(await prisma.timeEntry.findUniqueOrThrow({ where: { id: as.id } })).toEqual(as);
      const entry = await prisma.timeEntry.findUniqueOrThrow({ where: { id: was.id } });
      expect(entry).toMatchObject({ billable: true, nonBillableHours: null, nonBillableReason: null });
      expect(Number(entry.billableHours)).toBe(2);
    });

    it('can not be voided any more', async () => {
      const job = await make();
      expect((await cancel(job.id, { timeHandling: 'VOID' })).status).toBe(400);
      expect((await prisma.workOrder.findUniqueOrThrow({ where: { id: job.id } })).status).toBe('OPEN');
    });
  });

  describe('its POs', () => {
    it('made in the app are kept or cancelled as chosen, and leave the figures', async () => {
      const job = await make();
      const [keep, drop] = [`${tag}-PO-1`, `${tag}-PO-2`];
      const { id } = await ticket(job.id, [keep, drop]);
      await prisma.purchaseOrder.create({ data: { code: `${tag}-C`, poNumber: `${tag}-C`, workOrderId: job.id, customerId } });
      const preview = await ok(office('get', `/crm/work-orders/${job.id}/cancel-preview`));
      expect((preview.purchaseOrders as Array<{ code: string; canCancel: boolean }>).map((row) => [row.code, row.canCancel])).toEqual([[keep, true], [drop, true], [`${tag}-C`, false]]);
      const total = async () => (await ok(office('get', '/operations/purchase-orders'))).kpis.totalAmount as number;
      const before = await total();

      // A client's PO is never cancelled, and then nothing else is either.
      const clientPo = await prisma.purchaseOrder.findFirstOrThrow({ where: { code: `${tag}-C` } });
      expect((await cancel(job.id, { poActions: { [`${tag}-C`]: 'CANCEL', [drop]: 'CANCEL' } })).status).toBe(400);
      expect((await prisma.workOrder.findUniqueOrThrow({ where: { id: job.id } })).status).toBe('OPEN');

      expect((await ok(cancel(job.id, { poActions: { [keep]: 'KEEP', [drop]: 'CANCEL' } }))).banner).toBe(`Cancelled: PO ${drop}.`);
      expect((await prisma.salesTicket.findUniqueOrThrow({ where: { id } })).detailPacket).toEqual({ kept: 'QA', vendorPos: { items: [po(keep), { ...po(drop), status: 'CANCELLED' }] } });
      expect(await prisma.purchaseOrder.findFirstOrThrow({ where: { code: `${tag}-C` } })).toEqual(clientPo);
      expect(await total()).toBe(before - 100);
      expect(await line(job.id)).toMatchObject({ posCancelled: drop });
      await prisma.purchaseOrder.deleteMany({ where: { code: `${tag}-C` } });
    });
  });

  it('is refused to operators and technicians, and changes nothing when a ticket is in hand', async () => {
    const job = await make();
    const entry = await time(job.code);
    for (const role of ['OPERATOR', 'TECHNICIAN'] as const) expect((await call(role, 'post', `/crm/work-orders/${job.id}/cancel`, { reason: 'QA' })).status).toBe(403);
    await ticket(job.id, [], { status: 'SUBMITTED' });
    expect(await ok(cancel(job.id, { timeHandling: 'KEEP_NON_BILLABLE' }))).toMatchObject({ ok: false, blocked: true });
    expect(await prisma.timeEntry.findUniqueOrThrow({ where: { id: entry.id } })).toEqual(entry);
  });

  describe('its quote', () => {
    const quote = (name: string, more: object = {}) => prisma.quote.create({ data: { quoteNumber: `${tag}-${name}`, customerId, status: 'SENT', amount: 5, ...more } });
    const fromQuote = (quoteId: string, more: object = {}) => office('post', '/crm/work-orders', { customerId, quoteId, status: 'OPEN', serviceDate: today, ...more });
    const openJobs = async () => (await prisma.customer.findUniqueOrThrow({ where: { id: customerId } })).openJobs;

    it('goes back to what it was and becomes one new job, also when two people do it at once', async () => {
      const { id, quoteNumber } = await quote('Q1', { status: 'WON' });
      const jobs = await openJobs();
      const first = await ok(fromQuote(id));
      expect(await openJobs()).toBe(jobs + 1);
      expect((await ok(office('get', `/crm/work-orders/${first.id}/cancel-preview`))).quoteNumber).toBe(quoteNumber);
      expect((await ok(cancel(first.id))).banner).toBe(`Quote ${quoteNumber} can be turned into a work order again.`);
      expect(await prisma.quote.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'WON', convertedAt: null, convertedById: null, conversionOverrideReason: null });
      expect(await openJobs()).toBe(jobs);
      expect(await line(first.id)).toMatchObject({ quoteOpen: quoteNumber });
      expect(await ok(office('get', `/crm/quotes/${id}/overview`))).toMatchObject({ workOrders: [], cancelledJobs: [{ id: first.id, code: first.code }] });
      expect((await ok(office('get', `/crm/quotes/${id}/convert-eligibility`))).canConvert).toBe(true);

      const answers = await Promise.all([fromQuote(id), fromQuote(id)]);
      expect(answers.map((answer) => answer.status).sort()).toEqual([201, 409]);
      expect(await prisma.workOrder.count({ where: { quoteId: id, archivedAt: null } })).toBe(1);
      expect(await openJobs()).toBe(jobs + 1);
    });

    it('goes back to a draft that a manager let past, and without a note of it to the nearest status', async () => {
      const draft = await quote('Q2', { status: 'DRAFT' });
      const job = await ok(fromQuote(draft.id, { overrideReason: 'QA agreed' }));
      await ok(cancel(job.id));
      expect(await prisma.quote.findUniqueOrThrow({ where: { id: draft.id } })).toMatchObject({ status: 'DRAFT', conversionOverrideReason: null });

      for (const [name, sentAt, status] of [['Q3', new Date(), 'SENT'], ['Q4', null, 'OPEN']] as const) {
        const old = await quote(name, { status: 'CONVERTED', convertedAt: new Date(), sentAt });
        await ok(cancel((await make({ quoteId: old.id })).id));
        expect((await prisma.quote.findUniqueOrThrow({ where: { id: old.id } })).status).toBe(status);
      }
    });

    it('stays used while another live job was made from it', async () => {
      const { id } = await quote('Q5', { status: 'CONVERTED', convertedAt: new Date() });
      const [one] = [await make({ quoteId: id }), await make({ quoteId: id })];
      await ok(cancel(one.id));
      expect((await prisma.quote.findUniqueOrThrow({ where: { id } })).status).toBe('CONVERTED');
    });
  });
});
