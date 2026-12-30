import { randomUUID } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Prisma } from '@prisma/client';
import request from 'supertest';
import { RecordEventsService } from '../src/common/services/record-events.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { signInAs, type QaName } from './test-users';

type Problem = { id: string; count: number; label: string; href: string };
type Answer = {
  status: number;
  body: {
    data?: Record<string, unknown> & { problems?: Problem[]; toLock?: number };
    error?: { code: string; message: string; details?: unknown };
  };
};
const day = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);

/** Locking and unlocking a pay cycle through the office's routes. The cycle is in 2001, long before the client's data. */
describeWithDatabase('locking a pay cycle', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const tokens: Partial<Record<QaName, string>> = {};
  const tag = `QA-LOCK-${randomUUID()}`;
  let employeeId: string;
  let customerId: string;
  let formId: string;
  let cycleId: string;

  const call = async (
    method: 'get' | 'post',
    path: string,
    body?: object,
    name: QaName = 'ADMIN',
  ): Promise<Answer> => {
    const sent = request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${tokens[name]}`);
    const answer = await (body ? sent.send(body) : sent);
    return { status: answer.status, body: answer.body as Answer['body'] };
  };
  /** The two routes that lock, and the two that unlock. */
  const lockPaths = () => [
    `/hr/payroll-review/lock?cycleId=${cycleId}`,
    `/hr/pay-cycle/${cycleId}/close`,
  ];
  const unlockPaths = () => [
    `/hr/payroll-review/unlock?cycleId=${cycleId}`,
    `/hr/pay-cycle/${cycleId}/reopen`,
  ];
  const preview = async () =>
    (await call('get', `/hr/payroll-review/lock-preview?cycleId=${cycleId}`))
      .body.data!;

  const addEntry = (more: Partial<Prisma.TimeEntryUncheckedCreateInput> = {}) =>
    prisma.timeEntry.create({
      data: {
        employeeId,
        workDate: day('2001-01-09'),
        cycleLabel: tag,
        clockIn: '07:00',
        clockOut: '15:00',
        hours: 8,
        status: 'APPROVED',
        ...more,
      },
    });
  const entryState = async (id: string) => {
    const { status, locked } = await prisma.timeEntry.findUniqueOrThrow({
      where: { id },
    });
    return { status, locked };
  };
  const cycleState = () =>
    prisma.payCycle.findUniqueOrThrow({
      where: { id: cycleId },
      select: { status: true, closedAt: true, lockAt: true },
    });
  const history = () =>
    prisma.recordEvent.findMany({
      where: { recordType: 'PAY_CYCLE', recordId: cycleId },
      orderBy: { createdAt: 'asc' },
      select: {
        action: true,
        old: true,
        new: true,
        reason: true,
        userName: true,
      },
    });
  /** Every column of every client row in the database, as one number and one hash. */
  const clientRows = () =>
    prisma.$queryRaw`
      SELECT count(*)::int AS n, md5(string_agg(t::text, '|' ORDER BY t.id)) AS hash
      FROM "TimeEntry" t WHERE source = 'IMPORTED' OR "importKey" IS NOT NULL`;

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    for (const name of [
      'ADMIN',
      'SUPERVISOR',
      'OPERATOR',
      'TECHNICIAN',
    ] as const)
      tokens[name] = await signInAs(app, name);
    employeeId = (
      await prisma.employee.findUniqueOrThrow({
        where: { code: 'QA-TECH-ONE' },
      })
    ).id;
    customerId = (
      await prisma.customer.create({ data: { code: tag, name: tag } })
    ).id;
    formId = (
      await prisma.safetyForm.create({
        data: { code: tag, title: 'QA FORM', status: 'ACTIVE', definition: [] },
      })
    ).id;
  });

  beforeEach(async () => {
    cycleId = (
      await prisma.payCycle.create({
        data: {
          code: tag,
          label: tag,
          cycleNumber: 1,
          startDate: day('2001-01-07'),
          endDate: day('2001-01-20'),
          status: 'OPEN',
        },
      })
    ).id;
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await prisma.recordEvent.deleteMany({ where: { recordId: cycleId } });
    await prisma.timeEditRequest.deleteMany({ where: { cycleLabel: tag } });
    await prisma.timeEntry.deleteMany({ where: { cycleLabel: tag } });
    await prisma.workOrder.deleteMany({ where: { customerId } });
    await prisma.formRule.deleteMany({ where: { customerId } });
    await prisma.payCycle.delete({ where: { id: cycleId } });
  });

  afterAll(async () => {
    if (customerId) await prisma.customer.delete({ where: { id: customerId } });
    if (formId) await prisma.safetyForm.delete({ where: { id: formId } });
    await app?.close();
  });

  const editRequest = (timeEntryId: string | null) => ({
    employeeId,
    timeEntryId,
    workDate: day('2001-01-09'),
    dateLabel: 'JAN 9',
    cycleLabel: tag,
    type: 'CLOCK_OUT_CHANGE' as const,
    deltaLabel: '+1h',
  });
  /** An unfinished job of a customer who wants a form, with approved time on it. */
  const jobWithoutForm = async () => {
    await prisma.formRule.create({
      data: {
        code: tag,
        customerId,
        formId,
      },
    });
    const job = await prisma.workOrder.create({
      data: { code: tag, customerId, status: 'IN_PROGRESS' },
    });
    await addEntry({ workOrderCode: tag });
    return job.id;
  };

  it.each<[string, () => Promise<unknown>]>([
    ['clock-out', () => addEntry({ status: 'PENDING', clockOut: null })],
    ['clock-out', () => addEntry({ status: 'MISSING_CO', clockOut: null })],
    ['approval', () => addEntry({ status: 'PENDING' })],
    [
      'edit',
      async () => {
        const { id } = await addEntry();
        await prisma.timeEditRequest.create({ data: editRequest(id) });
      },
    ],
    [
      'edit',
      () =>
        prisma.timeEditRequest.create({
          data: { ...editRequest(null), status: 'NEEDS_CLARIFICATION' },
        }),
    ],
    ['gps', () => addEntry({ gpsFlagged: true })],
    ['document', () => addEntry({ missingDocs: true })],
    ['form', jobWithoutForm],
  ])('is refused on both routes for: %s', async (id, make) => {
    const good = await addEntry();
    await make();
    const [problem, ...others] = (await preview()).problems!;
    expect(others).toEqual([]);
    expect(problem).toMatchObject({
      id,
      count: 1,
      label: expect.stringMatching(/^1 /) as unknown,
      href: expect.stringMatching(/^\/(hr|operations)\//) as unknown,
    });
    for (const path of lockPaths()) {
      const { status, body } = await call('post', path);
      expect(status).toBe(409);
      expect(body.error).toMatchObject({
        code: 'CYCLE_NOT_READY',
        details: { problems: [problem] },
      });
      expect(body.error!.message).toContain(problem.label);
    }
    expect(await cycleState()).toEqual({
      status: 'OPEN',
      closedAt: null,
      lockAt: null,
    });
    expect(await entryState(good.id)).toEqual({
      status: 'APPROVED',
      locked: false,
    });
    expect(await history()).toEqual([]);
  });

  it('names every problem at once, and none for a finished job or a request about a client row', async () => {
    const jobId = await jobWithoutForm();
    await addEntry({ status: 'PENDING', gpsFlagged: true });
    const client = await addEntry({ source: 'IMPORTED', importKey: tag });
    await prisma.timeEditRequest.create({ data: editRequest(client.id) });
    expect((await preview()).problems!.map((p) => p.id)).toEqual([
      'approval',
      'gps',
      'form',
    ]);
    await prisma.workOrder.update({
      where: { id: jobId },
      data: { status: 'COMPLETE' },
    });
    expect((await preview()).problems!.map((p) => p.id)).toEqual([
      'approval',
      'gps',
    ]);
  });

  it('locks approved app time only, changes no client row, and an unlock with a reason gives it back', async () => {
    const approved = await addEntry();
    const rejected = await addEntry({ status: 'REJECTED' });
    const outside = await addEntry({ workDate: day('2001-01-21') });
    // The client's rows: waiting, without a clock-out, flagged, and one an earlier lock in the app had marked.
    const imported = { source: 'IMPORTED' as const, importKey: tag };
    await addEntry(imported);
    await addEntry({
      ...imported,
      status: 'PENDING',
      clockOut: null,
      gpsFlagged: true,
    });
    await addEntry({ ...imported, status: 'LOCKED', locked: true });
    await addEntry({ source: 'CORRECTED', importKey: tag });
    const before = await clientRows();

    expect(await preview()).toMatchObject({
      canLock: true,
      problems: [],
      toLock: 1,
    });
    expect((await call('post', lockPaths()[0])).status).toBeLessThan(300);
    expect(await entryState(approved.id)).toEqual({
      status: 'LOCKED',
      locked: true,
    });
    expect((await entryState(rejected.id)).status).toBe('REJECTED');
    expect((await entryState(outside.id)).status).toBe('APPROVED');
    expect(await clientRows()).toEqual(before);
    expect((await cycleState()).status).toBe('CLOSED');
    // Locked already.
    for (const path of lockPaths())
      expect((await call('post', path)).body.error?.code).toBe(
        'CYCLE_NOT_OPEN',
      );

    // Only an admin, and only with a reason.
    for (const path of unlockPaths()) {
      for (const name of ['SUPERVISOR', 'OPERATOR', 'TECHNICIAN'] as const)
        expect(
          (await call('post', path, { reason: 'QA NOT ALLOWED' }, name)).status,
        ).toBe(403);
      for (const body of [{}, { reason: '' }, { reason: '   ' }])
        expect((await call('post', path, body)).status).toBe(400);
    }
    expect((await entryState(approved.id)).status).toBe('LOCKED');
    expect(await history()).toHaveLength(1);
    expect(
      (
        await call(
          'get',
          `/hr/payroll-review/unlock-preview?cycleId=${cycleId}`,
        )
      ).body.data,
    ).toMatchObject({
      lockedBy: 'Q. QA-ADMIN',
      lockedAt: expect.any(String) as unknown,
    });

    expect(
      (await call('post', unlockPaths()[0], { reason: ' QA WRONG HOURS ' }))
        .status,
    ).toBeLessThan(300);
    expect(await entryState(approved.id)).toEqual({
      status: 'APPROVED',
      locked: false,
    });
    expect(await clientRows()).toEqual(before);
    expect(await cycleState()).toEqual({
      status: 'OPEN',
      closedAt: null,
      lockAt: null,
    });
    expect(
      (await call('post', unlockPaths()[1], { reason: 'QA AGAIN' })).body.error
        ?.code,
    ).toBe('CYCLE_NOT_LOCKED');

    // The other pair of routes does the same.
    expect((await call('post', lockPaths()[1])).status).toBeLessThan(300);
    expect(
      (await call('post', unlockPaths()[1], { reason: 'QA SECOND' })).status,
    ).toBeLessThan(300);
    const locked = {
      action: 'LOCK',
      old: { status: 'ENDED' },
      new: { status: 'LOCKED', lockedEntries: 1 },
      reason: null,
      userName: 'Q. QA-ADMIN',
    };
    const unlocked = {
      action: 'UNLOCK',
      old: { status: 'LOCKED' },
      new: { status: 'ENDED', unlockedEntries: 1 },
      reason: 'QA WRONG HOURS',
      userName: 'Q. QA-ADMIN',
    };
    expect(await history()).toEqual([
      locked,
      unlocked,
      locked,
      { ...unlocked, reason: 'QA SECOND' },
    ]);
    expect(
      (await call('get', `/history/PAY_CYCLE/${cycleId}`)).body.data,
    ).toMatchObject({ total: 4 });
    expect(
      (
        await call(
          'get',
          `/history/PAY_CYCLE/${cycleId}`,
          undefined,
          'SUPERVISOR',
        )
      ).status,
    ).toBe(403);
  });

  it('shows a forgotten clock-out on the person, and an entered one gives the hours without the break', async () => {
    const entry = await addEntry({ clockIn: '22:00', clockOut: null, hours: 0, status: 'PENDING', billable: true });
    const start = entry.workDate.getTime() + (24 + 4) * 3_600_000; // 22:00 in Texas
    await prisma.timeEntryPause.create({ data: { timeEntryId: entry.id, employeeId, reason: 'BREAK', startedAt: new Date(start + 3_600_000), endedAt: new Date(start + 5_400_000) } });
    const person = async () => {
      const list = await call('get', `/hr/payroll-review?cycleId=${cycleId}`);
      const { items } = list.body.data as unknown as { items: Array<{ employeeId: string; status: string; exceptions: Array<{ kind: string; targetId: string }> }> };
      return items.find((row) => row.employeeId === employeeId);
    };
    const enter = (clockOut: string) => call('post', `/hr/payroll-review/resolve/clock-out/${entry.id}`, { clockOut });
    try {
      expect(await person()).toMatchObject({ status: 'BLOCK', exceptions: [expect.objectContaining({ kind: 'clock-out', targetId: entry.id })] });
      const form = await call('get', `/hr/payroll-review/resolve/form/${entry.id}`);
      expect(form.body.data).toMatchObject({ entry: { form: 'No required form of this job is missing' } });
      expect((await enter('late')).status).toBe(400);
      expect((await enter('6:00 am')).status).toBeLessThan(300);
      const saved = await prisma.timeEntry.findUniqueOrThrow({ where: { id: entry.id } });
      expect([saved.clockOut, Number(saved.hours), Number(saved.billableHours), saved.status]).toEqual(['06:00', 7.5, 7.5, 'PENDING']);
      expect((await person())?.exceptions ?? []).toEqual([]);
    } finally {
      await prisma.timeEntryPause.deleteMany({ where: { timeEntryId: entry.id } });
      await prisma.timeEntry.delete({ where: { id: entry.id } });
    }
  });

  it('resolving the documents clears every mark the list counts', async () => {
    const entry = await addEntry({ docsRequired: 2, docsSubmitted: 1, payrollBlockCount: 1 });
    try {
      expect((await call('post', `/hr/payroll-review/resolve/docs/${employeeId}`)).status).toBeLessThan(300);
      expect(await prisma.timeEntry.findUniqueOrThrow({ where: { id: entry.id } })).toMatchObject({ docsSubmitted: 2, payrollBlockCount: 0, missingDocs: false });
    } finally {
      await prisma.timeEntry.delete({ where: { id: entry.id } });
    }
  });

  it('two people locking at the same moment: one does, the other is told, and it is written once', async () => {
    const { id } = await addEntry();
    const answers = await Promise.all(
      [...lockPaths(), ...lockPaths()].map((path) => call('post', path)),
    );
    expect(answers.filter((a) => a.status < 300)).toHaveLength(1);
    const refused = answers.filter((a) => a.status >= 300);
    expect(refused.map((a) => a.status)).toEqual([409, 409, 409]);
    expect(refused[0].body.error?.message).toMatch(/already locked/);
    expect((await entryState(id)).status).toBe('LOCKED');
    expect(await history()).toHaveLength(1);
  });

  it('locks and unlocks nothing when the history cannot be written', async () => {
    const { id } = await addEntry();
    const broken = () =>
      jest
        .spyOn(RecordEventsService.prototype, 'record')
        .mockRejectedValueOnce(new Error('QA history down'));
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    broken();
    expect((await call('post', lockPaths()[0])).status).toBe(500);
    expect((await entryState(id)).status).toBe('APPROVED');
    expect((await cycleState()).status).toBe('OPEN');

    expect((await call('post', lockPaths()[0])).status).toBeLessThan(300);
    broken();
    expect(
      (await call('post', unlockPaths()[0], { reason: 'QA' })).status,
    ).toBe(500);
    expect((await entryState(id)).status).toBe('LOCKED');
    expect((await cycleState()).status).toBe('CLOSED');
  });

  it('is refused before the cycle has started', async () => {
    await prisma.payCycle.update({
      where: { id: cycleId },
      data: { startDate: day('2901-01-07'), endDate: day('2901-01-20') },
    });
    const { status, body } = await call('post', lockPaths()[0]);
    expect(status).toBe(409);
    expect(body.error?.message).toMatch(/has not started yet/);
  });
});
