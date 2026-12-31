import type { PrismaService } from '../prisma/prisma.service';
import { DEFAULT_GEOFENCE_FT, effectiveRadius, parseRadiusFt } from '../common/utils/geofence-radius.util';

/** Where a site's radius comes from, in the order they are tried. */
const SOURCES = ['SITE_RULE', 'SITE', 'CUSTOMER_RULE', 'CUSTOMER'] as const;
const RULE = {
  id: true, code: true, routeLabel: true, locationId: true, geofenceRadius: true, gpsRequired: true, clockInWindow: true, routeFrom: true, expectedTravelTime: true,
} as const;
type Site = { id: string; customerId: string; geofenceRadius: string | null };

/** What applies when somebody clocks in at a site, resolved the same way CRM Route Rules shows it. */
export async function siteClockIn(prisma: PrismaService, loc: Site) {
  const [siteRule, customerRule, customer] = await Promise.all([
    prisma.routeRule.findFirst({ where: { locationId: loc.id, archivedAt: null }, orderBy: { updatedAt: 'desc' }, select: RULE }),
    prisma.routeRule.findFirst({ where: { customerId: loc.customerId, locationId: null, archivedAt: null }, orderBy: { updatedAt: 'desc' }, select: RULE }),
    prisma.customer.findUnique({ where: { id: loc.customerId }, select: { clockInRadius: true } }),
  ]);
  const values = [siteRule?.geofenceRadius, loc.geofenceRadius, customerRule?.geofenceRadius, customer?.clockInRadius] as const;
  return {
    ...effectiveRadius(...values),
    source: SOURCES[values.findIndex((value) => parseRadiusFt(value))] ?? ('DEFAULT' as const),
    /** The route rule of the site, else the one for all sites of its customer. */
    rule: siteRule ?? customerRule,
  };
}

/** The site's geofence in feet. */
export const siteRadiusFt = async (prisma: PrismaService, loc: Site | null) => (loc ? (await siteClockIn(prisma, loc)).ft : DEFAULT_GEOFENCE_FT);
