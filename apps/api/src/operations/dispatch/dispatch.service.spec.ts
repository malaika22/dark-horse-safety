import { DispatchAssignmentStatus } from '@prisma/client';
import {
  buildGateList,
  DispatchService,
  onTimeOff,
  parseDay,
} from './dispatch.service';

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

  const none = {
    formsCompletedAt: null,
    equipmentAssignedAt: null,
    eligibilityVerifiedAt: null,
    crewAssignedAt: null,
  };
  const status = (g: ReturnType<typeof buildGateList>) =>
    Object.fromEntries(g.map((x) => [x.key, x.status]));

  it('uses filed forms and fleet assets on imported jobs, else "Not checked"', () => {
    expect(
      status(
        buildGateList({
          ...none,
          imported: true,
          certBlocked: 0,
          formsFiled: 2,
          assetsLinked: 1,
        }),
      ),
    ).toEqual({
      certifications: 'MET',
      customerRequests: 'NOT_CHECKED',
      assetReadiness: 'MET',
      requiredForms: 'MET',
    });
    expect(
      status(
        buildGateList({
          ...none,
          imported: true,
          certBlocked: 0,
          formsFiled: 0,
          assetsLinked: 0,
        }),
      ),
    ).toEqual({
      certifications: 'MET',
      customerRequests: 'NOT_CHECKED',
      assetReadiness: 'NOT_CHECKED',
      requiredForms: 'NOT_CHECKED',
    });
  });

  it('keeps the platform flags for jobs made in the app', () => {
    expect(
      status(
        buildGateList({
          ...none,
          imported: false,
          certBlocked: 1,
          formsFiled: 0,
          assetsLinked: 0,
        }),
      ),
    ).toEqual({
      certifications: 'BLOCKED',
      customerRequests: 'WARNING',
      assetReadiness: 'WARNING',
      requiredForms: 'BLOCKED',
    });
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
    };
    const prisma = {
      ...tx,
      $transaction: (work: (client: typeof tx) => unknown) => work(tx),
    };
    const record = jest.fn();
    return {
      tx,
      record,
      service: new DispatchService(prisma as never, { record } as never),
    };
  };

  it('leaves one event on the job, in the same transaction', async () => {
    const { tx, record, service } = make(DispatchAssignmentStatus.CONFLICT);
    await service.override('d1', { reason: ' CREW SHORT ' }, user);
    expect(record.mock.calls).toEqual([
      [
        tx,
        {
          type: 'WORK_ORDER',
          id: 'w1',
          action: 'OVERRIDE',
          old: { dispatchStatus: 'CONFLICT', conflict: 'OVERLAP' },
          new: {
            dispatchStatus: 'POSTED',
            conflict: null,
            assignmentId: 'd1',
            technician: 'Q. TECH',
          },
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
