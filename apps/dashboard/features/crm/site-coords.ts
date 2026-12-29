export type SiteCoords = { lat: number; lng: number };

/** A site with no radius: the API's clock-in check uses 500 ft, and reads bare numbers as feet. */
const DEFAULT_RADIUS_MILES = 500 / 5280;

export function parseRadiusMiles(raw?: string | null): number {
  if (!raw) return DEFAULT_RADIUS_MILES;
  const n = Number.parseFloat(String(raw).replace(/[^0-9.]/g, ""));
  const miles = /mi/i.test(String(raw)) ? n : n / 5280;
  return Number.isFinite(miles) && miles > 0 ? miles : DEFAULT_RADIUS_MILES;
}

export function formatRadiusLabel(miles: number): string {
  if (miles < 0.5) return `${Math.round(miles * 5280)} FT`;
  const rounded = Math.round(miles * 10) / 10;
  return `${rounded % 1 === 0 ? rounded.toFixed(0) : rounded.toFixed(1)} MI`;
}

/** Accept decimal degrees or simple DMS like `31°53'50.3"N 102°04'40.4"W`. */
export function parseLatLng(input: string): SiteCoords | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const dd = trimmed.match(
    /^(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)$/,
  );
  if (dd) {
    const lat = Number(dd[1]);
    const lng = Number(dd[2]);
    if (
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      Math.abs(lat) <= 90 &&
      Math.abs(lng) <= 180
    ) {
      return { lat, lng };
    }
  }

  const dmsParts = [
    ...trimmed.matchAll(
      /(\d+)[°\s]+(\d+)['\s]+(\d+(?:\.\d+)?)["\s]*([NSEW])/gi,
    ),
  ];
  if (dmsParts.length >= 2) {
    const toDec = (m: RegExpMatchArray) => {
      const deg = Number(m[1]);
      const min = Number(m[2]);
      const sec = Number(m[3]);
      const hemi = m[4].toUpperCase();
      let v = deg + min / 60 + sec / 3600;
      if (hemi === "S" || hemi === "W") v *= -1;
      return v;
    };
    const a = toDec(dmsParts[0]);
    const b = toDec(dmsParts[1]);
    const firstHemi = dmsParts[0][4].toUpperCase();
    if (firstHemi === "E" || firstHemi === "W") return { lat: b, lng: a };
    return { lat: a, lng: b };
  }

  return null;
}
