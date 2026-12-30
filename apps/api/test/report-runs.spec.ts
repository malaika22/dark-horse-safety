import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { restoreSaved } from '../src/safety/records/safety-store';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { signInAs, type QaName } from './test-users';

type Run = { id: string; reportId: string; status: string };
type Runs = { items: Run[]; total: number; summary: { total: number; delivered: number; failed: number; generating: number } };

/** Reports → Run history: what it lists, filters and opens, on made-up runs (no report has been run yet). */
describeWithDatabase('the Run history tab of Reports', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const tokens: Partial<Record<QaName, string>> = {};
  const saved = { kind: { startsWith: 'report-' } };
  let before: string[];
  const failed = {
    id: `QA-RUN-${Date.now()}`, date: 'JAN 5', time: '6:00 AM', report: 'QA SAFETY METRICS', reportId: 'RPT-08', period: 'QA PERIOD',
    triggeredBy: 'AUTO · SCHEDULE', format: 'PDF', rows: '0', status: 'FAILED', delivery: 'NOT SENT',
  };

  const call = (method: 'get' | 'post', path: string, name: QaName) => request(app.getHttpServer())[method](`/safety/reports-hub${path}`).set('Authorization', `Bearer ${tokens[name]}`);
  const get = async <T>(path: string, name: QaName = 'OPERATOR') => ((await call('get', path, name).expect(200)).body as { data: T }).data;
  const list = async (query = '') => (await get<Runs>(`/runs?${query}`)).items.map(({ id }) => id);

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    for (const name of ['ADMIN', 'SUPERVISOR', 'OPERATOR', 'TECHNICIAN'] as const) tokens[name] = await signInAs(app, name);
    before = (await prisma.safetyRecord.findMany({ where: saved, select: { recordKey: true } })).map(({ recordKey }) => recordKey);
    await prisma.safetyRecord.create({ data: { kind: 'report-run', recordKey: failed.id, payload: failed } });
    await restoreSaved(prisma);
  });
  afterAll(async () => {
    if (before) await prisma.safetyRecord.deleteMany({ where: { ...saved, recordKey: { notIn: before } } });
    await app?.close();
  });

  it('adds a run to the list, its count and its report, and filters them as before', async () => {
    const start = (await get<Runs>('/runs')).summary;
    const { run } = ((await call('post', '/RPT-09/run', 'OPERATOR').expect(201)).body as { data: { run: Run } }).data;
    for (const role of ['ADMIN', 'SUPERVISOR', 'OPERATOR'] as const) {
      const { items, total, summary } = await get<Runs>('/runs', role);
      expect([role, summary, total]).toEqual([role, { ...start, total: start.total + 1, delivered: start.delivered + 1 }, start.total + 1]);
      expect(items).toEqual(expect.arrayContaining([failed, expect.objectContaining({ ...run, status: 'READY' })]));
    }
    await call('get', '/runs', 'TECHNICIAN').expect(403);
    expect((await list())[0]).toBe(run.id);
    expect((await list('sort=oldest')).at(-1)).toBe(run.id);
    expect(await list('q=qa%20period')).toEqual([failed.id]);
    const each = { 'report=RPT-08': [true, false], 'report=RPT-09': [false, true], 'status=READY': [false, true], 'triggered=MANUAL': [false, true] };
    for (const [query, shown] of Object.entries(each)) {
      const ids = await list(query);
      expect([query, ids.includes(failed.id), ids.includes(run.id)]).toEqual([query, ...shown]);
    }
  });

  it('opens a failed run', async () => {
    expect(await get(`/runs/${failed.id}`)).toMatchObject({ reportId: 'RPT-08', period: 'QA PERIOD', triggeredBy: 'AUTO · SCHEDULE', meta: 'FAILED · JAN 5 · 6:00 AM' });
  });
});
