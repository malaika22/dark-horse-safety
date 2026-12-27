import { NetSuiteCustomerMappingService } from './netsuite-customer-mapping.service';

describe('NetSuite customer mapping Code sort', () => {
  const codes = ['10054', '219', 'NM-2', '3', '10514', 'NM-10'];
  const row = (code: string) => ({
    id: `id-${code}`, code, name: code, customerType: null, netsuiteId: null, netsuiteLastSyncAt: null,
    netsuiteLastResult: null, netsuiteSyncError: null, netsuiteAutoExport: false, accountOwnerName: null, assignedRep: null,
  });
  const prisma = {
    customer: {
      findMany: jest.fn(async (args: { where: { id?: { in: string[] } } }) =>
        args.where.id ? codes.filter((c) => args.where.id!.in.includes(`id-${c}`)).map(row) : codes.map((c) => ({ id: `id-${c}`, code: c }))),
    },
  };
  const service = new NetSuiteCustomerMappingService(prisma as never);

  it('orders codes by number and pages after sorting', async () => {
    const first = await service.list({ sort: 'code', direction: 'asc', page: 1, pageSize: 4 } as never);
    expect(first.data.items.map((r) => r.code)).toEqual(['3', '219', '10054', '10514']);
    expect(first.data.total).toBe(6);
    const second = await service.list({ sort: 'code', direction: 'asc', page: 2, pageSize: 4 } as never);
    expect(second.data.items.map((r) => r.code)).toEqual(['NM-2', 'NM-10']);
    const desc = await service.list({ sort: 'code', direction: 'desc', page: 1, pageSize: 2 } as never);
    expect(desc.data.items.map((r) => r.code)).toEqual(['NM-10', 'NM-2']);
  });
});
