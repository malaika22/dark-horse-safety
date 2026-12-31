import { ValidationPipe } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { CustomersService } from './customers.service';
import { CreateCustomerDto, CustomerListQueryDto, UpdateCustomerDto } from './dto/customer.dto';

const service = (prisma: unknown) => new CustomersService(prisma as never, {} as never, {} as never, {} as never, { record: jest.fn() } as never);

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
  const customer = { id: 'c2', code: 'NM-QA', name: 'QA CUSTOMER', netsuiteId: null, documents: [] };
  const count = (n: number) => ({ count: jest.fn(() => n) });
  const prisma = {
    customer: {
      ...count(4),
      findUnique: jest.fn(() => customer),
      findFirst: jest.fn((args: { orderBy: Array<{ name: string }> }) =>
        args.orderBy[0].name === 'desc' ? { id: 'c1' } : null,
      ),
    },
    workOrder: {
      ...count(40),
      findMany: jest.fn(() => []),
      findFirst: jest.fn(() => null),
      aggregate: jest.fn(() => ({ _min: { serviceDate: null } })),
      groupBy: jest.fn(() => [{ locationId: 'l2', _max: { serviceDate: new Date('2026-05-01T00:00:00.000Z') } }]),
    },
    location: {
      ...count(952),
      findMany: jest.fn((args: { take?: number }) => (args.take ? [{ id: 'l1', name: 'QA PAD 1' }] : [{ id: 'l2', name: 'QA PAD 2' }])),
    },
    contact: { ...count(116), findMany: jest.fn(() => []) },
    quote: count(3),
    safetyFormSubmission: count(7),
    salesTicket: count(30),
    customerOwnedEquipment: count(14),
    salesActivity: count(2),
    crmTask: count(0),
    pricingRule: count(23),
    formRule: count(0),
    routeRule: count(0),
    customerRequirement: count(0),
    expense: count(5),
    recordEvent: count(6),
    $queryRaw: jest.fn(() => []),
  };

  it('returns what each tab holds, the sites last worked at first, and the neighbours by name', async () => {
    const { data } = await service(prisma).overview('c2');
    expect(data.counts).toMatchObject({ jobs: 40, forms: 7, tickets: 30, quotes: 3, contacts: 116, locations: 952, equipment: 14, pricingRules: 23, expenses: 5, history: 6 });
    expect(data.sites.map((s) => s.id)).toEqual(['l2', 'l1']);
    expect(data.imported).toBe(true);
    expect(data.receivable).toBeNull();
    expect(data.neighbors).toEqual({ prevId: 'c1', nextId: null, position: 5, total: 4 });
  });

  it('pages past equal names by id', async () => {
    await service(prisma).neighbors('c2', 'PERMIAN');
    const [prev, next] = prisma.customer.findFirst.mock.calls.slice(-2) as unknown as Array<[{ where: unknown }]>;
    expect(prev[0].where).toEqual({ archivedAt: null, OR: [{ name: { lt: 'PERMIAN' } }, { name: 'PERMIAN', id: { lt: 'c2' } }] });
    expect(next[0].where).toEqual({ archivedAt: null, OR: [{ name: { gt: 'PERMIAN' } }, { name: 'PERMIAN', id: { gt: 'c2' } }] });
  });
});

describe('customer tickets', () => {
  const ticket = {
    id: 't1', code: 'ST-QA-1', status: 'APPROVED', submissionNumber: '900', submittedValue: 150, adjustedValue: null, detailPacket: null,
    createdAt: new Date('2026-06-01T00:00:00.000Z'),
    workOrder: { id: 'w1', code: '460QA', submissionNumber: '900', recordKind: 'work_order', serviceDate: new Date('2026-05-01T00:00:00.000Z'), location: null },
  };
  const line = (sales_ticket: string, line_total: number) => ({ sales_ticket, item: 'QA ITEM', quantity: 1, unit_price: line_total, line_total });
  const setup = (rows: object[]) => {
    const findMany = jest.fn((args: { skip: number; take: number; where: { AND: unknown[] } }) => (args.take ? rows : []));
    const queryRaw = jest
      .fn()
      .mockResolvedValueOnce([
        { sn: '900', ticketNumbers: ['QA1', 'QA2'], ticketTotals: [{ sales_ticket: 'QA1', amount: 100 }], lines: [line('QA1', 100), line('QA2', 50)], otherDocuments: null, otherLines: null },
      ])
      .mockResolvedValueOnce([{ ticket: 'QA1', total: 90 }]);
    const prisma = {
      salesTicket: { count: jest.fn(() => 1286), findMany },
      $transaction: (list: unknown[]) => Promise.all(list),
      $queryRaw: queryRaw,
    };
    return { findMany, run: (query: object) => service(prisma).tickets('c1', query as never) };
  };

  it('pages on the server and splits a job into its tickets, each with its own total', async () => {
    const { findMany, run } = setup([ticket]);
    const { data } = await run({ page: 3, pageSize: 25 });
    expect(findMany.mock.calls[0][0]).toMatchObject({ skip: 50, take: 25 });
    expect(data.total).toBe(1286);
    expect(data.items[0]).toMatchObject({ job: { id: 'w1', code: '460QA' }, jobDate: ticket.workOrder.serviceDate });
    // The invoiced figure wins over the ticket total; without one, the lines are added up.
    expect(data.items[0].documents.map((d) => [d.number, d.total])).toEqual([['QA1', 90], ['QA2', 50]]);
  });

  it('names no work order for a ticket-only row, and keeps test jobs out', async () => {
    const { findMany, run } = setup([{ ...ticket, workOrder: { ...ticket.workOrder, recordKind: 'sales_fragment' } }]);
    const { data } = await run({ year: 2026 });
    expect(data.items[0].job).toBeNull();
    const { AND } = findMany.mock.calls[0][0].where;
    expect(AND).toContainEqual({ OR: [{ workOrderId: null }, { workOrder: { isTest: false } }] });
    expect(JSON.stringify(AND)).toContain('"gte":"2026-01-01T00:00:00.000Z","lt":"2027-01-01T00:00:00.000Z"');
  });
});

