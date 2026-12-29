import { ConflictException } from '@nestjs/common';
import { CrmRecordStatus } from '@prisma/client';
import { jobRange, maskLast4, WorkOrdersService } from './work-orders.service';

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

  it('maskLast4 keeps only the last 4 digits', () => {
    expect(maskLast4('(432) 555-0148')).toBe('•••• 0148');
    expect(maskLast4('12')).toBe('••••••');
    expect(maskLast4('  ')).toBeNull();
    expect(maskLast4(null)).toBeNull();
  });
});

describe('WorkOrdersService read-only history', () => {
  const make = (status: CrmRecordStatus) => {
    const prisma = {
      workOrder: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'w1',
          code: '46006747',
          status,
          notes: null,
        }),
        update: jest.fn(),
      },
    };
    return {
      prisma,
      service: new WorkOrdersService(
        prisma as never,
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
      formsCompletedAt: day('2026-01-07'),
      crewAssignedAt: null,
      ...row,
    };
    const tx = {
      workOrder: {
        findUnique: jest.fn().mockResolvedValue(existing),
        update: jest.fn(({ data }: { data: object }) =>
          Promise.resolve({ ...existing, ...data }),
        ),
      },
      dispatchAssignment: {
        count: jest.fn().mockResolvedValue(0),
        updateMany: jest.fn(),
      },
      workOrderAsset: { count: jest.fn().mockResolvedValue(0) },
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
    );
    const preview = (blocked: boolean) =>
      jest.spyOn(service, 'cancelPreview').mockResolvedValue({
        data: {
          blocked,
          technicianCount: 2,
          hoursLabel: '0.0 H',
          purchaseOrders: [],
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

  it('approving leaves one event; other edits leave none', async () => {
    const { tx, record, service } = make();
    await service.update('w1', { title: 'QA' }, user);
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

  it('taking a job off hold leaves one event; sending the same status again leaves none', async () => {
    const { tx, record, service } = make({ status: CrmRecordStatus.ON_HOLD });
    await service.update('w1', { status: 'OPEN' }, user);
    expect(record.mock.calls).toEqual([
      [
        tx,
        {
          type: 'WORK_ORDER',
          id: 'w1',
          action: 'STATUS',
          old: { status: 'ON_HOLD' },
          new: { status: 'OPEN' },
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
