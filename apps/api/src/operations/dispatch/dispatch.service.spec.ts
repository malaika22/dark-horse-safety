import { DispatchAssignmentStatus } from '@prisma/client';
import { onTimeOff, type Check } from './checks';
import { DispatchChecks } from './checks.service';
import { DispatchService, parseDay, shownAssignment } from './dispatch.service';

describe('dispatch helpers', () => {
  it('reads a yard day as the UTC midnight @db.Date columns use', () => {
    expect(parseDay('2026-09-14')?.toISOString()).toBe(
      '2026-09-14T00:00:00.000Z',
    );
    // 8:30 pm Sunday in Texas is Monday in UTC: the yard day wins.
    expect(parseDay('2027-01-04T02:30:00.000Z')?.toISOString()).toBe(
      '2027-01-03T00:00:00.000Z',
    );
    expect(parseDay('')).toBeNull();
    expect(() => parseDay('14/09/2026')).toThrow();
  });

  it('counts single-day and last-day time off', () => {
    const d = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);
    expect(
      onTimeOff(
        { startDate: d('2026-09-15'), endDate: d('2026-09-15') },
        '2026-09-15',
      ),
    ).toBe(true);
    expect(
      onTimeOff(
        { startDate: d('2026-09-14'), endDate: d('2026-09-16') },
        '2026-09-16',
      ),
    ).toBe(true);
    expect(
      onTimeOff(
        { startDate: d('2026-09-14'), endDate: d('2026-09-16') },
        '2026-09-17',
      ),
    ).toBe(false);
  });
});

describe('what a card says', () => {
  it('is "completed" on a finished job and "cancelled" on a cancelled one, never the last answer', () => {
    expect(shownAssignment('ACCEPTED', 'IN_PROGRESS')).toBe('ACCEPTED');
    expect(shownAssignment('ACCEPTED', 'COMPLETE')).toBe('COMPLETED');
    expect(shownAssignment('POSTED', 'ARCHIVED')).toBe('CANCELLED');
  });
  it('still says who declined or was replaced', () => {
    expect(shownAssignment('DECLINED', 'COMPLETE')).toBe('DECLINED');
    expect(shownAssignment('REASSIGNED', 'COMPLETE')).toBe('REASSIGNED');
  });
});

describe('DispatchService override history', () => {
  const user = {
    id: 'u1',
    email: 'qa@qa.invalid',
    role: 'SUPERVISOR',
    status: 'ACTIVE',
  };
  const make = (status: DispatchAssignmentStatus) => {
    const row = {
      id: 'd1',
      workOrderId: 'w1',
      status,
      conflictLabel: 'OVERLAP',
      scheduledDate: new Date('2026-09-14T00:00:00.000Z'),
      employeeId: 'e1',
      truckName: null,
      employee: { id: 'e1', firstName: 'Qa', lastName: 'Tech' },
      workOrder: { id: 'w1', code: 'QA-1', status: 'OPEN', recordKind: null, customer: { name: 'QA' } },
    };
    let saved: object = row;
    const tx = {
      dispatchAssignment: {
        findUnique: jest.fn().mockResolvedValue(row),
        updateMany: jest.fn(({ data }: { data: object }) => {
          saved = { ...row, ...data };
          return Promise.resolve({ count: 1 });
        }),
        findUniqueOrThrow: jest.fn(() => Promise.resolve(saved)),
      },
      employee: { findMany: jest.fn().mockResolvedValue([]) },
      user: { findUnique: jest.fn().mockResolvedValue(null) },
      globalDefaults: { findUnique: jest.fn().mockResolvedValue(null) },
      workOrder: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'w1', code: 'QA-1' }) },
    };
    const prisma = {
      ...tx,
      $transaction: (work: (client: typeof tx) => unknown) => work(tx),
    };
    const record = jest.fn();
    const checks = new DispatchChecks(prisma as never, { record } as never, {} as never);
    const block: Check = { key: 'TIME_OFF', ref: 't1', about: 'PERSON', outcome: 'BLOCK', text: 'Q. Tech has approved time off.', href: null };
    // The lock and the second look are tried in test/dispatch-rules.spec.ts.
    jest.spyOn(checks, 'lockPeople').mockResolvedValue();
    jest.spyOn(checks, 'check').mockResolvedValue([[block, { ...block, key: 'TRUCK', outcome: 'WARNING' }]]);
    return {
      tx,
      record,
      service: new DispatchService(prisma as never, { record } as never, checks, {} as never),
    };
  };

  it('leaves one event on the job and one on the person, in the same transaction', async () => {
    const { tx, record, service } = make(DispatchAssignmentStatus.CONFLICT);
    await service.override('d1', { reason: ' CREW SHORT ' }, user);
    expect(record.mock.calls).toEqual([
      [
        tx,
        {
          type: 'WORK_ORDER',
          id: 'w1',
          action: 'OVERRIDE',
          // The words of what stops it now, not the old label.
          old: { dispatchStatus: 'CONFLICT', conflict: 'Q. Tech has approved time off.' },
          new: {
            dispatchStatus: 'POSTED',
            conflict: null,
            assignmentId: 'd1',
            technician: 'Q. TECH',
            employeeId: 'e1',
            day: '2026-09-14',
            // Read back when the job is posted or released, so nobody is asked twice.
            blocks: ['TIME_OFF:t1'],
          },
          reason: 'CREW SHORT',
          user,
        },
      ],
      // The person's own history. No truck was on it, so no truck gets a line.
      [
        tx,
        {
          type: 'EMPLOYEE',
          id: 'e1',
          action: 'OVERRIDE',
          old: { conflict: 'Q. Tech has approved time off.' },
          new: { job: 'QA-1', jobId: 'w1', day: '2026-09-14' },
          reason: 'CREW SHORT',
          user,
        },
      ],
    ]);
  });

  it('leaves none when it is refused', async () => {
    const declined = make(DispatchAssignmentStatus.DECLINED);
    await expect(
      declined.service.override('d1', { reason: 'X' }, user),
    ).rejects.toThrow();
    const noReason = make(DispatchAssignmentStatus.CONFLICT);
    await expect(
      noReason.service.override('d1', { reason: ' ' }, user),
    ).rejects.toThrow('Reason is required');
    for (const { record, tx } of [declined, noReason]) {
      expect(record).not.toHaveBeenCalled();
      expect(tx.dispatchAssignment.updateMany).not.toHaveBeenCalled();
    }
  });
});
