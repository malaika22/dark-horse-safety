import { ConflictException } from '@nestjs/common';
import { CrmRecordStatus } from '@prisma/client';
import { jobRange, maskLast4, WorkOrdersService } from './work-orders.service';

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
        findUnique: jest
          .fn()
          .mockResolvedValue({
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
      service: new WorkOrdersService(prisma as never, {} as never, {} as never),
    };
  };

  it('refuses hold and cancel on a completed work order', async () => {
    const { prisma, service } = make(CrmRecordStatus.COMPLETE);
    await expect(service.hold('w1', { reason: 'X' })).rejects.toBeInstanceOf(
      ConflictException,
    );
    await expect(service.cancel('w1', { reason: 'X' })).rejects.toBeInstanceOf(
      ConflictException,
    );
    await expect(
      service.update('w1', { status: 'COMPLETE' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.workOrder.update).not.toHaveBeenCalled();
  });

  it('refuses a second hold', async () => {
    const { service } = make(CrmRecordStatus.ON_HOLD);
    await expect(service.hold('w1', { reason: 'X' })).rejects.toThrow(
      'already on hold',
    );
  });
});
