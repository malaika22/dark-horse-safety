import { randomUUID } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { signInAs, type QaName } from './test-users';

type Choice = { value: string; n: number };
type Dashboard = {
  widgets: {
    assignments: { rows: Array<{ id: string; employeeId: string; course: string; overdue: boolean }> };
    certificates: { total: number; added: Array<{ id: string; label: string }> };
  };
};
type Sse = { pairs: Array<{ sseId: string; forms: number; app?: { graduation: string; evaluation: string | null; decision: string | null } }> };

/** HR → Training (P7-S24): records, SSE pairs, assignments and certificates on one page. Every name is invented. */
describeWithDatabase('training', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const tokens: Partial<Record<QaName, string>> = {};
  const tag = `QATR${randomUUID().slice(0, 8)}`.toUpperCase();
  const people: Record<'staff' | 'mentor' | 'outside', string> = { staff: '', mentor: '', outside: '' };

  const get = async <T>(path: string, name: QaName = 'SUPERVISOR') => {
    const answer = await request(app.getHttpServer()).get(`/hr/training/${path}`).set('Authorization', `Bearer ${tokens[name]}`).expect(200);
    return (answer.body as { data: T }).data;
  };
  const post = (path: string, body: object, name: QaName = 'SUPERVISOR') =>
    request(app.getHttpServer()).post(`/hr/training/${path}`).set('Authorization', `Bearer ${tokens[name]}`).send(body);
  const nOf = (choices: Choice[]) => Object.fromEntries(choices.map(({ value, n }) => [value, n]));

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    for (const name of ['SUPERVISOR', 'OPERATOR'] as const) tokens[name] = await signInAs(app, name);
    for (const [key, code] of [['staff', `QA-${tag}-1`], ['mentor', `QA-${tag}-2`], ['outside', `EXT-${tag}`]] as const)
      people[key] = (await prisma.employee.create({ data: { code, firstName: 'Test', lastName: `${tag} ${key}`, displayName: `${tag} ${key}`, roleTitle: 'QA' } })).id;
    const day = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);
    const record = (employeeId: string, status: 'COMPLETE' | 'CURRENT' | 'PENDING' | 'FAILED' | 'NEEDS_REVIEW', more: object = {}) => ({
      employeeId, status, topic: `${tag} COURSE`, topicCode: `HO-${tag}`, completedAt: day('2026-01-05'), submissionNumber: `${tag}-SUB`, ...more,
    });
    // As the client's load writes them.
    await prisma.trainingRecord.createMany({
      data: [
        record(people.staff, 'COMPLETE'),
        record(people.staff, 'COMPLETE', { expiryAt: day('2026-02-01'), kind: 'FIT_TEST' }),
        record(people.outside, 'CURRENT', { notes: `${tag} COMPANY`, certType: 'safety_meeting' }),
        record(people.outside, 'PENDING'),
        record(people.outside, 'FAILED'),
        record(people.outside, 'NEEDS_REVIEW'),
      ],
    });
    await prisma.trainingCertificate.create({ data: { employeeId: people.staff, label: `${tag} COURSE`, fileName: `${tag}-SUB` } });
  });

  // Only what this file made: the rest goes with its employees.
  afterAll(async () => {
    if (prisma) await prisma.employee.deleteMany({ where: { id: { in: Object.values(people).filter(Boolean) } } });
    await app?.close();
  });

  it('counts each filter choice as the list then shows it', async () => {
    type Filters = { people: Record<string, number>; results: Choice[]; kinds: Choice[] };
    const all = await get<Filters>(`records/filters?q=${tag}`);
    expect(all.people).toEqual({ everyone: 6, employees: 2, outside: 4, employeePeople: 1, outsidePeople: 1 });
    // Every record is in exactly one result, so none can go missing between them.
    expect(nOf(all.results)).toEqual({ certified: 2, rostered: 1, failed: 1, not_current: 1, expired: 1 });
    expect(nOf(all.kinds)).toEqual({ GENERAL: 5, FIT_TEST: 1, SSE: 0, BBS: 0 });
    const outside = await get<Filters>(`records/filters?q=${tag}&people=outside&result=failed`);
    // The people keep their own counts under the other filters, so the other group can still be chosen.
    expect(outside.people).toMatchObject({ everyone: 1, employees: 0, outside: 1 });
    expect(nOf(outside.results)).toEqual({ certified: 1, rostered: 1, failed: 1, not_current: 1, expired: 0 });
    for (const { value, n } of all.results) expect([value, (await get<{ total: number }>(`records?q=${tag}&result=${value}`)).total]).toEqual([value, n]);
  });

  it('names an outside trainee and their company, on the list and in the export', async () => {
    const list = await get<{ items: Array<{ outside: boolean; company: string | null }> }>(`records?q=${tag}&people=outside&result=certified`);
    expect(list.items).toEqual([expect.objectContaining({ outside: true, company: `${tag} COMPANY` })]);
    const { csv } = await get<{ csv: string }>(`records/export?q=${tag}`);
    const lines = csv.split('\n');
    expect(lines).toHaveLength(7);
    expect(lines[0]).toMatch(/,Source form,Client type,Expires,Person is,Company$/);
    expect(csv).toMatch(new RegExp(`safety_meeting.*Outside trainee.*${tag} COMPANY`));
  });

  it('shows the note of a record made here to managers only, and never the one the load wrote', async () => {
    const made = await prisma.trainingRecord.create({ data: { employeeId: people.mentor, status: 'COMPLETE', topic: `${tag} NOTED`, notes: 'QA NOTE', completedAt: new Date('2026-01-06T00:00:00.000Z') } });
    const notes = async (q: string, name: QaName) => (await get<{ items: Array<{ notes: string | null }> }>(`records?q=${q}`, name)).items.map((row) => row.notes);
    expect([await notes(`${tag} NOTED`, 'SUPERVISOR'), await notes(`${tag} NOTED`, 'OPERATOR')]).toEqual([['QA NOTE'], [null]]);
    expect((await notes(`${tag} COURSE`, 'SUPERVISOR')).filter(Boolean)).toEqual([]);
    await prisma.trainingRecord.delete({ where: { id: made.id } });
    expect((await get<{ kpis: { withExpiry: number } }>('dashboard')).kpis.withExpiry).toBeGreaterThan(0);
  });

  it('opens an SSE rating form for managers only', async () => {
    const open = (name: QaName) => request(app.getHttpServer()).get('/forms/sse~999999999').set('Authorization', `Bearer ${tokens[name]}`);
    await open('OPERATOR').expect(403);
    // None has this number.
    await open('SUPERVISOR').expect(404);
  });

  it("lists a certificate added here, not the client's, which repeats its training record", async () => {
    const mine = async () => (await get<Dashboard>('dashboard')).widgets.certificates.added.filter(({ label }) => label.startsWith(tag)).map(({ label }) => label);
    expect(await mine()).toEqual([]);
    await post('certificates', { employeeId: people.staff, label: `${tag} COURSE`, expiryAt: '2027-05-01' }).expect(201);
    await post('certificates', { employeeId: people.staff, label: `${tag} CARD` }).expect(201);
    expect((await mine()).sort()).toEqual([`${tag} CARD`, `${tag} COURSE`]);
  });

  it('lists assigned training that is not completed, overdue or not', async () => {
    const assign = (courseName: string, dueDate?: string) => post('assign', { employeeIds: [people.staff], courseName, dueDate, reason: 'SSE' }).expect(201);
    await assign(`${tag} LATER`);
    await assign(`${tag} LATE`, '2026-01-10');
    const rows = (await get<Dashboard>('dashboard')).widgets.assignments.rows.filter(({ employeeId }) => employeeId === people.staff);
    expect(rows.map(({ course, overdue }) => [course, overdue])).toEqual([[`${tag} LATE`, true], [`${tag} LATER`, false]]);
  });

  it('shows a pair set up in the app with its progress; the decision only to managers', async () => {
    await post('sse', { mentorId: people.mentor, menteeId: people.staff }, 'OPERATOR').expect(403);
    await post('sse', { mentorId: people.mentor, menteeId: people.staff }).expect(201);
    await prisma.ssePairing.updateMany({ where: { menteeId: people.staff }, data: { decisionLabel: 'Ready to graduate' } });
    const pair = async (name: QaName) => (await get<Sse>('sse', name)).pairs.find(({ sseId }) => sseId === people.staff);
    expect(await pair('SUPERVISOR')).toMatchObject({ forms: 0, app: { graduation: 'In progress — 0%', evaluation: 'Mentor scorecard due', decision: 'Ready to graduate' } });
    expect((await pair('OPERATOR'))?.app?.decision).toBeNull();
  });
});
