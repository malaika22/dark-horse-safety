/** System default clock-in geofence (client answer 2026-12-22). */
export const DEFAULT_GEOFENCE_FT = 500;

const FT_PER_UNIT: Record<string, number> = { ft: 1, feet: 1, foot: 1, mi: 5280, mile: 5280, miles: 5280, m: 3.28084, meter: 3.28084, meters: 3.28084, km: 3280.84 };

/** A typed radius in feet: "500", "500 ft", "0.5 MI", "150 m", "1 km". A bare number is feet. Null when unreadable or not above 0. */
export function parseRadiusFt(raw?: string | null): number | null {
  const m = /^\s*([\d.]+)\s*([a-z]*)\s*$/i.exec((raw ?? '').replace(/,/g, ''));
  const factor = m ? FT_PER_UNIT[(m[2] || 'ft').toLowerCase()] : undefined;
  const ft = m && factor ? Number(m[1]) * factor : NaN;
  return Number.isFinite(ft) && ft > 0 ? Math.round(ft) : null;
}

/**
 * The geofence that applies to a site, most specific first: the site's route rule, the site's own radius, the
 * customer's route rule, the customer's clock-in radius, else 500 ft. The first readable value wins.
 */
export function effectiveRadius(siteRule?: string | null, site?: string | null, customerRule?: string | null, customer?: string | null) {
  for (const raw of [siteRule, site, customerRule, customer]) {
    const ft = parseRadiusFt(raw);
    if (ft) return { raw: raw!.trim(), ft };
  }
  return { raw: `${DEFAULT_GEOFENCE_FT} FT`, ft: DEFAULT_GEOFENCE_FT };
}
