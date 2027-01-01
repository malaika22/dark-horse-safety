import { randomUUID } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { fillFormFilings } from '../src/safety/records/form-filings';
import { addDays, today } from '../src/safety/records/safety-input';
import { restoreSaved } from '../src/safety/records/safety-store';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { signInAs, type QaName } from './test-users';

type Row = { kind: string; number: string; type: string; status: string; href: string; workOrder: { id: string | null; code: string } | null; customer: { id: string | null; name: string } | null };
type List = { items: Row[]; total: number; summary: { all: number; waiting: number } };

/** Safety & Compliance -> Safety Forms: what the phone sends is on the list, whatever kind of form it is. */
describeWithDatabase('the Safety Forms list', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const tag = `QA-FILED-${randomUUID()}`.toUpperCase();
  let customerId: string;
  let jobId: string;
  const filed: Record<string, string> = {};

  const get = async <T>(path: string, role: QaName = 'OPERATOR') => {
    const answer = await request(app.getHttpServer()).get(path).set('Authorization', `Bearer ${await signInAs(app, role)}`);
    expect({ path, status: answer.status }).toEqual({ path, status: 200 });
    return (answer.body as { data: T }).data;
  };

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    const customer = await prisma.customer.create({ data: { code: `${tag}-C`, name: `${tag} CUSTOMER` } });
    customerId = customer.id;
    jobId = (await prisma.workOrder.create({ data: { code: `${tag}-W`, title: tag, customerId } })).id;
    for (const [name, title] of [['jsa', 'Job Safety Analysis'], ['permit', 'Hot Work Permit'], ['other', 'Site visit']]) {
      const form = await prisma.safetyForm.create({ data: { code: `${tag}-${name}`, title, status: 'ACTIVE', definition: [] } });
      for (const status of ['SUBMITTED', 'DRAFT'] as const) {
        const { id } = await prisma.safetyFormSubmission.create({
          data: { code: `${tag}-${name}-${status}`, formId: form.id, status, submittedAt: new Date(), values: {}, workOrderId: jobId, workOrderCode: `${tag}-W`, customerName: customer.name },
        });
        if (status === 'SUBMITTED') filed[name] = id;
      }
    }
  });
  afterAll(async () => {
    await prisma.safetyFormSubmission.deleteMany({ where: { code: { startsWith: tag } } });
    await prisma.safetyForm.deleteMany({ where: { code: { startsWith: tag } } });
    await prisma.workOrder.deleteMany({ where: { id: jobId } });
    await prisma.customer.deleteMany({ where: { id: customerId } });
    await app.close();
  });

  it('shows every kind of form from the phone, not the drafts, with its links', async () => {
    const list = await get<List>(`/safety/filed-forms?q=${tag}`);
    expect(Object.fromEntries(list.items.map((row) => [row.kind, [row.type, row.status, row.href]]))).toEqual({
      jsa: ['JOB SAFETY ANALYSIS', 'PENDING', `/forms/${filed.jsa}`],
      permit: ['HOT WORK PERMIT', 'PENDING', `/forms/${filed.permit}`],
      other: ['SITE VISIT', 'PENDING', `/forms/${filed.other}`],
    });
    expect(list.total).toBe(3);
    for (const row of list.items) expect(row).toMatchObject({ workOrder: { id: jobId, code: `${tag}-W` }, customer: { id: customerId } });
    for (const row of list.items) await get(row.href);
    expect((await get<List>(`/safety/filed-forms?q=${tag}&kind=other`)).items.map((row) => row.href)).toEqual([`/forms/${filed.other}`]);
  });

  it('exports what the filters leave', async () => {
    const { csv } = await get<{ csv: string }>(`/safety/filed-forms/export?q=${tag}&kind=jsa,other`);
    expect(csv.trim().split('\n')).toHaveLength(3);
    expect(csv).toContain('Other form');
    expect(csv).not.toContain('HOT WORK');
  });

  it('refuses an unknown filter, and people who are not signed in', async () => {
    const answer = await request(app.getHttpServer()).get('/safety/filed-forms?kind=paper').set('Authorization', `Bearer ${await signInAs(app, 'OPERATOR')}`);
    expect(answer.status).toBe(400);
    expect((await request(app.getHttpServer()).get('/safety/filed-forms')).status).toBe(401);
  });
});

