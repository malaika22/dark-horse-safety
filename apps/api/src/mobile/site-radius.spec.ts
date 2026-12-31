import type { PrismaService } from '../prisma/prisma.service';
import { siteClockIn, siteRadiusFt } from './site-radius';

const site = (geofenceRadius: string | null) => ({ id: 's1', customerId: 'c1', geofenceRadius });
const db = (radius: { siteRule?: string; customerRule?: string; customer?: string }) =>
  ({
    routeRule: {
      findFirst: ({ where }: { where: { locationId: string | null } }) => {
        const geofenceRadius = where.locationId ? radius.siteRule : radius.customerRule;
        return Promise.resolve(geofenceRadius === undefined ? null : { id: where.locationId ? 'site' : 'customer', geofenceRadius });
      },
    },
    customer: { findUnique: () => Promise.resolve({ clockInRadius: radius.customer ?? null }) },
  }) as unknown as PrismaService;

describe('the clock-in radius of a site', () => {
  it('comes from the site rule, the site, the customer rule, the customer, in that order, else 500 ft', async () => {
    const all = { siteRule: '100', customerRule: '300', customer: '400' };
    const from = async (radius: Parameters<typeof db>[0], own: string | null) => {
      const { ft, source } = await siteClockIn(db(radius), site(own));
      return `${source} ${ft}`;
    };
    expect(await from(all, '200')).toBe('SITE_RULE 100');
    expect(await from({ ...all, siteRule: undefined }, '200')).toBe('SITE 200');
    expect(await from({ ...all, siteRule: 'any' }, null)).toBe('CUSTOMER_RULE 300');
    expect(await from({ customer: '1 MI' }, null)).toBe('CUSTOMER 5280');
    expect(await from({}, null)).toBe('DEFAULT 500');
  });

  it('is what the phone gets, also without a site', async () => {
    expect(await siteRadiusFt(db({ customerRule: '300' }), site(null))).toBe(300);
    expect(await siteRadiusFt(db({}), null)).toBe(500);
  });
});
