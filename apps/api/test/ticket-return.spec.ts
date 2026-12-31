import { randomUUID } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { yardTodayYmd } from '../src/common/utils/yard-time.util';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { signInAs } from './test-users';

// An answer as it is read here, by name; rows() for a list in it.
interface Json { [key: string]: Json }
const rows = (list: Json): Json[] => Object.values(list);
const word = (value: Json) => value as unknown as string;
const last = (list: Json) => rows(list).at(-1)!;
const TEXT: unknown = expect.any(String);
const like = (text: RegExp): unknown => expect.stringMatching(text);
const having = (part: object): unknown => expect.objectContaining(part);
type Answer = { status: number; code?: string; data: Json };

/** The office's own lines on a sales ticket, returning it, and what stays of it when it is sent again. Every person is invented. */
describeWithDatabase('a sales ticket at the office', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let boss: string;
  let phone: string;
  let operator: string;
  let tech: { id: string; userId: string };
  let customerId: string;
  const tag = `QA-TICKET-${randomUUID()}`;
  const today = yardTodayYmd();
  const day = new Date(`${today}T00:00:00.000Z`);
  const started = new Date();
  let made = 0;

  const call = async (token: string, method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string, body?: object): Promise<Answer> => {
    const sent = request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${token}`);
    const answer = await (body ? sent.send(body) : sent);
    const json = answer.body as { data?: Json; error?: { code?: string } };
    return { status: answer.status, code: json.error?.code, data: json.data ?? (json as Json) };
  };
  const ok = async (sent: Promise<Answer>) => {
    const answer = await sent;
    if (answer.status >= 300) throw new Error(`Refused with ${answer.status} ${answer.code ?? ''}: ${JSON.stringify(answer.data)}`);
    return answer.data;
  };
  const get = (path: string, token = boss) => ok(call(token, 'get', path));
  const TICKETS = '/operations/sales-tickets';
  const put = (id: string, kind: string, amount: number, reason = 'QA AGREED', token = boss) => call(token, 'post', `${TICKETS}/${id}/office-lines`, { kind, amount, reason });
  const back = (id: string, body: object = {}) => call(boss, 'post', `${TICKETS}/${id}/return-for-correction`, { corrections: [{ field: 'HOURS' }], note: 'QA CHECK THE HOURS', ...body });

  /** A job the technician accepted today, with a ticket of 4 h x $50 and one of $80: $280. */
  const LINES = [{ item: 'QA LABOR', hours: 4, rate: 50 }, { item: 'QA TRUCK', hours: 1, rate: 80 }];
  const makeTicket = async (job: object = {}) => {
    await prisma.dispatchAssignment.deleteMany({ where: { workOrder: { customerId } } });
    const { id, code } = await prisma.workOrder.create({ data: { code: `${tag}-${(made += 1)}`, customerId, status: 'IN_PROGRESS', serviceDate: day, ...job } });
    const card = (await prisma.dispatchAssignment.create({ data: { workOrderId: id, employeeId: tech.id, status: 'ACCEPTED', scheduledDate: day } })).id;
    const ticket = (await ok(call(phone, 'post', `/mobile/v1/jobs/${card}/sales-ticket`, { lineItems: LINES, notes: 'QA FIRST' }))).id as unknown as string;
    return { jobId: id, jobCode: code, card, ticket };
  };

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    boss = await signInAs(app, 'SUPERVISOR');
    operator = await signInAs(app, 'OPERATOR');
    phone = await signInAs(app, 'TECHNICIAN');
    tech = (await prisma.employee.findUniqueOrThrow({ where: { code: 'QA-TECH-ONE' }, select: { id: true, userId: true } })) as typeof tech;
    customerId = (await prisma.customer.create({ data: { code: tag, name: tag } })).id;
    // The dashboards want a pay cycle for today.
    if (!(await prisma.payCycle.count({ where: { startDate: { lte: day }, endDate: { gte: day } } })))
      await prisma.payCycle.create({ data: { code: tag, label: tag, cycleNumber: 1, startDate: day, endDate: day, status: 'OPEN' } });
  });

  // Only what this file made. The customer takes its jobs, assignments and quotes with it, a ticket its lines and versions.
  afterAll(async () => {
    if (prisma && customerId) {
      const jobs = (await prisma.workOrder.findMany({ where: { customerId }, select: { id: true } })).map((job) => job.id);
      await prisma.mobileNotification.deleteMany({ where: { userId: tech.userId, createdAt: { gte: started } } });
      await prisma.recordEvent.deleteMany({ where: { recordId: { in: jobs } } });
      await prisma.timeEntry.deleteMany({ where: { workOrderCode: { startsWith: tag } } });
      await prisma.handoffRecord.deleteMany({ where: { recordKey: { startsWith: tag } } });
      await prisma.contact.deleteMany({ where: { primaryCustomerId: customerId } });
      await prisma.salesTicket.deleteMany({ where: { customerId } });
      await prisma.customer.delete({ where: { id: customerId } });
      await prisma.payCycle.deleteMany({ where: { code: tag } });
    }
    await app?.close();
  });

  /** What the ticket comes to on every screen, list, export and phone answer that shows it. */
  const everywhere = async (t: { jobId: string; jobCode: string; card: string; ticket: string; closeout: string; entry: string }) => {
    const mine = (list: Json) => rows(list.items).find((row) => [row.id, row.ticketId, row.documents?.[0]?.ticketId].some((id) => word(id) === t.ticket))!;
    const sum = (list: Json, key: string) => Math.round(rows(list).reduce((total, row) => total + Number(row[key]), 0) * 100) / 100;
    const [page, list, biggest, packet, jobs, sheet, customer, person, closeout, billing, entry, onPhone, phoneCloseout, variance] = await Promise.all([
      get(`${TICKETS}/${t.ticket}`),
      get(`${TICKETS}?q=${t.jobCode}`),
      get(`${TICKETS}?q=${t.jobCode}&sort=amount`),
      get(`/crm/work-orders/${t.jobId}/packet`),
      get(`/crm/work-orders?q=${t.jobCode}`),
      ok(call(boss, 'post', `/crm/work-orders/${t.jobId}/export-packet`, { include: ['SALES_TICKET'] })),
      get(`/crm/customers/${customerId}/tickets?pageSize=100`),
      get(`/hr/employees/${tech.id}/tickets?pageSize=100`),
      get(`/hr/closeouts/${t.closeout}`),
      get(`/operations/billing?cycleId=all&lines=1&q=${t.jobCode}`),
      get(`/hr/time-entries/${t.entry}`),
      get(`/mobile/v1/jobs/${t.card}/sales-ticket`, phone),
      get(`/mobile/v1/jobs/${t.card}/closeout`, phone),
      get('/reports/quote-variance'),
    ]);
    const doc = mine(customer).documents[0];
    return {
      'ticket page': page.detail.total, 'ticket page, header': page.amount, 'ticket page, document': page.detail.documents[0].total, 'ticket page, lines': sum(page.detail.documents[0].lines, 'total'),
      'ticket list': mine(list).amount, 'ticket list, biggest first': mine(biggest).amount,
      'job page': packet.charges.billed ?? packet.charges.waiting, 'job page, ticket': packet.salesTickets[0].value, 'job list': jobs.items[0].ticketValue,
      'job packet export': Number(/\$([\d,.]+)$/.exec(word(rows(sheet.preview.sections).find((part) => word(part.key) === 'SALES_TICKET')!.body))![1]),
      'customer page': doc.total, 'customer page, lines': sum(doc.lines, 'total'), 'employee page': mine(person).total,
      'closeout page': closeout.salesTotal, 'closeout page, lines': sum(closeout.salesLines, 'total'),
      'billing list': mine(billing).amount, 'billing, export with lines': mine(billing).bill.total, 'billing, lines': sum(mine(billing).bill.lines, 'total'), 'time entry': entry.ticket.total,
      'phone, ticket': onPhone.total, 'phone, closeout': phoneCloseout.salesTicket.total,
      'quote variance': rows(variance.rows).find((row) => word(row.quoteNumber) === tag)!.invoiced,
    };
  };

  it('comes to the same everywhere, with a discount and a correction of the office on it, before and after approval', async () => {
    const quote = await prisma.quote.create({ data: { quoteNumber: tag, customerId, amount: 300, status: 'COMPLETE' } });
    const t = await makeTicket({ quoteId: quote.id });
    const closeout = (await prisma.closeoutReview.create({ data: { workOrderId: t.jobId, customerId, submittedById: tech.id } })).id;
    const entry = (await prisma.timeEntry.create({ data: { employeeId: tech.id, workDate: day, cycleLabel: tag, workOrderCode: t.jobCode, hours: 4, status: 'PENDING', salesTicketId: t.ticket } })).id;
    const all = { ...t, closeout, entry };
    const same = async (total: number) => {
      const shown = await everywhere(all);
      expect(shown).toEqual(Object.fromEntries(Object.keys(shown).map((where) => [where, total])));
    };
    const money = async () => {
      const main = await get('/operations/dashboard/main');
      const account = await get(`/crm/customers/${customerId}/overview`);
      const operations = await get('/operations/dashboard');
      return { main: Number(main.tiles.billed.value), operations: Number(operations.billed.ticket.amount), account: account.billed[0] };
    };

    await same(280);
    await ok(put(t.ticket, 'DISCOUNT', -30.25));
    const { detail } = await ok(put(t.ticket, 'CORRECTION', 10, 'QA ONE MILE SHORT'));
    await same(259.75);

    // The technician's lines are what was sent; the office's come after them, with who, when and why.
    expect(detail.documents[0].lines).toEqual([
      having({ item: 'QA LABOR', quantity: 4, unitPrice: 50, total: 200 }),
      having({ item: 'QA TRUCK', total: 80 }),
      having({ item: 'Discount', total: -30.25, office: { id: TEXT, kind: 'DISCOUNT', reason: 'QA AGREED', by: like(/QA-Supervisor/), at: TEXT } }),
      having({ item: 'Correction', total: 10, office: having({ kind: 'CORRECTION', reason: 'QA ONE MILE SHORT' }) }),
    ]);
    expect(detail.documents[0].lines[0].office).toBeUndefined();
    expect(await prisma.salesTicket.findUniqueOrThrow({ where: { id: t.ticket } })).toMatchObject({ status: 'SUBMITTED', detailPacket: { lineItems: [{ amount: 200 }, { amount: 80 }] } });
    // The customer's invoice names the line, not the office's reason. Nor does the phone's own amount change.
    expect(JSON.stringify(rows((await get(`/operations/billing?cycleId=all&lines=1&q=${t.jobCode}`)).items)[0].bill.lines)).not.toMatch(/QA AGREED/);
    expect(await get(`/mobile/v1/jobs/${t.card}/sales-ticket`, phone)).toMatchObject({
      amount: 280, version: 1, returned: null, lineItems: [{ amount: 200 }, { amount: 80 }],
      officeLines: [{ kind: 'DISCOUNT', label: 'Discount', amount: -30.25, reason: 'QA AGREED' }, { kind: 'CORRECTION', amount: 10 }],
    });

    // The closeout can be accepted first; its ticket is still open, so its sales part goes on with the ticket.
    await ok(call(boss, 'post', `/hr/closeouts/${closeout}/decision`, { decision: 'ACCEPT' }));
    const extra = word(last((await ok(put(t.ticket, 'CORRECTION', -9.75, 'QA TWICE'))).detail.documents[0].lines).office.id);
    await same(250);
    await ok(call(boss, 'delete', `${TICKETS}/${t.ticket}/office-lines/${extra}`));
    await same(259.75);

    const before = await money();
    await ok(call(boss, 'post', `${TICKETS}/${t.ticket}/accept`));
    await same(259.75);
    const after = await money();
    expect(Math.round((after.main - before.main) * 100) / 100).toBe(259.75);
    expect(after.account).toMatchObject({ billed: 259.75, waiting: 0 });
    expect(before.account).toMatchObject({ billed: 0, waiting: 259.75 });
    expect(Math.round((after.operations - before.operations) * 100) / 100).toBe(259.75);

    // Every line is in the report, the one that was taken off too, but not in its sum.
    const report = await get(`/reports/rate-adjustments?customerId=${customerId}`);
    expect(report).toMatchObject({ total: 3, kpis: { adjustmentsThisCycle: 2, totalDollarImpact: -20.25 } });
    expect(rows(report.rows).filter((row) => row.takenOffAt).map((row) => [row.kind, row.delta])).toEqual([['Correction', -9.75]]);
    expect(rows((await get(`${TICKETS}/${t.ticket}`)).detail.auditNotes).map((note) => note.title)).toEqual(['Accepted for Billing', 'Office correction taken off', 'Office correction added', 'Office correction added', 'Office discount added']);
  });

  it('only a manager puts a line on, with a reason, and only while the ticket is open', async () => {
    const { ticket } = await makeTicket();
    expect((await put(ticket, 'DISCOUNT', -5, 'QA', operator)).status).toBe(403);
    expect((await put(ticket, 'DISCOUNT', -5, 'QA', phone)).status).toBe(403);
    expect((await put(ticket, 'DISCOUNT', -5, '  ')).status).toBe(400);
    expect((await put(ticket, 'DISCOUNT', 5)).code).toBe('INVALID_AMOUNT');
    expect((await put(ticket, 'CORRECTION', 0)).code).toBe('INVALID_AMOUNT');
    expect((await put(ticket, 'CORRECTION', 1.005)).status).toBe(400);
    expect((await put(ticket, 'DISCOUNT', -280.01)).code).toBe('BELOW_ZERO');
    expect(await prisma.salesTicketOfficeLine.count({ where: { salesTicketId: ticket } })).toBe(0);
    // Two at the same moment: the second one either sees the first or is refused, so the total is always the sum.
    const both = await Promise.all([put(ticket, 'CORRECTION', 1), put(ticket, 'CORRECTION', 2)]);
    expect(both.every((answer) => [201, 409].includes(answer.status))).toBe(true);
    const row = await prisma.salesTicket.findUniqueOrThrow({ where: { id: ticket }, include: { officeLines: true } });
    expect(Number(row.adjustedValue)).toBe(280 + row.officeLines.reduce((sum, line) => sum + Number(line.amount), 0));
    // The office may take the whole ticket off.
    await ok(put(ticket, 'DISCOUNT', -Number(row.adjustedValue)));
    const { detail } = await get(`${TICKETS}/${ticket}`);
    expect(detail.total).toBe(0);

    await ok(call(boss, 'post', `${TICKETS}/${ticket}/accept`));
    const [line] = row.officeLines;
    expect((await put(ticket, 'DISCOUNT', -5)).status).toBe(409);
    expect((await call(boss, 'delete', `${TICKETS}/${ticket}/office-lines/${line.id}`)).status).toBe(409);
    expect((await back(ticket)).status).toBe(409);
  });

  it('goes back with what to fix and why, and the version before stays readable when it is sent again', async () => {
    const t = await makeTicket();
    const path = `/mobile/v1/jobs/${t.card}/sales-ticket`;
    await ok(put(t.ticket, 'DISCOUNT', -20));
    await ok(put(t.ticket, 'CORRECTION', -50, 'QA ONE HOUR TOO MANY'));

    // A reason and a tick are asked for by the server, a date is not. A day that is past is a mistake.
    for (const body of [{ note: undefined }, { note: '  ' }, { corrections: [] }, { dueBackBy: '2020-01-01T00:00:00.000Z' }]) expect((await back(t.ticket, body)).status).toBe(400);
    const corrections = [{ field: 'LINE', issue: 'QA LABOR', expected: '3 hours' }, { field: 'PO REFERENCE' }];
    const due = new Date(Date.now() + 2 * 86_400_000).toISOString();
    expect(await ok(back(t.ticket, { corrections, note: 'QA THREE HOURS ONLY', dueBackBy: due }))).toMatchObject({ status: 'RETURNED', returnNote: 'QA THREE HOURS ONLY', dueBackBy: due });
    const asked = { note: 'QA THREE HOURS ONLY', dueBackBy: due, corrections: [{ field: 'LINE', issue: 'QA LABOR', expected: '3 hours' }, { field: 'PO REFERENCE', issue: 'To be corrected', expected: '' }] };
    expect(await get(path, phone)).toMatchObject({ status: 'RETURNED', canCorrect: true, amount: 280, total: 210, returned: { ...asked, by: TEXT, at: TEXT }, officeLines: [{ amount: -20 }, { amount: -50 }] });
    // It is with the technician now: the office waits.
    expect((await put(t.ticket, 'DISCOUNT', -5)).status).toBe(409);
    expect((await back(t.ticket)).status).toBe(409);

    await ok(call(phone, 'put', path, { lineItems: [{ ...LINES[0], hours: 3 }, LINES[1]], notes: 'QA FIXED' }));
    // The discount stays. The correction was about the lines that are replaced now: with it the hour would come off twice.
    const now = await get(`${TICKETS}/${t.ticket}`);
    expect(now).toMatchObject({ status: 'SUBMITTED', approvalStatus: 'PENDING_REVIEW', workflowStep: 'SUBMITTED', amount: 210, returnNote: null, corrections: [], dueBackBy: null });
    expect(now.detail).toMatchObject({ total: 210, notes: 'QA FIXED' });
    expect(rows(now.detail.documents[0].lines).map((line) => [line.item, line.total])).toEqual([['QA LABOR', 150], ['QA TRUCK', 80], ['Discount', -20]]);
    expect(now.detail.versions).toEqual([
      {
        version: 1, sentBy: like(/QA/), sentAt: TEXT, notes: 'QA FIRST',
        document: having({ total: 210, linesTotal: 210, lines: [having({ item: 'QA LABOR', total: 200 }), having({ item: 'QA TRUCK' }), having({ item: 'Discount', total: -20 }), having({ item: 'Correction', total: -50 })] }),
        takenOff: [having({ label: 'Correction', amount: -50, reason: 'QA ONE HOUR TOO MANY' })],
        returned: { ...asked, at: TEXT, by: like(/QA-Supervisor/) },
      },
    ]);
    expect(await get(path, phone)).toMatchObject({ status: 'SUBMITTED', amount: 230, total: 210, version: 2, returned: null, officeLines: [{ kind: 'DISCOUNT' }] });
    const waiting = (await get(`/operations/review?q=${t.jobCode}&type=ticket`)).items[0];
    expect(waiting).toMatchObject({ id: t.ticket, state: 'waiting', round: 2, reason: 'QA THREE HOURS ONLY' });

    // A second round is one more version; the first is not touched.
    await ok(back(t.ticket, { note: 'QA AND THE TRUCK' }));
    expect((await get(`/operations/review?q=${t.jobCode}&state=returned`)).items[0]).toMatchObject({ id: t.ticket, round: 2, reason: 'QA AND THE TRUCK', decidedBy: like(/QA-Supervisor/) });
    await ok(call(phone, 'put', path, { lineItems: [LINES[1]] }));
    const { versions, documents } = (await get(`${TICKETS}/${t.ticket}`)).detail;
    expect(rows(versions).map((v) => [v.version, v.document.total, v.returned.note, v.takenOff.length])).toEqual([[2, 210, 'QA AND THE TRUCK', 0], [1, 210, 'QA THREE HOURS ONLY', 1]]);
    expect(documents[0].total).toBe(60);

    // The lines can get smaller than the discount: the office has to look at it before it is approved.
    await ok(call(phone, 'put', path, { lineItems: [{ item: 'QA TRUCK', hours: 1, rate: 15 }] }));
    const less = await get(`${TICKETS}/${t.ticket}`);
    expect(less.amount).toBe(-5);
    // Sent again without a return: that is said too.
    expect(less.detail.versions[0]).toMatchObject({ version: 3, returned: null });
    expect((await call(boss, 'post', `${TICKETS}/${t.ticket}/accept`)).status).toBe(409);
    await ok(call(boss, 'delete', `${TICKETS}/${t.ticket}/office-lines/${word(last(less.detail.documents[0].lines).office.id)}`));
    await ok(call(boss, 'post', `${TICKETS}/${t.ticket}/accept`));
  });

  it('keeps what else the ticket form asks, counts parts as parts, and shows it all in the office', async () => {
    const t = await makeTicket();
    const path = `/mobile/v1/jobs/${t.card}/sales-ticket`;
    const picture = { fileName: 'sign.png', contentBase64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==' };
    const details = { employeeType: 'SALES PERSON', purchaseType: 'RESALE', shippingMethod: 'IN-PERSON PICK UP', purchaseOrder: 'QA-PO-1', serviceType: 'QA SERVICE', serviceStart: '2026-12-30', serviceEnd: '2026-12-31', customerComments: 'QA GATE' };
    const lineItems = [{ item: 'QA LABOR', hours: 2, rate: 50, unit: 'HOUR' }, { item: 'QA TAGS', hours: 5, rate: 10, unit: 'EACH' }];
    for (const wrong of [{ details: { ...details, serviceEnd: '2026-12-29' } }, { details: { ...details, shippingMethod: 'QA' } }, { signature: { ...picture, fileName: 'sign.exe' } }, { lineItems: [{ ...lineItems[0], unit: 'QA' }] }])
      expect((await call(phone, 'put', path, { lineItems, ...wrong })).status).toBe(400);
    await ok(call(phone, 'put', path, { lineItems, details, locationSign: picture, signature: picture }));
    expect(await get(path, phone)).toMatchObject({ amount: 150, details, lineItems: [{ unit: 'HOUR' }, { unit: 'EACH' }], locationSignUrl: TEXT, signatureUrl: TEXT });
    const shown = await get(`${TICKETS}/${t.ticket}`);
    // Five tags are not five hours.
    expect(shown).toMatchObject({ billedHours: 2, detail: { poNumber: 'QA-PO-1', fieldForm: { details }, photos: [{ columnName: 'SIGNATURE' }, { columnName: 'LOCATION SIGN' }] } });

    // A correction that leaves them out keeps them.
    await ok(call(phone, 'put', path, { lineItems }));
    expect(await get(path, phone)).toMatchObject({ details, locationSignUrl: TEXT, signatureUrl: TEXT });
  });

  it("the client's ticket takes no line and no return, and comes to the same in the lists as on its page", async () => {
    const key = `${tag}-SN`;
    const client = await prisma.workOrder.create({ data: { code: `${tag}-CLIENT`, customerId, status: 'COMPLETE', recordKind: 'work_order', submissionNumber: key, serviceDate: day, amount: 150 } });
    // Two tickets on one job, one of them invoiced for less, and a cash sale.
    await prisma.handoffRecord.createMany({
      data: [
        {
          dataset: 'work_order', recordKey: key,
          payload: {
            wo_number: client.code, contact_name: 'QA CONTACT', sales_ticket_numbers: [`${tag}-A`], sales_ticket_totals: [{ sales_ticket: `${tag}-A`, amount: 100 }], sales_line_items: [{ sales_ticket: `${tag}-A`, item: 'QA RENTAL', quantity: 1, unit_price: 100, line_total: 100 }],
            other_revenue_amount: 50, other_revenue_documents: [{ form: 'CASH SALE', submission_number: 'QA-CS', amount: 50 }], other_revenue_line_items: [],
          },
        },
        { dataset: 'supp_sales_ticket_derived', recordKey: `${tag}-A`, payload: { sales_ticket: `${tag}-A`, invoiced_total_derived: 90 } },
      ],
    });
    const { id } = await prisma.salesTicket.create({
      data: { code: `${tag}-ST-CLIENT`, workOrderId: client.id, customerId, employeeId: tech.id, serviceItem: 'QA RENTAL', status: 'APPROVED', netsuiteStatus: 'PRE_PLATFORM', submissionNumber: key, submittedRate: 0, submittedHours: 0, submittedValue: 150, amount: 150, invoicedTotal: 90 },
    });
    const contact = await prisma.contact.create({ data: { code: tag, fullName: 'QA CONTACT', primaryCustomerId: customerId } });
    for (const status of ['APPROVED', 'SUBMITTED'] as const) {
      const row = await prisma.salesTicket.update({ where: { id }, data: { status } });
      expect((await put(id, 'DISCOUNT', -5)).status).toBe(409);
      expect((await call(boss, 'delete', `${TICKETS}/${id}/office-lines/none`)).status).toBe(409);
      expect((await back(id)).status).toBe(409);
      expect(await prisma.salesTicket.findUniqueOrThrow({ where: { id } })).toEqual(row);
    }
    await prisma.salesTicket.update({ where: { id }, data: { status: 'APPROVED' } });
    const page = await get(`${TICKETS}/${id}`);
    expect(page).toMatchObject({ readOnly: true, amount: 140, detail: { total: 140, versions: [] } });
    const of = (answer: Json) => rows(answer.items).find((row) => word(row.id) === id)!.amount;
    expect([of(await get(`${TICKETS}?q=${client.code}`)), of(await get(`/operations/billing?cycleId=all&q=${client.code}`))]).toEqual([140, 140]);
    expect((await get(`/crm/contacts/${contact.id}/overview`)).billed).toEqual({ total: 140, jobs: 1 });
  });

  it('billing: one note never writes over another, the list goes on from ticket to ticket, and an old address with the job opens its ticket', async () => {
    const one = await makeTicket();
    const two = await makeTicket();
    await ok(call(boss, 'patch', `${TICKETS}/${one.ticket}`, { netsuiteReason: 'QA WRONG HOURS', netsuiteReference: 'QA-CORRECTION' }));
    await ok(call(boss, 'patch', `/operations/billing/${one.ticket}/notes`, { invoiceNotes: 'QA PAPER COPY TOO', netsuiteRef: 'QA-INVOICE' }));
    await ok(call(boss, 'patch', `/operations/billing/${one.ticket}`, { note: 'QA CHECKED' }));
    const { detail } = await get(`${TICKETS}/${one.ticket}`);
    expect(detail).toMatchObject({
      netsuiteCorrection: { reason: 'QA WRONG HOURS', reference: 'QA-CORRECTION' },
      invoiceNotes: 'QA PAPER COPY TOO', netsuiteRef: 'QA-INVOICE', billingReviewedAt: TEXT, adminNotes: [{ text: 'QA CHECKED' }],
    });
    expect((await call(operator, 'patch', `/operations/billing/${one.ticket}/notes`, { invoiceNotes: 'QA NO' })).status).toBe(403);
    expect((await call(operator, 'patch', `/operations/billing/${one.ticket}`, {})).status).toBe(403);

    const list = `cycleId=all&status=ALL&q=${tag}`;
    const ids = rows((await get(`/operations/billing?${list}&pageSize=200`)).items).map((row) => word(row.id));
    const at = ids.indexOf(two.ticket);
    expect((await get(`/operations/billing/${two.ticket}?${list}`)).neighbors).toEqual({ position: at + 1, total: ids.length, previousId: ids[at - 1] ?? null, nextId: ids[at + 1] ?? null });

    for (const job of [one.jobId, one.jobCode]) expect((await get(`${TICKETS}/${job}`)).id).toBe(one.ticket);
    await prisma.salesTicket.create({ data: { code: `${tag}-ST-SECOND`, workOrderId: one.jobId, customerId, serviceItem: 'QA RENTAL', submittedRate: 0, submittedHours: 0, submittedValue: 0 } });
    expect(await call(boss, 'get', `${TICKETS}/${one.jobId}`)).toMatchObject({ status: 404, code: 'SEVERAL_TICKETS' });
    expect((await get(`${TICKETS}/${one.ticket}`)).id).toBe(one.ticket);
    expect((await call(boss, 'get', `${TICKETS}/${randomUUID()}`)).status).toBe(404);
  });

  it('a ticket whose hourly rate was changed before this shows it as one line and comes to the same', async () => {
    const { ticket } = await makeTicket();
    await prisma.salesTicket.update({
      where: { id: ticket },
      data: { status: 'ADJUSTED', adjustedRate: 45, adjustedValue: 260, rateDifference: -20, rateAdjustReason: 'QA OLD PRICE', rateAdjustedByName: 'QA Boss', rateAdjustedAt: new Date('2026-12-01T15:00:00.000Z') },
    });
    // The step of the migration that turns them into lines, on this ticket only.
    const migration = readFileSync(join(__dirname, '../prisma/migrations/20270127010000_ticket_office_lines/migration.sql'), 'utf8');
    const insert = migration.slice(migration.indexOf('INSERT INTO "SalesTicketOfficeLine"')).trim().replace(/;$/, '');
    await prisma.$executeRawUnsafe(`${insert} AND t."id" = '${ticket}'`);
    const page = await get(`${TICKETS}/${ticket}`);
    expect(page).toMatchObject({ status: 'ADJUSTED', amount: 260, detail: { total: 260 } });
    expect(page.detail.documents[0]).toMatchObject({ linesDiffer: false, total: 260 });
    const line = last(page.detail.documents[0].lines);
    expect(line).toMatchObject({ item: 'Correction', total: -20, office: { by: 'QA Boss', at: '2026-12-01T15:00:00.000Z', reason: 'Hourly rate changed from $50.00 to $45.00 for 5.0 h: QA OLD PRICE' } });
    // It can be taken off like any other, and then waits for approval.
    expect(await ok(call(boss, 'delete', `${TICKETS}/${ticket}/office-lines/${word(line.office.id)}`))).toMatchObject({ status: 'UNDER_REVIEW', amount: 280 });
  });
});
