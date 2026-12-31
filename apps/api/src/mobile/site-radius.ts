import type { PrismaService } from '../prisma/prisma.service';
import { DEFAULT_GEOFENCE_FT, effectiveRadius } from '../common/utils/geofence-radius.util';

/** The site's geofence in feet, resolved the same way CRM Route Rules shows it. */
export async function siteRadiusFt(prisma: PrismaService, loc: { id: string; customerId: string; geofenceRadius: string | null } | null) {
  if (!loc) return DEFAULT_GEOFENCE_FT;
  const [siteRule, customerRule, customer] = await Promise.all([
    prisma.routeRule.findFirst({ where: { locationId: loc.id, archivedAt: null }, orderBy: { updatedAt: 'desc' }, select: { geofenceRadius: true } }),
    prisma.routeRule.findFirst({ where: { customerId: loc.customerId, locationId: null, archivedAt: null }, orderBy: { updatedAt: 'desc' }, select: { geofenceRadius: true } }),
    prisma.customer.findUnique({ where: { id: loc.customerId }, select: { clockInRadius: true } }),
  ]);
  return effectiveRadius(siteRule?.geofenceRadius, loc.geofenceRadius, customerRule?.geofenceRadius, customer?.clockInRadius).ft;
}
