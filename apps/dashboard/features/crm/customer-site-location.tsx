"use client";

import * as React from "react";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { useCrmLookups, lookupOptions } from "@/lib/use-crm-lookups";
import { SitePickerMap } from "@/features/maps/site-maps";

export type SiteCoords = { lat: number; lng: number };

type PlaceInfo = {
  county?: string | null;
  state?: string | null;
  displayName?: string | null;
};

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

async function reverseGeocode(lat: number, lng: number): Promise<PlaceInfo> {
  const url = new URL("https://nominatim.openstreetmap.org/reverse");
  url.searchParams.set("lat", String(lat));
  url.searchParams.set("lon", String(lng));
  url.searchParams.set("format", "json");
  url.searchParams.set("addressdetails", "1");
  const res = await fetch(url.toString(), {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) throw new Error("Reverse geocode failed");
  const data = (await res.json()) as {
    display_name?: string;
    address?: {
      county?: string;
      state?: string;
      city?: string;
      town?: string;
      "ISO3166-2-lvl4"?: string;
    };
  };
  const county =
    data.address?.county?.replace(/\s+County$/i, "") ??
    data.address?.city ??
    data.address?.town ??
    null;
  let state = data.address?.state ?? null;
  const iso = data.address?.["ISO3166-2-lvl4"];
  if (iso?.includes("-")) state = iso.split("-")[1] ?? state;
  if (state && state.length > 2) {
    const map: Record<string, string> = {
      Texas: "TX",
      "New Mexico": "NM",
      Oklahoma: "OK",
      Louisiana: "LA",
    };
    state = map[state] ?? state;
  }
  return { county, state, displayName: data.display_name ?? null };
}

async function searchPlace(query: string): Promise<(SiteCoords & PlaceInfo) | null> {
  const coords = parseLatLng(query);
  if (coords) {
    const place = await reverseGeocode(coords.lat, coords.lng);
    return { ...coords, ...place };
  }
  const url = new URL("https://nominatim.openstreetmap.org/search");
  url.searchParams.set("q", query);
  url.searchParams.set("format", "json");
  url.searchParams.set("addressdetails", "1");
  url.searchParams.set("limit", "1");
  const res = await fetch(url.toString(), {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) throw new Error("Search failed");
  const rows = (await res.json()) as Array<{
    lat: string;
    lon: string;
    display_name?: string;
    address?: {
      county?: string;
      state?: string;
      city?: string;
      "ISO3166-2-lvl4"?: string;
    };
  }>;
  const hit = rows[0];
  if (!hit) return null;
  const lat = Number(hit.lat);
  const lng = Number(hit.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const county =
    hit.address?.county?.replace(/\s+County$/i, "") ?? hit.address?.city ?? null;
  let state = hit.address?.state ?? null;
  const iso = hit.address?.["ISO3166-2-lvl4"];
  if (iso?.includes("-")) state = iso.split("-")[1] ?? state;
  if (state && state.length > 2) {
    const map: Record<string, string> = {
      Texas: "TX",
      "New Mexico": "NM",
      Oklahoma: "OK",
      Louisiana: "LA",
    };
    state = map[state] ?? state;
  }
  return {
    lat,
    lng,
    county,
    state,
    displayName: hit.display_name ?? null,
  };
}

function SearchIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="11" cy="11" r="6.5" stroke="currentColor" strokeWidth="1.75" />
      <path d="M16 16l4.5 4.5" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
    </svg>
  );
}

function LocationDotIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="4.5" fill="#3B82F6" />
      <circle cx="12" cy="12" r="8.5" stroke="#3B82F6" strokeWidth="2" opacity="0.35" />
    </svg>
  );
}

function ChevronDownIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M6 9l6 6 6-6" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function FieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="mb-1 font-sans text-[12px] uppercase tracking-[-0.01em] text-[#71717B]">
      {children}
    </p>
  );
}

