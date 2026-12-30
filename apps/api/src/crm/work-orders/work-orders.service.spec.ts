import { ConflictException } from '@nestjs/common';
import { CrmRecordStatus } from '@prisma/client';
import { JobFlowService } from './job-flow.service';
import { jobRange, WorkOrdersService } from './work-orders.service';

const user = {
  id: 'u1',
  email: 'qa@qa.invalid',
  role: 'SUPERVISOR',
  status: 'ACTIVE',
};
const day = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);

describe('work order helpers', () => {
  it('jobRange spans the earliest to the latest day', () => {
    expect(
      jobRange([
        day('2024-04-01'),
        null,
        day('2024-04-08'),
        undefined,
        day('2024-04-03'),
      ]),
    ).toEqual({
      start: day('2024-04-01'),
      end: day('2024-04-08'),
      span: 8,
    });
    // two techs on the same day is one day, not "1 DAYS" of a range
    expect(jobRange([day('2026-01-07'), day('2026-01-07')])?.span).toBe(1);
    expect(jobRange([null, undefined])).toBeNull();
  });
});

describe('WorkOrdersService read-only history', () => {
  const make = (status: CrmRecordStatus) => {
    const job = { id: 'w1', code: '46006747', status, notes: null, recordKind: null };
    const prisma = {
      workOrder: {
        findUnique: jest.fn().mockResolvedValue(job),
        update: jest.fn(),
      },
      $queryRaw: jest.fn().mockResolvedValue([job]),
      $transaction: (work: (client: unknown) => unknown) => work(prisma),
    };
    return {
      prisma,
      service: new WorkOrdersService(
        prisma as never,
        {} as never,
        {} as never,
        {} as never,
        new JobFlowService(prisma as never, {} as never),
        {} as never,
        {} as never,
        {} as never,
      ),
    };
  };

  it('refuses hold and cancel on a completed work order', async () => {
    const { prisma, service } = make(CrmRecordStatus.COMPLETE);
    await expect(
      service.hold('w1', { reason: 'X' }, user),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      service.cancel('w1', { reason: 'X' }, user),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      service.update('w1', { status: 'COMPLETE' }, user),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.workOrder.update).not.toHaveBeenCalled();
  });

  it('refuses a second hold', async () => {
    const { service } = make(CrmRecordStatus.ON_HOLD);
    await expect(service.hold('w1', { reason: 'X' }, user)).rejects.toThrow(
      'already on hold',
    );
  });
});