describe('saving a customer', () => {
  const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
  const parse = <T extends object>(type: new () => T, body: object) => pipe.transform(body, { type: 'body', metatype: type }) as Promise<T>;
  const operator = { id: 'u1', role: 'OPERATOR' } as AuthUser;
  // As imported: no address, terms, type, email or user rep, and another customer has the same name.
  const imported = { id: 'c1', name: 'QA TWIN', status: 'NEEDS_REVIEW', netsuiteId: '77', accountOwnerName: 'QA REP' };
  const setup = () => {
    const update = jest.fn((args: { data: Record<string, unknown> }) => Promise.resolve(args.data));
    const create = jest.fn((args: { data: Record<string, unknown> }) => Promise.resolve(args.data));
    const prisma = {
      customer: {
        findUnique: () => Promise.resolve(imported),
        findFirst: (args: { where: { name: { equals: string } } }) => Promise.resolve(args.where.name.equals.toUpperCase() === 'QA TWIN' ? { id: 'c9' } : null),
        update,
        create,
      },
      $transaction: (run: (tx: unknown) => unknown) => run(prisma),
    };
    const customers = new CustomersService(prisma as never, { next: () => Promise.resolve('CUST-QA') } as never, {} as never, {} as never, { record: jest.fn() } as never);
    return {
      update: async (body: object) => {
        await customers.update('c1', await parse(UpdateCustomerDto, body), operator);
        return update.mock.calls[0][0].data;
      },
      create: async (body: object) => {
        await customers.create(await parse(CreateCustomerDto, body), operator);
        return create.mock.calls[0][0].data;
      },
    };
  };

  it('needs only a name', async () => {
    const data = await setup().create({ name: ' QA NEW ' });
    expect(data).toMatchObject({ name: 'QA NEW', status: 'ACTIVE' });
    await expect(setup().create({ name: ' ' })).rejects.toThrow();
    await expect(setup().update({ name: null })).rejects.toThrow();
  });

  it('writes the one field that was sent and nothing else', async () => {
    expect(await setup().update({ phone: '4325550100' })).toEqual({ phone: '4325550100' });
    expect(await setup().update({ creditLimit: '$5,000' })).toEqual({ creditLimit: 5000 });
    expect(await setup().update({ msaExpiry: '2020-01-31' })).toEqual({ msaExpiry: new Date('2020-01-31') });
  });

  it('clears an emptied field, but never the status or a yes / no', async () => {
    expect(await setup().update({ paymentTerms: '', billingAddress: ' ', creditLimit: '', email: null, status: '', taxExempt: null })).toEqual({
      paymentTerms: null, billingAddress: null, creditLimit: null, email: null,
    });
  });

  it('lets a customer that shares its name with another be saved, and still refuses a taken new name', async () => {
    expect(await setup().update({ name: 'QA Twin', phone: '1' })).toEqual({ name: 'QA Twin', phone: '1' });
    await expect(setup().create({ name: 'QA TWIN' })).rejects.toThrow('already exists');
  });

  it('sets, swaps and clears the owner', async () => {
    const rep = '6b1f1f0e-3c2a-4f6e-9a55-0a2c4f7e8b11';
    expect(await setup().update({ assignedRepId: rep })).toEqual({ assignedRepId: rep });
    expect(await setup().update({ accountOwnerName: 'QA OTHER' })).toEqual({ accountOwnerName: 'QA OTHER', assignedRepId: null });
    expect(await setup().update({ assignedRepId: null, accountOwnerName: null })).toEqual({ accountOwnerName: null, assignedRepId: null });
    expect(await setup().create({ name: 'QA NEW', accountOwnerName: 'QA REP' })).toMatchObject({ accountOwnerName: 'QA REP' });
  });

  it('still checks what is filled in, and keeps the NetSuite id for managers', async () => {
    for (const bad of [{ website: 'nope' }, { netsuiteId: 'abc' }, { isnId: '1' }, { creditLimit: -1 }, { creditLimit: 'x' }, { msaExpiry: 'soon' }, { status: 'ARCHIVED' }])
      await expect(setup().update(bad)).rejects.toThrow();
    expect(await setup().update({ netsuiteId: '77' })).toEqual({ netsuiteId: '77' });
    for (const netsuiteId of ['78', '']) await expect(setup().update({ netsuiteId })).rejects.toThrow('Only admins and supervisors');
  });
});
