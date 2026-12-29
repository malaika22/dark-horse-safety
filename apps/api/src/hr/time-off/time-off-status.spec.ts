import { BadRequestException } from '@nestjs/common';
import { TimeOffService } from './time-off.service';
import { NO_APPROVAL_RECORDED, WAITING_FOR_DECISION, coverNeededWhere, shownStatus, statusWhere } from './time-off-status';

// Made-up people and dates.
const row = (over: Record<string, unknown> = {}) => ({
  id: 'r1',
  employeeId: 'e1',
  employee: { id: 'e1', code: 'PAY-T', firstName: 'Test', lastName: 'Person', displayName: null, crew: null },
  type: 'PTO',
  status: 'PENDING',
  startDate: new Date('2024-06-06T00:00:00.000Z'),
  endDate: new Date('2024-06-07T00:00:00.000Z'),
  requestedLabel: '2024-06-01',
  requestedAt: new Date('2024-06-01T00:00:00.000Z'),
  createdAt: new Date('2024-06-01T00:00:00.000Z'),
  updatedAt: new Date('2024-06-01T00:00:00.000Z'),
  dayCount: 2,
  hoursRequested: 0,
  adminNote: null,
  archivedAt: null,
  ...over,
});

const service = (found: ReturnType<typeof row>) => {
  const updateMany = jest.fn((_: unknown) => Promise.resolve({ count: 1 }));
  const prisma = {
    timeOffRequest: { findUnique: () => Promise.resolve(found), updateMany },
    employee: { findMany: () => Promise.resolve([]) },
    $transaction: (work: (tx: unknown) => unknown) => work(prisma),
  };
  return { off: new TimeOffService(prisma as never), updateMany };
};

describe('which time-off requests wait for a decision', () => {
  it('shows an old form without an approval as history, and everything else by its status', () => {
    for (const adminNote of ['HANDOFF', 'HANDOFF-GAP|123']) {
      expect(shownStatus({ status: 'PENDING', adminNote })).toBe(NO_APPROVAL_RECORDED);
      expect(shownStatus({ status: 'APPROVED', adminNote })).toBe('APPROVED');
    }
    expect(shownStatus({ status: 'PENDING', adminNote: null })).toBe('PENDING');
    expect(shownStatus({ status: 'PENDING', adminNote: 'A note' })).toBe('PENDING');
  });

  it('filters waiting requests and old forms apart; a request with no note still counts as waiting', () => {
    expect(statusWhere('PENDING')).toBe(WAITING_FOR_DECISION);
    expect(WAITING_FOR_DECISION).toEqual({
      archivedAt: null,
      status: 'PENDING',
      OR: [{ adminNote: null }, { NOT: { adminNote: { startsWith: 'HANDOFF' } } }],
    });
    expect(statusWhere(NO_APPROVAL_RECORDED)).toEqual({ status: 'PENDING', adminNote: { startsWith: 'HANDOFF' } });
    expect(statusWhere('DENIED')).toEqual({ status: 'DENIED' });
    expect(statusWhere('ANY')).toBeUndefined();
    expect(statusWhere()).toBeUndefined();
  });

  it('asks for cover only on time off that is still to come and not denied', () => {
    const today = new Date('2026-01-01T00:00:00.000Z');
    expect(coverNeededWhere(today)).toMatchObject({ status: { not: 'DENIED' }, endDate: { gte: today } });
    const { off } = service(row());
    const covers = (over: Record<string, unknown>) => off.mapRow(row(over) as never, new Date('2024-06-01T00:00:00.000Z')).coverage;
    expect(covers({})).toBe('NEEDED');
    expect(covers({ status: 'DENIED' })).toBeNull();
    expect(off.mapRow(row() as never, today).coverage).toBeNull();
  });
});

describe('deciding a request', () => {
  it('refuses an old form, whether to approve or to deny, and writes nothing', async () => {
    const { off, updateMany } = service(row({ adminNote: 'HANDOFF' }));
    await expect(off.approve('r1', {}, 'u1')).rejects.toThrow(BadRequestException);
    await expect(off.deny('r1', { reason: 'No cover' }, 'u1')).rejects.toThrow("can't be approved or denied");
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('decides a waiting request made in the app', async () => {
    const { off, updateMany } = service(row());
    await off.approve('r1', {}, 'u1');
    expect(updateMany.mock.calls[0][0]).toMatchObject({ where: { id: 'r1', ...WAITING_FOR_DECISION }, data: { status: 'APPROVED' } });
  });
});
