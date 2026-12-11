"use client";

import * as React from "react";
import { cn } from "@dark-horse-safety/ui";
import { toastApiError } from "@/lib/toast";
import { SitePickerMap } from "@/features/maps/site-maps";
import {
  formatRadiusLabel,
  parseLatLng,
  parseRadiusMiles,
  type SiteCoords,
} from "./customer-site-location";

type PlaceInfo = {
  county?: string | null;
  state?: string | null;
  city?: string | null;
};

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
    address?: {
      county?: string;
      state?: string;
      city?: string;
      town?: string;
      village?: string;
      "ISO3166-2-lvl4"?: string;
    };
  };
  const county =
    data.address?.county?.replace(/\s+County$/i, "") ?? null;
  const city =
    data.address?.city ??
    data.address?.town ??
    data.address?.village ??
    null;
  let state = data.address?.state ?? null;
  const iso = data.address?.["ISO3166-2-lvl4"];
  if (iso?.includes("-")) state = iso.split("-")[1] ?? state;
  if (state && state.length > 2) {
    const map: Record<string, string> = {
      Texas: "TX",
      "New Mexico": "NM",
      Oklahoma: "OK",
    };
    state = map[state] ?? state;
  }
  return { county, state, city };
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
  if (!res.ok) return null;
  const rows = (await res.json()) as {
    lat: string;
    lon: string;
    address?: { county?: string; state?: string; "ISO3166-2-lvl4"?: string };
  }[];
  const row = rows[0];
  if (!row) return null;
  const lat = Number(row.lat);
  const lng = Number(row.lon);
  const place = await reverseGeocode(lat, lng);
  return { lat, lng, ...place };
}

