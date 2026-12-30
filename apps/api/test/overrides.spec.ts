import { randomUUID } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { yardTodayYmd, yardYmd } from '../src/common/utils/yard-time.util';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { signInAs } from './test-users';

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return */
type Answer = { status: number; body: any };
type Method = 'get' | 'post' | 'patch';

/** The Override Log, who is on the dispatch board, and a job's date that moves with its cards (P4-S10). Everything is invented. */
describeWithDatabase('overrides, the board and the date of a job', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let tokens: Record<'ADMIN' | 'SUPERVISOR' | 'OPERATOR' | 'TECHNICIAN', string>;
  let customerId: string;
  let who: Record<'one' | 'two' | 'away' | 'office' | 'left' | 'trainee', string>;
  const tag = `QA-OVER-${randomUUID()}`.toUpperCase();
  const truck = `QO-${tag.slice(-6)}`;
  const date = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);
  const plus = (ymd: string, days: number) => new Date(date(ymd).getTime() + days * 86_400_000).toISOString().slice(0, 10);
  const day = plus(yardTodayYmd(), 60);
  const jobIds: string[] = [];

  const call = async (token: string, method: Method, path: string, body?: object): Promise<Answer> => {
    const sent = request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${token}`);
    const answer = await (body ? sent.send(body) : sent);
    return { status: answer.status, body: answer.body };
  };
  const office = (method: Method, path: string, body?: object) => call(tokens.SUPERVISOR, method, path, body);
  const ok = async (sent: Promise<Answer>) => {
    const answer = await sent;
    if (answer.status >= 300) throw new Error(`Refused with ${answer.status} ${answer.body.error?.code ?? ''}: ${String(answer.body.error?.message)}`);
    return answer.body.data;
  };
  const refused = async (sent: Promise<Answer>, status: number, code?: string) => {
    const answer = await sent;
    expect({ status: answer.status, ...(code ? { code: answer.body.error?.code } : {}) }).toEqual({ status, ...(code ? { code } : {}) });
    return answer.body.error?.message as string;
  };
  const make = async (body: object = {}) => {
    const { id } = await ok(office('post', '/crm/work-orders', { customerId, status: 'OPEN', serviceDate: day, ...body }));
    jobIds.push(id);
    return id as string;
  };
  const code = async (id: string) => (await prisma.workOrder.findUniqueOrThrow({ where: { id } })).code;
  const cards = (workOrderId: string) => prisma.dispatchAssignment.findMany({ where: { workOrderId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  const cardOf = async (workOrderId: string, employeeId: string) => (await cards(workOrderId)).find((row) => row.employeeId === employeeId)!;
  const log = (query: Record<string, string> = {}) => ok(office('get', `/settings/overrides?${new URLSearchParams({ q: tag, ...query }).toString()}`));
  const ofJob = (type: string, recordId: string, action = 'OVERRIDE') => prisma.recordEvent.findMany({ where: { recordType: type, recordId, action }, orderBy: { createdAt: 'asc' } });

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    const signIn = (name: 'ADMIN' | 'SUPERVISOR' | 'OPERATOR' | 'TECHNICIAN') => signInAs(app, name);
    tokens = { ADMIN: await signIn('ADMIN'), SUPERVISOR: await signIn('SUPERVISOR'), OPERATOR: await signIn('OPERATOR'), TECHNICIAN: await signIn('TECHNICIAN') };
    customerId = (await prisma.customer.create({ data: { code: tag, name: tag } })).id;
    const person = async (name: string, more: object = {}) => (await prisma.employee.create({ data: { code: `${tag}-${name}`, firstName: 'QA', lastName: `${name}-${tag.slice(-6)}`, roleTitle: 'Field Technician', ...more } })).id;
    who = {
      one: await person('ONE'),
      two: await person('TWO'),
      away: await person('AWAY', { timeOffRequests: { create: { type: 'PTO', status: 'APPROVED', startDate: date(day), endDate: date(plus(day, 1)), startLabel: day, endLabel: day, requestedLabel: day, reason: tag } } }),
      office: await person('OFFICE', { roleTitle: 'Office Admin' }),
      left: await person('LEFT', { status: 'OFFLINE' }),
      trainee: (await prisma.employee.create({ data: { code: `TRN-${tag}`, firstName: 'QA', lastName: `TRAINEE-${tag.slice(-6)}`, roleTitle: 'Technician' } })).id,
    };
    await prisma.handoffRecord.create({ data: { dataset: 'supp_truck_assignments', recordKey: `${tag}-${truck}`, payload: { vehicle_label: truck, asset_number: truck } } });
    await prisma.fleetInspection.create({ data: { code: `${tag}-1`, assetCode: truck, assetLabel: truck, parentTruck: truck, result: 'FAILED', status: 'COMPLETE', inspectedAt: new Date(), inspectorName: 'QA', type: 'TRUCK INSPECTION' } });
  });

  // Everybody is free again for the next test; the lines of the log stay.
  afterEach(() => prisma.dispatchAssignment.deleteMany({ where: { workOrder: { customerId } } }));

  afterAll(async () => {
    if (prisma && customerId) {
      const calibrations = await prisma.fleetCalibration.findMany({ where: { assetCode: { startsWith: tag.slice(0, 30) } }, select: { id: true } });
      await prisma.recordEvent.deleteMany({ where: { recordId: { in: [...jobIds, ...Object.values(who), truck, ...calibrations.map((row) => row.id)] } } });
      await prisma.fleetCalibration.deleteMany({ where: { id: { in: calibrations.map((row) => row.id) } } });
      await prisma.salesActivity.deleteMany({ where: { customerId } });
      await prisma.workOrder.deleteMany({ where: { customerId } });
      await prisma.quote.deleteMany({ where: { customerId } });
      await prisma.formRule.deleteMany({ where: { customerId } });
      await prisma.safetyForm.deleteMany({ where: { code: tag } });
      await prisma.customer.deleteMany({ where: { id: customerId } });
      await prisma.employee.deleteMany({ where: { code: { contains: tag } } });
      await prisma.fleetInspection.deleteMany({ where: { code: { startsWith: tag } } });
      await prisma.handoffRecord.deleteMany({ where: { recordKey: { startsWith: tag } } });
    }
    await app?.close();
  });

  describe('the Override Log', () => {
    it('shows each source once, with what was passed, about whom, why and by whom', async () => {
      const assign = (workOrderId: string, reason: string, more: object) => ok(office('post', '/operations/dispatch/assign', { workOrderId, employeeId: who.away, scheduledDate: day, overrideReason: reason, ...more }));
      // A person and a truck at once: one line, of two kinds.
      const assigned = await make();
      await assign(assigned, `${tag} both`, { truck });
      // A new job with people on it.
      const created = await make({ technicianIds: [who.away], overrideReason: `${tag} created` });
      await prisma.dispatchAssignment.deleteMany({ where: { workOrderId: created } });
      // A held job that goes on.
      const held = await make({ technicianIds: [who.one] });
      await ok(office('post', `/crm/work-orders/${held}/hold`, { reason: 'QA' }));
      await prisma.dispatchAssignment.updateMany({ where: { workOrderId: held }, data: { employeeId: who.away } });
      await ok(office('post', `/crm/work-orders/${held}/release`, { overrideReason: `${tag} released` }));
      // The older override of one card, and one where nothing was in the way: that lets nothing past.
      const older = await make({ technicianIds: [who.one] });
      await prisma.dispatchAssignment.updateMany({ where: { workOrderId: older }, data: { employeeId: who.away, conflictLabel: 'PTO' } });
      await ok(office('post', `/operations/dispatch/${(await cardOf(older, who.away)).id}/override`, { reason: `${tag} older` }));
      const nothing = await make({ technicianIds: [who.two] });
      await ok(office('post', `/operations/dispatch/${(await cardOf(nothing, who.two)).id}/override`, { reason: `${tag} nothing` }));
      // Work without its forms.
      const form = await prisma.safetyForm.create({ data: { code: tag, title: `${tag} FORM`, status: 'ACTIVE', definition: [] } });
      const rule = await ok(office('post', '/crm/form-rules', { customerId, jobType: null, formId: form.id, stage: 'BEFORE_WORK' }));
      const started = await make();
      await refused(office('post', `/crm/work-orders/${started}/allow-start`, { reason: '  ' }), 400, 'REASON_REQUIRED');
      await ok(office('post', `/crm/work-orders/${started}/allow-start`, { reason: `${tag} start` }));
      await prisma.formRule.delete({ where: { id: rule.id } });
      // A quote that was not ready: both of its problems are named.
      await prisma.customer.update({ where: { id: customerId }, data: { msaOnFile: true, msaExpiry: date('2020-01-01') } });
      const quote = await prisma.quote.create({ data: { quoteNumber: `${tag}-Q`, customerId, status: 'DRAFT', amount: 1 } });
      const fromQuote = await make({ quoteId: quote.id, overrideReason: `${tag} quote` });
      await prisma.customer.update({ where: { id: customerId }, data: { msaExpiry: null } });
      const plain = await prisma.quote.create({ data: { quoteNumber: `${tag}-P`, customerId, status: 'SENT', amount: 1 } });
      await make({ quoteId: plain.id });
      // A failed calibration that is passed, when it is recorded and later.
      const asset = tag.slice(0, 30);
      const calibrate = (more: object) => ok(office('post', '/fleet/calibration/records', { assetCode: `${asset}-1`, lastCalAt: new Date().toISOString(), readings: [{ gas: 'CO', result: 'PASS' }, { gas: 'H2S', result: 'FAIL' }], ...more }));
      await calibrate({ result: 'PASS', overrideReason: `${tag} passed` });
      const failed = await calibrate({ assetCode: `${asset}-2`, result: 'FAILED' });
      await ok(office('patch', `/fleet/calibration/${failed.id}`, { assetCode: `${asset}-2`, result: 'PASS', reason: `${tag} edited` }));

      const { items, total, kinds, any } = await log();
      const by = 'Q. QA-SUPERVISOR';
      const away = { label: `Q. AWAY-${tag.slice(-6)}`, href: `/hr/employees/${who.away}` };
      const off = expect.stringMatching(/approved time off/);
      const job = async (id: string) => ({ label: await code(id), href: `/operations/work-orders/${id}` });
      expect(items.map((row: any) => [row.reason.slice(tag.length + 1), row.kinds.map((kind: any) => kind.value), row.passed, row.record, row.about, row.by])).toEqual([
        ['edited', ['EQUIPMENT'], 'The calibration had failed.', expect.objectContaining({ href: expect.stringContaining('/fleet/calibration/') }), expect.objectContaining({ label: `${asset}-2` }), by],
        ['passed', ['EQUIPMENT'], '1 of 2 sensors failed the calibration (H2S).', expect.anything(), expect.objectContaining({ label: `${asset}-1` }), by],
        ['quote', ['QUOTE'], expect.stringMatching(/^The quote was not accepted or approved \(draft\)\. The customer's MSA expired /), { label: quote.quoteNumber, href: `/crm/quotes/${quote.id}` }, { label: tag, href: `/crm/accounts/${customerId}` }, by],
        ['start', ['FORM'], `Not sent in before the work: ${tag} FORM.`, await job(started), null, by],
        ['older', ['PERSON'], off, await job(older), away, by],
        ['released', ['PERSON'], off, await job(held), away, by],
        ['created', ['PERSON'], off, await job(created), away, by],
        ['both', ['PERSON', 'TRUCK'], expect.stringMatching(/approved time off.*inspection/), await job(assigned), away, by],
      ]);
      expect([total, any]).toEqual([8, true]);
      expect(items[2].alsoOn).toEqual(await job(fromQuote));
      expect(items[7].day).toBe(day);
      expect(kinds.map((kind: any) => [kind.value, kind.n])).toEqual([['PERSON', 4], ['TRUCK', 1], ['EQUIPMENT', 2], ['FORM', 1], ['QUOTE', 1]]);

      // Filters, search and pages are the server's.
      expect((await log({ kind: 'TRUCK' })).items).toHaveLength(1);
      expect(await log({ kind: 'PERSON', pageSize: '3', page: '2' })).toMatchObject({ total: 4, page: 2, items: [{ reason: `${tag} both` }] });
      expect((await log({ q: `${tag} START` })).total).toBe(1);
      expect((await log({ q: await code(older) })).items.map((row: any) => row.reason)).toEqual([`${tag} older`]);
      expect((await log({ q: `AWAY-${tag.slice(-6)}` })).total).toBe(4);
      expect((await log({ q: '100%_nobody' })).total).toBe(0);
      await prisma.recordEvent.updateMany({ where: { recordId: started, action: 'START_ALLOWED' }, data: { createdAt: new Date(Date.now() - 40 * 86_400_000) } });
      expect([(await log({ days: '30' })).total, (await log({ days: '90' })).total]).toEqual([7, 8]);
      await refused(office('get', '/settings/overrides?kind=NOPE'), 400);

      // Read by the office, as before; not by a technician.
      expect((await call(tokens.OPERATOR, 'get', '/settings/overrides')).status).toBe(200);
      expect((await call(tokens.TECHNICIAN, 'get', '/settings/overrides')).status).toBe(403);
      expect((await call('', 'get', '/settings/overrides')).status).toBe(401);
    });

    it("is also in the person's and the truck's own history, each with only what is about them", async () => {
      const id = await make();
      const before = [(await ofJob('EMPLOYEE', who.away)).length, (await ofJob('TRUCK', truck)).length];
      await ok(office('post', '/operations/dispatch/assign', { workOrderId: id, employeeId: who.away, scheduledDate: day, truck, overrideReason: 'QA lines' }));
      const [person, vehicle] = [(await ofJob('EMPLOYEE', who.away)).slice(before[0]), (await ofJob('TRUCK', truck)).slice(before[1])];
      const seen = { reason: 'QA lines', userName: 'Q. QA-SUPERVISOR', new: { job: await code(id), jobId: id, day } };
      expect(person).toEqual([expect.objectContaining({ ...seen, old: { conflict: expect.stringMatching(/^Q\. .* has approved time off [^.]*\.$/) } })]);
      expect(vehicle).toEqual([expect.objectContaining({ ...seen, old: { conflict: expect.not.stringContaining('time off') } })]);
      // The employee's history is the admins', the truck's is everybody's in the office.
      expect((await call(tokens.ADMIN, 'get', `/history/EMPLOYEE/${who.away}`)).body.data.items[0]).toMatchObject({ action: 'OVERRIDE', reason: 'QA lines' });
      for (const token of [tokens.SUPERVISOR, tokens.OPERATOR]) expect((await call(token, 'get', `/history/EMPLOYEE/${who.away}`)).status).toBe(403);
      const shown = await ok(call(tokens.OPERATOR, 'get', `/fleet/trucks/${truck}`));
      expect(shown.overrides[0]).toMatchObject({ reason: 'QA lines', job: { id }, day, who: 'Q. QA-SUPERVISOR' });
      expect(JSON.stringify(shown.overrides)).not.toContain('time off');
      expect((await ok(call(tokens.ADMIN, 'get', `/hr/employees/${who.away}`))).counts.history).toBe(before[0] + 1);
    });

    it('takes no override without a reason, and none from an operator or a technician', async () => {
      const id = await make({ technicianIds: [who.one] });
      const card = await cardOf(id, who.one);
      const body = { workOrderId: id, employeeId: who.away, scheduledDate: day };
      await refused(office('post', '/operations/dispatch/assign', { ...body, overrideReason: '  ' }), 409, 'DISPATCH_BLOCKED');
      await refused(office('post', `/operations/dispatch/${card.id}/override`, { reason: ' ' }), 400);
      for (const token of [tokens.OPERATOR, tokens.TECHNICIAN]) {
        await refused(call(token, 'post', '/operations/dispatch/assign', { ...body, overrideReason: 'QA' }), 403);
        await refused(call(token, 'post', `/operations/dispatch/${card.id}/override`, { reason: 'QA' }), 403);
        await refused(call(token, 'post', `/operations/dispatch/${card.id}/reschedule`, { scheduledDate: plus(day, 1), moveJob: true, force: true, reason: 'QA' }), 403);
      }
      expect(await ofJob('WORK_ORDER', id)).toEqual([]);
      // Asking for an override is gone: a manager gives it, or not.
      expect((await office('post', `/operations/dispatch/${card.id}/request-override`, { employeeId: who.away, justification: 'QA' })).status).toBe(404);
    });
  });

  describe('who is on the board', () => {
    const board = async (query: Record<string, string> = {}) => new Set((await ok(office('get', `/operations/dispatch/schedule?${new URLSearchParams({ from: day, to: plus(day, 6), ...query }).toString()}`))).rows.map((row: any) => row.employeeId));

    it('a new technician before their first job; no office staff, no trainee; whoever has a card that week', async () => {
      const added = await ok(call(tokens.ADMIN, 'post', '/hr/employees', { firstName: 'QA', lastName: `NEW-${tag.slice(-6)}`, roleTitle: 'TECHNICIAN' }));
      try {
        const seen = await board();
        expect([added.id, who.one, who.office, who.trainee, who.left].map((id) => seen.has(id))).toEqual([true, true, false, false, false]);
        const id = await make();
        await prisma.dispatchAssignment.createMany({ data: [who.left, who.office].map((employeeId) => ({ workOrderId: id, employeeId, scheduledDate: date(day) })) });
        const week = await board();
        expect([week.has(who.left), week.has(who.office)]).toEqual([true, true]);
        // Without a card that week: somebody who was on a job this year still does field work, somebody who left does not.
        const later = { from: plus(day, 30), to: plus(day, 36) };
        expect([(await board(later)).has(who.office), (await board(later)).has(who.left)]).toEqual([true, false]);
        await prisma.dispatchAssignment.deleteMany({ where: { workOrderId: id } });
        // Not in the list, and found by name: on the board and in the dialogs.
        expect((await board({ q: `office-${tag.slice(-6)}` })).has(who.office)).toBe(true);
        expect((await board({ q: `trainee-${tag.slice(-6)}` })).size).toBe(0);
        const list = async (q = '') => (await ok(office('get', `/operations/dispatch/technicians?q=${q}`))).items.map((item: any) => item.value);
        expect([(await list()).includes(added.id), (await list()).includes(who.office), await list(`qa+office-${tag.slice(-6)}`)]).toEqual([true, false, [who.office]]);
        const { technicians } = await ok(office('get', '/operations/dispatch/options'));
        expect(technicians.map((item: any) => item.value).filter((id: string) => [added.id, who.office, who.trainee].includes(id))).toEqual([added.id]);
      } finally {
        await prisma.recordEvent.deleteMany({ where: { recordId: added.id } });
        await prisma.employee.delete({ where: { id: added.id } });
      }
    });

    it('the reassign list says when it is cut, and a search finds the others', async () => {
      const id = await make({ technicianIds: [who.one] });
      const card = await cardOf(id, who.one);
      const list = (q = '') => ok(office('get', `/operations/dispatch/${card.id}/reassign-candidates?q=${q}`));
      await prisma.employee.createMany({ data: Array.from({ length: 105 }, (_, n) => ({ code: `${tag}-M${n}`, firstName: 'QA', lastName: `ZZ${String(n).padStart(3, '0')}-${tag.slice(-6)}`, roleTitle: 'Field Technician' })) });
      const all = await list();
      expect(all.candidates).toHaveLength(100);
      expect(all.total).toBeGreaterThan(100);
      const last = `ZZ104-${tag.slice(-6)}`;
      expect(all.candidates.some((one: any) => one.name.includes(last))).toBe(false);
      expect(await list(last.toLowerCase())).toMatchObject({ total: 1, candidates: [{ name: `Q. ${last}`, eligible: true }] });
      expect((await list(`OFFICE-${tag.slice(-6)}`)).candidates.map((one: any) => one.employeeId)).toEqual([who.office]);
      // The one who has the job is not somebody to give it to.
      expect((await list(`ONE-${tag.slice(-6)}`)).total).toBe(0);
      await prisma.employee.deleteMany({ where: { code: { startsWith: `${tag}-M` } } });
    });
  });

  describe('a card that leaves the date of its job', () => {
    const later = plus(day, 7);
    const move = (id: string, body: object) => office('post', `/operations/dispatch/${id}/reschedule`, { scheduledDate: later, ...body });
    const confirm = (id: string, body: object = {}) => move(id, { force: true, reason: 'QA RIG LATE', ...body });
    const job = async (id: string) => {
      const { serviceDate, serviceEndDate, scheduledStart, scheduledEnd } = await prisma.workOrder.findUniqueOrThrow({ where: { id } });
      return [serviceDate, serviceEndDate, scheduledStart, scheduledEnd].map((value) => (value instanceof Date ? yardYmd(value) : value));
    };
    const days = async (id: string) => Object.fromEntries((await cards(id)).map((row) => [row.employeeId, row.scheduledDate.toISOString().slice(0, 10)]));

    it('says what the question needs, and picks the whole job for one person on one day', async () => {
      const alone = await make({ technicianIds: [who.one] });
      const card = await cardOf(alone, who.one);
      expect((await ok(move(card.id, {}))).job).toEqual({ start: day, end: day, days: 7, next: { start: later, end: later }, ask: true, why: null, suggested: 'JOB', others: [] });
      // The same day, another person: no question.
      expect((await ok(move(card.id, { scheduledDate: day, employeeId: who.two }))).job).toBeNull();
      const two = await make({ technicianIds: [who.one, who.two] });
      const shown = (await ok(move((await cardOf(two, who.one)).id, {}))).job;
      expect(shown).toMatchObject({ ask: true, suggested: null, others: [{ name: `Q. TWO-${tag.slice(-6)}`, date: day, next: later }] });
      // On another day of a job over several days nothing disagrees.
      const long = await make({ serviceEndDate: plus(day, 2), technicianIds: [who.one] });
      expect((await ok(move((await cardOf(long, who.one)).id, { scheduledDate: plus(day, 1) }))).job).toMatchObject({ ask: false, end: plus(day, 2) });
    });

    it('moves the whole job: its dates, hours and everybody on it, with one line in its history and a notice', async () => {
      const id = await make({ technicianIds: [who.one, who.two], serviceEndDate: plus(day, 1), scheduledStart: `${day}T06:00`, scheduledEnd: `${plus(day, 1)}T14:30` });
      const [one, two] = [await cardOf(id, who.one), await cardOf(id, who.two)];
      const phone = await prisma.employee.findUniqueOrThrow({ where: { code: 'QA-TECH-ONE' }, select: { id: true, userId: true } });
      const [third] = await prisma.dispatchAssignment.createManyAndReturn({ data: [{ workOrderId: id, employeeId: phone.id, scheduledDate: date(plus(day, 1)), status: 'ACCEPTED' as const }] });
      await prisma.dispatchAssignment.update({ where: { id: two.id }, data: { status: 'DECLINED' } });
      const cancelled = await prisma.dispatchAssignment.create({ data: { workOrderId: id, employeeId: who.office, scheduledDate: date(day), status: 'CANCELLED' } });

      await refused(confirm(one.id, { moveJob: true, reason: ' ' }), 400);
      const saved = await ok(confirm(one.id, { moveJob: true }));
      expect(saved).toMatchObject({ assignment: { id: one.id, scheduledDate: later }, movedJob: { start: later, end: plus(day, 8), cards: 3 } });
      expect(await job(id)).toEqual([later, plus(day, 8), `${later}T06:00`, `${plus(day, 8)}T14:30`]);
      expect(await days(id)).toEqual({ [who.one]: later, [who.two]: later, [phone.id]: plus(day, 8), [who.office]: day });
      // What was sent stays sent, a no stays a no, and a cancelled card is history.
      const status = Object.fromEntries((await cards(id)).map((row) => [row.id, row.status]));
      expect(status).toEqual({ [one.id]: 'TO_DISPATCH', [two.id]: 'DECLINED', [third.id]: 'ACCEPTED', [cancelled.id]: 'CANCELLED' });
      expect(await ofJob('WORK_ORDER', id, 'DATE_CHANGED')).toEqual([expect.objectContaining({ old: { start: day, end: plus(day, 1) }, new: { start: later, end: plus(day, 8) }, reason: 'QA RIG LATE', userName: 'Q. QA-SUPERVISOR' })]);
      const notices = await prisma.mobileNotification.findMany({ where: { userId: phone.userId!, dedupeKey: { startsWith: `job:${third.id}:` } } });
      expect(notices.map((notice) => notice.type)).toEqual(['JOB_RESCHEDULED']);
      await prisma.mobileNotification.deleteMany({ where: { id: { in: notices.map((notice) => notice.id) } } });
    });

    it('moves only this technician when that is chosen, or when an older caller does not say', async () => {
      const id = await make({ technicianIds: [who.one, who.two] });
      await ok(confirm((await cardOf(id, who.one)).id, { moveJob: false }));
      expect([await job(id), await days(id)]).toEqual([[day, null, null, null], { [who.one]: later, [who.two]: day }]);
      await ok(confirm((await cardOf(id, who.two)).id));
      expect([(await job(id))[0], (await days(id))[who.two]]).toEqual([day, later]);
      expect(await ofJob('WORK_ORDER', id, 'DATE_CHANGED')).toEqual([]);
      // Apart from its job by now: moving the whole job brings the two together again.
      await ok(confirm((await cardOf(id, who.two)).id, { moveJob: true, scheduledDate: plus(day, 9) }));
      expect([(await job(id))[0], (await days(id))[who.two]]).toEqual([plus(day, 9), plus(day, 9)]);
    });

    it('is stopped as a whole by a block on another technician, and logged for that person with a reason', async () => {
      const id = await make({ serviceDate: later, technicianIds: [who.one, who.away] });
      const card = await cardOf(id, who.one);
      const before = [await job(id), await cards(id)];
      const back = { moveJob: true, scheduledDate: day };
      expect((await ok(move(card.id, back))).checks.filter((check: any) => check.outcome === 'BLOCK').map((check: any) => check.key)).toEqual(['TIME_OFF']);
      expect((await ok(move(card.id, { ...back, moveJob: false }))).checks.filter((check: any) => check.outcome === 'BLOCK')).toEqual([]);
      expect(await refused(confirm(card.id, back), 409, 'DISPATCH_BLOCKED')).toMatch(/AWAY|Away/);
      expect([await job(id), await cards(id)]).toEqual(before);

      await ok(confirm(card.id, { ...back, overrideReason: 'QA he comes in' }));
      expect(await days(id)).toEqual({ [who.one]: day, [who.away]: day });
      expect(await ofJob('WORK_ORDER', id)).toEqual([expect.objectContaining({ reason: 'QA he comes in', new: expect.objectContaining({ employeeId: who.away, day }) })]);
      expect((await cards(id)).map((row) => [row.employeeId, row.overrideReason]).sort()).toEqual([[who.one, null], [who.away, 'QA he comes in']].sort());
    });

    it('saves nothing when something changed in between, or one card fails', async () => {
      const id = await make({ technicianIds: [who.one, who.two] });
      const [one, two] = [await cardOf(id, who.one), await cardOf(id, who.two)];
      const before = [await job(id), await days(id)];
      // Two managers at once: one moves it, the other is told to look again.
      const both = await Promise.all([confirm(one.id, { moveJob: true }), confirm(two.id, { moveJob: true, scheduledDate: plus(day, 3) })]);
      expect(both.map((answer) => answer.status).sort()).toEqual([201, 409]);
      const [moved] = await job(id);
      expect([later, plus(day, 3)]).toContain(moved);
      expect(await days(id)).toEqual({ [who.one]: moved, [who.two]: moved });
      expect(await ofJob('WORK_ORDER', id, 'DATE_CHANGED')).toHaveLength(1);
      expect(before[0][0]).toBe(day);
      // Given to somebody who is already on the job: the job would have them twice that day.
      await refused(confirm(one.id, { moveJob: true, scheduledDate: plus(day, 12), employeeId: who.two }), 409);
      expect(await days(id)).toEqual({ [who.one]: moved, [who.two]: moved });
    });

    it('never moves the date of a started, held, finished, cancelled or client job', async () => {
      const id = await make({ technicianIds: [who.one] });
      const card = await cardOf(id, who.one);
      await prisma.workOrder.update({ where: { id }, data: { status: 'IN_PROGRESS' } });
      expect((await ok(move(card.id, {}))).job).toMatchObject({ ask: false, suggested: null, why: `Work on ${await code(id)} has started, so the job keeps its date.` });
      await refused(confirm(card.id, { moveJob: true }), 409, 'JOB_DATE_FIXED');
      for (const data of [{ status: 'ON_HOLD' }, { status: 'COMPLETE' }, { status: 'ARCHIVED' }, { status: 'OPEN', recordKind: 'work_order' }] as const) {
        await prisma.workOrder.update({ where: { id }, data });
        await refused(confirm(card.id, { moveJob: true }), 409);
      }
      expect([await job(id), (await cards(id))[0]]).toEqual([[day, null, null, null], card]);
      // The technician alone can still go to another day of a started job, as before.
      await prisma.workOrder.update({ where: { id }, data: { status: 'IN_PROGRESS', recordKind: null } });
      await ok(confirm(card.id, { moveJob: false }));
      expect([(await job(id))[0], (await days(id))[who.one]]).toEqual([day, later]);
    });

    it('keeps the hours across the clock changes of March and November', async () => {
      const year = Number(yardTodayYmd().slice(0, 4)) + 1;
      const sunday = (month: number, nth: number) => {
        const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
        return new Date(Date.UTC(year, month - 1, 1 + ((7 - first) % 7) + (nth - 1) * 7)).toISOString().slice(0, 10);
      };
      for (const change of [sunday(3, 2), sunday(11, 1)]) {
        const [eve, after] = [plus(change, -1), plus(change, 1)];
        const id = await make({ serviceDate: eve, scheduledStart: `${eve}T06:00`, scheduledEnd: `${eve}T14:00`, technicianIds: [who.one] });
        await ok(confirm((await cardOf(id, who.one)).id, { moveJob: true, scheduledDate: after }));
        expect(await job(id)).toEqual([after, null, `${after}T06:00`, `${after}T14:00`]);
        expect((await cards(id)).map((row) => [row.scheduledDate.toISOString(), row.startTime, row.endTime])).toEqual([[`${after}T00:00:00.000Z`, '06:00', '14:00']]);
      }
    });
  });
});