export function CustomerSiteLocationPanel({
  latitude,
  longitude,
  radiusRaw,
  county: countyProp,
  state: stateProp,
  minBillableBlock: minBillableProp,
  autoFlagNoShow: autoFlagProp,
  onCoordsChange,
  onRadiusChange,
  onPlaceChange,
  onMetricsChange,
}: {
  latitude?: number | null;
  longitude?: number | null;
  radiusRaw?: string | null;
  county?: string | null;
  state?: string | null;
  minBillableBlock?: string | null;
  autoFlagNoShow?: string | null;
  onCoordsChange?: (coords: SiteCoords) => void | Promise<void>;
  onRadiusChange?: (miles: number, label: string) => void | Promise<void>;
  onPlaceChange?: (place: PlaceInfo) => void | Promise<void>;
  onMetricsChange?: (patch: {
    clockInRadius?: string;
    minBillableBlock?: string;
    autoFlagNoShow?: string;
  }) => void | Promise<void>;
}) {
  const [coords, setCoords] = React.useState<SiteCoords | null>(
    latitude != null && longitude != null
      ? { lat: latitude, lng: longitude }
      : null,
  );
  const [radiusMiles, setRadiusMiles] = React.useState(parseRadiusMiles(radiusRaw));
  const [radiusInput, setRadiusInput] = React.useState(radiusRaw?.trim() ?? "");
  const [minBillable, setMinBillable] = React.useState(minBillableProp ?? "");
  const [autoFlag, setAutoFlag] = React.useState(autoFlagProp ?? "");
  const { lookups } = useCrmLookups({ includeLocations: false });
  const autoFlagOptions = lookupOptions(lookups, "autoFlagNoShow");
  const [county, setCounty] = React.useState(countyProp ?? "");
  const [state, setState] = React.useState(stateProp ?? "");
  const [search, setSearch] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [geoBusy, setGeoBusy] = React.useState(false);
  React.useEffect(() => {
    setCoords(
      latitude != null && longitude != null
        ? { lat: latitude, lng: longitude }
        : null,
    );
  }, [latitude, longitude]);

  React.useEffect(() => {
    const miles = parseRadiusMiles(radiusRaw);
    setRadiusMiles(miles);
    setRadiusInput(radiusRaw?.trim() ?? "");
  }, [radiusRaw]);

  React.useEffect(() => {
    setMinBillable(minBillableProp ?? "");
  }, [minBillableProp]);

  React.useEffect(() => {
    setAutoFlag(autoFlagProp ?? "");
  }, [autoFlagProp]);

  React.useEffect(() => {
    setCounty(countyProp ?? "");
    setState(stateProp ?? "");
  }, [countyProp, stateProp]);

  const coordLabel = coords
    ? `${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)}`
    : "No coordinates set";
  const radiusLabel = formatRadiusLabel(radiusMiles);

  async function applyPlace(next: SiteCoords, place?: PlaceInfo | null) {
    setCoords(next);
    await onCoordsChange?.(next);
    if (place?.county || place?.state) {
      if (place.county) setCounty(place.county);
      if (place.state) setState(place.state);
      await onPlaceChange?.(place);
      return;
    }
    try {
      setGeoBusy(true);
      const resolved = await reverseGeocode(next.lat, next.lng);
      if (resolved.county) setCounty(resolved.county);
      if (resolved.state) setState(resolved.state);
      await onPlaceChange?.(resolved);
    } catch {
      /* offline / rate limit — keep previous county/state */
    } finally {
      setGeoBusy(false);
    }
  }

  async function commitRadius(miles: number) {
    // Down to 100 ft: the 500 ft default and smaller pads must be settable.
    const clamped = Math.max(100 / 5280, Math.min(50, miles));
    const label = formatRadiusLabel(clamped);
    setRadiusMiles(clamped);
    setRadiusInput(label);
    await onRadiusChange?.(clamped, label);
    await onMetricsChange?.({ clockInRadius: label });
  }

  async function applySearch() {
    const q = search.trim();
    if (!q) return;
    setBusy(true);
    try {
      const hit = await searchPlace(q);
      if (!hit) {
        toastApiError(new Error("No location found for that search"));
        return;
      }
      await applyPlace(
        { lat: Number(hit.lat.toFixed(4)), lng: Number(hit.lng.toFixed(4)) },
        hit,
      );
      toastSuccess("Location updated");
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  function useCurrentLocation() {
    if (!navigator.geolocation) {
      toastApiError(new Error("Geolocation is not supported in this browser"));
      return;
    }
    setBusy(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        void (async () => {
          try {
            await applyPlace({
              lat: Number(pos.coords.latitude.toFixed(4)),
              lng: Number(pos.coords.longitude.toFixed(4)),
            });
            toastSuccess("Using your current location");
          } finally {
            setBusy(false);
          }
        })();
      },
      () => {
        setBusy(false);
        toastApiError(new Error("Couldn't access your location"));
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  }

  return (
    <div className="space-y-5">
      {/* Metrics */}
      <div>
        <FieldLabel>Metrics</FieldLabel>
        <div className="mt-1 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <FieldLabel>Max Clock-In Radius</FieldLabel>
            <input
              value={radiusInput}
              onChange={(e) => setRadiusInput(e.target.value)}
              onBlur={() => {
                // Only save a radius the user typed; never write the default by focusing the field.
                if (!radiusInput.trim() || radiusInput.trim() === (radiusRaw ?? "").trim()) return;
                void commitRadius(parseRadiusMiles(radiusInput));
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  (e.target as HTMLInputElement).blur();
                }
              }}
              className="h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none focus:border-[#27272A]"
              placeholder="500 FT (DEFAULT)"
            />
          </div>
          <div>
            <FieldLabel>Min Billable Block</FieldLabel>
            <input
              value={minBillable}
              onChange={(e) => setMinBillable(e.target.value)}
              onBlur={() => {
                void onMetricsChange?.({
                  minBillableBlock: minBillable.trim() || undefined,
                });
              }}
              className="h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none focus:border-[#27272A]"
              placeholder="Not set"
            />
          </div>
          <div>
            <FieldLabel>Auto-Flag No-Show</FieldLabel>
            <div className="relative">
              <select
                value={autoFlag}
                onChange={(e) => {
                  const next = e.target.value;
                  setAutoFlag(next);
                  void onMetricsChange?.({ autoFlagNoShow: next });
                }}
                className="h-10 w-full appearance-none rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 pr-8 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none focus:border-[#27272A]"
              >
                {/* Nothing set: show that, not the first option. */}
                {!autoFlag ? (
                  <option value="" className="bg-[#18181B]">
                    —
                  </option>
                ) : null}
                {autoFlagOptions.map((o) => (
                  <option key={o.value} value={o.value} className="bg-[#18181B]">
                    {o.label}
                  </option>
                ))}
              </select>
              <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[#71717B]">
                <ChevronDownIcon />
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Site location */}
      <div>
        <FieldLabel>Site Location</FieldLabel>
        <p className="mt-0.5 font-sans text-[12px] uppercase tracking-[-0.01em] text-[#71717B]">
          Coordinate Format: Decimal Degrees (DD) · Pasted DMS Accepted
        </p>

        <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative min-w-0 flex-1">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#71717B]">
              <SearchIcon />
            </span>
            <input
              type="search"
              value={search}
              disabled={busy}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void applySearch();
                }
              }}
              placeholder="Search Address Or Paste Coordinates (DD Or DMS)"
              className="h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] pl-9 pr-3 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none placeholder:text-[#3F3F46] focus:border-[#27272A] disabled:opacity-60"
            />
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={useCurrentLocation}
            className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3.5 font-sans text-[12px] uppercase text-[#E4E4E7] transition-colors hover:bg-[#27272A] disabled:opacity-60"
          >
            <LocationDotIcon />
            Use My Current Location
          </button>
        </div>

        <SitePickerMap
          editable
          coords={coords}
          radiusMiles={radiusMiles}
          onMove={(next) => void applyPlace(next)}
          onRadiusChange={(miles) => {
            setRadiusMiles(miles);
            setRadiusInput(formatRadiusLabel(miles));
          }}
          onRadiusCommit={(miles) => void commitRadius(miles)}
          className="mt-3 h-[300px] sm:h-[360px]"
        >
          <div className="pointer-events-none absolute bottom-3 left-3 z-[1000] rounded-md bg-[#0D0D0D]/85 px-2.5 py-1.5 font-sans text-[12px] uppercase text-[#C8C8C8]">
            {coords
              ? "Drag Pin To Move · Drag White Handle To Resize Radius"
              : "Search, use current location, or click the map to drop a pin"}
          </div>
        </SitePickerMap>

        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <FieldLabel>Location &amp; Radius</FieldLabel>
            <div className="flex h-10 items-center gap-2 rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3">
              <span className="h-2 w-2 shrink-0 rounded-full bg-[#EF4444]" />
              <span className="truncate font-sans text-[12px] uppercase text-[#E4E4E7]">
                {coordLabel} · {radiusLabel}
              </span>
            </div>
          </div>
          <div>
            <FieldLabel>County</FieldLabel>
            <div className="flex h-10 items-center justify-between gap-2 rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3">
              <span className="truncate font-sans text-[12px] uppercase text-[#E4E4E7]">
                {geoBusy ? "…" : county.trim() || "—"}
              </span>
              <span className="shrink-0 rounded bg-[#166534]/35 px-1.5 py-0.5 font-sans text-[12px] font-normal uppercase text-[#4ADE80]">
                Auto
              </span>
            </div>
          </div>
          <div>
            <FieldLabel>State</FieldLabel>
            <div className="flex h-10 items-center justify-between gap-2 rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3">
              <span className="truncate font-sans text-[12px] uppercase text-[#E4E4E7]">
                {geoBusy ? "…" : state.trim() || "—"}
              </span>
              <span className="shrink-0 rounded bg-[#166534]/35 px-1.5 py-0.5 font-sans text-[12px] font-normal uppercase text-[#4ADE80]">
                Auto
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