/** GPS search + map + auto county/state — Figma Add Location. */
export function LocationGpsPanel({
  latitude,
  longitude,
  radiusRaw,
  county,
  state,
  onCoordsChange,
  onRadiusChange,
  onPlaceChange,
}: {
  latitude?: number | null;
  longitude?: number | null;
  radiusRaw?: string | null;
  county?: string | null;
  state?: string | null;
  onCoordsChange?: (coords: SiteCoords) => void;
  onRadiusChange?: (miles: number, label: string) => void;
  onPlaceChange?: (place: PlaceInfo) => void;
}) {
  const [coords, setCoords] = React.useState<SiteCoords | null>(
    latitude != null && longitude != null
      ? { lat: latitude, lng: longitude }
      : null,
  );
  const [radiusMiles, setRadiusMiles] = React.useState(
    parseRadiusMiles(radiusRaw),
  );
  const [search, setSearch] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [autoCounty, setAutoCounty] = React.useState(false);
  const [autoState, setAutoState] = React.useState(false);

  React.useEffect(() => {
    if (latitude != null && longitude != null) {
      setCoords({ lat: latitude, lng: longitude });
    } else {
      setCoords(null);
    }
  }, [latitude, longitude]);

  React.useEffect(() => {
    setRadiusMiles(parseRadiusMiles(radiusRaw));
  }, [radiusRaw]);

  const coordLabel = coords
    ? `${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)}`
    : "No coordinates set";
  const radiusLabel = formatRadiusLabel(radiusMiles);

  async function applyPlace(next: SiteCoords, place?: PlaceInfo | null) {
    setCoords(next);
    onCoordsChange?.(next);
    let resolved = place;
    if (!resolved?.county && !resolved?.state) {
      try {
        resolved = await reverseGeocode(next.lat, next.lng);
      } catch {
        resolved = null;
      }
    }
    if (resolved?.county || resolved?.state) {
      if (resolved.county) setAutoCounty(true);
      if (resolved.state) setAutoState(true);
      onPlaceChange?.(resolved);
    }
  }

  async function applySearch() {
    if (!search.trim()) return;
    setBusy(true);
    try {
      const found = await searchPlace(search.trim());
      if (!found) {
        toastApiError(new Error("No results for that search"));
        return;
      }
      await applyPlace(
        { lat: found.lat, lng: found.lng },
        { county: found.county, state: found.state },
      );
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  function useCurrentLocation() {
    if (!navigator.geolocation) {
      toastApiError(new Error("Geolocation is not available"));
      return;
    }
    setBusy(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        void applyPlace({
          lat: Number(pos.coords.latitude.toFixed(4)),
          lng: Number(pos.coords.longitude.toFixed(4)),
        }).finally(() => setBusy(false));
      },
      (err) => {
        setBusy(false);
        toastApiError(err);
      },
      { enableHighAccuracy: true, timeout: 12000 },
    );
  }

  return (
    <div className="space-y-4">
      <div>
        <p className="font-sans text-[13px] font-normal uppercase text-[#E4E4E7]">
          Add Coordinates
        </p>
        <p className="mt-0.5 font-sans text-[12px] uppercase text-[#71717B]">
          Coordinate format: Decimal Degrees (DD) · Pasted DMS accepted
        </p>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative min-w-0 flex-1">
          <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[#71717B]">
            ⌕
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
            placeholder="Search address or paste coordinates (DD or DMS)"
            className="h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] pr-3 pl-9 font-sans text-[13px] uppercase text-[#E4E4E7] outline-none placeholder:text-[#3F3F46] focus:border-[#3F3F46] disabled:opacity-60"
          />
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={useCurrentLocation}
          className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3.5 font-sans text-[12px] uppercase text-[#E4E4E7] hover:bg-[#27272A] disabled:opacity-60"
        >
          <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-[#3B82F6]/30 text-[12px] text-[#93C5FD]">
            ●
          </span>
          Use My Current Location
        </button>
      </div>

      <SitePickerMap
        editable
        coords={coords}
        radiusMiles={radiusMiles}
        onMove={(next) => void applyPlace(next)}
        onRadiusChange={setRadiusMiles}
        onRadiusCommit={(miles) => onRadiusChange?.(miles, formatRadiusLabel(miles))}
        className="h-[280px] sm:h-[340px]"
      >
        <div className="pointer-events-none absolute bottom-3 left-3 z-[1000] rounded-md bg-black/70 px-2 py-1.5 font-sans text-[12px] uppercase text-[#E4E4E7]">
          {coords
            ? `${coordLabel} · Drag pin to move · Drag white handle to resize ${radiusLabel}`
            : "Search, use current location, or click the map to drop a pin"}
        </div>
      </SitePickerMap>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <div className="space-y-1.5">
          <span className="font-sans text-[12px] uppercase text-[#71717B]">
            Location & Radius
          </span>
          <div className="flex h-10 items-center gap-2 rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3">
            <span className="h-2 w-2 rounded-full bg-[#EF4444]" />
            <span className="truncate font-sans text-[12px] uppercase text-[#E4E4E7]">
              {coordLabel} · {radiusLabel}
            </span>
          </div>
        </div>
        <div className="space-y-1.5">
          <span className="font-sans text-[12px] uppercase text-[#71717B]">
            County
          </span>
          <div className="relative flex h-10 items-center rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 pr-14">
            <span className="truncate font-sans text-[12px] uppercase text-[#E4E4E7]">
              {county || "—"}
            </span>
            {autoCounty && county ? (
              <span className="absolute top-1/2 right-2 -translate-y-1/2 rounded bg-[#166534] px-1.5 py-0.5 font-sans text-[12px] uppercase text-[#05DF72]">
                Auto
              </span>
            ) : null}
          </div>
        </div>
        <div className="space-y-1.5">
          <span className="font-sans text-[12px] uppercase text-[#71717B]">
            State
          </span>
          <div className="relative flex h-10 items-center rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 pr-14">
            <span className="truncate font-sans text-[12px] uppercase text-[#E4E4E7]">
              {state || "—"}
            </span>
            {autoState && state ? (
              <span className="absolute top-1/2 right-2 -translate-y-1/2 rounded bg-[#166534] px-1.5 py-0.5 font-sans text-[12px] uppercase text-[#05DF72]">
                Auto
              </span>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

export function AutoBadge({ show }: { show?: boolean }) {
  if (!show) return null;
  return (
    <span
      className={cn(
        "rounded bg-[#166534] px-1.5 py-0.5 font-sans text-[12px] uppercase text-[#05DF72]",
      )}
    >
      Auto
    </span>
  );
}
