import { yardDayRangeWhere } from '../../common/utils/yard-time.util';
import { SalesActivitiesService } from './sales-activities.service';

/** A prisma stand-in that records the list query and answers the typed-name lookup. */
function setup(typedCodes: string[] = []) {
  const prisma = {
    $queryRaw: jest.fn(async () => typedCodes.map((code) => ({ code }))),
    $transaction: jest.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
    salesActivity: {
      count: jest.fn(async () => 0),
      findMany: jest.fn(async () => []),
    },
  };
  return { prisma, service: new SalesActivitiesService(prisma as never, {} as never, {} as never) };
}

const listArgs = (prisma: ReturnType<typeof setup>['prisma']) =>
  (prisma.salesActivity.findMany.mock.calls[0] as unknown as [{ where: { AND: unknown[] }; orderBy: unknown }])[0];

describe('sales activity list', () => {
  it('filters days in yard time, open ends reaching all data', async () => {
    const { prisma, service } = setup();
    await service.list({ from: '2020-10-19', to: '2020-10-19' } as never);
    expect(listArgs(prisma).where.AND).toContainEqual(yardDayRangeWhere('activityAt', '2020-10-19', '2020-10-19'));
  });

  it('searches the typed company and contact, the linked names and the rep', async () => {
    const { prisma, service } = setup(['SCL-301']);
    await service.list({ q: 'syensqo' } as never);
    const or = (listArgs(prisma).where.AND.at(-1) as { OR: unknown[] }).OR;
    expect(or).toContainEqual({ activityCode: { in: ['SCL-301'] } });
    expect(or).toContainEqual({ repName: { contains: 'syensqo', mode: 'insensitive' } });
    expect(or).toContainEqual({ customer: { name: { contains: 'syensqo', mode: 'insensitive' } } });
  });

  it('matches a potential score exactly', async () => {
    const { prisma, service } = setup();
    await service.list({ outcome: '3' } as never);
    expect(listArgs(prisma).where.AND).toContainEqual({ outcome: '3' });
  });

  it('sorts reps by name, with the id as a tie-break', async () => {
    const { prisma, service } = setup();
    await service.list({ sort: 'rep', direction: 'asc' } as never);
    expect(listArgs(prisma).orderBy).toEqual([{ repName: 'asc' }, { rep: { lastName: 'asc' } }, { id: 'asc' }]);
  });
});
