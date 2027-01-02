import { randomUUID } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Prisma } from '@prisma/client';
import request from 'supertest';
import { jobFormsDone } from '../src/crm/work-orders/job-flow.service';
import { yardTodayYmd } from '../src/common/utils/yard-time.util';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { signInAs } from './test-users';

/* eslint-disable @typescript-eslint/no-require-imports */
const contactsStep = require('../scripts/link-job-contacts.cjs') as { run: (db: unknown) => Promise<Record<string, number>> };
const poStep = require('../scripts/fill-job-po.cjs') as { run: (db: unknown) => Promise<Record<string, number>> };
const { hashTable } = require('../scripts/history-fingerprint.cjs') as { hashTable: (db: unknown, table: string) => Promise<{ rows: number; checksum: string }> };
/* eslint-enable @typescript-eslint/no-require-imports */

type Answer = { status: number; body: { error?: { code?: string; message?: string }; data?: Record<string, unknown> } };
type Packet = {
  contactId: string | null;
  scope: string | null;
  requiredForms: string[];
  missingForms: string[];
  canApprove: boolean;
  notes: string | null;
  po: Record<string, unknown>;
  openItems: Array<{ key: string }>;
  jobInfo: { contact: string };
};
class Rollback extends Error {}

/** Job details and the customer PO as real fields (P4-S3, P4-S4). Every name, number and person is invented. */
describeWithDatabase('job details and the customer PO', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let supervisor: string;
  let phone: string;
  let tech: { id: string };
  const tag = `QA-DETAILS-${randomUUID()}`.toUpperCase();
  const today = yardTodayYmd();
  let customerId: string;
  let otherCustomerId: string;
  let siteId: string;
  let otherSiteId: string;
  let contactId: string;
  let otherContactId: string;
  let formId: string;
  let otherFormId: string;
  const jobIds: string[] = [];

  const call = async (token: string, method: 'get' | 'post' | 'patch', path: string, body?: object): Promise<Answer> => {
    const sent = request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${token}`);
    const answer = await (body ? sent.send(body) : sent);
    return { status: answer.status, body: answer.body as Answer['body'] };
  };
  const office = (method: 'get' | 'post' | 'patch', path: string, body?: object) => call(supervisor, method, path, body);
  const ok = (answer: Answer) => {
    if (answer.status >= 300) throw new Error(`Refused with ${answer.status} ${answer.body.error?.code ?? ''}: ${String(answer.body.error?.message)}`);
    return answer;
  };
  const refused = (answer: Answer, status: number, code: string) => expect({ status: answer.status, code: answer.body.error?.code }).toEqual({ status, code });
  const packet = async (id: string) => ok(await office('get', `/crm/work-orders/${id}/packet`)).body.data as unknown as Packet;
  const poStatus = async (id: string) => ok(await office('get', `/crm/work-orders/${id}/po-status`)).body.data!;
  const make = async (body: object) => {
    const id = (ok(await office('post', '/crm/work-orders', { customerId, status: 'OPEN', ...body })).body.data as { id: string }).id;
    jobIds.push(id);
    return id;
  };
  const form = (code: string) =>
    prisma.safetyForm.create({
      data: { code, title: code, status: 'ACTIVE', definition: [{ id: 'main', title: 'QA section', fields: [{ id: 'note', type: 'TEXT', label: 'QA note', required: true }] }] },
    });

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    supervisor = await signInAs(app, 'SUPERVISOR');
    phone = await signInAs(app, 'TECHNICIAN');
    tech = await prisma.employee.findUniqueOrThrow({ where: { code: 'QA-TECH-ONE' }, select: { id: true } });
    customerId = (await prisma.customer.create({ data: { code: tag, name: tag } })).id;
    otherCustomerId = (await prisma.customer.create({ data: { code: `${tag}-B`, name: `${tag} B`, requiresPo: true } })).id;
    siteId = (await prisma.location.create({ data: { code: tag, name: `${tag} PAD`, customerId } })).id;
    otherSiteId = (await prisma.location.create({ data: { code: `${tag}-B`, name: `${tag} YARD`, customerId: otherCustomerId } })).id;
    contactId = (await prisma.contact.create({ data: { code: tag, fullName: 'QA Morgan Vale', primaryCustomerId: customerId } })).id;
    otherContactId = (await prisma.contact.create({ data: { code: `${tag}-B`, fullName: 'QA Robin Ash', primaryCustomerId: otherCustomerId } })).id;
    formId = (await form(tag)).id;
    // A name that shares nothing with the first: a filed form counts for a required one when one name contains the other.
    otherFormId = (await form(`QA-OTHER-${randomUUID()}`.toUpperCase())).id;
  });

  // Each test puts the same people on a new job today; another job that day would stop it (dispatch-checks.spec).
  beforeEach(() => prisma.dispatchAssignment.deleteMany({ where: { workOrder: { customerId } } }));

  // Only what this file made. A customer takes its jobs, sites and their rows with it.
  afterAll(async () => {
    if (prisma && customerId) {
      await prisma.recordEvent.deleteMany({ where: { recordType: 'WORK_ORDER', recordId: { in: jobIds } } });
      await prisma.safetyForm.deleteMany({ where: { id: { in: [formId, otherFormId].filter(Boolean) } } });
      await prisma.contact.deleteMany({ where: { id: { in: [contactId, otherContactId].filter(Boolean) } } });
      await prisma.customer.deleteMany({ where: { id: { in: [customerId, otherCustomerId].filter(Boolean) } } });
    }
    await app?.close();
  });

  it('keeps contact, scope, extra forms and the PO as fields of the job, and writes none of it into Notes', async () => {
    const id = await make({
      locationId: siteId,
      contactId,
      scope: ' QA purge and test the line ',
      requiredForms: [tag.toLowerCase(), ` ${tag} `],
      poRequired: true,
      poNumber: 'QA-PO-100',
      poDate: '2030-03-04',
      serviceDate: today,
      technicianIds: [tech.id],
    });
    const row = await prisma.workOrder.findUniqueOrThrow({ where: { id }, include: { requiredForms: true } });
    expect(row).toMatchObject({ contactId, scope: 'QA purge and test the line', poRequired: true, poNumber: 'QA-PO-100', notes: null });
    expect(row.poDate?.toISOString()).toBe('2030-03-04T00:00:00.000Z');
    expect(row.requiredForms.map((item) => item.formName)).toEqual([tag]);

    const shown = await packet(id);
    expect(shown).toMatchObject({ contactId, scope: 'QA purge and test the line', requiredForms: [tag], notes: null, jobInfo: { contact: 'QA Morgan Vale' } });
    expect(shown.po).toMatchObject({ number: 'QA-PO-100', required: true, notRequired: false, missing: false, date: '2030-03-04' });
    expect(shown.openItems.map((item) => item.key)).not.toContain('po');

    // The phone still reads the scope where it always did (notes), and is told the job's own contact.
    const assignment = await prisma.dispatchAssignment.findFirstOrThrow({ where: { workOrderId: id } });
    expect(ok(await call(phone, 'get', `/mobile/v1/jobs/${assignment.id}`)).body.data).toMatchObject({
      notes: 'QA purge and test the line',
      scope: 'QA purge and test the line',
      contactName: 'QA Morgan Vale',
      formsRequired: 1,
      formsSubmitted: 0,
    });
  });

  it("takes the customer's PO setting for a new job, and the job's own answer over it", async () => {
    const follows = await make({ customerId: otherCustomerId });
    expect((await packet(follows)).po).toMatchObject({ required: true, missing: true, number: null });
    expect((await packet(follows)).openItems.map((item) => item.key)).toContain('po');
    const own = await make({ customerId: otherCustomerId, poRequired: false });
    expect((await packet(own)).po).toMatchObject({ required: false, notRequired: true, missing: false });
    expect((await packet(await make({}))).po).toMatchObject({ required: false, missing: false });
  });

  it('refuses a site or a contact of another customer, when the job is made and when it is changed', async () => {
    refused(await office('post', '/crm/work-orders', { customerId, locationId: otherSiteId }), 400, 'SITE_OF_OTHER_CUSTOMER');
    refused(await office('post', '/crm/work-orders', { customerId, contactId: otherContactId }), 400, 'CONTACT_OF_OTHER_CUSTOMER');
    const id = await make({ locationId: siteId });
    refused(await office('patch', `/crm/work-orders/${id}`, { locationId: otherSiteId }), 400, 'SITE_OF_OTHER_CUSTOMER');
    refused(await office('patch', `/crm/work-orders/${id}`, { contactId: otherContactId }), 400, 'CONTACT_OF_OTHER_CUSTOMER');
    expect(await prisma.workOrder.findUniqueOrThrow({ where: { id }, select: { locationId: true, contactId: true } })).toEqual({ locationId: siteId, contactId: null });
    ok(await office('patch', `/crm/work-orders/${id}`, { contactId, scope: 'QA later scope' }));
    expect(await packet(id)).toMatchObject({ contactId, scope: 'QA later scope' });
    // The contact picker lists only this customer's people.
    const listed = ok(await office('get', `/crm/work-orders/form-options/search?kind=contact&customerId=${customerId}`)).body.data as unknown as Array<{ value: string }>;
    expect(listed.map((option) => option.value)).toEqual([contactId]);
  });

  it("lists a customer's sites by the last job there, with the ones never used last", async () => {
    const [used, never] = await Promise.all(['OLDER', 'NEVER'].map((name) => prisma.location.create({ data: { code: `${tag}-${name}`, name: `${tag} A ${name}`, customerId } })));
    await make({ locationId: used.id, serviceDate: '2030-01-02' });
    await make({ locationId: siteId, serviceDate: '2030-01-03' });
    const sites = async (more = '') =>
      (ok(await office('get', `/crm/work-orders/form-options/search?kind=location&customerId=${customerId}${more}`)).body.data as unknown as Array<{ value: string; lastJob: string | null }>).map((site) => [site.value, site.lastJob]);
    expect(await sites()).toEqual([[siteId, '2030-01-03'], [used.id, '2030-01-02'], [never.id, null]]);
    expect(await sites('&q=never')).toEqual([[never.id, null]]);
  });

  it('does not complete a job before a form required for that one job is filed', async () => {
    const id = await make({ serviceDate: today, technicianIds: [tech.id], requiredForms: [tag] });
    const job = await prisma.workOrder.findUniqueOrThrow({ where: { id }, select: { id: true, code: true, customerId: true, formsCompletedAt: true } });
    expect(await packet(id)).toMatchObject({ missingForms: [tag], canApprove: false });

    // Another form is on file: the job has "a form", and still not the one it needs.
    ok(await call(phone, 'post', `/mobile/v1/forms/${otherFormId}/submissions`, { workOrderId: id, values: { note: 'QA' } }));
    expect(await jobFormsDone(prisma, job)).toBe(false);
    expect(await packet(id)).toMatchObject({ missingForms: [tag], canApprove: false });
    const approve = await office('patch', `/crm/work-orders/${id}`, { status: 'COMPLETE' });
    refused(approve, 409, 'FORMS_NOT_FILED');
    expect(approve.body.error?.message).toContain(`still needs ${tag}`);

    ok(await call(phone, 'post', `/mobile/v1/forms/${formId}/submissions`, { workOrderId: id, values: { note: 'QA' } }));
    expect(await jobFormsDone(prisma, job)).toBe(true);
    expect(await packet(id)).toMatchObject({ missingForms: [], canApprove: true });
    expect(ok(await office('patch', `/crm/work-orders/${id}`, { status: 'COMPLETE' })).body.data).toMatchObject({ status: 'COMPLETE' });
  });

  it('answers the PO addresses as before, from the fields, and leaves Notes alone', async () => {
    const id = await make({ poRequired: true, contactId });
    const code = (await prisma.workOrder.findUniqueOrThrow({ where: { id }, select: { code: true } })).code;

    // Every field the answer has always had, with the values a job that needs a PO starts with.
    expect(await poStatus(id)).toMatchObject({
      id,
      code,
      customerName: tag,
      required: true,
      missing: true,
      status: 'MISSING',
      statusLabel: 'PO: REQUIRED — MISSING',
      summaryLine: `${code} · ${tag} · PO: REQUIRED — MISSING`,
      poNumber: null,
      amount: null,
      amountLabel: '—',
      compose: { to: '', cc: '', subject: `PO needed: ${code}`, message: expect.stringContaining('Hi QA Morgan Vale,') as unknown, neededBy: '' },
      requestedLabel: null,
      reminderLabel: null,
    });

    refused(await office('post', `/crm/work-orders/${id}/request-po`, { to: 'not an address', subject: 'QA' }), 400, 'RECIPIENT_REQUIRED');
    const asked = ok(await office('post', `/crm/work-orders/${id}/request-po`, { to: 'qa-po@qa.invalid', subject: 'QA PO', neededBy: 'QA FRIDAY' })).body.data!;
    expect(asked).toEqual({
      ok: true,
      id,
      code,
      to: 'qa-po@qa.invalid',
      cc: null,
      subject: 'QA PO',
      neededBy: 'QA FRIDAY',
      requestedLabel: expect.stringMatching(/^[A-Z]{3} \d{1,2}, \d{4}$/) as unknown,
      reminderLabel: null,
      banner: expect.stringMatching(new RegExp(`^${code} · PO REQUESTED [A-Z]{3} \\d`)) as unknown,
      emailed: false,
      message: 'No email service is set up for this app, so nothing was sent.',
    });
    expect(await poStatus(id)).toMatchObject({ status: 'REQUESTED', statusLabel: 'PO: REQUIRED — REQUESTED', missing: true, requestedLabel: asked.requestedLabel });

    expect(ok(await office('post', `/crm/work-orders/${id}/mark-po-received`)).body.data).toMatchObject({ status: 'RECEIVED', statusLabel: 'PO: RECEIVED', missing: false, poNumber: null });
    expect((await packet(id)).po).toMatchObject({ required: true, missing: false, received: true, number: null });

    refused(await office('post', `/crm/work-orders/${id}/attach-po`, {}), 400, 'PO_NUMBER_REQUIRED');
    const attached = ok(await office('post', `/crm/work-orders/${id}/attach-po`, { poNumber: ' QA-PO-200 ', fileName: 'qa-po.pdf', fileUrl: '/uploads/qa/qa-po.pdf', poDate: '2030-05-06' })).body.data;
    expect(attached).toMatchObject({ id, code, status: 'ATTACHED', statusLabel: 'PO: QA-PO-200', poNumber: 'QA-PO-200', required: true, missing: false, attached: true, fileName: 'qa-po.pdf', message: 'PO QA-PO-200 attached' });
    expect((await packet(id)).po).toMatchObject({ number: 'QA-PO-200', date: '2030-05-06', fileName: 'qa-po.pdf', fileUrl: '/uploads/qa/qa-po.pdf' });

    // The steps are in the job's history, not in its Notes.
    expect((await prisma.workOrder.findUniqueOrThrow({ where: { id }, select: { notes: true } })).notes).toBeNull();
    const history = await prisma.recordEvent.findMany({ where: { recordType: 'WORK_ORDER', recordId: id }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    expect(history.map((event) => event.action)).toEqual(['CREATED', 'PO_REQUESTED', 'PO_RECEIVED', 'PO_ATTACHED']);

    // Office only, as before; and a complete job can still get its PO, a cancelled one cannot.
    expect((await call(phone, 'post', `/crm/work-orders/${id}/attach-po`, { poNumber: 'QA' })).status).toBe(403);
    await prisma.workOrder.update({ where: { id }, data: { status: 'COMPLETE' } });
    ok(await office('post', `/crm/work-orders/${id}/attach-po`, { poNumber: 'QA-PO-201' }));
    await prisma.workOrder.update({ where: { id }, data: { status: 'ARCHIVED' } });
    refused(await office('post', `/crm/work-orders/${id}/attach-po`, { poNumber: 'QA-PO-202' }), 409, 'WORK_ORDER_READ_ONLY');
  });

  it('refuses every office change to a client job, and shows its "yes, no number" as information', async () => {
    // As the data step leaves a client job whose form said yes and gave no number.
    const job = await prisma.workOrder.create({ data: { code: `${tag}-C`, customerId, status: 'COMPLETE', recordKind: 'work_order', submissionNumber: `${tag}-C`, poRequired: true } });
    jobIds.push(job.id);
    const before = await prisma.workOrder.findUniqueOrThrow({ where: { id: job.id } });
    for (const [method, path, body] of [
      ['patch', '', { scope: 'QA' }],
      ['patch', '', { contactId }],
      ['patch', '', { poNumber: 'QA-PO-300' }],
      ['post', '/attach-po', { poNumber: 'QA-PO-300' }],
      ['post', '/mark-po-received', {}],
      ['post', '/request-po', { to: 'qa-po@qa.invalid', subject: 'QA' }],
    ] as const) {
      refused(await office(method, `/crm/work-orders/${job.id}${path}`, body), 409, 'CLIENT_RECORD');
    }
    expect(await prisma.workOrder.findUniqueOrThrow({ where: { id: job.id } })).toEqual(before);

    const shown = await packet(job.id);
    expect(shown.po).toMatchObject({ required: true, missing: false, received: false, number: null });
    expect(shown.openItems).toEqual([]);
    expect(await poStatus(job.id)).toMatchObject({ required: true, missing: false, status: 'NOT_SET', statusLabel: 'PO: REQUIRED — NO NUMBER ON RECORD' });
  });

  it('fills client jobs by the data steps without changing what the client gave, and the same when run twice', async () => {
    await expect(
      prisma.$transaction(
        async (tx: Prisma.TransactionClient) => {
          // Invented client rows: three jobs, their raw work order rows and work order forms, and three contacts.
          const names = ['QA Jordan Reyes', 'QA Casey Lund', 'QA Nobody Known', null];
          const answers = [
            { 'IS THERE A PO, AFE OR COST CODE REQUIRED?': 'YES', 'PO / AFE / COST CODE': ' QA-AFE-9 ' },
            { 'IS THERE A PO, AFE OR COST CODE REQUIRED?': 'Yes', 'PO / AFE / COST CODE': '.' },
            { 'IS THERE A PO, AFE OR COST CODE REQUIRED?': 'NO', 'PO / AFE / COST CODE': null },
            null,
          ];
          const ids: string[] = [];
          for (const [index, name] of names.entries()) {
            const sn = `${tag}-H${index}`;
            ids.push((await tx.workOrder.create({ data: { code: sn, customerId, status: 'COMPLETE', recordKind: 'work_order', submissionNumber: sn, notes: 'QA client note' } })).id);
            await tx.handoffRecord.create({ data: { dataset: 'work_order', recordKey: sn, payload: { submission_number: sn, contact_name: name } } });
            if (answers[index]) await tx.handoffRecord.create({ data: { dataset: 'supp_work_order_extras', recordKey: sn, payload: { submission_number: sn, fields: answers[index] } } });
          }
          const jordan = await tx.contact.create({ data: { code: `${tag}-1`, fullName: 'qa  jordan REYES', primaryCustomerId: customerId } });
          // The same name twice at this customer: no link. The same name at another customer does not count.
          await tx.contact.create({ data: { code: `${tag}-2`, fullName: 'QA Casey Lund', primaryCustomerId: customerId } });
          await tx.contact.create({ data: { code: `${tag}-3`, fullName: 'QA CASEY LUND', primaryCustomerId: customerId } });
          await tx.contact.create({ data: { code: `${tag}-4`, fullName: 'QA Nobody Known', primaryCustomerId: otherCustomerId } });

          const filled = ['contactId', 'poRequired', 'poNumber'] as const;
          const state = async () => {
            const rows = await tx.workOrder.findMany({ where: { id: { in: ids } }, orderBy: { code: 'asc' } });
            const raw = await tx.handoffRecord.findMany({ where: { recordKey: { startsWith: `${tag}-H` } }, orderBy: [{ dataset: 'asc' }, { recordKey: 'asc' }] });
            return {
              links: rows.map((row) => filled.map((column) => row[column])),
              // Every other column of the jobs, updatedAt included, and the client's raw rows.
              rest: rows.map((row) => Object.fromEntries(Object.entries(row).filter(([column]) => !(filled as readonly string[]).includes(column)))),
              raw,
              // The client columns of every client job in this database (history-fingerprint).
              history: await hashTable(tx, 'WorkOrder'),
            };
          };

          const before = await state();
          expect(before.links).toEqual(Array(4).fill([null, null, null]));
          const first = { contacts: await contactsStep.run(tx), po: await poStep.run(tx) };
          const once = await state();
          expect(once.links).toEqual([
            [jordan.id, true, 'QA-AFE-9'],
            [null, true, null],
            [null, false, null],
            [null, null, null],
          ]);
          expect({ rest: once.rest, raw: once.raw, history: once.history }).toEqual({ rest: before.rest, raw: before.raw, history: before.history });
          expect(first.contacts.linkedNow).toBeGreaterThanOrEqual(1);
          expect(first.po.filledNow).toBeGreaterThanOrEqual(3);

          const second = { contacts: await contactsStep.run(tx), po: await poStep.run(tx) };
          expect(await state()).toEqual(once);
          expect([second.contacts.linkedNow, second.po.filledNow]).toEqual([0, 0]);
          expect({ ...second.contacts, linkedNow: first.contacts.linkedNow }).toEqual(first.contacts);
          expect({ ...second.po, filledNow: first.po.filledNow }).toEqual(first.po);
          throw new Rollback();
        },
        { timeout: 200_000 },
      ),
    ).rejects.toThrow(Rollback);
    // Rolled back: nothing of it is left.
    expect(await prisma.workOrder.count({ where: { code: { startsWith: `${tag}-H` } } })).toBe(0);
  }, 300_000);
});
