import { SupervisorRoutingService } from './supervisor-routing.service';

describe('SupervisorRoutingService', () => {
  it('with no routes, counts staff without a supervisor as unrouted', async () => {
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([{ k: 'GONE, PERSON' }]),
      supervisorRoute: { findMany: jest.fn().mockResolvedValue([]) },
      employee: {
        count: jest.fn().mockResolvedValue(17),
        findMany: jest.fn().mockResolvedValue([{ supervisorId: 's1' }, { supervisorId: 's1' }, { supervisorId: 's2' }]),
      },
    };
    const { data } = await new SupervisorRoutingService(prisma as never).kpi();
    expect(data).toMatchObject({ supervisors: 2, members: 3, unrouted: 17, unroutedMeta: 'No supervisor set', regionsMeta: 'No regions set' });
    // Counted like the Employees page: "no recent paycheck" payroll people are not current staff.
    expect(prisma.employee.count.mock.calls[0][0].where.NOT).toContainEqual({ code: { startsWith: 'PAY-' }, displayName: { in: ['GONE, PERSON'] } });
  });

  it('refuses a supervisor who is not current staff', async () => {
    const prisma = { $queryRaw: jest.fn().mockResolvedValue([]), employee: { findFirst: jest.fn().mockResolvedValue(null) } };
    await expect(new SupervisorRoutingService(prisma as never).create({ name: 'North', supervisorEmployeeId: 'e9' })).rejects.toThrow('current employee');
    expect(prisma.employee.findFirst.mock.calls[0][0].where).toMatchObject({ id: 'e9', status: 'ACTIVE', archivedAt: null });
  });

  it('saves a route without made-up escalation, coverage or approvals', async () => {
    const create = jest.fn().mockImplementation(({ data }) => ({ ...data, id: 'r1', supervisorEmployee: null }));
    const prisma = { supervisorRoute: { count: jest.fn().mockResolvedValue(0), findFirst: jest.fn().mockResolvedValue(null), create } };
    const { data } = await new SupervisorRoutingService(prisma as never).create({ name: 'North crew', code: 'SR-001' });
    expect(create.mock.calls[0][0].data).toMatchObject({ escalatesTo: '', escalateDelay: '', coverageWindow: '', approvesTimeEdit: false, approvesTimeOff: false });
    expect(data.escalateLabel).toBe('—');
    expect(data.coverageWindow).toBeNull();
  });
});
