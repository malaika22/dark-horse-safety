import { yardDayRangeWhere } from '../../common/utils/yard-time.util';
import { TasksService } from './tasks.service';

describe('task list', () => {
  const setup = () => {
    const prisma = {
      $transaction: jest.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
      crmTask: { count: jest.fn(async () => 0), findMany: jest.fn(async () => []) },
    };
    const where = () => (prisma.crmTask.findMany.mock.calls[0] as unknown as [{ where: { AND: unknown[] } }])[0].where.AND;
    return { prisma, where, service: new TasksService(prisma as never, {} as never) };
  };

  it('limits due dates to the yard days asked for (the calendar range)', async () => {
    const { service, where } = setup();
    await service.list({ from: '2026-04-01', to: '2026-04-30' } as never);
    expect(where()).toContainEqual(yardDayRangeWhere('dueAt', '2026-04-01', '2026-04-30'));
  });

  it('has no due-date filter without a range', async () => {
    const { service, where } = setup();
    await service.list({} as never);
    expect(where()).toEqual([{ archivedAt: null }]);
  });
});