describe('WorkOrdersService history', () => {
  const make = (row: Record<string, unknown> = {}) => {
    const existing = {
      id: 'w1',
      code: 'QA-1',
      status: CrmRecordStatus.OPEN,
      notes: null,
      recordKind: null,
      formsCompletedAt: day('2026-01-07'),
      crewAssignedAt: null,
      ...row,
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([existing]),
      recordEvent: {
        findFirst: jest.fn().mockResolvedValue({ old: { status: 'IN_PROGRESS' } }),
      },
      workOrder: {
        findUnique: jest.fn().mockResolvedValue(existing),
        // No required forms to look up here; those are tried in test/required-forms.spec.ts.
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn(({ data }: { data: object }) =>
          Promise.resolve({ ...existing, ...data }),
        ),
      },
      dispatchAssignment: {
        count: jest.fn().mockResolvedValue(0),
        updateMany: jest.fn(),
        // Nobody to tell here; the notices are tried in test/notices.spec.ts.
        findMany: jest.fn().mockResolvedValue([]),
      },
      workOrderAsset: { count: jest.fn().mockResolvedValue(0) },
      safetyFormSubmission: { count: jest.fn().mockResolvedValue(0) },
      // No ticket and no time; those are tried in test/job-cancel.spec.ts.
      salesTicket: { findFirst: jest.fn().mockResolvedValue(null) },
      timeEntry: { findMany: jest.fn().mockResolvedValue([]) },
      user: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    const prisma = {
      ...tx,
      $transaction: (work: (client: typeof tx) => unknown) => work(tx),
    };
    const record = jest.fn();
    const service = new WorkOrdersService(
      prisma as never,
      {} as never,
      {} as never,
      { record } as never,
      new JobFlowService(prisma as never, { record } as never),
      { lockPeople: jest.fn() } as never,
      // An edit of the job's fields is tried in test/job-edit.spec.ts.
      { plan: jest.fn().mockResolvedValue(null) } as never,
      {} as never,
    );
    const preview = (blocked: boolean) =>
      jest.spyOn(service, 'cancelPreview').mockResolvedValue({
        data: {
          blocked,
          technicianCount: 2,
          hoursFixed: 0,
        },
      } as never);
    return { tx, record, service, preview };
  };

  it('hold leaves one event in the same transaction', async () => {
    const { tx, record, service } = make();
    await service.hold('w1', { reason: ' WEATHER ' }, user);
    expect(record.mock.calls).toEqual([
      [
        tx,
        {
          type: 'WORK_ORDER',
          id: 'w1',
          action: 'HOLD',
          old: { status: 'OPEN' },
          new: { status: 'ON_HOLD' },
          reason: 'WEATHER',
          user,
        },
      ],
    ]);
  });

  it('cancel leaves one event with the technicians it unassigned', async () => {
    const { tx, record, service, preview } = make();
    preview(false);
    await service.cancel('w1', { reason: 'DUPLICATE WORK ORDER' }, user);
    expect(record.mock.calls).toEqual([
      [
        tx,
        {
          type: 'WORK_ORDER',
          id: 'w1',
          action: 'CANCEL',
          old: { status: 'OPEN' },
          new: { status: 'ARCHIVED', techniciansUnassigned: 2 },
          reason: 'DUPLICATE WORK ORDER',
          user,
        },
      ],
    ]);
  });

  it('approving leaves one event; a note leaves none', async () => {
    const { tx, record, service } = make();
    await service.update('w1', { notes: 'QA' }, user);
    expect(record).not.toHaveBeenCalled();
    await service.update('w1', { status: 'COMPLETE' }, user);
    expect(record.mock.calls).toEqual([
      [
        tx,
        {
          type: 'WORK_ORDER',
          id: 'w1',
          action: 'COMPLETE',
          old: { status: 'OPEN' },
          new: { status: 'COMPLETE' },
          user,
        },
      ],
    ]);
  });

  it('releasing a held job puts it back where it was, with one event; sending the same status again leaves none', async () => {
    const { tx, record, service } = make({ status: CrmRecordStatus.ON_HOLD });
    // A held job is released, not edited back to Open.
    await expect(
      service.update('w1', { status: 'OPEN' }, user),
    ).rejects.toThrow('on hold');
    expect(record).not.toHaveBeenCalled();
    const answer = await service.release('w1', {}, user);
    expect(answer.data.status).toBe('IN_PROGRESS');
    expect(record.mock.calls).toEqual([
      [
        tx,
        {
          type: 'WORK_ORDER',
          id: 'w1',
          action: 'RELEASE',
          old: { status: 'ON_HOLD' },
          new: { status: 'IN_PROGRESS' },
          user,
        },
      ],
    ]);
    const open = make();
    await open.service.update('w1', { status: 'OPEN' }, user);
    expect(open.record).not.toHaveBeenCalled();
  });

  it('refused actions leave no event', async () => {
    const done = make({ status: CrmRecordStatus.COMPLETE });
    await expect(
      done.service.hold('w1', { reason: 'X' }, user),
    ).rejects.toThrow();
    await expect(
      done.service.cancel('w1', { reason: 'X' }, user),
    ).rejects.toThrow();
    await expect(
      done.service.update('w1', { status: 'COMPLETE' }, user),
    ).rejects.toThrow();
    const open = make();
    await expect(
      open.service.hold('w1', { reason: ' ' }, user),
    ).rejects.toThrow();
    open.preview(true);
    const answer = await open.service.cancel('w1', { reason: 'X' }, user);
    expect(answer.data.ok).toBe(false);
    for (const { record, tx } of [done, open]) {
      expect(record).not.toHaveBeenCalled();
      expect(tx.workOrder.update).not.toHaveBeenCalled();
    }
  });
});

describe('the job packet pay summary', () => {
  // Everything here is made up.
  const job = {
    id: 'w1',
    code: '99000001',
    status: CrmRecordStatus.COMPLETE,
    submissionNumber: 'S-1',
    customer: { id: 'c1', name: 'TEST CO' },
    dispatchAssignments: [],
    salesTickets: [],
    closeoutReviews: [],
    requiredForms: [],
    createdAt: day('2026-01-02'),
    updatedAt: day('2026-01-02'),
  };
  const client = {
    phone: '432-555-0111',
    payroll: { matched: true, checks_matched: 1, gross_pay: 4321 },
  };
  const writes: string[] = [];
  const prisma = new Proxy(
    {},
    {
      get: (_, model: string) =>
        model === '$queryRaw'
          ? (sql: TemplateStringsArray) =>
              Promise.resolve(
                sql.join?.('').includes('payroll_summary') ? [client] : [],
              )
          : new Proxy(
              {},
              {
                get: (__, method: string) => () => {
                  if (/create|update|delete|upsert/.test(method))
                    writes.push(`${model}.${method}`);
                  if (model === 'workOrder' && /^find(First|Unique)/.test(method))
                    return Promise.resolve(job);
                  if (method === 'count') return Promise.resolve(0);
                  return Promise.resolve(/^find(First|Unique)/.test(method) ? null : []);
                },
              },
            ),
    },
  );
  const packet = async (admin?: boolean) =>
    (await new WorkOrdersService(prisma as never, null as never, null as never, null as never, null as never, null as never, null as never, null as never).jobPacket('w1', admin)).data;

  it('is there for an admin at once, unlogged, and missing for everyone else', async () => {
    expect((await packet(true)).payrollSummary).toMatchObject({ grossPay: 4321 });
    const other = await packet();
    expect(other.payrollSummary).toBeNull();
    expect(JSON.stringify(other)).not.toContain('4321');
    expect(writes).toEqual([]);
  });

  it('gives the contact phone in full to everyone', async () => {
    expect((await packet()).jobInfo.phone).toBe('432-555-0111');
  });
});
