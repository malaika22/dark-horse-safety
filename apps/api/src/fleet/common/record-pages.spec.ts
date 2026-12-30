import type { PrismaService } from '../../prisma/prisma.service';
import { recordPages } from './record-pages';

const customer = { id: 'c-job', name: 'Example Oil LLC' };

/** One job, one customer and one employee on file, a current truck, an old one and a meter. */
function db(sites: Array<{ id: string }> = []) {
  const rows = (sql: string) => {
    if (sql.includes('"Customer"')) return [{ name: 'example oil', id: 'c-1' }];
    if (sql.includes('"Employee"')) return [{ name: 'ana lee', id: 'e-1' }];
    if (sql.includes('"FleetAssetProfile"')) return [{ code: 'DHS-9' }, { code: 'M-1' }];
    return [{ name: 'DHS-1', listed: true }, { name: 'DHS-9', listed: false }];
  };
  const findSites = jest.fn().mockResolvedValue(sites);
  return {
    findSites,
    prisma: {
      $queryRaw: (strings: TemplateStringsArray) => Promise.resolve(rows(strings.join('?'))),
      employee: { findMany: () => Promise.resolve([]) },
      workOrder: { findFirst: ({ where }: { where: { code: string } }) => Promise.resolve(where.code === '46000001' ? { id: 'w-1', customer } : null) },
      location: { findMany: findSites },
    } as unknown as PrismaService,
  };
}

describe('recordPages', () => {
  it('gives the page of each job, customer, truck, asset and person that is on file', async () => {
    const { prisma } = db();
    const pages = await recordPages(prisma, { job: '46000001', customer: 'Example Oil', assets: ['DHS-1', 'DHS-9', 'M-1'], people: ['Ana Lee'] });
    expect(pages).toEqual({
      job: '/operations/work-orders/w-1',
      customer: '/crm/accounts/c-1',
      jobCustomer: null,
      site: null,
      // An old truck number is only in the asset list.
      assets: { 'DHS-1': '/fleet/trucks/DHS-1', 'DHS-9': '/fleet/assets/DHS-9', 'M-1': '/fleet/assets/M-1' },
      people: { 'Ana Lee': '/hr/employees/e-1' },
    });
  });

  it('gives no page for what is not on file, and names the customer of the job when the written name is not one', async () => {
    const { prisma } = db();
    const pages = await recordPages(prisma, { job: '46000001', customer: 'Ex. Oil', assets: ['X-7', '—', null], people: ['Somebody Else', ''] });
    expect(pages).toMatchObject({ customer: null, jobCustomer: { name: 'Example Oil LLC', href: '/crm/accounts/c-job' }, assets: {}, people: {} });
    expect((await recordPages(prisma, { job: '99', customer: '—' })).job).toBeNull();
  });

  it('links a site only when its own customer is known and has one site with the name', async () => {
    const one = db([{ id: 's-1' }]);
    expect((await recordPages(one.prisma, { customer: 'Example Oil', site: 'Pad 4' })).site).toBe('/crm/locations/s-1');
    expect((await recordPages(db([{ id: 's-1' }, { id: 's-2' }]).prisma, { customer: 'Example Oil', site: 'Pad 4' })).site).toBeNull();
    const none = db([{ id: 's-1' }]);
    expect((await recordPages(none.prisma, { customer: 'Unknown', site: 'Pad 4' })).site).toBeNull();
    expect(none.findSites).not.toHaveBeenCalled();
  });
});
