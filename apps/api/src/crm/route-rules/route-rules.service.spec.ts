import { RouteRulesService } from './route-rules.service';

describe('RouteRulesService', () => {
  function make(prisma: Record<string, unknown>) {
    const codes = { next: jest.fn(async () => 'RR-1') };
    return new RouteRulesService(prisma as never, codes as never, {} as never);
  }

  it('says "system default", not the customer, when the customer has no rule or radius', async () => {
    const svc = make({
      customer: { findUnique: jest.fn(async () => ({ name: 'ACME', clockInRadius: null })) },
      routeRule: { findFirst: jest.fn(async () => null) },
    });
    const res = await svc.defaults({ customerId: 'c1' });
    expect(res.data.customerInheritedRadius).toBeNull();
    expect(res.data.inheritedFrom).toBeNull();
    expect(res.data.systemDefaultRadius).toBe('500 ft');
  });

  it('reports the customer rule radius as inherited from the customer', async () => {
    const svc = make({
      customer: { findUnique: jest.fn(async () => ({ name: 'ACME', clockInRadius: null })) },
      routeRule: { findFirst: jest.fn(async () => ({ geofenceRadius: '800 ft' })) },
    });
    const res = await svc.defaults({ customerId: 'c1' });
    expect(res.data).toMatchObject({ customerInheritedRadius: '800 ft', inheritedFrom: 'customer' });
  });

  it('creates rules with GPS optional unless the form turns it on', async () => {
    const create = jest.fn(async (args: { data: Record<string, unknown> }) => args.data);
    const svc = make({ routeRule: { create } });
    await svc.create({ customerId: 'c1', geofenceRadius: '500 ft' });
    expect(create.mock.calls[0][0].data.gpsRequired).toBe(false);
    await svc.create({ customerId: 'c1', geofenceRadius: '500 ft', gpsRequired: true });
    expect(create.mock.calls[1][0].data.gpsRequired).toBe(true);
  });

  it('shows sites with no rule as GPS optional on the map, matching the system default', async () => {
    const svc = make({
      routeRule: { findMany: jest.fn(async () => []) },
      location: {
        findMany: jest.fn(async () => [
          { id: 'l1', name: 'A', customerId: 'c1', latitude: 31, longitude: -102, geofenceRadius: null, gpsRequired: false, customer: { name: 'ACME' }, status: 'ACTIVE', gpsStatus: 'Set' },
        ]),
      },
      gpsFlag: { findMany: jest.fn(async () => []) },
    });
    const res = await svc.overview();
    expect(res.data.mapSites[0]).toMatchObject({ ruleSource: 'SYSTEM_DEFAULT', gpsMode: 'optional' });
    expect(res.data.systemDefault).toMatchObject({ detail: '500 FT · GPS OPTIONAL', gpsRequired: false });
  });
});
