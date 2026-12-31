/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return -- reads the API's JSON answers */
import { randomUUID } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { yardTodayYmd } from '../src/common/utils/yard-time.util';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { signInAs } from './test-users';

type Json = Record<string, any>;
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

/** One technician's day over HTTP, as the mobile app makes it. */
describeWithDatabase('mobile day', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let tech: string;
  let office: string;
  let employeeId: string;
  let job: { workOrderId: string; id: string; code: string };
  let customerId: string;
  let rulesBefore: Json | null;
  const code = `QA-GAPS-${randomUUID().slice(0, 8)}`;

  async function call(method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string, body?: object, token = tech) {
    const res = await request(app.getHttpServer() as Parameters<typeof request>[0])
      [method](path)
      .set('Authorization', `Bearer ${token}`)
      .send(body);
    return { status: res.status, data: (res.body as Json).data as Json, error: (res.body as Json).error as Json };
  }
  const mobile = (method: 'get' | 'post' | 'put' | 'delete', path: string, body?: object) => call(method, `/mobile/v1${path}`, body);

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    [tech, office] = [await signInAs(app, 'TECHNICIAN'), await signInAs(app, 'SUPERVISOR')];
    employeeId = (await prisma.employee.findUniqueOrThrow({ where: { code: 'QA-TECH-ONE' } })).id;
    await prisma.timeEntry.deleteMany({ where: { employeeId } });
    rulesBefore = await prisma.onCallRules.findUnique({ where: { id: 'default' } });
    await prisma.onCallRules.upsert({ where: { id: 'default' }, create: { id: 'default', maxConsecutiveDays: 5, minRestDays: 2, leadHours: 24 }, update: {} });
    const customer = await prisma.customer.create({
      data: { code, name: code },
    });
    customerId = customer.id;
    await prisma.contact.create({ data: { code, fullName: 'QA CONTACT', isPrimary: true, primaryCustomerId: customerId } });
    const wo = await prisma.workOrder.create({
      data: {
        code, customerId, title: 'QA Tubing inspection', status: 'OPEN', jobType: 'FALL PROTECTION',
        dispatchAssignments: { create: { employeeId, scheduledDate: new Date(`${yardTodayYmd()}T00:00:00.000Z`), status: 'ACCEPTED', startTime: '07:00' } },
      },
      include: { dispatchAssignments: true },
    });
    job = { workOrderId: wo.id, id: wo.dispatchAssignments[0].id, code };
  });

  afterAll(async () => {
    if (job) {
      await prisma.onCallAssignment.deleteMany({ where: { employeeId } });
      await prisma.supervisorMessage.deleteMany({ where: { employeeId } });
      await prisma.additionalFormRequest.deleteMany({ where: { workOrderId: job.workOrderId } });
      await prisma.salesTicket.deleteMany({ where: { workOrderId: job.workOrderId } });
      await prisma.timeEntry.deleteMany({ where: { employeeId } });
      await prisma.workOrder.delete({ where: { id: job.workOrderId } });
      await prisma.contact.deleteMany({ where: { code } });
      await prisma.customer.delete({ where: { id: customerId } });
      const { shiftStart = null, shiftEnd = null, responseMinutes = null, zoneAreas = {} } = rulesBefore ?? {};
      await prisma.onCallRules.update({ where: { id: 'default' }, data: { shiftStart, shiftEnd, responseMinutes, zoneAreas: zoneAreas ?? {} } });
    }
    await app?.close();
  });

  it("offers today's accepted job on the home screen", async () => {
    const { data } = await mobile('get', '/home');
    expect(data).toMatchObject({ timeZone: 'America/Chicago', nextJob: { assignmentId: job.id, workOrderCode: code } });
  });

  it('finds a job by text, with its kind of work, contact and form counts', async () => {
    const { data } = await mobile('get', `/jobs?tab=ACCEPTED&q=${code.toLowerCase()}`);
    expect(data.items).toHaveLength(1);
    expect(data.items[0]).toMatchObject({ assignmentId: job.id, serviceType: 'FALL PROTECTION', contactName: 'QA CONTACT', formsRequired: expect.any(Number), formsSubmitted: 0, timeZone: 'America/Chicago' });
    expect((await mobile('get', '/jobs?tab=ACCEPTED&q=no-such-job')).data.items).toEqual([]);
  });

  it('saves notes on a job before the clock-in, for everybody on it and the office', async () => {
    expect((await mobile('get', `/jobs/${job.id}/notes`)).data.items).toEqual([]);
    const body = { text: ' Customer released at 4 PM ', clientRequestId: randomUUID() };
    const first = await mobile('post', `/jobs/${job.id}/notes`, body);
    expect(first.data).toMatchObject({ text: 'Customer released at 4 PM', by: 'Q. QA-TECH-ONE', mine: true });
    expect((await mobile('post', `/jobs/${job.id}/notes`, body)).data.id).toBe(first.data.id);
    await mobile('post', `/jobs/${job.id}/notes`, { text: 'Gate is open' });
    const { data } = await mobile('get', `/jobs/${job.id}/notes`);
    expect(data.items.map((note: Json) => note.text)).toEqual(['Gate is open', 'Customer released at 4 PM']);
    const history = (await call('get', `/history/WORK_ORDER/${job.workOrderId}`, undefined, office)).data;
    expect(history.items.filter((event: Json) => event.action === 'JOB_NOTE').map((event: Json) => event.new.note)).toEqual(['Gate is open', 'Customer released at 4 PM']);

    expect((await mobile('post', `/jobs/${job.id}/notes`, { text: '  ' })).status).toBe(400);
    expect((await mobile('get', `/jobs/${randomUUID()}/notes`)).status).toBe(404);
    await prisma.dispatchAssignment.update({ where: { id: job.id }, data: { status: 'POSTED' } });
    expect((await mobile('post', `/jobs/${job.id}/notes`, { text: 'Too early' })).error.code).toBe('INVALID_STATE');
    await prisma.dispatchAssignment.update({ where: { id: job.id }, data: { status: 'ACCEPTED' } });
  });

  it('asks for an explanation when the equipment is the reason of a pause, and tells home when the last shift ended', async () => {
    expect((await mobile('get', '/home')).data.clock).toMatchObject({ status: 'CLOCKED_OUT', lastClockOutAt: null });
    await mobile('post', '/clock/in', { workOrderId: job.workOrderId });
    for (const reason of ['EQUIPMENT_ISSUE', 'OTHER']) {
      const refused = await mobile('post', '/clock/pause', { reason, note: ' ' });
      expect(refused).toMatchObject({ status: 400, error: { code: 'VALIDATION_ERROR', details: { note: 'Required' } } });
    }
    expect((await mobile('get', '/clock/status')).data.status).toBe('CLOCKED_IN');
    expect((await mobile('post', '/clock/pause', { reason: 'EQUIPMENT_ISSUE', note: 'Pump is down' })).status).toBe(200);
    const out = await mobile('post', '/clock/out', {});
    expect((await mobile('get', '/home')).data.clock).toMatchObject({ status: 'CLOCKED_OUT', clockIn: null, lastClockOutAt: out.data.clockOutAt });
    await prisma.timeEntry.deleteMany({ where: { employeeId } });
  });

  it('keeps notes and real times through a shift longer than a day, and shows who approved it', async () => {
    const start = new Date(Date.now() - 26 * 3_600_000);
    const clockIn = await mobile('post', '/clock/in', { workOrderId: job.workOrderId, capturedAt: start.toISOString(), note: 'At the gate', clientRequestId: randomUUID() });
    expect(clockIn.data).toMatchObject({ status: 'CLOCKED_IN', clockInAt: start.toISOString(), timeZone: 'America/Chicago' });
    expect((await mobile('get', '/clock/status')).data.clockInAt).toBe(start.toISOString());

    const early = await mobile('post', '/clock/out', { capturedAt: new Date(start.getTime() - 3_600_000).toISOString() });
    expect([early.status, early.error.code]).toEqual([400, 'VALIDATION_ERROR']);

    const end = new Date();
    const out = await mobile('post', '/clock/out', { capturedAt: end.toISOString(), note: 'Gate locked', clientRequestId: randomUUID() });
    expect(out.data).toMatchObject({ status: 'CLOCKED_OUT', clockOutAt: end.toISOString(), summary: { totalMinutes: 1560 } });

    const id = clockIn.data.timeEntryId as string;
    await mobile('post', `/timesheet/entries/${id}/notes`, { text: 'Waited on crane' });
    await mobile('put', `/timesheet/entries/${id}/notes`, { notes: 'first' });
    await mobile('put', `/timesheet/entries/${id}/notes`, { notes: 'second' });
    expect((await call('post', `/hr/time-entries/${id}/approve`, {}, office)).status).toBeLessThan(300);

    const { data } = await mobile('get', `/timesheet/entries/${id}`);
    expect(data).toMatchObject({ title: 'QA Tubing inspection', hours: 26, inProgress: false, clockInAt: start.toISOString(), clockOutAt: end.toISOString() });
    expect(data.notes.map((n: Json) => n.text).sort()).toEqual(['At the gate', 'Gate locked', 'Waited on crane', 'second']);
    expect(data.activity.map((a: Json) => [a.what, a.actor])).toEqual([
      ['Clocked in (mobile)', 'QA-Tech-One'],
      ['Clocked out (mobile)', 'QA-Tech-One'],
      ['Approved by admin', 'QA QA-Supervisor'],
    ]);
  });

  it('records a bulk approval on each entry', async () => {
    const entry = await prisma.timeEntry.create({
      data: { employeeId, workDate: new Date(), cycleLabel: 'QA', clockIn: '07:00', clockOut: '08:00', hours: 1, category: 'REGULAR', editHistory: [{ at: '2026-01-01T00:00:00.000Z', what: 'Clocked in (mobile)' }] },
    });
    const res = await call('patch', '/hr/time-entries/bulk-approve', { ids: [entry.id] }, office);
    expect(res.status).toBe(200);
    const after = await prisma.timeEntry.findUniqueOrThrow({ where: { id: entry.id } });
    expect(after.status).toBe('APPROVED');
    expect(after.editHistory).toMatchObject([{ label: 'Approved by admin', actor: 'QA QA-Supervisor' }, { what: 'Clocked in (mobile)' }]);
    await prisma.timeEntry.delete({ where: { id: entry.id } });
  });

  it('saves a photo once, and only a picture', async () => {
    const body = { photo: { fileName: 'site.png', mimeType: 'image/png', contentBase64: PNG }, formName: 'JSA', columnName: 'Site photos', lat: 32.78, lng: -96.8, capturedAt: '2026-11-07T18:00:00.000Z', clientRequestId: randomUUID() };
    const first = await mobile('post', `/jobs/${job.id}/photos`, body);
    expect(first.data).toMatchObject({ formName: 'JSA', columnName: 'Site photos', lat: 32.78, lng: -96.8, capturedAt: '2026-11-07T18:00:00.000Z' });
    expect((await mobile('post', `/jobs/${job.id}/photos`, body)).data.id).toBe(first.data.id);
    expect((await mobile('get', `/jobs/${job.id}`)).data.photos).toEqual([first.data]);
    const served = await request(app.getHttpServer() as Parameters<typeof request>[0]).get(first.data.url as string);
    expect([served.status, served.type]).toEqual([200, 'image/png']);
    const html = await mobile('post', `/jobs/${job.id}/photos`, { photo: { fileName: 'x.html', mimeType: 'text/html', contentBase64: PNG } });
    expect(html.status).toBe(400);
  });

  it('asks what the help is about', async () => {
    expect((await mobile('post', `/jobs/${job.id}/request-help`, { note: 'x' })).status).toBe(400);
    const sent = await mobile('post', `/jobs/${job.id}/request-help`, { issueType: 'EQUIPMENT_ISSUE', note: 'Crane down' });
    expect(sent.data.issueType).toBe('EQUIPMENT_ISSUE');
    expect(await prisma.supervisorMessage.findUnique({ where: { id: sent.data.id } })).toMatchObject({ kind: 'JOB_HELP', issueType: 'EQUIPMENT_ISSUE' });
  });

  it('fills the closeout, with null where nothing is recorded', async () => {
    await prisma.purchaseOrder.create({ data: { code: `${code}-PO`, poNumber: 'PO-1', workOrderId: job.workOrderId, quantity: 2, unitPrice: 620, lineTotal: 1240 } });
    const ticket = await mobile('post', `/jobs/${job.id}/sales-ticket`, { lineItems: [{ item: 'Labor', hours: 8, rate: 95 }] });
    expect(ticket.data).toMatchObject({ amount: 760, verifiedBy: 'QA-Tech-One', verifiedAt: expect.any(String) });
    const { data } = await mobile('get', `/jobs/${job.id}/closeout`);
    expect(data).toMatchObject({
      customer: code, location: null, jobDate: yardTodayYmd(), assignedTech: 'QA-Tech-One', totalMinutes: 1560, billableMinutes: 1560, nonBillableMinutes: 0,
      mileage: null, mileageUnit: 'MI', extraCosts: null, purchaseOrder: { code: 'PO-1', amount: 1240 }, photoCount: 1, signatureCount: 0,
      salesTicket: { verifiedBy: 'QA-Tech-One', verifiedAt: ticket.data.verifiedAt },
    });
    await prisma.purchaseOrder.deleteMany({ where: { workOrderId: job.workOrderId } });
  });

  it('gives a reported issue a number and keeps its photo, for the phone and the office', async () => {
    const body = { issueType: 'EQUIPMENT_ISSUE', note: 'Gauge is cracked', photo: { fileName: 'a.png', mimeType: 'image/png', contentBase64: PNG }, clientRequestId: randomUUID() };
    const { status, data } = await mobile('post', `/jobs/${job.id}/request-help`, body);
    expect(status).toBe(201);
    expect(data).toMatchObject({ code: expect.stringMatching(/^ISS-\d{6}$/), workOrderCode: code, status: 'OPEN', note: 'Gauge is cracked', photoUrl: expect.stringContaining('/mobile/jobs/') });
    expect((await mobile('post', `/jobs/${job.id}/request-help`, body)).data.code).toBe(data.code);
    expect((await mobile('get', '/supervisor/messages')).data.items.find((item: Json) => item.id === data.id)).toMatchObject({ code: data.code, photoUrl: data.photoUrl, status: 'OPEN' });
    expect((await call('get', `/operations/tech-messages/${data.id}`, undefined, office)).data).toMatchObject({ code: data.code, photoUrl: data.photoUrl });
    expect((await call('get', `/operations/tech-messages?q=${data.code}`, undefined, office)).data.items.map((item: Json) => item.id)).toEqual([data.id]);
    expect((await mobile('post', `/jobs/${job.id}/request-help`, { ...body, photo: { ...body.photo, mimeType: 'application/pdf' }, clientRequestId: randomUUID() })).status).toBe(400);
  });

  it('shows on the phone the equipment the office puts on the job', async () => {
    const asset = `${code}-GM`.toUpperCase();
    await prisma.fleetAssetProfile.create({ data: { assetCode: asset, profile: { name: 'QA gas monitor', category: 'GAS MONITOR', serial: 'SN-77' } } });
    const path = `/crm/work-orders/${job.workOrderId}/equipment`;
    try {
      expect((await mobile('get', `/jobs/${job.id}/equipment`)).data.items).toEqual([]);
      expect((await call('post', path, { assetCode: asset })).status).toBe(403);
      expect((await call('post', path, { assetCode: 'NO-SUCH-ITEM' }, office)).status).toBe(404);
      expect((await call('post', path, { assetCode: asset }, office)).status).toBe(201);
      expect((await call('post', path, { assetCode: asset }, office)).error.code).toBe('ALREADY_ON_JOB');
      expect((await mobile('get', `/jobs/${job.id}/equipment`)).data.items).toEqual([
        expect.objectContaining({ code: asset, kind: 'ITEM', name: 'QA gas monitor', serial: 'SN-77', state: expect.any(String), problems: expect.any(Array) }),
      ]);
      expect((await call('delete', `${path}/${asset}`, undefined, office)).status).toBe(200);
      expect((await call('delete', `${path}/${asset}`, undefined, office)).status).toBe(404);
      expect((await mobile('get', `/jobs/${job.id}/equipment`)).data.items).toEqual([]);
      const history = (await call('get', `/history/WORK_ORDER/${job.workOrderId}`, undefined, office)).data;
      expect(history.items.filter((event: Json) => event.new?.equipment === asset).map((event: Json) => event.action)).toEqual(['EQUIPMENT_REMOVED', 'EQUIPMENT_ADDED']);
    } finally {
      await prisma.fleetAssetProfile.delete({ where: { assetCode: asset } });
    }
  });

  it('tells the phone the overtime limit Payroll Review counts with', async () => {
    const before = await prisma.payCycleSettings.findUnique({ where: { id: 'default' } });
    const limit = async () => {
      const settings = await call('get', '/settings/payroll-rules', undefined, office);
      return [settings.data.overtimeThreshold, (await mobile('get', '/settings')).data.payroll.overtimeThreshold];
    };
    try {
      for (const weeklyOtThresholdHrs of [37.5, 40]) {
        await prisma.payCycleSettings.upsert({ where: { id: 'default' }, update: { weeklyOtThresholdHrs }, create: { weeklyOtThresholdHrs } });
        expect(await limit()).toEqual([`AFTER ${weeklyOtThresholdHrs}H / WEEK`, `AFTER ${weeklyOtThresholdHrs}H / WEEK`]);
      }
    } finally {
      if (before) await prisma.payCycleSettings.update({ where: { id: 'default' }, data: { weeklyOtThresholdHrs: before.weeklyOtThresholdHrs } });
      else await prisma.payCycleSettings.delete({ where: { id: 'default' } });
    }
  });

  it('puts the miles and extra costs the technician entered in the closeout, and locks them once it is accepted', async () => {
    const path = `/jobs/${job.id}/travel`;
    await prisma.salesTicket.deleteMany({ where: { workOrderId: job.workOrderId } });
    expect((await mobile('put', path, { mileage: -1 })).status).toBe(400);
    expect((await mobile('put', path, { mileage: 42.5, extraCosts: [{ item: ' Parking ', amount: 25.5 }, { item: 'Toll', amount: 4.1 }] })).data).toEqual({
      mileage: 42.5, mileageUnit: 'MI', extraCosts: [{ item: 'Parking', amount: 25.5 }, { item: 'Toll', amount: 4.1 }], extraCostsTotal: 29.6,
    });
    // Left out: stays. null and []: cleared, and none.
    expect((await mobile('put', path, { mileage: null })).data).toMatchObject({ mileage: null, extraCostsTotal: 29.6 });
    expect((await mobile('put', path, { mileage: 40, extraCosts: [] })).data).toMatchObject({ mileage: 40, extraCosts: [], extraCostsTotal: 0 });
    expect((await mobile('get', `/jobs/${job.id}/closeout`)).data).toMatchObject({ mileage: 40, extraCosts: [] });
    const closeout = await prisma.closeoutReview.create({ data: { workOrderId: job.workOrderId, customerId, status: 'PENDING', submittedById: employeeId, submissionNote: 'All done', serviceDate: new Date() } });
    try {
      expect((await call('get', `/hr/closeouts/${closeout.id}`, undefined, office)).data.travel).toEqual([expect.objectContaining({ mileage: 40, extraCosts: [] })]);
      expect((await mobile('get', `/jobs/${job.id}/closeout/status`)).data).toMatchObject({ status: 'SUBMITTED', workOrderCode: code, notes: 'All done', onHold: false, submittedBy: expect.any(String), decidedAt: null, decidedBy: null });
      await prisma.closeoutReview.update({ where: { id: closeout.id }, data: { status: 'RETURNED', decisionNote: 'Send the ticket', decidedByName: 'Office' } });
      const returned = (await mobile('get', `/jobs/${job.id}/closeout/status`)).data;
      expect(returned).toMatchObject({ status: 'NEEDS_REVIEW', decisionNote: 'Send the ticket', decidedBy: 'Office' });
      expect(returned.flaggedItems.map((item: Json) => item.code)).toContain('SALES_TICKET_MISSING');
      // What the office's own checks say about it, returned or on hold; not while it only waits.
      const ticket = await prisma.salesTicket.create({ data: { code: `${code}-V`, workOrderId: job.workOrderId, customerId, serviceItem: 'QA', submittedRate: 10, submittedHours: 90, submittedValue: 900 } });
      const entry = await prisma.timeEntry.create({ data: { code: `${code}-V`, employeeId, workDate: new Date(`${yardTodayYmd()}T00:00:00.000Z`), cycleLabel: 'QA', workOrderId: job.workOrderId, workOrderCode: code, clockIn: '07:00', hours: 8 } });
      try {
        const codes = async () => (await mobile('get', `/jobs/${job.id}/closeout/status`)).data.flaggedItems.map((item: Json) => item.code);
        expect(await codes()).toContain('HOURS_VARIANCE');
        await prisma.closeoutReview.update({ where: { id: closeout.id }, data: { status: 'HELD' } });
        expect(await codes()).toContain('HOURS_VARIANCE');
        await prisma.closeoutReview.update({ where: { id: closeout.id }, data: { status: 'PENDING' } });
        expect(await codes()).toEqual([]);
      } finally {
        await prisma.timeEntry.delete({ where: { id: entry.id } });
        await prisma.salesTicket.delete({ where: { id: ticket.id } });
      }
      await prisma.closeoutReview.update({ where: { id: closeout.id }, data: { status: 'ACCEPTED' } });
      expect((await mobile('put', path, { mileage: 1 })).error.code).toBe('INVALID_STATE');
    } finally {
      await prisma.closeoutReview.delete({ where: { id: closeout.id } });
    }
  });

  it('shows the sales ticket with its lines, and what to correct when it is returned', async () => {
    const path = `/jobs/${job.id}/sales-ticket`;
    expect((await mobile('get', path)).status).toBe(404);
    const made = await mobile('post', path, { lineItems: [{ item: 'Labor', hours: 2, rate: 95 }], notes: 'Two hours' });
    expect((await mobile('get', path)).data).toMatchObject({ id: made.data.id, workOrderCode: code, status: 'SUBMITTED', lineItems: [{ item: 'Labor', hours: 2, rate: 95, amount: 190 }], notes: 'Two hours', amount: 190, returned: null });
    const back = await call('post', `/operations/sales-tickets/${made.data.id}/return-for-correction`, { corrections: [{ field: 'Hours', issue: 'Too many', expected: '1' }], note: 'Please fix' }, office);
    expect(back.status).toBeLessThan(300);
    expect((await mobile('get', path)).data).toMatchObject({ status: 'RETURNED', canCorrect: true, returned: { note: 'Please fix', by: expect.any(String), corrections: [{ field: 'HOURS', issue: 'Too many', expected: '1' }] } });
    // The closeout waits for the correction.
    const flags = async () => (await mobile('get', `/jobs/${job.id}/closeout`)).data.flaggedItems.map((item: Json) => item.code);
    expect(await flags()).toContain('SALES_TICKET_RETURNED');
    const early = await mobile('post', `/jobs/${job.id}/closeout`, { notes: 'Too early' });
    expect([early.status, early.error.code]).toEqual([422, 'CLOSEOUT_INCOMPLETE']);
    expect(early.error.details.items.map((item: Json) => item.code)).toContain('SALES_TICKET_RETURNED');
    expect((await mobile('put', path, { lineItems: [{ item: 'Labor', hours: 1, rate: 95 }] })).status).toBe(200);
    expect((await mobile('get', path)).data).toMatchObject({ status: 'SUBMITTED', amount: 95, returned: null });
    expect(await flags()).not.toContain('SALES_TICKET_RETURNED');
  });

  it('lists every form of the job with where it stands, and the time on it', async () => {
    const form = await prisma.safetyForm.create({ data: { code: `${code}-G`, title: `${code} FORM`, status: 'ACTIVE', definition: [] } });
    await prisma.workOrderRequiredForm.create({ data: { workOrderId: job.workOrderId, formId: form.id, formName: form.title } });
    const before = (await mobile('get', `/jobs/${job.id}/forms`)).data;
    expect(before).toMatchObject({ required: expect.any(Number), canStart: expect.any(Boolean), requests: expect.any(Array) });
    expect(before.items.find((row: Json) => row.formId === form.id)).toMatchObject({ required: true, state: 'NOT_STARTED', submissionId: null, mine: null });
    const draft = await mobile('put', `/forms/${form.id}/draft`, { workOrderId: job.workOrderId, values: {} });
    const item = (await mobile('get', `/jobs/${job.id}/forms`)).data.items.find((row: Json) => row.submissionId === draft.data.submissionId);
    expect(item).toMatchObject({ formId: form.id, state: 'DRAFT', mine: true, submittedAt: null });
    const sent = await mobile('post', `/forms/${form.id}/submissions`, { workOrderId: job.workOrderId, values: {} });
    const after = (await mobile('get', `/jobs/${job.id}/forms`)).data;
    expect(after).toMatchObject({ required: before.required, submitted: before.submitted + 1, missing: before.missing - 1 });
    expect(after.items.find((row: Json) => row.formId === form.id)).toMatchObject({ state: 'SUBMITTED', submissionId: sent.data.submissionId, submittedAt: expect.any(String), submittedBy: expect.any(String) });
    await prisma.safetyFormSubmission.deleteMany({ where: { formId: form.id } });
    await prisma.workOrderRequiredForm.deleteMany({ where: { formId: form.id } });
    await prisma.safetyForm.delete({ where: { id: form.id } });

    await mobile('post', '/clock/in', { workOrderId: job.workOrderId });
    const time = (await mobile('get', `/jobs/${job.id}/time`)).data;
    expect(time.items[0]).toMatchObject({ inProgress: true, status: 'PENDING', editRequestStatus: null });
    await mobile('post', '/clock/out', {});
    expect((await mobile('get', `/jobs/${job.id}/time`)).data).toMatchObject({ totals: { hoursWorked: expect.any(Number) }, items: expect.arrayContaining([expect.objectContaining({ inProgress: false })]) });
    expect((await mobile('get', `/jobs/${randomUUID()}/time`)).status).toBe(404);
  });

  it('discards a saved draft for good, and never a form that was sent', async () => {
    const form = await prisma.safetyForm.create({ data: { code: `${code}-D`, title: 'QA Draft', status: 'ACTIVE', definition: {} } });
    try {
      const body = { workOrderId: job.workOrderId, values: {} };
      const draft = (await mobile('put', `/forms/${form.id}/draft`, body)).data.submissionId;
      expect((await call('delete', `/mobile/v1/forms/submissions/${draft}`, undefined, await signInAs(app, 'TECHNICIAN_2'))).status).toBe(404);
      expect((await mobile('delete', `/forms/submissions/${draft}`)).data).toEqual({ submissionId: draft, discarded: true });
      expect((await mobile('get', `/forms/submissions/${draft}`)).status).toBe(404);
      expect((await mobile('delete', `/forms/submissions/${draft}`)).status).toBe(404);
      const sent = (await mobile('post', `/forms/${form.id}/submissions`, body)).data.submissionId;
      expect((await mobile('delete', `/forms/submissions/${sent}`)).error.code).toBe('INVALID_STATE');
      expect((await mobile('get', `/forms/submissions/${sent}`)).data.status).toBe('SUBMITTED');
    } finally {
      await prisma.safetyForm.delete({ where: { id: form.id } });
    }
  });

  it('lists forms with the active job, and takes a form code for an extra form', async () => {
    const form = await prisma.safetyForm.create({ data: { code, title: 'QA Hot Work Permit', status: 'ACTIVE', definition: {} } });
    try {
      const { data } = await mobile('get', `/forms?tab=OPTIONAL&q=${code}`);
      expect(data).toMatchObject({ activeJob: { workOrderCode: code }, progress: { submitted: 0, drafts: 0 }, items: [{ code, description: 'Permit for welding, cutting or other spark-producing work' }] });
      const body = { workOrderId: job.workOrderId, reason: 'r', scopeChangeDescription: 's', urgency: 'LOW' };
      expect((await mobile('post', '/additional-form-requests', { ...body, formId: code })).data.formRequested).toBe('QA Hot Work Permit');
      expect((await mobile('post', '/additional-form-requests', body)).status).toBe(400);
      expect((await mobile('post', '/additional-form-requests', { ...body, formId: 'nope' })).status).toBe(404);
    } finally {
      await prisma.safetyForm.delete({ where: { id: form.id } });
    }
  });

  it("shows the on-call window and area the office saved, and the shift's own times over them", async () => {
    const { data: rules } = await call('get', '/settings/on-call-rules', undefined, office);
    const saved = Object.fromEntries(Object.entries(rules).filter(([key]) => !['id', 'createdAt', 'updatedAt'].includes(key)));
    const put = await call('put', '/settings/on-call-rules', { ...saved, shiftStart: '20:00', shiftEnd: '08:00', responseMinutes: 15, zoneAreas: { NORTH: { lat: 32, lng: -102, radiusFt: 5280 }, SOUTH: null } }, office);
    expect([put.status, put.error]).toEqual([200, undefined]);
    const shift = await prisma.onCallAssignment.create({ data: { date: new Date('2026-11-08T00:00:00.000Z'), employeeId, zone: 'NORTH', status: 'CONFIRMED', published: true } });
    const path = `/on-call/shifts/${shift.id}`;
    expect((await mobile('get', path)).data).toMatchObject({ startsAt: '2026-11-09T02:00:00.000Z', endsAt: '2026-11-09T14:00:00.000Z', responseMinutes: 15, area: { radiusFeet: 5280 }, workOrderCode: null });
    const edit = await call('patch', `/hr/on-call/${shift.id}`, { startTime: '08:30', endTime: '20:00', dispatchAssignmentId: job.id }, office);
    expect([edit.status, edit.error]).toEqual([200, undefined]);
    expect((await mobile('get', path)).data).toMatchObject({ startTime: '08:30', startsAt: '2026-11-08T14:30:00.000Z', workOrderCode: code, assignmentId: job.id });
    expect((await mobile('post', `${path}/check-in`, { lat: 32.001, lng: -102 })).data.withinArea).toBe(true);
    expect((await call('put', '/settings/on-call-rules', { ...saved, shiftStart: '8pm' }, office)).status).toBe(400);
  });

  it('says on the home screen what the job is, which form it waits for and how far it is', async () => {
    const day = new Date(`${yardTodayYmd()}T00:00:00.000Z`);
    const form = await prisma.safetyForm.create({ data: { code: `${code}-F`, title: `${code} FIRST`, status: 'ACTIVE', definition: {} } });
    const rule = await prisma.formRule.create({ data: { customerId, formId: form.id, stage: 'BEFORE_WORK', status: 'ACTIVE', code: `${code}-R` } });
    await prisma.workOrder.update({ where: { id: job.workOrderId }, data: { status: 'OPEN' } });
    await prisma.closeoutReview.deleteMany({ where: { workOrderId: job.workOrderId } });
    await prisma.timeEntry.deleteMany({ where: { employeeId } });
    const home = async () => (await mobile('get', `/home?date=${yardTodayYmd()}`)).data;
    try {
      const missing = [{ formId: form.id, state: 'NOT_FILED' }];
      expect(await home()).toMatchObject({
        nextJob: { title: 'QA Tubing inspection', serviceType: 'FALL PROTECTION', contactName: 'QA CONTACT', status: 'ACCEPTED', formsSubmitted: 0, formsMissingBeforeWork: missing },
      });
      const { data: forms } = await mobile('get', `/forms?tab=REQUIRED&workOrderId=${job.workOrderId}`);
      expect(forms.items.find((item: Json) => item.formId === form.id)).toMatchObject({ required: true, stage: 'BEFORE_WORK' });

      await prisma.workOrder.update({ where: { id: job.workOrderId }, data: { status: 'IN_PROGRESS' } });
      expect((await home()).nextJob.status).toBe('IN_PROGRESS');
      const review = await prisma.closeoutReview.create({ data: { workOrderId: job.workOrderId, customerId } });
      expect(await home()).toMatchObject({ blockedReason: null, nextJob: null, schedule: [{ status: 'COMPLETED' }] });
      await prisma.closeoutReview.update({ where: { id: review.id }, data: { status: 'RETURNED' } });
      expect((await home()).nextJob.status).toBe('IN_PROGRESS');
    } finally {
      await prisma.closeoutReview.deleteMany({ where: { workOrderId: job.workOrderId } });
      await prisma.formRule.delete({ where: { id: rule.id } });
      await prisma.safetyForm.delete({ where: { id: form.id } });
      await prisma.dispatchAssignment.updateMany({ where: { id: job.id }, data: { scheduledDate: day } });
    }
  });

  it('puts a backup on standby once the day is published, as the next shift too, and remembers the check-in', async () => {
    // Years ahead, so publishing the month touches no other row.
    const [before, date] = ['2041-03-09', '2041-03-10'];
    const shift = await prisma.onCallAssignment.create({ data: { date: new Date(`${date}T00:00:00.000Z`), backupId: employeeId, zone: 'NORTH' } });
    try {
      const home = async (day: string) => (await mobile('get', `/home?date=${day}`)).data;
      // Still a draft in the office.
      expect(await home(date)).toMatchObject({ mode: 'OFF_DUTY', onCall: null });
      expect((await home(before)).nextShift).toBeNull();
      expect((await call('post', '/hr/on-call/publish?year=2041&month=3', {}, office)).data).toEqual({ published: 1 });
      expect(await home(date)).toMatchObject({ mode: 'STANDBY', onCall: { id: shift.id, role: 'BACKUP', checkedInAt: null } });
      expect((await home(before)).nextShift).toMatchObject({ kind: 'ON_CALL', date, onCallShiftId: shift.id, role: 'BACKUP' });
      await mobile('post', `/on-call/shifts/${shift.id}/check-in`, { lat: 32.001, lng: -102 });
      expect((await home(date)).onCall).toMatchObject({ checkedInAt: expect.any(String) });
      expect((await mobile('get', `/on-call?from=${date}&to=${date}`)).data.items).toMatchObject([{ id: shift.id, checkedInAt: expect.any(String) }]);

      // A job that day comes before a shift with no start time, and can be linked while its technician is on the shift.
      await prisma.dispatchAssignment.update({ where: { id: job.id }, data: { scheduledDate: new Date(`${date}T00:00:00.000Z`) } });
      expect((await home(before)).nextShift).toMatchObject({ kind: 'JOB', date, startTime: '07:00', workOrderCode: code, title: 'QA Tubing inspection' });
      expect((await call('get', `/hr/on-call/${shift.id}/jobs`, undefined, office)).data.jobs).toMatchObject([{ id: job.id, employeeId, code }]);
      const edit = (body: object) => call('patch', `/hr/on-call/${shift.id}`, body, office);
      expect((await edit({ dispatchAssignmentId: job.id })).data).toMatchObject({ dispatchAssignmentId: job.id, status: 'CONFIRMED', unassigned: true });
      const other = (await prisma.employee.findUniqueOrThrow({ where: { code: 'QA-TECH-TWO' } })).id;
      expect((await edit({ employeeId: other, backupId: null })).data).toMatchObject({ status: 'CONFIRMED', dispatchAssignmentId: null });
      expect((await edit({ dispatchAssignmentId: job.id })).status).toBe(400);
    } finally {
      await prisma.onCallAssignment.delete({ where: { id: shift.id } });
      await prisma.dispatchAssignment.update({ where: { id: job.id }, data: { scheduledDate: new Date(`${yardTodayYmd()}T00:00:00.000Z`) } });
    }
  });

  it('says address lookup is not set up when there is no key', async () => {
    const before = process.env.GOOGLE_MAPS_API_KEY;
    process.env.GOOGLE_MAPS_API_KEY = '';
    const res = await mobile('get', '/places/autocomplete?q=410%20W%20Texas');
    if (before !== undefined) process.env.GOOGLE_MAPS_API_KEY = before;
    expect([res.status, res.error.code]).toEqual([503, 'ADDRESS_LOOKUP_NOT_CONFIGURED']);
    expect((await mobile('get', '/geocode/reverse?lat=x')).status).toBe(400);
  });
});