type Choices = Record<'kind' | 'status' | 'due' | 'problem' | 'customer' | 'person', Array<{ value: string; n: number }>>;

/** The client's forms come from the lines the API made of their records; every name is invented. */
describeWithDatabase("the client's forms on the Safety Forms list", () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const tag = `QA-LINES-${randomUUID().slice(0, 8)}`.toUpperCase();
  const number = (n: string) => `${tag}-${n}`;
  const saved = { status: 'APPROVED', reviewer: 'Q. BOSS' };

  const ask = async (method: 'get' | 'post', path: string, body?: object) =>
    request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${await signInAs(app, 'SUPERVISOR')}`).send(body);
  const get = async <T>(path: string) => {
    const { status, body } = await ask('get', path);
    expect({ path, status }).toEqual({ path, status: 200 });
    return (body as { data: T }).data;
  };
  const list = (query = '', q = tag) => get<List & { items: Array<{ date: string; person: unknown }>; choices: Choices }>(`/safety/filed-forms?pageSize=100&q=${encodeURIComponent(q)}${query}`);
  const numbers = async (query = '', q = tag) => (await list(query, q)).items.map((row) => row.number.replace(`${tag}-`, ''));
  const counts = async (query: string, name: keyof Choices) => Object.fromEntries((await list(query)).choices[name].map(({ value, n }) => [value, n]));
  /** As the next start of the API after a data step. */
  const refill = async () => {
    await prisma.handoffLoad.deleteMany({ where: { id: 'form-filings' } });
    return fillFormFilings(prisma);
  };
  const record = (dataset: string, recordKey: string, payload: object) => prisma.handoffRecord.create({ data: { dataset, recordKey, payload } });

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    const jsa = { technician: 'Pat Lee', date: '2024-01-02' };
    await record('work_order', number('W'), {
      wo_number: number('W'), customer_name: 'QA ACME', location_name: 'RIG 4', job_type: 'CHANGE A VALVE', approved_by: 'Quinn Boss',
      jsa_forms: [{ ...jsa, submission_number: number('1'), status: 'NOT COMPLETED' }, { ...jsa, submission_number: number('8'), status: 'COMPLETED' }],
      ptw_forms: [{ submission_number: number('2'), source_form: 'HOT_WORK_PERMIT', technician: 'Pat Lee', date: '2024-01-05', company_name: 'QA BETA', purpose_of_entry: 'CALL 432-555-0101 BEFORE ENTRY', personnel: [] }],
    });
    await record('supp_jsa_details', number('D'), { submission_number: number('1'), source_row: 1, fields: { EMS: '911', 'JOB STEP': 'Lift', HAZARD: 'Pinch', 'CHECK ALL THAT APPLY:': 'NOISE\nNONE' } });
    await record('air_report', number('3'), { report_id: number('3'), monitoring_type: 'air_quality_testing', company: 'QA ACME', technician: 'PAT LEE', date: '2024-01-03', wo_number: number('W') });
    const site = (n: string, more: object) => record('equipment_inspection', number(n), { inspection_id: number(n), inspection_category: 'fire_extinguisher_inspection', customer: 'QA ACME', technician: 'PAT LEE', date: '2024-01-03', ...more });
    await site('5', { wo_number: number('W'), items: [{ condition: 'FAIL', expiration_date: addDays(today(), -1) }] });
    await site('6', { items: [{ condition: 'GOOD', annual_due_date: addDays(today(), 30) }] });
    for (const row of [1, 2])
      await record('supp_document_submittals', number(`S${row}`), { submission_number: number('7'), form_name: 'PAPER DOCUMENTATION', submission_date: '2024-01-03', source_row: row, employee_name: 'PAT LEE', wo_raw: '9', wo_match_status: 'wo_not_in_seed', fields: { 'DOCUMENTATION TYPE': 'JSA' } });
    await refill();
    const { id: _, ...whole } = await get<Record<string, unknown>>(`/safety/permits/${number('8')}`);
    await prisma.safetyRecord.create({ data: { kind: 'permit', recordKey: number('8'), payload: { ...whole, id: number('8'), ...saved } as object } });
    await restoreSaved(prisma);
  });
  afterAll(async () => {
    await prisma.safetyRecord.deleteMany({ where: { recordKey: { startsWith: tag } } });
    await prisma.handoffRecord.deleteMany({ where: { recordKey: { startsWith: tag } } });
    await refill();
    await app.close();
  });

  it('holds every form once, newest first, equal days by number, both ways', async () => {
    const all = ['2', '6', '5', '3', 'PDS 7-2', 'PDS 7', '8', '1'];
    expect(await numbers()).toEqual(all);
    expect(await numbers('&direction=asc')).toEqual([...all].reverse());
    expect(await numbers('&sort=customer&direction=asc')).toEqual(['PDS 7', 'PDS 7-2', '1', '3', '5', '6', '8', '2']);
  });

  it('filters by kind, form, person, customer, job and day', async () => {
    expect(await numbers('&kind=jsa,permit')).toEqual(['2', '8', '1']);
    // An old link still has the stored name.
    expect(await numbers('&type=air_quality_testing')).toEqual(['3']);
    expect(await numbers('&person=Pat%20Lee')).toHaveLength(8);
    expect(await numbers('&customer=%E2%80%94')).toEqual(['PDS 7-2', 'PDS 7']);
    expect(await numbers('&wo=%E2%80%94')).toEqual(['6']);
    expect(await numbers('&reviewer=Q.%20BOSS')).toEqual(['8', '1']);
    expect(await numbers('&from=2024-01-05&to=2024-01-05')).toEqual(['2']);
  });

  it('finds the problems and the dates on the forms, and puts those without one last', async () => {
    expect(await numbers('&problem=not-completed')).toEqual(['1']);
    expect(await numbers('&problem=action')).toEqual(['5']);
    expect(await numbers('&problem=mismatch')).toEqual(['6', 'PDS 7-2', 'PDS 7']);
    // Expired, or due on the 30th day at the latest.
    expect(await numbers('&problem=expiring')).toEqual(['6', '5']);
    expect(await counts('', 'due')).toEqual({ expired: 1, '30': 1, '60': 1, '90': 1 });
    expect((await numbers('&sort=expiry&direction=asc')).slice(0, 2)).toEqual(['5', '6']);
    expect((await numbers('&sort=expiry&direction=desc')).slice(0, 2)).toEqual(['6', '5']);
  });

  it('searches what the row shows, a phone number in it, and what it was called before', async () => {
    expect(await numbers('&kind=air,permit', `${tag}-2`)).toEqual(['2']);
    expect((await numbers('', '432-555-0101')).includes('2')).toBe(true);
    expect((await list('&wo=' + number('W'), 'p. lee')).items).toHaveLength(3);
    expect((await list('&wo=' + number('W'), ' RIG 4 ')).items.length).toBe(3);
  });

  it('counts a choice with the other filters, not with its own', async () => {
    expect(await counts('&kind=site', 'kind')).toEqual({ jsa: 2, permit: 1, air: 1, site: 2, submittal: 2 });
    expect(await counts('&kind=site', 'status')).toEqual({ 'ACTION NEEDED': 1, SUBMITTED: 1 });
    expect(await counts('&kind=site&status=SUBMITTED', 'kind')).toEqual({ permit: 1, air: 1, site: 1, submittal: 2 });
  });

  it("opens a client's form with its answers, refuses changes to it, and keeps what was saved here before", async () => {
    const permit = await get<{ fields: object[]; hazards: number; readOnly: string }>(`/safety/permits/${number('1')}`);
    expect(permit).toMatchObject({ status: 'NOT COMPLETED', hazards: 2, canReview: false });
    expect(permit.fields).toContainEqual({ label: 'EMS', value: '911' });
    expect(await get(`/safety/permits/${number('8')}`)).toMatchObject({ ...saved, source: 'handoff' });
    expect((await list('&status=APPROVED')).items.map((row) => row.number)).toEqual([number('8')]);
    expect(await get(`/safety/compliance-documents/${encodeURIComponent(`PDS ${number('7')}-2`)}`)).toMatchObject({ id: `PDS ${number('7')}-2`, kind: 'submittal', mismatch: true });
    for (const [path, body] of [
      [`/safety/permits/${number('1')}/approve`, {}],
      [`/safety/permits/${number('1')}/return`, { reason: 'QA' }],
      [`/safety/permits/${number('2')}/extend`, { reason: 'QA', expiry: '2099-01-01T10:00' }],
      [`/safety/compliance-documents/${number('3')}/resolve`, { reason: 'QA' }],
      [`/safety/compliance-documents/${number('3')}/request`, {}],
    ] as const)
      expect({ path, status: (await ask('post', path, body)).status }).toEqual({ path, status: 409 });
    for (const path of [`/safety/permits/${tag}`, `/safety/compliance-documents/${tag}`]) expect((await ask('get', path)).status).toBe(404);
  });

  it('saves a review started in the office, its approval included, and lists it', async () => {
    const started = (await ask('post', '/safety/permits', { type: 'PTW' })).body as { data: { id: string } };
    const { id } = started.data;
    try {
      expect((await ask('post', `/safety/permits/${id}/approve`)).status).toBe(201);
      expect(await prisma.safetyRecord.findFirst({ where: { kind: 'permit', recordKey: id } })).toMatchObject({ payload: { status: 'APPROVED', source: 'app' } });
      expect((await list('&kind=permit', id)).items).toMatchObject([{ number: id, status: 'APPROVED', href: `/safety/permits/${id}` }]);
      // Nothing of the client's or the phone's is saved with it.
      expect(await prisma.safetyRecord.count({ where: { recordKey: { in: [number('1'), number('2')] } } })).toBe(0);
    } finally {
      await prisma.safetyRecord.deleteMany({ where: { recordKey: id } });
    }
  });

  it('is filled once, and again after a data step with the same lines', async () => {
    const before = await prisma.formFiling.findMany({ where: { number: { contains: tag } }, orderBy: { id: 'asc' }, omit: { id: true } });
    expect(before).toHaveLength(8);
    expect(await fillFormFilings(prisma)).toBeNull();
    expect(await refill()).toBeGreaterThanOrEqual(8);
    expect(await prisma.formFiling.findMany({ where: { number: { contains: tag } }, orderBy: { id: 'asc' }, omit: { id: true } })).toEqual(before);
  });

  it('gives a form from each ready template a kind, and the dashboard the same figures as the list', async () => {
    const form = await prisma.safetyForm.create({ data: { code: `SF-READY-RENTAL-V1-${Date.now().toString(36).toUpperCase()}`, title: `${tag} ANY NAME`, status: 'ACTIVE', definition: [] } });
    try {
      const { id } = await prisma.safetyFormSubmission.create({ data: { code: number('R'), formId: form.id, status: 'SUBMITTED', submittedAt: new Date(), values: {} } });
      expect((await list('&kind=rental')).items).toMatchObject([{ number: number('R'), kind: 'rental', status: 'PENDING', href: `/forms/${id}` }]);
    } finally {
      await prisma.safetyForm.delete({ where: { id: form.id } });
    }
    const { documents } = await get<{ documents: { expiring: number; mismatch: number } }>('/safety/dashboard');
    const total = async (problem: string) => (await get<List>(`/safety/filed-forms?problem=${problem}`)).total;
    expect([documents.expiring, documents.mismatch]).toEqual([await total('expiring'), await total('mismatch')]);
  });
});
