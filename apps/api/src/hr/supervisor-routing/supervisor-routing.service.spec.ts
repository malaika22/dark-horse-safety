import { SupervisorRoutingService } from './supervisor-routing.service';

describe('SupervisorRoutingService', () => {
  it('with no routes, counts staff without a supervisor as unrouted', async () => {
    const prisma = {
      supervisorRoute: { findMany: jest.fn().mockResolvedValue([]) },
      employee: {
        count: jest.fn().mockResolvedValue(76),
        findMany: jest.fn().mockResolvedValue([{ supervisorId: 's1' }, { supervisorId: 's1' }, { supervisorId: 's2' }]),
      },
    };
    const { data } = await new SupervisorRoutingService(prisma as never).kpi();
    expect(data).toMatchObject({ supervisors: 2, members: 3, unrouted: 76, unroutedMeta: 'No supervisor set', regionsMeta: 'No regions set' });
  });

  it('saves a route without made-up escalation, coverage or approvals', async () => {
    const create = jest.fn().mockImplementation(({ data }) => ({ ...data, id: 'r1', supervisorEmployee: null }));
    const prisma = { supervisorRoute: { count: jest.fn().mockResolvedValue(0), findFirst: jest.fn().mockResolvedValue(null), create } };
    const { data } = await new SupervisorRoutingService(prisma as never).create({ name: 'North crew' });
    expect(create.mock.calls[0][0].data).toMatchObject({ escalatesTo: '', escalateDelay: '', coverageWindow: '', approvesTimeEdit: false, approvesTimeOff: false });
    expect(data.escalateLabel).toBe('—');
    expect(data.coverageWindow).toBeNull();
  });
});
