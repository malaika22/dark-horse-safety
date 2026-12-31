import { randomUUID } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Prisma } from '@prisma/client';
import request from 'supertest';
import { yardTodayYmd } from '../src/common/utils/yard-time.util';
import { fieldLockReason } from '../src/operations/sales-tickets/sales-tickets.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { signInAs, type QaName } from './test-users';

type Invoice = {
  id: string; state: string; number: string | null; total: number; invoiceDate: string; dueDate: string | null; terms: string | null; poNumber: string | null; recipient: string | null;
  sentOn: string | null; sentByName: string | null; undoneByName: string | null; undoneReason: string | null; customer: { id: string };
  tickets: Array<{ id: string; code: string; total: number; lines: Array<{ item: string; total: number }> }>;
};
type Draft = Omit<Invoice, 'id'> & { jobsWithoutPo: Array<{ code: string }> };
type List = { items: Invoice[]; total: number; states: Array<{ state: string; n: number; amount: number }> };

/** Approved tickets on an invoice: who may, what is refused, and one total everywhere. Every person and amount is invented. */
describeWithDatabase('invoices', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let customerId: string;
  let otherId: string;
  const tokens = {} as Record<QaName, string>;
  const tag = `QA-INV-${randomUUID()}`;
  const today = yardTodayYmd();
  const day = new Date(`${today}T00:00:00.000Z`);

  const call = async (method: 'get' | 'post' | 'patch', path: string, body?: object, as: QaName = 'SUPERVISOR') => {
    const sent = request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${tokens[as]}`);
    const answer = await (body ? sent.send(body) : sent);
    const json = answer.body as { data?: unknown; error?: { message?: string; code?: string } };
    return { status: answer.status, data: json.data, message: json.error?.message ?? '', code: json.error?.code };
  };
  const ok = async <T>(sent: ReturnType<typeof call>) => {
    const { status, data, message } = await sent;
    if (status >= 300) throw new Error(`${status} ${message}`);
    return data as T;
  };
  const get = <T>(path: string) => ok<T>(call('get', path));
  const make = (ticketIds: string[], more: object = {}, as?: QaName) => call('post', '/operations/invoices', { ticketIds, invoiceDate: today, ...more }, as);
  const made = (ticketIds: string[], more: object = {}) => ok<Invoice>(make(ticketIds, more));
  const stateOf = async (id: string) => (await get<{ billing: { state: string } }>(`/operations/billing/${id}`)).billing.state;
  const events = (recordType: string, recordId: string) => prisma.recordEvent.findMany({ where: { recordType, recordId }, orderBy: { createdAt: 'asc' } });

  let count = 0;
  const job = (data: Partial<Prisma.WorkOrderUncheckedCreateInput> = {}) =>
    prisma.workOrder.create({ data: { code: `${tag}-J${(count += 1)}`, customerId, status: 'COMPLETE', serviceDate: day, ...data } });
  /** An approved app ticket with one line of `amount`. */
  const ticket = async (amount = 100, data: Partial<Prisma.SalesTicketUncheckedCreateInput> = {}, jobData: Partial<Prisma.WorkOrderUncheckedCreateInput> = {}) => {
    const owner = data.customerId ?? customerId;
    const workOrderId = data.workOrderId ?? (await job({ customerId: owner, ...jobData })).id;
    return prisma.salesTicket.create({
      data: {
        code: `${tag}-T${(count += 1)}`, customerId: owner, serviceItem: 'QA', status: 'APPROVED', submittedRate: 0, submittedHours: 0, submittedValue: amount,
        detailPacket: { lineItems: [{ item: 'QA RENTAL', qty: 1, rate: amount, amount }] }, ...data, workOrderId,
      },
    });
  };

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    for (const role of ['ADMIN', 'SUPERVISOR', 'OPERATOR', 'TECHNICIAN'] as const) tokens[role] = await signInAs(app, role);
    customerId = (await prisma.customer.create({ data: { code: tag, name: tag, paymentTerms: 'Net 30', email: 'billing@qa.invalid' } })).id;
    otherId = (await prisma.customer.create({ data: { code: `${tag}-B`, name: `${tag} B` } })).id;
  });

  afterAll(async () => {
    if (prisma && customerId) {
      const mine = { customerId: { in: [customerId, otherId].filter(Boolean) } };
      const ids = [...(await prisma.workOrder.findMany({ where: mine, select: { id: true } })), ...(await prisma.invoice.findMany({ where: mine, select: { id: true } }))].map((row) => row.id);
      await prisma.recordEvent.deleteMany({ where: { recordId: { in: ids } } });
      await prisma.invoice.deleteMany({ where: mine });
      await prisma.salesTicket.deleteMany({ where: mine });
      await prisma.workOrder.deleteMany({ where: mine });
      await prisma.customer.deleteMany({ where: { id: mine.customerId } });
    }
    await app?.close();
  });

  it('tickets of one customer: prepared, changed, marked as sent, with the same total everywhere', async () => {
    const po = (await job({ poRequired: true, poNumber: 'QA-4500' })).id;
    // Amounts that a sum of floats gets wrong, and a discount whose reason is not the customer's business.
    const one = await ticket(0.1, { workOrderId: po });
    const two = await ticket(100.2, { adjustedValue: 70.2, officeLines: { create: { kind: 'DISCOUNT', amount: -30, reason: 'QA AGREED BY PHONE', createdByName: 'QA' } } });
    const draft = await get<Draft>(`/operations/invoices/draft?ticketIds=${one.id},${two.id}`);
    expect(draft).toMatchObject({ total: 70.3, terms: 'Net 30', poNumber: 'QA-4500', recipient: 'billing@qa.invalid', invoiceDate: today, jobsWithoutPo: [] });

    const invoice = await made([one.id, two.id], { number: ' QA-77 ', dueDate: '', terms: draft.terms, poNumber: draft.poNumber, recipient: draft.recipient });
    expect(invoice).toMatchObject({ state: 'prepared', number: 'QA-77', dueDate: null, total: 70.3, poNumber: 'QA-4500', sentOn: null, customer: { id: customerId } });
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } })).total.toFixed(2)).toBe('70.30');
    expect(invoice.tickets.map((row) => [row.id, row.total])).toEqual([[one.id, 0.1], [two.id, 70.2]]);
    expect(invoice.tickets[1].lines.map((line) => [line.item, line.total])).toEqual([['QA RENTAL', 100.2], ['Discount', -30]]);
    expect(JSON.stringify(invoice)).not.toMatch(/AGREED/);
    expect(await stateOf(one.id)).toBe('prepared');

    // The technician can't change it any more, and the billing page has it under Invoiced, not under Ready.
    const stored = await prisma.salesTicket.findUniqueOrThrow({ where: { id: one.id }, include: { liveInvoice: true } });
    expect(fieldLockReason(stored)).toMatch(/invoiced/);
    const billing = await get<{ items: Array<{ id: string; amount: number }>; views: Array<{ id: string; n: number }>; invoicesToSend: { n: number; amount: number } }>(`/operations/billing?customerId=${customerId}&view=invoiced`);
    expect(billing.invoicesToSend).toEqual({ n: 1, amount: 70.3 });
    expect(billing.items.map((row) => row.amount).sort()).toEqual([0.1, 70.2]);
    expect(billing.views.find((view) => view.id === 'ready')!.n).toBe(0);
    const year = (await get<{ billed: Array<{ billed: number }> }>(`/crm/customers/${customerId}/overview`)).billed[0];
    expect(year.billed).toBe(invoice.total);
    const ofJob = await get<{ charges: { billed: number } }>(`/crm/work-orders/${po}/packet`);
    expect(ofJob.charges.billed).toBe(0.1);

    const changed = await ok<Invoice>(call('patch', `/operations/invoices/${invoice.id}`, { invoiceDate: today, dueDate: today, number: 'QA-78' }));
    expect(changed).toMatchObject({ number: 'QA-78', dueDate: today, terms: 'Net 30', total: 70.3 });
    expect((await call('patch', `/operations/invoices/${invoice.id}`, { invoiceDate: today, dueDate: '2001-01-01' })).code).toBe('DUE_BEFORE_INVOICE');

    const send = (body: object) => call('post', `/operations/invoices/${invoice.id}/send`, body);
    for (const body of [{ recipient: ' ', sentOn: today }, { recipient: 'QA', sentOn: '2999-01-01' }, { recipient: 'QA', sentOn: '2026-02-31' }]) expect((await send(body)).status).toBe(400);
    expect(await ok<Invoice>(send({ recipient: 'ap@qa.invalid', sentOn: today }))).toMatchObject({ state: 'sent', sentOn: today, recipient: 'ap@qa.invalid', sentByName: expect.stringMatching(/QA-Supervisor/i) as string });
    expect((await send({ recipient: 'ap@qa.invalid', sentOn: today })).status).toBe(409);
    expect((await call('patch', `/operations/invoices/${invoice.id}`, { invoiceDate: today, number: 'LATE' })).status).toBe(409);
    expect([await stateOf(one.id), await stateOf(two.id)]).toEqual(['sent', 'sent']);
    expect((await events('INVOICE', invoice.id)).map((event) => event.action)).toEqual(['INVOICE_MADE', 'INVOICE_CHANGED', 'INVOICE_SENT']);

    // Found by its number, its customer, its job and its ticket.
    for (const query of ['q=QA-78', `q=${two.code}`, `customerId=${customerId}`, `workOrderId=${po}`, `ticketId=${two.id}`]) {
      const list = await get<List>(`/operations/invoices?${query}`);
      expect([query, list.items.map((row) => [row.id, row.total])]).toEqual([query, [[invoice.id, 70.3]]]);
      expect(list.states).toEqual([{ state: 'prepared', n: 0, amount: 0 }, { state: 'sent', n: 1, amount: 70.3 }, { state: 'undone', n: 0, amount: 0 }]);
    }
    expect((await get<List>(`/operations/invoices?customerId=${customerId}&state=prepared`)).total).toBe(0);
  });

  it('two people at once: a ticket goes on one invoice, and the database holds it too', async () => {
    const [one, two, three] = [await ticket(), await ticket(), await ticket()];
    const answers = await Promise.all([make([one.id, two.id]), make([two.id, three.id], {}, 'ADMIN'), make([two.id]), make([three.id, two.id])]);
    expect(answers.map((answer) => answer.status).sort()).toEqual([201, 409, 409, 409]);
    expect(answers.filter((answer) => answer.status === 409).map((answer) => answer.code)).toEqual(['NOT_READY', 'NOT_READY', 'NOT_READY']);
    const standing = await prisma.invoiceTicket.findMany({ where: { salesTicketId: two.id } });
    expect(standing).toHaveLength(1);
    // Past the service: the unique column refuses it.
    const spare = await prisma.invoice.create({ data: { customerId, invoiceDate: day, total: 100, createdByName: 'QA' } });
    await expect(prisma.invoiceTicket.create({ data: { invoiceId: spare.id, salesTicketId: two.id, liveTicketId: two.id } })).rejects.toMatchObject({ code: 'P2002' });
    await prisma.invoice.delete({ where: { id: spare.id } });
  });

  it('a missing customer PO: refused, unless a manager writes why, and that is in the Override Log', async () => {
    const held = await ticket(100, {}, { poRequired: true });
    expect((await get<Draft>(`/operations/invoices/draft?ticketIds=${held.id}`)).jobsWithoutPo).toHaveLength(1);
    for (const poReason of [undefined, '   ']) expect(await make([held.id], { poReason })).toMatchObject({ status: 409, code: 'PO_MISSING' });
    expect(await prisma.invoiceTicket.count({ where: { salesTicketId: held.id } })).toBe(0);
    await made([held.id], { poReason: `${tag} the PO follows by mail` });
    expect(await stateOf(held.id)).toBe('prepared');
    const log = await get<{ items: Array<{ kinds: Array<{ value: string }>; reason: string; record: { href: string }; about: { label: string } }> }>(`/settings/overrides?q=${tag}&kind=PO`);
    expect(log.items).toMatchObject([{ kinds: [{ value: 'PO' }], reason: `${tag} the PO follows by mail`, record: { href: `/operations/work-orders/${held.workOrderId}` }, about: { label: tag } }]);

    // With the PO on the job it needs no reason, and nothing is logged.
    const waiting = await ticket(100, {}, { poRequired: true });
    await prisma.workOrder.update({ where: { id: waiting.workOrderId! }, data: { poNumber: 'QA-1' } });
    await made([waiting.id], { poReason: 'QA not needed' });
    expect(await events('WORK_ORDER', waiting.workOrderId!)).toEqual([]);
  });

  it('refuses tickets of two customers, client history, and tickets that are not approved, cancelled or already invoiced', async () => {
    const ready = await ticket();
    const refused: Array<[string, Prisma.SalesTicketGetPayload<object>, string]> = [
      ['another customer', await ticket(100, { customerId: otherId }), 'OTHER_CUSTOMER'],
      ['client history', await ticket(100, { netsuiteStatus: 'PRE_PLATFORM', submissionNumber: `${tag}-9` }, { recordKind: 'work_order' }), 'CLIENT_RECORD'],
      ['not approved', await ticket(100, { status: 'SUBMITTED' }), 'NOT_READY'],
      ['with the technician', await ticket(100, { status: 'RETURNED' }), 'NOT_READY'],
      ['cancelled', await ticket(100, { status: 'CANCELLED' }), 'NOT_READY'],
      // Marked as sent before the app kept invoices: it stays sent, with all it holds.
      ['marked as sent before', await ticket(100, { detailPacket: { lineItems: [], invoiceSend: { status: 'SENT', recipient: 'QA', sentAt: '2026-12-01T10:00:00.000Z' } } }), 'NOT_READY'],
    ];
    for (const [name, row, code] of refused) {
      expect([name, (await make([ready.id, row.id])).code]).toEqual([name, code]);
      expect([name, (await call('get', `/operations/invoices/draft?ticketIds=${ready.id},${row.id}`)).code]).toEqual([name, code]);
      expect(await prisma.salesTicket.findUniqueOrThrow({ where: { id: row.id } })).toEqual(row);
    }
    expect(await stateOf(refused[5][1].id)).toBe('sent');
    expect((await get<{ detail: { invoiceSend: unknown } }>(`/operations/sales-tickets/${refused[5][1].id}`)).detail.invoiceSend).toMatchObject({ recipient: 'QA' });
    expect((await make([ready.id, randomUUID()])).status).toBe(404);
    expect((await make([])).status).toBe(400);
    expect(await stateOf(ready.id)).toBe('ready');
  });

  it('undo: with a reason, prepared or sent; the tickets are ready again and the undone invoice stays on record', async () => {
    const one = await ticket();
    const first = await made([one.id], { number: 'QA-U1' });
    const undo = (id: string, body: object) => call('post', `/operations/invoices/${id}/undo`, body);
    for (const body of [{}, { reason: '  ' }]) expect((await undo(first.id, body)).status).toBe(400);
    expect(await ok<Invoice>(undo(first.id, { reason: 'QA wrong customer PO' }))).toMatchObject({ state: 'undone', undoneReason: 'QA wrong customer PO', undoneByName: expect.stringMatching(/QA-Supervisor/i) as string, total: 100 });
    expect(await stateOf(one.id)).toBe('ready');
    // Its number is free again; one that stands is not, whatever the capitals.
    const reused = await made([(await ticket()).id], { number: 'QA-U1' });
    const other = await ticket();
    expect((await make([other.id], { number: 'qa-u1' })).code).toBe('NUMBER_TAKEN');
    const free = await made([other.id], { number: 'QA-U3' });
    expect((await call('patch', `/operations/invoices/${free.id}`, { invoiceDate: today, number: 'QA-U1' })).code).toBe('NUMBER_TAKEN');
    await ok(call('patch', `/operations/invoices/${reused.id}`, { invoiceDate: today, number: 'QA-U1' }));
    expect((await undo(first.id, { reason: 'QA again' })).status).toBe(409);
    expect((await call('post', `/operations/invoices/${first.id}/send`, { recipient: 'QA', sentOn: today })).status).toBe(409);

    const second = await made([one.id], { number: 'QA-U2' });
    await ok(call('post', `/operations/invoices/${second.id}/send`, { recipient: 'QA', sentOn: today }));
    await ok(undo(second.id, { reason: 'QA sent to the wrong person' }));
    expect(await stateOf(one.id)).toBe('ready');
    const { items } = await get<List>(`/operations/invoices?ticketId=${one.id}`);
    expect(items.map((row) => [row.number, row.state, row.sentOn, row.tickets.length])).toEqual([['QA-U2', 'undone', today, 1], ['QA-U1', 'undone', null, 1]]);
    expect((await events('INVOICE', second.id)).at(-1)).toMatchObject({ action: 'INVOICE_UNDONE', reason: 'QA sent to the wrong person' });
  });

  it('only managers write; the office reads; a technician sees nothing', async () => {
    const one = await ticket();
    const invoice = await made([one.id]);
    const writes: Array<['post' | 'patch', string, object]> = [
      ['post', '/operations/invoices', { ticketIds: [one.id], invoiceDate: today }],
      ['patch', `/operations/invoices/${invoice.id}`, { invoiceDate: today }],
      ['post', `/operations/invoices/${invoice.id}/send`, { recipient: 'QA', sentOn: today }],
      ['post', `/operations/invoices/${invoice.id}/undo`, { reason: 'QA' }],
    ];
    for (const as of ['OPERATOR', 'TECHNICIAN'] as const) for (const [method, path, body] of writes) expect([as, path, (await call(method, path, body, as)).status]).toEqual([as, path, 403]);
    for (const path of ['/operations/invoices', `/operations/invoices/${invoice.id}`, `/history/INVOICE/${invoice.id}`]) {
      expect([path, (await call('get', path, undefined, 'OPERATOR')).status, (await call('get', path, undefined, 'TECHNICIAN')).status]).toEqual([path, 200, 403]);
    }
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } })).sentOn).toBeNull();
  });
});
