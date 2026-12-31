import { randomUUID } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { yardTodayYmd } from '../src/common/utils/yard-time.util';
import type { MobileDefinition, MobileField } from '../src/mobile/mobile-form-schema';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { signInAs, type QaName } from './test-users';

type Answer = { status: number; body: { error?: { code?: string; details?: Record<string, unknown> }; data?: Record<string, unknown> } };
type Shown = { problems: Array<{ text: string }>; sections: Array<{ title: string; table?: { rows: unknown[] } }> };

const { run } = jest.requireActual<{ run: (prisma: PrismaClient) => Promise<{ added: number; alreadyThere: number }> }>('../scripts/add-field-forms.cjs');
const { FIELD_FORMS } = jest.requireActual<{ FIELD_FORMS: Array<{ code: string }> }>('../scripts/field-forms.cjs');
const CODES = FIELD_FORMS.map((form) => form.code);
const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const FILE = { fileName: 'x.png', contentBase64: PIXEL };

/** The other forms of the app's design: from the data step to a filed form in the office. Every answer is invented. */
describeWithDatabase('field forms', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const tokens: Partial<Record<QaName, string>> = {};
  const tag = `QA-FIELD-${randomUUID()}`.toUpperCase();
  let setAside: Array<{ id: string; code: string }>;
  let customerId: string;
  let workOrderId: string;
  const ids: Record<string, string> = {};

  const call = async (name: QaName, method: 'get' | 'post' | 'put' | 'patch', path: string, body?: object): Promise<Answer> => {
    const sent = request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${tokens[name]}`);
    const answer = await (body ? sent.send(body) : sent);
    return { status: answer.status, body: answer.body as Answer['body'] };
  };
  const phone = (method: 'get' | 'post' | 'put', path: string, body?: object) => call('TECHNICIAN', method, `/mobile/v1${path}`, body);
  const ok = (answer: Answer) => {
    if (answer.status >= 300) throw new Error(`Refused with ${answer.status}: ${JSON.stringify(answer.body.error)}`);
    return answer.body.data!;
  };
  const answers = async (formId: string, set: Record<string, unknown> = {}) => {
    const { definition } = ok(await phone('get', `/forms/${formId}/template`)) as { definition: MobileDefinition };
    const answer = ({ type, options, label }: MobileField): unknown =>
      type === 'TIME' ? '07:00' : type === 'DATE' ? '2026-12-30' : type === 'NUMBER' ? 2 : type === 'GPS' ? { lat: 31.5, lng: -101.5 } : type === 'MULTIPLE_CHOICES' ? [options[0]] : options.length ? options[0]
      : type === 'SIGNATURE' || type === 'PHOTO' ? FILE : /O2 \(/.test(label) ? '20.9' : /\(\d/.test(label) ? '0' : 'QA';
    const required = definition.sections.flatMap((section) => section.fields).filter((field) => field.required);
    return { ...Object.fromEntries(required.map((field) => [field.key, answer(field)])), ...set };
  };

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    for (const name of ['ADMIN', 'SUPERVISOR', 'TECHNICIAN'] as const) tokens[name] = await signInAs(app, name);
    setAside = await prisma.safetyForm.findMany({ where: { code: { in: CODES } }, select: { id: true, code: true } });
    for (const { id, code } of setAside) await prisma.safetyForm.update({ where: { id }, data: { code: `${tag}-${code}` } });
    customerId = (await prisma.customer.create({ data: { code: tag, name: tag } })).id;
    const day = new Date(`${yardTodayYmd()}T00:00:00.000Z`);
    const tech = await prisma.employee.findUniqueOrThrow({ where: { code: 'QA-TECH-ONE' }, select: { id: true } });
    workOrderId = (await prisma.workOrder.create({ data: { code: tag, customerId, status: 'IN_PROGRESS', serviceDate: day } })).id;
    await prisma.dispatchAssignment.create({ data: { workOrderId, employeeId: tech.id, status: 'ACCEPTED', scheduledDate: day } });
  });

  afterAll(async () => {
    if (prisma && customerId) {
      const formId = { in: Object.values(ids) };
      const filed = (await prisma.safetyFormSubmission.findMany({ where: { formId }, select: { id: true } })).map((row) => row.id);
      await prisma.recordEvent.deleteMany({ where: { recordId: { in: [workOrderId, ...filed, ...formId.in] } } });
      await prisma.safetyFormSubmission.deleteMany({ where: { formId } });
      await prisma.customer.delete({ where: { id: customerId } });
      await prisma.safetyForm.deleteMany({ where: { id: formId } });
      for (const { id, code } of setAside) await prisma.safetyForm.update({ where: { id }, data: { code } });
    }
    await app?.close();
  });

  it('are added once, as drafts, and a save in the office keeps the rules of a line', async () => {
    expect(await run(prisma)).toEqual({ added: CODES.length, alreadyThere: 0 });
    expect(await run(prisma)).toEqual({ added: 0, alreadyThere: CODES.length });
    for (const form of await prisma.safetyForm.findMany({ where: { code: { in: CODES } } })) {
      expect(form.status).toBe('DRAFT');
      ids[form.code] = form.id;
      const { sections } = ok(await call('SUPERVISOR', 'get', `/safety/forms/${form.id}`)) as { sections: object[] };
      ok(await call('SUPERVISOR', 'patch', `/safety/forms/${form.id}`, { sections }));
      expect((await prisma.safetyForm.findUniqueOrThrow({ where: { id: form.id } })).definition).toEqual(form.definition);
      ok(await call('ADMIN', 'post', `/safety/forms/${form.id}/publish`));
    }
  });

  it.each(CODES)('%s: refused when empty, kept as a draft, filed on a job and read in the office', async (code) => {
    const id = ids[code];
    const empty = await phone('post', `/forms/${id}/submissions`, { workOrderId, values: {} });
    expect([empty.status, empty.body.error?.code]).toEqual([400, 'VALIDATION_ERROR']);
    const values = await answers(id);
    const [first] = Object.keys(values);
    const draft = ok(await phone('put', `/forms/${id}/draft`, { workOrderId, values: { [first]: values[first] } }));
    const { submissionId } = ok(await phone('post', `/forms/${id}/submissions`, { workOrderId, values, lat: 31.5, lng: -101.5 }));
    expect(submissionId).toBe(draft.submissionId);
    const shown = ok(await call('SUPERVISOR', 'get', `/forms/${submissionId as string}`)) as unknown as Shown;
    expect(shown.sections.length).toBeGreaterThanOrEqual(3);
    expect(shown.problems).toEqual([]);
  });

  it('a line that was started has to be finished, and can be filed without a job', async () => {
    const id = ids['SF-FIELD-NOISE'];
    const values = await answers(id, { reading__2__place: 'QA PUMP' });
    const refused = await phone('post', `/forms/${id}/submissions`, { values });
    expect(Object.keys(refused.body.error!.details!).sort()).toEqual(['reading__2__dba', 'reading__2__hearing_protection']);
    const { submissionId } = ok(await phone('post', `/forms/${id}/submissions`, { values: { ...values, reading__2__dba: 91.5, reading__2__hearing_protection: 'YES' } }));
    const shown = ok(await call('SUPERVISOR', 'get', `/forms/${submissionId as string}`)) as unknown as Shown;
    expect(shown.sections.find((section) => section.table)!.table!.rows).toHaveLength(2);
  });
});
