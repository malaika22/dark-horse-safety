import { randomUUID } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Prisma } from '@prisma/client';
import request from 'supertest';
import { isInvoiced } from '../src/operations/common/ticket-billing';
import { yardTodayYmd } from '../src/common/utils/yard-time.util';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { signInAs } from './test-users';

type Row = { id: string; code: string; day: string; client: boolean; amount: number; hours: string; billed: number | null; worked: number | null; difference: number | null; label: string; checks: string[]; charged: string };
type Figure = { id: string; n: number; amount: number; own: number };
type Page = { view: string; hours: string | null; period: { id: string } | null; views: Figure[]; returned: number; hoursCounts: Array<{ value: string; n: number }>; customers: Array<{ value: string; n: number }>; clientJobsNotBilled: number | null; items: Row[]; total: number; amount: number };
type Detail = { billing: { state: string; label: string; next: string }; hours: { result: string }; list: { view: string; hours: string | null }; neighbors: { position: number; total: number; previousId: string | null; nextId: string | null } };
type Ticket = { id: string; amount: number; clientRecord: boolean; billing: { state: string; label: string; next: string; checks: string[]; hours: string }; detail: { total: number } };

/** The Billing page: which ticket is in which view, and that every page tells the same. Every person and amount is invented. */
describeWithDatabase('the billing check', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let boss: string;
  let customerId: string;
  let needsPo: string;
  const tag = `QA-BILL-${randomUUID()}`;
  const today = yardTodayYmd();
  const at = (day: string) => new Date(`${day}T00:00:00.000Z`);
  /** The client's timesheets of this file run from the first to the last of these; no other test uses the year. */
  const SHEETS = ['2001-01-01', '2001-01-31'];
  const ids: Record<string, string> = {};

  const call = async (method: 'get' | 'post' | 'patch', path: string, body?: object, token = boss) => {
    const sent = request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${token}`);
    const answer = await (body ? sent.send(body) : sent);
    const json = answer.body as { data?: unknown; error?: { message?: string } };
    return { status: answer.status, data: json.data, message: json.error?.message };
  };
  const get = async <T>(path: string) => {
    const { status, data, message } = await call('get', path);
    if (status !== 200) throw new Error(`${path}: ${status} ${message}`);
    return data as T;
  };
  const list = (query = '') => get<Page>(`/operations/billing?q=${tag}&cycleId=all&pageSize=200${query}`);
  const names = (rows: Array<{ id: string }>) => rows.map((row) => Object.keys(ids).find((name) => ids[name] === row.id)).sort();
  const figure = (page: Page, id: string) => page.views.find((one) => one.id === id)!;

  const HOURLY = 'QA TECH TIME PER HOUR';
  const line = (item: string, qty: number, rate: number) => ({ item, qty, rate, amount: qty * rate });
  let made = 0;
  const job = (data: Partial<Prisma.WorkOrderUncheckedCreateInput> = {}) =>
    prisma.workOrder.create({ data: { code: `${tag}-J${(made += 1)}`, customerId, status: 'IN_PROGRESS', serviceDate: at(today), ...data } });
  /** An approved app ticket of $100 for a rental, unless said otherwise, with `time` hours of a technician on it. */
  const ticket = async (name: string, { time, lines = [line('QA RENTAL', 1, 100)], ...data }: { time?: number; lines?: object[] } & Partial<Prisma.SalesTicketUncheckedCreateInput> = {}) => {
    const workOrderId = data.workOrderId ?? (await job()).id;
    const value = (lines as Array<{ amount: number }>).reduce((sum, one) => sum + one.amount, 0);
    const row = await prisma.salesTicket.create({
      data: { code: `${tag}-${name}`, customerId, serviceItem: 'QA', status: 'APPROVED', submittedRate: 0, submittedHours: 0, submittedValue: value, detailPacket: { lineItems: lines } as Prisma.InputJsonValue, ...data, workOrderId },
    });
    ids[name] = row.id;
    if (time) await prisma.timeEntry.create({ data: { employeeId: await techId(), workDate: at(today), cycleLabel: tag, workOrderCode: tag, hours: time, salesTicketId: row.id } });
    return row;
  };
  const techId = async () => (await prisma.employee.findUniqueOrThrow({ where: { code: 'QA-TECH-ONE' }, select: { id: true } })).id;
  /** A ticket of the client's own records: read-only history. */
  const client = async (name: string, day: string, data: Partial<Prisma.SalesTicketUncheckedCreateInput>, own = 100, lines = [{ sales_ticket: name, item: 'QA RENTAL DAY RATE', quantity: 1, unit_price: 100, line_total: 100 }]) => {
    const key = `${tag}-${name}`;
    const { id, code } = await job({ recordKind: 'work_order', submissionNumber: key, status: 'COMPLETE', serviceDate: at(day) });
    await prisma.handoffRecord.create({
      data: { dataset: 'work_order', recordKey: key, payload: { wo_number: code, sales_ticket_numbers: [name], sales_ticket_totals: [{ sales_ticket: name, amount: own }], sales_line_items: lines, other_revenue_documents: [], other_revenue_line_items: [] } },
    });
    const invoiced = data.invoicedTotal === undefined ? own : data.invoicedTotal;
    if (invoiced !== null) await prisma.handoffRecord.create({ data: { dataset: 'supp_sales_ticket_derived', recordKey: key, payload: { sales_ticket: name, invoiced_total_derived: Number(invoiced) } } });
    await ticket(name, { workOrderId: id, submissionNumber: key, netsuiteStatus: 'PRE_PLATFORM', formName: 'SALES TICKET', submittedValue: own, amount: own, invoicedTotal: own, detailPacket: undefined, ...data });
  };

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    boss = await signInAs(app, 'SUPERVISOR');
    customerId = (await prisma.customer.create({ data: { code: tag, name: tag } })).id;
    needsPo = (await prisma.customer.create({ data: { code: `${tag}-PO`, name: `${tag} WITH PO`, requiresPo: true } })).id;
    if (!(await prisma.payCycle.count({ where: { startDate: { lte: at(today) }, endDate: { gte: at(today) } } })))
      await prisma.payCycle.create({ data: { code: tag, label: tag, cycleNumber: 1, startDate: at(today), endDate: at(today), status: 'OPEN' } });
    for (const day of SHEETS) await prisma.timeEntry.create({ data: { employeeId: await techId(), workDate: at(day), cycleLabel: tag, workOrderCode: tag, hours: 1, source: 'IMPORTED' } });

    await ticket('flat');
    await ticket('match', { lines: [line(HOURLY, 8, 50), line('QA TRUCK MILEAGE', 30, 1)], time: 8 });
    await ticket('over', { lines: [line(HOURLY, 10, 50)], time: 8 });
    await ticket('under', { lines: [line(HOURLY, 6, 50)], time: 8.5 });
    await ticket('hourly without time', { lines: [line(HOURLY, 6, 50)] });
    await ticket('time without hourly', { time: 4 });
    await ticket('missing po', { workOrderId: (await job({ customerId: needsPo })).id, customerId: needsPo });
    await ticket('discount', { adjustedValue: 80, officeLines: { create: { kind: 'DISCOUNT', amount: -20, reason: 'QA', createdByName: 'QA' } } });
    await ticket('lines differ', { submittedValue: 120 });
    await ticket('to approve', { status: 'SUBMITTED' });
    await ticket('returned', { status: 'RETURNED', detailPacket: { lineItems: [line('QA RENTAL', 1, 100)], invoiceSend: { status: 'SENT' } } });
    await ticket('sent', { detailPacket: { lineItems: [line('QA RENTAL', 1, 100)], invoiceSend: { status: 'SENT' } } });
    await ticket('cancelled', { status: 'CANCELLED', submittedValue: 120 });
    await ticket('archived', { archivedAt: new Date() });
    // Two technicians on one job: each ticket is checked against its own technician's time.
    const two = (await job()).id;
    await ticket('technician one', { workOrderId: two, lines: [line(HOURLY, 8, 50)], time: 8 });
    await ticket('technician two', { workOrderId: two, lines: [line(HOURLY, 8, 50)], time: 6 });
    await client('client hourly', '2001-01-10', { billedHours: 8, workedHours: null });
    await client('client before the sheets', '2000-06-01', { billedHours: 8 });
    await client('client over', '2001-01-11', { billedHours: 9, workedHours: 8 });
    await client('client discounted', '2001-01-12', { invoicedTotal: 90 });
    await client('client no invoiced total', '2001-01-13', { invoicedTotal: null });
    await client('client lines differ', '2001-01-14', {}, 130);
    // Finished without a ticket: in this app, and in the client's records.
    ids['job without ticket'] = (await job({ status: 'COMPLETE' })).id;
    await job({ status: 'COMPLETE', recordKind: 'work_order' });
  });

  afterAll(async () => {
    if (prisma && customerId) {
      const customers = { in: [customerId, needsPo] };
      await prisma.timeEntry.deleteMany({ where: { workOrderCode: tag } });
      await prisma.handoffRecord.deleteMany({ where: { recordKey: { startsWith: tag } } });
      await prisma.invoice.deleteMany({ where: { customerId: customers } });
      await prisma.salesTicket.deleteMany({ where: { customerId: customers } });
      await prisma.workOrder.deleteMany({ where: { customerId: customers } });
      await prisma.customer.deleteMany({ where: { id: customers } });
      await prisma.payCycle.deleteMany({ where: { code: tag } });
    }
    await app?.close();
  });

  const HISTORY = ['client before the sheets', 'client discounted', 'client hourly', 'client lines differ', 'client no invoiced total', 'client over'];
  const READY = ['discount', 'flat', 'hourly without time', 'lines differ', 'match', 'over', 'technician one', 'technician two', 'time without hourly', 'under'];

  it('puts every ticket in the right view, and counts what each view opens', async () => {
    const views: Record<string, string[]> = {
      ready: READY,
      po: ['missing po'],
      approval: ['returned', 'to approve'],
      noticket: ['job without ticket'],
      lines: ['client lines differ', 'lines differ'],
      hours: ['client over', 'over', 'technician two', 'under'],
      discount: ['client discounted', 'discount'],
      noinvoice: ['client no invoiced total'],
      invoiced: [...HISTORY, 'sent'],
      all: [...READY, ...HISTORY, 'missing po', 'returned', 'to approve', 'sent', 'cancelled'].sort(),
    };
    for (const [view, expected] of Object.entries(views)) {
      const page = await list(`&view=${view}`);
      expect([view, names(page.items)]).toEqual([view, expected]);
      expect([page.total, page.amount]).toEqual([figure(page, view).n, figure(page, view).amount]);
      if (view !== 'noticket') expect(page.amount).toBeCloseTo(page.items.reduce((sum, row) => sum + row.amount, 0), 2);
      expect(figure(page, view).own).toBe(expected.filter((name) => !name.startsWith('client')).length);
    }
    const all = await list();
    expect(all).toMatchObject({ view: 'all', hours: null, returned: 1, period: null, clientJobsNotBilled: null });
    // Every ticket is in exactly one state.
    const states = ['ready', 'po', 'approval', 'invoiced'].map((view) => figure(all, view).n);
    expect(states.reduce((sum, n) => sum + n, 0) + 1).toBe(all.total);
  });

  it('compares hours only where there is an hourly line and time on that ticket', async () => {
    const { items, hoursCounts } = await list();
    const of = (name: string) => items.find((row) => row.id === ids[name])!;
    const hours = Object.fromEntries(items.map((row) => [names([row])[0], [row.hours, row.difference]]));
    expect(hours).toEqual({
      match: ['match', 0], over: ['over', 2], under: ['under', -2.5], 'technician one': ['match', 0], 'technician two': ['over', 2], 'client over': ['over', 1],
      'hourly without time': ['notime', null], 'client hourly': ['notime', null], 'time without hourly': ['noline', null],
      ...Object.fromEntries(['flat', 'missing po', 'discount', 'lines differ', 'to approve', 'returned', 'sent', 'cancelled', 'client before the sheets', 'client discounted', 'client no invoiced total', 'client lines differ'].map((name) => [name, ['none', null]])),
    });
    for (const { value, n } of hoursCounts) expect((await list(`&hours=${value}`)).total).toBe(n);
    expect(of('match')).toMatchObject({ billed: 8, worked: 8, charged: 'Hourly and other', checks: [] });
    expect(of('client over').charged).toBe('Day rate or rental');
    expect(of('flat')).toMatchObject({ charged: 'Items', label: 'Ready to invoice', checks: [] });
    expect(of('lines differ').checks).toEqual(['The lines come to $20.00 less than the ticket says']);
    expect(of('client lines differ')).toMatchObject({ client: true, checks: ['The lines come to $30.00 less than the ticket says'] });
    expect(of('client discounted').checks).toEqual(['$10.00 discount']);
    expect(of('discount').checks).toEqual(['$20.00 discount']);
  });

  it('shows the same amount and state in the ticket list, on the ticket page and in every page of the export', async () => {
    const { items, total } = await list();
    const queue = await get<{ items: Ticket[]; total: number }>(`/operations/sales-tickets?q=${tag}&pageSize=200`);
    expect(queue.total).toBe(total);
    const exported: Row[] = [];
    for (let page = 1; exported.length < total; page += 1) exported.push(...(await get<Page>(`/operations/billing?q=${tag}&cycleId=all&sort=customer&pageSize=4&page=${page}`)).items);
    expect(names(exported)).toEqual(names(items));
    for (const row of items) {
      const [listed, page, tab, stored] = [
        queue.items.find((one) => one.id === row.id)!,
        await get<Ticket>(`/operations/sales-tickets/${row.id}`),
        await get<Detail>(`/operations/billing/${row.id}`),
        await prisma.salesTicket.findUniqueOrThrow({ where: { id: row.id }, include: { liveInvoice: true } }),
      ];
      expect([row.code, page.detail.total]).toEqual([row.code, row.amount]);
      expect([listed.amount, page.amount, listed.billing.label, page.billing.label, tab.billing.label, listed.billing.checks, tab.hours.result]).toEqual([row.amount, row.amount, row.label, row.label, row.label, row.checks, row.hours]);
      expect(tab.billing.next).toBe(page.billing.next);
      // The two forms of the one rule.
      expect([row.code, ['prepared', 'sent'].includes(tab.billing.state)]).toEqual([row.code, !row.client && isInvoiced(stored)]);
    }
  });

  it('counts the work to do like the Operations dashboard and the review queue', async () => {
    const page = await get<Page>('/operations/billing?cycleId=all');
    const { waiting } = await get<{ waiting: Array<{ id: string; count: number }> }>('/operations/dashboard');
    const of = (id: string) => waiting.find((row) => row.id === id)?.count ?? 0;
    expect([of('READY_TO_INVOICE'), of('HELD_FOR_PO'), of('NO_TICKET')]).toEqual([figure(page, 'ready').n, figure(page, 'po').n, figure(page, 'noticket').n]);
    expect(of('TICKETS')).toBe(figure(page, 'approval').n - page.returned);
    const { kpi } = (await request(app.getHttpServer()).get('/operations/sales-tickets?pageSize=1').set('Authorization', `Bearer ${boss}`)).body as { kpi: { total: number; notApproved: number } };
    expect([kpi.total, kpi.notApproved]).toEqual([page.total, figure(page, 'approval').n]);
  });

  it('opens on the usual pay cycle, keeps the work to do whatever the days, and looks a search up on every date', async () => {
    const [usual, all] = [await get<Page>(`/operations/billing?customerId=${customerId}&cycleId=current`), await get<Page>(`/operations/billing?customerId=${customerId}`)];
    expect(usual.period?.id).toBe((await get<Page>('/operations/billing')).period?.id);
    expect(all.period).toBeNull();
    expect([figure(usual, 'ready').n, figure(all, 'ready').n]).toEqual([READY.length, READY.length]);
    expect(figure(all, 'invoiced').n - figure(usual, 'invoiced').n).toBe(HISTORY.length);
    const search = await get<Page>(`/operations/billing?q=${tag}`);
    expect([search.period, search.total]).toEqual([null, (await list()).total]);
    expect(search.customers.map(({ value, n }) => [value, n]).sort()).toEqual([[customerId, search.total - 1], [needsPo, 1]].sort());
    // Signs of a search pattern are only letters.
    expect((await get<Page>(`/operations/billing?q=${encodeURIComponent(`${tag}_%`)}`)).total).toBe(0);
  });

  it('old links open the same tickets as before', async () => {
    for (const [status, view, hours, expected] of [
      ['OVER_BILLED', 'hours', 'over', ['client over', 'over', 'technician two']],
      ['UNDER_BILLED', 'hours', 'under', ['under']],
      ['MATCHED', 'all', 'match', ['match', 'technician one']],
      ['MISSING_TIME', 'all', 'notime', ['client hourly', 'hourly without time']],
      ['NOT_BILL', 'all', 'noline', ['time without hourly']],
    ] as const) {
      const page = await list(`&status=${status}`);
      expect([page.view, page.hours, names(page.items)]).toEqual([view, hours, expected]);
      expect((await get<Detail>(`/operations/billing/${page.items[0].id}?q=${tag}&cycleId=all&status=${status}`)).list).toEqual({ view, hours });
    }
    expect((await call('get', '/operations/billing?view=nothing')).status).toBe(400);
  });

  it('Previous and Next stay inside the view, in its order', async () => {
    const order = (await list('&view=ready&sort=amount&direction=asc')).items.map((row) => row.id);
    for (const [index, id] of order.entries()) {
      const { neighbors } = await get<Detail>(`/operations/billing/${id}?q=${tag}&cycleId=all&view=ready&sort=amount&direction=asc`);
      expect(neighbors).toEqual({ position: index + 1, total: order.length, previousId: order[index - 1] ?? null, nextId: order[index + 1] ?? null });
    }
    expect((await get<Detail>(`/operations/billing/${ids.sent}?q=${tag}&cycleId=all&view=ready&sort=amount&direction=asc`)).neighbors).toEqual({ position: 0, total: order.length, previousId: null, nextId: order[0] });
  });

  it('jobs without a ticket: this app\'s own to do, the client\'s only counted', async () => {
    const page = await list('&view=noticket');
    expect(page.items).toMatchObject([{ id: ids['job without ticket'], label: 'Finished, no sales ticket' }]);
    const jobs = await get<{ total: number }>(`/crm/work-orders?q=${tag}&billing=NOT_BILLED`);
    expect(page.total + page.clientJobsNotBilled!).toBe(jobs.total);
  });

  it('only a ticket that is ready goes on an invoice; client history is never changed', async () => {
    const invoice = (name: string) => call('post', '/operations/invoices', { ticketIds: [ids[name]], invoiceDate: today });
    for (const name of ['missing po', 'to approve', 'returned', 'cancelled']) {
      expect([name, (await invoice(name)).status]).toEqual([name, 409]);
      expect((await call('patch', `/operations/billing/${ids[name]}`, { markNetsuiteUpdated: true })).status).toBe(409);
    }
    const before = await prisma.salesTicket.findUniqueOrThrow({ where: { id: ids['client over'] } });
    expect((await invoice('client over')).status).toBe(409);
    expect((await call('patch', `/operations/billing/${before.id}`, { note: 'QA' })).status).toBe(409);
    expect((await call('patch', `/operations/billing/${before.id}/notes`, { invoiceNotes: 'QA' })).status).toBe(409);
    expect(await prisma.salesTicket.findUniqueOrThrow({ where: { id: before.id } })).toEqual(before);

    // A correction made in NetSuite is a note: it does not make an invoice of the ticket.
    expect((await call('patch', `/operations/billing/${ids.flat}`, { markNetsuiteUpdated: true, netsuiteRef: 'QA-1' })).data).toMatchObject({ billing: { state: 'ready' } });

    // The PO comes in: the ticket is ready, and once on an invoice it is invoiced everywhere.
    const { workOrderId } = await prisma.salesTicket.findUniqueOrThrow({ where: { id: ids['missing po'] } });
    await prisma.workOrder.update({ where: { id: workOrderId! }, data: { poNumber: 'QA-4500' } });
    expect((await get<Detail>(`/operations/billing/${ids['missing po']}`)).billing.state).toBe('ready');
    expect((await invoice('missing po')).status).toBeLessThan(300);
    const page = await list('&view=invoiced');
    expect(names(page.items)).toEqual([...HISTORY, 'missing po', 'sent'].sort());
    expect([figure(page, 'po').n, figure(page, 'ready').n]).toEqual([0, READY.length]);
  });

  it('the office reads it, a technician does not', async () => {
    for (const [who, status] of [['OPERATOR', 200], ['TECHNICIAN', 403]] as const)
      expect((await call('get', '/operations/billing', undefined, await signInAs(app, who))).status).toBe(status);
  });
});
