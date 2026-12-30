import {
  EDITABLE,
  PROFILE_FIELDS,
} from '../../hr/employees/restricted.service';
import {
  changedFields,
  isRestrictedField,
  RecordEventsService,
} from './record-events.service';

const user = {
  id: 'u1',
  email: 'qa@qa.invalid',
  role: 'SUPERVISOR',
  status: 'ACTIVE',
};

describe('changedFields', () => {
  it('keeps only the fields that changed', () => {
    const day = '2026-01-07T00:00:00.000Z';
    expect(
      changedFields(
        { status: 'OPEN', title: 'A', day: new Date(day), gone: null },
        { status: 'ON_HOLD', title: 'A', day: new Date(day), gone: undefined },
      ),
    ).toEqual({ old: { status: 'OPEN' }, new: { status: 'ON_HOLD' } });
  });

  it('never keeps a restricted value, also inside another field', () => {
    const fields = changedFields(
      { pay_rate: '11.11', homeAddress: null, contact: { phone: '5550101' } },
      {
        pay_rate: '22.22',
        homeAddress: 'QA STREET',
        contact: { phone: '5550102', name: 'QA' },
      },
    );
    expect(fields).toEqual({
      old: {
        pay_rate: 'changed',
        homeAddress: 'changed',
        contact: { phone: 'changed' },
      },
      new: {
        pay_rate: 'changed',
        homeAddress: 'changed',
        contact: { phone: 'changed', name: 'QA' },
      },
    });
  });

  it.each([...EDITABLE, ...Object.keys(PROFILE_FIELDS)])(
    'treats the restricted field %s as restricted',
    (name) => expect(isRestrictedField(name)).toBe(true),
  );

  it('leaves ordinary fields readable', () => {
    for (const name of ['status', 'notes', 'formsCompletedAt', 'poNumber'])
      expect(isRestrictedField(name)).toBe(false);
  });

  it('cuts long values', () => {
    const fields = changedFields(
      {},
      { notes: 'x'.repeat(2000), rows: Array(500).fill('row') },
    );
    expect(String(fields.new.notes)).toHaveLength(500);
    expect(String(fields.new.rows)).toHaveLength(500);
  });
});

describe('RecordEventsService', () => {
  /** A transaction whose rows are kept only when the callback succeeds. */
  const make = (role = 'OPERATOR') => {
    const saved: unknown[] = [];
    const prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue({
          firstName: 'Qa',
          lastName: 'Tester',
          role,
          status: 'ACTIVE',
        }),
      },
      recordEvent: { count: jest.fn(), findMany: jest.fn() },
      $transaction: async (work: unknown) => {
        if (Array.isArray(work)) return [0, []];
        const rows: unknown[] = [];
        const result = await (work as (tx: unknown) => Promise<unknown>)({
          user: prisma.user,
          recordEvent: {
            create: ({ data }: { data: unknown }) =>
              Promise.resolve(rows.push(data)),
          },
        });
        saved.push(...rows);
        return result;
      },
    };
    return {
      prisma,
      saved,
      service: new RecordEventsService(prisma as never),
    };
  };
  const event = {
    type: 'WORK_ORDER' as const,
    id: 'w1',
    action: 'HOLD',
    old: { status: 'OPEN' },
    new: { status: 'ON_HOLD' },
    reason: ' WEATHER ',
    user,
  };

  it('stores who, what and why', async () => {
    const { prisma, saved, service } = make();
    await prisma.$transaction((tx: never) => service.record(tx, event));
    expect(saved).toEqual([
      {
        recordType: 'WORK_ORDER',
        recordId: 'w1',
        action: 'HOLD',
        old: { status: 'OPEN' },
        new: { status: 'ON_HOLD' },
        reason: 'WEATHER',
        userId: 'u1',
        userName: 'Q. TESTER',
      },
    ]);
  });

  it('leaves no event when the change is rolled back', async () => {
    const { prisma, saved, service } = make();
    await expect(
      prisma.$transaction(async (tx: never) => {
        await service.record(tx, event);
        throw new Error('change failed');
      }),
    ).rejects.toThrow('change failed');
    expect(saved).toEqual([]);
  });

  it('lets office roles read a work order, and nobody an unknown type', async () => {
    await expect(
      make('OPERATOR').service.list('WORK_ORDER', 'w1', user, {}),
    ).resolves.toEqual({
      data: { items: [], page: 1, pageSize: 25, total: 0 },
    });
    await expect(
      make('TECHNICIAN').service.list('WORK_ORDER', 'w1', user, {}),
    ).rejects.toThrow('You cannot see');
    // Named time off can be in it.
    await expect(
      make('SUPERVISOR').service.list('EMPLOYEE', 'e1', user, {}),
    ).rejects.toThrow('You cannot see');
    for (const type of ['NOBODY', 'constructor'])
      await expect(
        make('ADMIN').service.list(type, 'w1', user, {}),
      ).rejects.toThrow('no history');
  });
});
