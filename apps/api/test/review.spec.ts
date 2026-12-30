import { randomUUID } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { yardTodayYmd } from '../src/common/utils/yard-time.util';
import { requiredFormsOf } from '../src/forms/required-forms';
import { OpsDashboardService } from '../src/operations/dashboard/ops-dashboard.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { signInAs } from './test-users';

type Answer = { status: number; body: { error?: { code?: string; message?: string }; data?: Record<string, unknown> } };
type Item = {
  kind: string; id: string; state: string; code: string | null; what: string | null; round: number | null; urgency: string | null; workStopped: boolean;
  note: string | null; reason: string | null; flags: string[]; decidedBy: string | null; decidedAt: string | null; since: string;
  person: { id: string | null; name: string } | null; job: { id: string; code: string } | null; customer: { id: string | null; name: string } | null;
};
type List = { items: Item[]; total: number; waiting: number; held: number; types: Array<{ value: string; n: number }>; states: Array<{ value: string; n: number }>; closeouts: { flags: number; clockInMiles: number | null } | null };

/** One of each kind from the phone into the Review page, decided there, and out of it again. Every person is invented. */
describeWithDatabase('the review list', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let boss: string;
  let phone: string;
  let one: { id: string; userId: string };
  let customerId: string;
  let formId: string;
  let permitId: string;
  let draftId: string;
  const tag = `QA-QUEUE-${randomUUID()}`;
  const today = yardTodayYmd();
  const started = new Date();
  let made = 0;

  const call = async (token: string, method: 'get' | 'post' | 'put', path: string, body?: object): Promise<Answer> => {
    const sent = request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${token}`);
    const answer = await (body ? sent.send(body) : sent);
    return { status: answer.status, body: answer.body as Answer['body'] };
  };
  const ok = <T = Record<string, unknown>>(answer: Answer) => {
    if (answer.status >= 300) throw new Error(`Refused with ${answer.status} ${answer.body.error?.code ?? ''}: ${String(answer.body.error?.message)}`);
    return answer.body.data as T;
  };
  const refused = (answer: Answer, status: number, code: string) => expect({ status: answer.status, code: answer.body.error?.code }).toEqual({ status, code });
  /** `q` is this file's own tag, so rows of others do not matter. */
  const review = async (query = '', token = boss) => ok<List>(await call(token, 'get', `/operations/review?q=${tag}&pageSize=200${query}`));
  const waiting = async (token = boss) => ok<{ count: number }>(await call(token, 'get', '/operations/review/waiting')).count;
  const row = async (id: string, state: string) => (await review(`&state=${state}`)).items.find((item) => item.id === id);
  const n = (rows: Array<{ value: string; n: number }>) => Object.fromEntries(rows.map((entry) => [entry.value, entry.n]));

  /** A job that the technician accepted, today. */
  const makeJob = async (data: object = {}) => {
    const job = await prisma.workOrder.create({ data: { code: `${tag}-${(made += 1)}`, customerId, status: 'IN_PROGRESS', serviceDate: new Date(`${today}T00:00:00.000Z`), ...data } });
    const card = await prisma.dispatchAssignment.create({ data: { workOrderId: job.id, employeeId: one.id, status: 'ACCEPTED', scheduledDate: job.serviceDate! } });
    return { id: job.id, code: job.code, card: card.id };
  };
  const file = async (workOrderId: string) => ok(await call(phone, 'post', `/mobile/v1/forms/${formId}/submissions`, { workOrderId, values: { note: 'QA FIRST' } })).submissionId as string;
  const ticket = async (card: string) => ok(await call(phone, 'post', `/mobile/v1/jobs/${card}/sales-ticket`, { lineItems: [{ item: 'QA LABOR', hours: 1, rate: 10 }] })).id as string;
  const closeout = async (card: string) => ok(await call(phone, 'post', `/mobile/v1/jobs/${card}/closeout`, { notes: 'QA GATE WAS LOCKED' })).id as string;
  const ask = async (workOrderId: string, more: object = {}) =>
    ok(await call(phone, 'post', '/mobile/v1/additional-form-requests', { workOrderId, formType: 'QA PERMIT', reason: 'QA HOT WORK', scopeChangeDescription: 'QA A WELD WAS ADDED', urgency: 'LOW', ...more })).id as string;

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    boss = await signInAs(app, 'SUPERVISOR');
    phone = await signInAs(app, 'TECHNICIAN');
    one = (await prisma.employee.findUniqueOrThrow({ where: { code: 'QA-TECH-ONE' }, select: { id: true, userId: true } })) as typeof one;
    customerId = (await prisma.customer.create({ data: { code: tag, name: tag } })).id;
    const definition = [{ id: 'main', title: 'QA section', fields: [{ id: 'note', type: 'TEXT', label: 'QA note', required: true }, { id: 'more', type: 'TEXT', label: 'QA more' }] }];
    const form = async (name: string, status: 'ACTIVE' | 'DRAFT') => (await prisma.safetyForm.create({ data: { code: `${tag}-${name}`, title: `${tag} ${name}`, status, definition } })).id;
    [formId, permitId, draftId] = [await form('JSA', 'ACTIVE'), await form('PERMIT', 'ACTIVE'), await form('DRAFT', 'DRAFT')];
  });

  // Only what this file made. The customer takes its jobs, assignments and closeouts with it.
  afterAll(async () => {
    if (prisma && customerId) {
      const jobs = (await prisma.workOrder.findMany({ where: { customerId }, select: { id: true } })).map((job) => job.id);
      const forms = { formId: { in: [formId, permitId, draftId] } };
      const filed = (await prisma.safetyFormSubmission.findMany({ where: forms, select: { id: true } })).map((form) => form.id);
      await prisma.mobileNotification.deleteMany({ where: { userId: one.userId, createdAt: { gte: started } } });
      await prisma.recordEvent.deleteMany({ where: { recordId: { in: [...jobs, ...filed] } } });
      await prisma.additionalFormRequest.deleteMany({ where: { workOrderId: { in: jobs } } });
      await prisma.safetyFormSubmission.deleteMany({ where: forms });
      await prisma.safetyForm.deleteMany({ where: { id: forms.formId } });
      await prisma.salesTicket.deleteMany({ where: { customerId } });
      await prisma.customer.delete({ where: { id: customerId } });
    }
    await app?.close();
  });

  it('one of each kind comes in from the phone, is decided, and leaves; the menu counts what the list shows', async () => {
    const before = await waiting();
    const job = await makeJob();
    const ids = { form: await file(job.id), ticket: await ticket(job.card), closeout: await closeout(job.card), request: await ask(job.id, { urgency: 'HIGH_WORK_STOPPED' }) };

    const list = await review();
    // Work that stands still is first, then the oldest.
    expect(list.items.map((item) => [item.kind, item.id])).toEqual([['request', ids.request], ['form', ids.form], ['ticket', ids.ticket], ['closeout', ids.closeout]]);
    for (const item of list.items) expect(item).toMatchObject({ state: 'waiting', decidedBy: null, decidedAt: null, job: { id: job.id, code: job.code }, customer: { id: customerId, name: tag }, person: { id: one.id } });
    expect(list.items).toMatchObject([
      { what: 'QA PERMIT', urgency: 'HIGH', workStopped: true, note: 'QA HOT WORK: QA A WELD WAS ADDED', code: expect.stringMatching(/^AFR-/) as unknown },
      { what: `${tag} JSA`, round: 1, code: expect.any(String) as unknown },
      { what: 'QA LABOR', code: expect.any(String) as unknown },
      { round: 1, note: 'QA GATE WAS LOCKED' },
    ]);
    expect([list.total, n(list.types)]).toEqual([4, { form: 1, correction: 0, closeout: 1, ticket: 1, request: 1 }]);
    expect([await waiting(), list.waiting]).toEqual([before + 4, before + 4]);
    // The menu's number is the total of the page it opens, and the Operations dashboard counts the same rows.
    const whole = ok<List>(await call(boss, 'get', '/operations/review'));
    expect(whole.total).toBe(before + 4);
    const dashboard = await app.get(OpsDashboardService)['waiting']();
    for (const [id, kind] of [['FORMS', 'form'], ['CLOSEOUTS', 'closeout'], ['TICKETS', 'ticket'], ['EXTRA_FORMS', 'request']]) expect(dashboard.find((queue) => queue.id === id)?.count).toBe(n(whole.types)[kind]);

    ok(await call(boss, 'post', `/forms/${ids.form}/approve`, { round: 1 }));
    ok(await call(boss, 'post', `/operations/sales-tickets/${ids.ticket}/accept`));
    ok(await call(boss, 'post', `/operations/additional-form-requests/${ids.request}/deny`, { reason: 'QA NO WELDING THERE' }));
    expect(await waiting()).toBe(before + 1);
    ok(await call(boss, 'post', `/hr/closeouts/${ids.closeout}/decision`, { decision: 'ACCEPT', note: 'QA FINE' }));
    expect([await waiting(), (await review()).total]).toEqual([before, 0]);

    // Nothing is gone: who decided, when and why.
    const all = await review('&state=all');
    expect([all.total, n(all.states)]).toEqual([4, { waiting: 0, held: 0, returned: 0, approved: 3, denied: 1, all: 4 }]);
    const of = (id: string) => all.items.find((item) => item.id === id);
    for (const id of Object.values(ids)) expect(of(id)).toMatchObject({ decidedBy: expect.stringMatching(/QA-SUPERVISOR/i) as unknown, decidedAt: expect.any(String) as unknown });
    expect([of(ids.form)?.state, of(ids.ticket)?.state, of(ids.closeout)?.state, of(ids.request)?.state]).toEqual(['approved', 'approved', 'approved', 'denied']);
    expect([of(ids.closeout)?.reason, of(ids.request)?.reason]).toEqual(['QA FINE', 'QA NO WELDING THERE']);
    const { csv } = ok<{ csv: string }>(await call(boss, 'get', `/operations/review/export?state=all&q=${tag}`));
    expect(csv.split('\n')).toHaveLength(5);
    expect(csv).toMatch(/QA NO WELDING THERE/);
  });

  it('returned and held ones are not waiting, and say why; a correction from an older phone comes back as a correction', async () => {
    const before = await waiting();
    const job = await makeJob();
    const [form, slip, close] = [await file(job.id), await ticket(job.card), await closeout(job.card)];
    ok(await call(boss, 'post', `/forms/${form}/return`, { round: 1, reason: 'QA NAME THE HAZARD' }));
    ok(await call(boss, 'post', `/operations/sales-tickets/${slip}/return-for-correction`, { corrections: [{ field: 'HOURS', issue: 'QA TOO MANY', expected: '1' }], note: 'QA TOO MANY HOURS' }));
    ok(await call(boss, 'post', `/hr/closeouts/${close}/decision`, { decision: 'HOLD', note: 'QA ASKING THE CUSTOMER' }));
    expect(await waiting()).toBe(before);
    expect(await row(form, 'returned')).toMatchObject({ kind: 'correction', reason: 'QA NAME THE HAZARD', round: 1, decidedBy: expect.any(String) as unknown });
    expect(await row(slip, 'returned')).toMatchObject({ kind: 'ticket', reason: 'QA TOO MANY HOURS' });
    expect(await row(close, 'held')).toMatchObject({ kind: 'closeout', reason: 'QA ASKING THE CUSTOMER' });

    // FM-6 and FM-7, as the phone uses them today.
    const listed = ok<{ items: Array<{ id: string }> }>(await call(phone, 'get', '/mobile/v1/forms/corrections')).items;
    expect(listed.find((item) => item.id === form)).toMatchObject({ issueFlagged: 'QA NAME THE HAZARD', status: 'OPEN', round: 1, values: { note: 'QA FIRST' } });
    const path = `/mobile/v1/forms/corrections/${form}/resubmit`;
    refused(await call(phone, 'post', path, { values: { note: '' } }), 400, 'VALIDATION_ERROR');
    // Only what changed: the other answer stays.
    ok(await call(phone, 'post', path, { values: { more: 'QA PINCH POINT' }, note: 'QA ADDED IT' }));
    expect(await prisma.safetyFormSubmission.findUniqueOrThrow({ where: { id: form } })).toMatchObject({ values: { note: 'QA FIRST', more: 'QA PINCH POINT' } });
    expect(await row(form, 'waiting')).toMatchObject({ kind: 'correction', round: 2, note: 'QA ADDED IT', reason: 'QA NAME THE HAZARD', decidedBy: null });
    refused(await call(phone, 'post', path, { values: { more: 'QA' } }), 409, 'INVALID_STATE');
    expect(ok<{ filledIn: { note: string } }>(await call(boss, 'get', `/forms/${form}`)).filledIn.note).toBe('QA ADDED IT');
    expect(await waiting()).toBe(before + 1);
    ok(await call(boss, 'post', `/forms/${form}/approve`, { round: 2 }));
    expect(await waiting()).toBe(before);
  });

  it('the office picks a published form for a request, and from then on the job needs exactly that one', async () => {
    const job = await makeJob();
    const id = await ask(job.id);
    const path = `/operations/additional-form-requests/${id}`;
    refused(await call(boss, 'post', `${path}/approve`, {}), 400, 'FORM_REQUIRED');
    refused(await call(boss, 'post', `${path}/approve`, { formId: draftId }), 400, 'FORM_NOT_PUBLISHED');
    ok(await call(boss, 'post', `${path}/more-info`, { message: 'QA WHICH VESSEL' }));
    expect(await row(id, 'returned')).toMatchObject({ kind: 'request', reason: 'QA WHICH VESSEL' });
    ok(await call(phone, 'post', `/mobile/v1/additional-form-requests/${id}/respond`, { message: 'QA THE WEST ONE' }));
    expect(await row(id, 'waiting')).toMatchObject({ reason: null });
    ok(await call(boss, 'post', `${path}/approve`, { formId: permitId }));
    refused(await call(boss, 'post', `${path}/approve`, { formId: permitId }), 409, 'ALREADY_ACTIONED');
    refused(await call(boss, 'post', `${path}/deny`, { reason: 'QA' }), 409, 'ALREADY_ACTIONED');
    expect(await row(id, 'approved')).toMatchObject({ what: `${tag} PERMIT` });
    expect((await requiredFormsOf(prisma, [job.id])).get(job.id)).toMatchObject([{ formId: permitId, filed: false }]);
    expect(ok(await call(phone, 'get', `/mobile/v1/additional-form-requests/${id}`))).toMatchObject({ newFormAvailable: true, form: { formId: permitId, title: `${tag} PERMIT` } });
  });

  it('shows what there is to check on a closeout, on its row and for all of them', async () => {
    const job = await makeJob();
    await ticket(job.card);
    const id = await closeout(job.card);
    // Asked for after the closeout: the phone sends none while a form is missing.
    await prisma.workOrderRequiredForm.create({ data: { workOrderId: job.id, formId: permitId, formName: `${tag} PERMIT` } });
    const list = await review('&type=closeout');
    expect(list.items.find((item) => item.id === id)?.flags).toEqual([`${tag} PERMIT not submitted`]);
    expect(list.closeouts?.flags).toBe(list.items.reduce((sum, item) => sum + item.flags.length, 0));
    expect((await review()).closeouts).toBeNull();
  });

  it("the client's own tickets, forms and closeouts are never in it; what the phone sent for a client's job is", async () => {
    const before = [await waiting(), (await review('&state=all')).total];
    const job = await makeJob({ recordKind: 'work_order', status: 'COMPLETE' });
    const line = { customerId, serviceItem: 'QA', submittedRate: 1, submittedHours: 1, submittedValue: 1, status: 'SUBMITTED' as const };
    await prisma.salesTicket.create({ data: { code: `${tag}-OLD-1`, workOrderId: job.id, ...line } });
    await prisma.salesTicket.create({ data: { code: `${tag}-OLD-2`, netsuiteStatus: 'PRE_PLATFORM', ...line } });
    const { id } = await prisma.closeoutReview.create({ data: { workOrderId: job.id, customerId } });
    const old = await prisma.safetyForm.create({ data: { code: `SF-HANDOFF-${tag}`, title: tag, status: 'ARCHIVED', definition: [] } });
    try {
      await prisma.safetyFormSubmission.create({ data: { code: `${tag}-OLD-3`, formId: old.id, status: 'SUBMITTED', values: {} } });
      expect([await waiting(), (await review('&state=all')).total]).toEqual(before);
      await prisma.closeoutReview.update({ where: { id }, data: { submittedById: one.id } });
      expect(await waiting()).toBe(before[0] + 1);
    } finally {
      await prisma.safetyForm.delete({ where: { id: old.id } });
    }
  });

  it('only an admin or a supervisor decides, always with a reason for a return, a hold or a denial', async () => {
    const job = await makeJob();
    const [form, slip, close, asked] = [await file(job.id), await ticket(job.card), await closeout(job.card), await ask(job.id)];
    const steps: Array<[string, object]> = [
      [`/forms/${form}/return`, { reason: 'QA' }],
      [`/forms/${form}/approve`, {}],
      [`/operations/sales-tickets/${slip}/accept`, {}],
      [`/hr/closeouts/${close}/decision`, { decision: 'ACCEPT' }],
      [`/operations/additional-form-requests/${asked}/approve`, { formId: permitId }],
      [`/operations/additional-form-requests/${asked}/deny`, { reason: 'QA' }],
    ];
    const operator = await signInAs(app, 'OPERATOR');
    for (const token of [operator, phone]) for (const [path, body] of steps) expect((await call(token, 'post', path, body)).status).toBe(403);
    // Others of the office may read it; the phone's people may not.
    expect(await waiting(operator)).toBe(await waiting());
    expect((await call(phone, 'get', '/operations/review')).status).toBe(403);
    refused(await call(boss, 'post', `/forms/${form}/return`, { reason: ' ' }), 400, 'REASON_REQUIRED');
    for (const decision of ['RETURN', 'HOLD']) refused(await call(boss, 'post', `/hr/closeouts/${close}/decision`, { decision, note: ' ' }), 400, 'REASON_REQUIRED');
    refused(await call(boss, 'post', `/operations/additional-form-requests/${asked}/deny`, {}), 400, 'REASON_REQUIRED');
    expect((await review('&type=form')).items.map((item) => item.id)).toContain(form);
  });
});
