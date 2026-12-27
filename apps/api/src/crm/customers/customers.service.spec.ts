import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CustomersService } from './customers.service';
import { CustomerListQueryDto } from './dto/customer.dto';

const service = (prisma: unknown) => new CustomersService(prisma as never, {} as never, {} as never, {} as never);

describe('customer rep filter', () => {
  it.each(['STEVEN', 'RUBY GARCIA CANDIS RUIZ', '6b1f1f0e-3c2a-4f6e-9a55-0a2c4f7e8b11', 'unassigned'])(
    'accepts %s (a user id, a rep name, or "unassigned")',
    async (assignedRepId) => {
      const errors = await validate(plainToInstance(CustomerListQueryDto, { assignedRepId }));
      expect(errors).toEqual([]);
    },
  );

  it('filters a rep name on accountOwnerName for customers with no user, and "unassigned" on neither', async () => {
    const where = async (q: Partial<CustomerListQueryDto>) =>
      (await (service({}) as unknown as { where(q: CustomerListQueryDto): Promise<{ AND: unknown[] }> }).where(q as CustomerListQueryDto)).AND;
    expect(await where({ assignedRepId: 'STEVEN' })).toContainEqual({
      OR: [{ assignedRepId: 'STEVEN' }, { assignedRepId: null, accountOwnerName: { equals: 'STEVEN', mode: 'insensitive' } }],
    });
    expect(await where({ assignedRepId: 'unassigned' })).toContainEqual({ assignedRepId: null, accountOwnerName: null });
  });

  it('"Req. forms" filters on form rules, not customer requirements', async () => {
    const { AND } = await (service({}) as unknown as { where(q: object): Promise<{ AND: unknown[] }> }).where({ hasFormRules: 'yes' });
    expect(AND).toContainEqual({ formRules: { some: { archivedAt: null } } });
  });

  it('a phone typed as shown matches by digits', async () => {
    const queryRaw = jest.fn(async () => [{ id: 'c9' }]);
    const { AND } = await (service({ $queryRaw: queryRaw }) as unknown as { where(q: object): Promise<{ AND: unknown[] }> }).where({ q: '(432) 563' });
    expect(queryRaw).toHaveBeenCalled();
    expect(JSON.stringify(AND)).toContain('{"id":{"in":["c9"]}}');
  });
});

describe('customer detail', () => {
  const customer = {
    id: 'c2',
    name: 'PERMIAN',
    contacts: [],
    locations: [],
    salesTickets: [],
    _count: { contacts: 116, locations: 952, pricingRules: 23, requirements: 0, formRules: 0, routeRules: 0 },
  };
  const prisma = {
    customer: {
      findUnique: jest.fn(async () => customer),
      findFirst: jest.fn(async (args: { orderBy: Array<{ name: string }> }) =>
        args.orderBy[0].name === 'desc' ? { id: 'c1' } : null,
      ),
    },
    workOrder: { count: jest.fn(async () => 0) },
    location: { count: jest.fn(async () => 940) },
    customerRequirement: { count: jest.fn(async () => 0) },
  };

  it('returns real totals beside the capped lists, and its neighbours by name', async () => {
    const { data } = await service(prisma).getById('c2');
    expect(data._count).toEqual(customer._count);
    expect(data.activeLocations).toBe(940);
    expect(data.neighbors).toEqual({ prevId: 'c1', nextId: null });
    const args = (prisma.customer.findUnique.mock.calls as unknown as Array<[{ include: Record<string, { take?: number }> }]>)[0][0];
    expect(args.include.contacts.take).toBe(50);
    expect(args.include.locations.take).toBe(50);
  });

  it('pages past equal names by id', async () => {
    await service(prisma).neighbors('c2', 'PERMIAN');
    const [prev, next] = prisma.customer.findFirst.mock.calls.slice(-2) as unknown as Array<[{ where: unknown }]>;
    expect(prev[0].where).toEqual({ archivedAt: null, OR: [{ name: { lt: 'PERMIAN' } }, { name: 'PERMIAN', id: { lt: 'c2' } }] });
    expect(next[0].where).toEqual({ archivedAt: null, OR: [{ name: { gt: 'PERMIAN' } }, { name: 'PERMIAN', id: { gt: 'c2' } }] });
  });
});
