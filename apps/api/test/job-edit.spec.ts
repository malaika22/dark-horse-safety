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

/** "Edit work order", and the customer check of a job made without a quote (P4-S14). Everything is invented. */
describeWithDatabase('a job corrected after it is made', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let tokens: Record<Role, string>;
  let who: Record<'tech' | 'other' | 'away', { id: string; userId?: string | null }>;
  let ids: Record<'customer' | 'site' | 'site2' | 'contact' | 'second' | 'secondSite' | 'expired' | 'inactive', string>;
  let forms: string[];
  const tag = `QA-EDIT-${randomUUID()}`.toUpperCase();
  const date = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);
  const plus = (ymd: string, days: number) => new Date(date(ymd).getTime() + days * 86_400_000).toISOString().slice(0, 10);
  const day = plus(yardTodayYmd(), 70);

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
  const refused = async (sent: Promise<Answer>, status: number, code?: string) => {
    const answer = await sent;
    expect({ status: answer.status, code: answer.body.error?.code }).toEqual({ status, code: code ?? answer.body.error?.code });
    return answer.body.error?.message as string;
  };
  const make = async (body: object = {}) =>
    (await ok(office('post', '/crm/work-orders', { customerId: ids.customer, status: 'OPEN', serviceDate: day, scheduledStart: `${day}T06:00`, scheduledEnd: `${day}T14:00`, ...body }))).id as string;
  const edit = (id: string, body: object, role: Role = 'SUPERVISOR') => call(role, 'patch', `/crm/work-orders/${id}`, body);
  const job = (id: string) => prisma.workOrder.findUniqueOrThrow({ where: { id }, include: { requiredForms: { orderBy: { formName: 'asc' } } } });
  const cards = (workOrderId: string) => prisma.dispatchAssignment.findMany({ where: { workOrderId }, orderBy: [{ scheduledDate: 'asc' }, { createdAt: 'asc' }] });
  const history = async (recordId: string) =>
    (await prisma.recordEvent.findMany({ where: { recordType: 'WORK_ORDER', recordId, action: { notIn: ['CREATED', 'MADE_FROM_QUOTE'] } }, orderBy: [{ createdAt: 'asc' }, { action: 'asc' }] })).map((event) => ({ action: event.action, old: event.old, new: event.new, reason: event.reason }));
  const told = async () => {
    const rows = await prisma.mobileNotification.findMany({ where: { userId: who.tech.userId! }, orderBy: { createdAt: 'asc' }, select: { type: true, body: true } });
    await prisma.mobileNotification.deleteMany({ where: { userId: who.tech.userId! } });
    return rows;
  };
  const send = (workOrderId: string, status: 'POSTED' | 'ACCEPTED') => prisma.dispatchAssignment.updateMany({ where: { workOrderId }, data: { status } });

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    tokens = { ADMIN: await signInAs(app, 'ADMIN'), SUPERVISOR: await signInAs(app, 'SUPERVISOR'), OPERATOR: await signInAs(app, 'OPERATOR'), TECHNICIAN: await signInAs(app, 'TECHNICIAN') };
    const customer = async (name: string, more: object = {}) => (await prisma.customer.create({ data: { code: `${tag}-${name}`, name: `${tag} ${name}`, ...more } })).id;
    const site = async (customerId: string, name: string) => (await prisma.location.create({ data: { code: `${tag}-${name}`, name: `QA ${name}`, customerId } })).id;
    const [main, second] = [await customer('MAIN'), await customer('SECOND')];
    ids = {
      customer: main, site: await site(main, 'PAD ONE'), site2: await site(main, 'PAD TWO'),
      contact: (await prisma.contact.create({ data: { code: `${tag}-P`, fullName: 'QA Morgan Vale', primaryCustomerId: main } })).id,
      second, secondSite: await site(second, 'PAD THREE'),
      expired: await customer('EXPIRED', { msaOnFile: true, msaExpiry: new Date('2020-01-01') }),
      inactive: await customer('INACTIVE', { status: 'INACTIVE' }),
    };
    const person = async (name: string, more: object = {}) => ({ id: (await prisma.employee.create({ data: { code: `${tag}-${name}`, firstName: 'QA', lastName: `${name}-${tag.slice(-6)}`, roleTitle: 'Field Technician', ...more } })).id });
    who = {
      tech: await prisma.employee.findUniqueOrThrow({ where: { code: 'QA-TECH-ONE' }, select: { id: true, userId: true } }),
      other: await person('OTHER'),
      away: await person('AWAY', { timeOffRequests: { create: { type: 'PTO', status: 'APPROVED', startDate: date(plus(day, 5)), endDate: date(plus(day, 5)), startLabel: day, endLabel: day, requestedLabel: day, reason: tag } } }),
    };
    forms = [];
    for (const name of ['A', 'B']) forms.push((await prisma.safetyForm.create({ data: { code: `${tag}-${name}`, title: `${tag} ${name}`, status: 'ACTIVE', definition: [] } })).id);
    await prisma.mobileNotification.deleteMany({ where: { userId: who.tech.userId! } });
  });

  afterEach(() => prisma.dispatchAssignment.deleteMany({ where: { workOrder: { customer: { code: { startsWith: tag } } } } }));

  afterAll(async () => {
    if (prisma && who) {
      const mine = { customer: { code: { startsWith: tag } } };
      const jobs = await prisma.workOrder.findMany({ where: mine, select: { id: true } });
      await prisma.recordEvent.deleteMany({ where: { recordId: { in: [...jobs.map((row) => row.id), who.other.id, who.away.id] } } });
      await prisma.mobileNotification.deleteMany({ where: { userId: who.tech.userId! } });
      await prisma.salesActivity.deleteMany({ where: mine });
      await prisma.salesTicket.deleteMany({ where: mine });
      await prisma.workOrder.deleteMany({ where: mine });
      await prisma.quote.deleteMany({ where: mine });
      await prisma.safetyForm.deleteMany({ where: { id: { in: forms } } });
      await prisma.customer.deleteMany({ where: { code: { startsWith: tag } } });
      await prisma.employee.deleteMany({ where: { code: { startsWith: tag } } });
    }
    await app?.close();
  });

  it('saves the details as one line of history with old and new values, and takes a form off again', async () => {
    const id = await make({ locationId: ids.site, title: 'QA OLD', requiredForms: [forms[0]] });
    const open = await ok(office('get', `/crm/work-orders/${id}/edit`));
    expect(open).toMatchObject({ customer: { value: ids.customer, stop: null }, location: { value: ids.site }, firstDay: day, startTime: '06:00', lastDay: day, endTime: '14:00', customerFixed: null, dateFixed: null, forms: [{ formId: forms[0] }] });
    await ok(edit(id, { expectedUpdatedAt: open.updatedAt, title: 'QA NEW', category: 'QA TYPE', scope: 'QA do it', contactId: ids.contact, poRequired: true, poNumber: 'QA-PO', poDate: day, requiredForms: [forms[1]] }));
    expect(await job(id)).toMatchObject({ title: 'QA NEW', category: 'QA TYPE', scope: 'QA do it', contactId: ids.contact, poRequired: true, poNumber: 'QA-PO', poDate: date(day), requiredForms: [{ formId: forms[1] }] });
    expect(await history(id)).toEqual([
      {
        action: 'EDITED', reason: null,
        old: { title: 'QA OLD', jobType: null, scope: null, contact: null, poRequired: 'No', poNumber: null, poDate: null, forms: `${tag} A` },
        new: { title: 'QA NEW', jobType: 'QA TYPE', scope: 'QA do it', contact: 'QA Morgan Vale', poRequired: 'Yes', poNumber: 'QA-PO', poDate: day, forms: `${tag} B` },
      },
    ]);
    // Cleared again; and the same values once more leave no line.
    await ok(edit(id, { locationId: null, contactId: null, scope: '', poNumber: '', poDate: null, requiredForms: [] }));
    expect(await job(id)).toMatchObject({ locationId: null, contactId: null, scope: null, poNumber: null, poDate: null, requiredForms: [] });
    await ok(edit(id, { title: 'QA NEW', serviceDate: day }));
    expect(await history(id)).toHaveLength(2);
  });

  it('is for admins and supervisors only', async () => {
    const id = await make();
    for (const role of ['OPERATOR', 'TECHNICIAN'] as const) {
      await refused(edit(id, { title: 'QA' }, role), 403);
      await refused(call(role, 'get', `/crm/work-orders/${id}/edit`), 403);
      await refused(call(role, 'post', '/crm/work-orders', { customerId: ids.expired, overrideReason: 'QA' }), 403);
    }
    await ok(edit(id, { title: 'QA ADMIN' }, 'ADMIN'));
  });

  it('refuses the second of two people, one after the other and at once', async () => {
    const id = await make({ title: 'QA' });
    const { updatedAt } = await ok(office('get', `/crm/work-orders/${id}/edit`));
    await ok(edit(id, { expectedUpdatedAt: updatedAt, title: 'QA FIRST' }));
    expect(await refused(edit(id, { expectedUpdatedAt: updatedAt, scope: 'QA SECOND' }), 409, 'JOB_CHANGED')).toContain('changed by someone else');
    expect(await job(id)).toMatchObject({ title: 'QA FIRST', scope: null });
    const now = (await job(id)).updatedAt.toISOString();
    const both = await Promise.all([edit(id, { expectedUpdatedAt: now, title: 'QA A' }), edit(id, { expectedUpdatedAt: now, title: 'QA B' }, 'ADMIN')]);
    expect(both.map((answer) => answer.status).sort()).toEqual([200, 409]);
    expect((await history(id)).filter((line) => line.action === 'EDITED')).toHaveLength(2);
  });

  it('makes a job from a customer, a day and a technician alone, and counts the prices agreed with the customer today', async () => {
    const id = (await ok(office('post', '/crm/work-orders', { customerId: ids.customer, status: 'OPEN', serviceDate: day, technicianIds: [who.other.id] }))).id as string;
    expect(await job(id)).toMatchObject({ scheduledStart: null, scheduledEnd: null, serviceDate: date(day) });
    expect(await cards(id)).toMatchObject([{ employeeId: who.other.id, scheduledDate: date(day), startTime: null }]);

    const price = { customerId: ids.customer, status: 'ACTIVE' as const, approvalStatus: 'APPROVED' };
    const rules = [{}, { effectiveTo: new Date('2020-01-01') }, { approvalStatus: 'PENDING' }];
    await prisma.pricingRule.createMany({ data: rules.map((more, index) => ({ ...price, code: `${tag}-PR${index}`, rate: 10, serviceItem: `QA ITEM ${index}`, ...more })) });
    const [option] = await ok(office('get', `/crm/work-orders/form-options/search?kind=customer&id=${ids.customer}`));
    expect(option.prices).toBe(1);
    expect((await ok(office('get', `/crm/work-orders/${id}/edit`))).customer.prices).toBe(1);
  });

  it("never edits a finished, cancelled or client job, and keeps the date of one that started", async () => {
    const id = await make();
    for (const data of [{ status: 'COMPLETE' }, { status: 'ARCHIVED' }, { status: 'OPEN', recordKind: 'work_order' }] as const) {
      await prisma.workOrder.update({ where: { id }, data });
      const before = await job(id);
      const code = 'recordKind' in data ? 'CLIENT_RECORD' : 'WORK_ORDER_READ_ONLY';
      await refused(edit(id, { title: 'QA' }), 409, code);
      // The form doesn't open for it either.
      await refused(office('get', `/crm/work-orders/${id}/edit`), 409, code);
      expect(await job(id)).toEqual(before);
    }
    await prisma.workOrder.update({ where: { id }, data: { status: 'IN_PROGRESS', recordKind: null } });
    expect((await ok(office('get', `/crm/work-orders/${id}/edit`))).dateFixed).toContain('has started');
    await refused(edit(id, { serviceDate: plus(day, 1) }), 409, 'JOB_DATE_FIXED');
    await refused(edit(id, { customerId: ids.second }), 409, 'CUSTOMER_FIXED');
    await ok(edit(id, { title: 'QA STILL' }));
  });

  describe('the customer', () => {
    it('can change while the job is open, with its own site; the site and contact of the old one are refused', async () => {
      const id = await make({ locationId: ids.site });
      await refused(edit(id, { customerId: ids.second }), 400, 'SITE_OF_OTHER_CUSTOMER');
      await refused(edit(id, { customerId: ids.second, locationId: null, contactId: ids.contact }), 400, 'CONTACT_OF_OTHER_CUSTOMER');
      await refused(edit(id, { customerId: randomUUID(), locationId: null }), 400, 'CUSTOMER_NOT_FOUND');
      await ok(edit(id, { customerId: ids.second, locationId: ids.secondSite }));
      expect(await job(id)).toMatchObject({ customerId: ids.second, locationId: ids.secondSite });
      expect(await history(id)).toEqual([{ action: 'EDITED', old: { customer: `${tag} MAIN`, site: 'QA PAD ONE' }, new: { customer: `${tag} SECOND`, site: 'QA PAD THREE' }, reason: null }]);
    });

    it('stays once somebody accepted, once something is on the job, and on a job from a quote', async () => {
      const id = await make({ technicianIds: [who.other.id] });
      await send(id, 'ACCEPTED');
      expect(await refused(edit(id, { customerId: ids.second }), 409, 'CUSTOMER_FIXED')).toContain('accepted');
      await send(id, 'POSTED');
      const ticket = await prisma.salesTicket.create({ data: { code: `${tag}-ST`, workOrderId: id, customerId: ids.customer, status: 'RETURNED', serviceItem: 'QA', submittedRate: 1, submittedHours: 1, submittedValue: 1 } });
      expect(await refused(edit(id, { customerId: ids.second }), 409, 'CUSTOMER_FIXED')).toContain('a ticket');
      await prisma.salesTicket.delete({ where: { id: ticket.id } });
      await ok(edit(id, { customerId: ids.second }));

      const quote = await prisma.quote.create({ data: { quoteNumber: `${tag}-Q`, customerId: ids.customer, status: 'SENT', amount: 5 } });
      const fromQuote = await make({ quoteId: quote.id });
      expect(await refused(edit(fromQuote, { customerId: ids.second }), 409, 'CUSTOMER_FIXED')).toContain('quote');
      expect((await ok(office('get', `/crm/work-orders/${fromQuote}/edit`))).customerFixed).toContain('quote');
    });

    it('is named on the phone when the job goes to another one', async () => {
      const id = await make({ technicianIds: [who.tech.id], locationId: ids.site });
      await send(id, 'POSTED');
      await told();
      const { code } = await job(id);
      const second = await prisma.customer.findUniqueOrThrow({ where: { id: ids.second }, select: { name: true } });
      await ok(edit(id, { customerId: ids.second, locationId: null, contactId: null }));
      expect(await told()).toEqual([{ type: 'JOB_RESCHEDULED', body: `${code} is now for ${second.name}. ${code} has no site any more.` }]);
    });

    it('with an expired MSA needs a reason in Edit too', async () => {
      const id = await make();
      expect(await refused(edit(id, { customerId: ids.expired }), 403, 'CUSTOMER_BLOCKED')).toContain('expired Jan 1 2020');
      await ok(edit(id, { customerId: ids.expired, overrideReason: `${tag} renewal on its way` }));
      expect((await history(id)).map((line) => line.action)).toEqual(['EDITED', 'OVERRIDE']);
      // Another field of that job later asks nothing again.
      await ok(edit(id, { title: 'QA' }));
    });
  });

  describe('the date and the hours', () => {
    it('move everybody along, tell who has the job, and leave the ones with their own hours', async () => {
      const id = await make({ technicianIds: [who.tech.id, who.other.id], locationId: ids.site });
      await send(id, 'ACCEPTED');
      await prisma.dispatchAssignment.updateMany({ where: { workOrderId: id, employeeId: who.other.id }, data: { startTime: '09:00', endTime: '10:00' } });
      await told();
      const { code } = await job(id);
      const label = (ymd: string) => date(ymd).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
      const to = plus(day, 2);
      await ok(edit(id, { serviceDate: to, scheduledStart: `${to}T08:00`, scheduledEnd: `${to}T14:00`, locationId: ids.site2 }));
      expect((await cards(id)).map((row) => [row.employeeId === who.tech.id, row.scheduledDate, row.startTime, row.endTime, row.status])).toEqual(
        expect.arrayContaining([[true, date(to), '08:00', '14:00', 'ACCEPTED'], [false, date(to), '09:00', '10:00', 'ACCEPTED']]),
      );
      expect(await job(id)).toMatchObject({ serviceDate: date(to), serviceEndDate: null, scheduledStart: `${to}T08:00`, scheduledEnd: `${to}T14:00`, locationId: ids.site2 });
      expect(await history(id)).toEqual(
        expect.arrayContaining([
          { action: 'DATE_CHANGED', old: { start: day, end: day, startTime: '06:00' }, new: { start: to, end: to, startTime: '08:00' }, reason: null },
          { action: 'EDITED', old: { site: 'QA PAD ONE' }, new: { site: 'QA PAD TWO' }, reason: null },
        ]),
      );
      // One notice, with everything that changed.
      expect(await told()).toEqual([{ type: 'JOB_RESCHEDULED', body: `${code} moved from ${label(day)} to ${label(to)}. It now runs from 8:00 AM to 2:00 PM. The site of ${code} is now QA PAD TWO.` }]);

      await ok(edit(id, { scheduledEnd: `${to}T15:30` }));
      expect(await told()).toEqual([{ type: 'JOB_RESCHEDULED', body: `${code} on ${label(to)} now runs from 8:00 AM to 3:30 PM.` }]);
      await ok(edit(id, { locationId: ids.site }));
      expect(await told()).toEqual([{ type: 'JOB_RESCHEDULED', body: `The site of ${code} is now QA PAD ONE.` }]);
      await ok(edit(id, { title: 'QA nothing for the phone' }));
      expect(await told()).toEqual([]);
    });

    it('need a reason when a check blocks somebody, and then all is saved together', async () => {
      const id = await make({ technicianIds: [who.away.id] });
      const before = [await job(id), await cards(id)];
      await refused(edit(id, { serviceDate: plus(day, 5), title: 'QA' }), 409, 'DISPATCH_BLOCKED');
      expect([await job(id), await cards(id)]).toEqual(before);
      await ok(edit(id, { serviceDate: plus(day, 5), title: 'QA', overrideReason: 'QA he agreed' }));
      expect(await job(id)).toMatchObject({ title: 'QA', serviceDate: date(plus(day, 5)), scheduledStart: `${plus(day, 5)}T06:00` });
      expect((await cards(id))[0]).toMatchObject({ scheduledDate: date(plus(day, 5)), overrideReason: 'QA he agreed' });
      expect((await history(id)).map((line) => line.action).sort()).toEqual(['DATE_CHANGED', 'EDITED', 'OVERRIDE']);
    });

    it('blocked together with the new customer are both said before one reason goes past them', async () => {
      const id = await make({ technicianIds: [who.away.id] });
      const body = { serviceDate: plus(day, 5), customerId: ids.expired };
      const said = await refused(edit(id, body), 403, 'CUSTOMER_BLOCKED');
      expect(said).toContain('expired Jan 1 2020');
      expect(said).toContain('time off');
      await ok(edit(id, { ...body, overrideReason: `${tag} both` }));
      expect((await history(id)).filter((line) => line.action === 'OVERRIDE')).toHaveLength(2);
    });

    it('do not leave somebody behind the last day of a shorter job', async () => {
      const last = plus(day, 2);
      const id = await make({ serviceEndDate: last, scheduledEnd: `${last}T14:00`, technicianIds: [who.other.id] });
      await prisma.dispatchAssignment.updateMany({ where: { workOrderId: id }, data: { scheduledDate: date(last) } });
      expect(await refused(edit(id, { serviceEndDate: null, scheduledEnd: `${day}T14:00` }), 409, 'CARD_AFTER_JOB')).toContain('Dispatch board');
      await refused(edit(id, { serviceEndDate: plus(day, -1) }), 400, 'END_BEFORE_START');
    });

    it('are given to a job that had none', async () => {
      const id = await make({ serviceDate: undefined, scheduledStart: undefined, scheduledEnd: undefined });
      await ok(edit(id, { serviceDate: day }));
      expect(await history(id)).toEqual([{ action: 'DATE_CHANGED', old: null, new: { start: day, end: day }, reason: null }]);
    });
  });

  describe('a job made without a quote', () => {
    it('for a customer whose MSA has run out needs a reason, kept in the history and the Override Log', async () => {
      const body = { customerId: ids.expired, status: 'OPEN', serviceDate: day };
      const option = await ok(office('get', `/crm/work-orders/form-options/search?kind=customer&id=${ids.expired}`));
      expect(option).toEqual([expect.objectContaining({ stop: "The customer's MSA expired Jan 1 2020.", warning: null })]);
      const count = () => prisma.workOrder.count({ where: { customerId: ids.expired } });
      const before = await count();
      expect(await refused(office('post', '/crm/work-orders', body), 403, 'CUSTOMER_BLOCKED')).toContain('expired Jan 1 2020');
      await refused(office('post', '/crm/work-orders', { ...body, overrideReason: '   ' }), 403, 'CUSTOMER_BLOCKED');
      expect(await count()).toBe(before);
      const { id } = await ok(office('post', '/crm/work-orders', { ...body, overrideReason: `${tag} signed tomorrow` }));
      expect(await history(id)).toEqual([{ action: 'OVERRIDE', old: { conflict: "The customer's MSA expired Jan 1 2020." }, new: { customerId: ids.expired, blocks: ['CUSTOMER:MSA'] }, reason: `${tag} signed tomorrow` }]);
      const log = await ok(office('get', `/settings/overrides?${new URLSearchParams({ q: `${tag} signed` }).toString()}`));
      expect(log.items).toEqual([expect.objectContaining({ kinds: [{ value: 'CUSTOMER', label: 'Customer' }], passed: "The customer's MSA expired Jan 1 2020.", about: { label: `${tag} EXPIRED`, href: `/crm/accounts/${ids.expired}` } })]);
    });

    it('for an inactive customer needs one too; an MSA never recorded only warns', async () => {
      expect(await refused(office('post', '/crm/work-orders', { customerId: ids.inactive }), 403, 'CUSTOMER_BLOCKED')).toContain('The customer is inactive.');
      const option = await ok(office('get', `/crm/work-orders/form-options/search?kind=customer&id=${ids.customer}`));
      expect(option).toEqual([expect.objectContaining({ stop: null, warning: "The customer's MSA is not on file." })]);
      expect(await history(await make())).toEqual([]);
    });
  });
});
