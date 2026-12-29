"use client";

import * as React from "react";
import type * as Leaflet from "leaflet";
import "leaflet/dist/leaflet.css";
import "leaflet.markercluster/dist/MarkerCluster.css";
import "./leaflet-theme.css";
import { cn } from "@dark-horse-safety/ui";

type LeafletLib = typeof Leaflet;
export type LatLng = { lat: number; lng: number };

export const METERS_PER_MILE = 1609.344;
const PERMIAN: [number, number] = [31.9, -102.3];

// shortcut: Esri's keyless public tile service. Fine for internal use; get an Esri developer key
// (or switch provider) before heavy production traffic.
const ESRI = "https://server.arcgisonline.com/ArcGIS/rest/services";
const ESRI_ATTRIBUTION = "Tiles © Esri — Esri, Maxar, Earthstar Geographics, HERE, OpenStreetMap contributors";
const BASE_LAYERS = {
  Satellite: [`${ESRI}/World_Imagery/MapServer/tile/{z}/{y}/{x}`, 19],
  Streets: [`${ESRI}/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}`, 16],
} as const;
const LABELS_URL = `${ESRI}/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}`;

let leafletPromise: Promise<LeafletLib> | null = null;

/** Leaflet touches `window` on import, so load it only in the browser. */
function loadLeaflet() {
  leafletPromise ??= (async () => {
    const L = (await import("leaflet")).default;
    // markercluster is a UMD plugin that attaches itself to the global `L`.
    (window as unknown as { L: LeafletLib }).L = L;
    await import("leaflet.markercluster");
    return L;
  })();
  return leafletPromise;
}

function useLeafletMap(
  ref: React.RefObject<HTMLDivElement | null>,
  baseLayer: keyof typeof BASE_LAYERS,
) {
  const [ready, setReady] = React.useState<{ L: LeafletLib; map: Leaflet.Map } | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    let map: Leaflet.Map | null = null;
    let observer: ResizeObserver | null = null;
    void loadLeaflet().then((L) => {
      const el = ref.current;
      if (cancelled || !el) return;
      // A click focuses the map, and the browser scrolls a partly hidden map fully into view; the
      // target then slides out from under the cursor and the click is lost. Focus it first, unscrolled.
      el.addEventListener("pointerdown", () => el.focus({ preventScroll: true }), true);
      // Wheel zoom only after the user clicks into the map, so page scrolling isn't hijacked.
      // fadeAnimation off: with it on, Leaflet can leave a stretched tile from the previous zoom
      // on screen after a big jump (e.g. search) until the map is moved again.
      map = L.map(el, {
        center: PERMIAN,
        zoom: 7,
        scrollWheelZoom: false,
        worldCopyJump: true,
        fadeAnimation: false,
      });
      map.on("click focus", () => map?.scrollWheelZoom.enable());
      map.on("mouseout blur", () => map?.scrollWheelZoom.disable());
      // Each base map gets the place-name/road label overlay on top.
      const layers = Object.fromEntries(
        Object.entries(BASE_LAYERS).map(([name, [url, maxNativeZoom]]) => [
          name,
          L.layerGroup([
            L.tileLayer(url, { attribution: ESRI_ATTRIBUTION, maxNativeZoom, maxZoom: 20 }),
            L.tileLayer(LABELS_URL, { maxNativeZoom: 16, maxZoom: 20 }),
          ]),
        ]),
      );
      layers[baseLayer]?.addTo(map);
      L.control.layers(layers, undefined, { position: "topleft" }).addTo(map);
      observer = new ResizeObserver(() => map?.invalidateSize());
      observer.observe(el);
      setReady({ L, map });
    });
    return () => {
      cancelled = true;
      observer?.disconnect();
      map?.remove();
      setReady(null);
    };
  }, [ref, baseLayer]);

  return ready;
}

/** Keep the latest callback without re-binding Leaflet handlers each render. */
function useLatest<T>(value: T) {
  const ref = React.useRef(value);
  React.useLayoutEffect(() => {
    ref.current = value;
  });
  return ref;
}

function round5(n: number) {
  return Number(n.toFixed(5));
}

/** Point on the circle's east edge, where the resize handle sits. */
function eastEdge(center: LatLng, miles: number): [number, number] {
  const meters = miles * METERS_PER_MILE;
  return [center.lat, center.lng + meters / (111_320 * Math.cos((center.lat * Math.PI) / 180))];
}

const MIN_RADIUS_MI = 0.05;
const RING_MIN_ZOOM = 12;
const MAX_RADIUS_MI = 50;

/**
 * One site on a real map: pin + geofence circle. When `editable`, the pin drags, the white
 * handle on the circle edge resizes the radius, and clicking the map places the pin.
 */
export function SitePickerMap({
  coords,
  radiusMiles,
  editable = false,
  onMove,
  onRadiusChange,
  onRadiusCommit,
  className,
  children,
}: {
  coords: LatLng | null;
  radiusMiles: number;
  editable?: boolean;
  onMove?: (coords: LatLng) => void;
  /** Fires while the radius handle is dragged. */
  onRadiusChange?: (miles: number) => void;
  /** Fires once when the radius drag ends. */
  onRadiusCommit?: (miles: number) => void;
  className?: string;
  children?: React.ReactNode;
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  const ready = useLeafletMap(ref, "Satellite");
  const layers = React.useRef<{
    pin: Leaflet.Marker;
    circle: Leaflet.Circle;
    handle: Leaflet.Marker | null;
  } | null>(null);
  // What we last reported upward, so echoes of our own drags don't re-zoom the map.
  const emitted = React.useRef<{ lat: number; lng: number; miles: number } | null>(null);
  const resizing = React.useRef(false);
  const cb = useLatest({ onMove, onRadiusChange, onRadiusCommit, editable });

  // Click to place the pin.
  React.useEffect(() => {
    if (!ready || !editable) return;
    const onClick = (e: Leaflet.LeafletMouseEvent) => {
      cb.current.onMove?.({ lat: round5(e.latlng.lat), lng: round5(e.latlng.lng) });
    };
    ready.map.on("click", onClick);
    return () => {
      ready.map.off("click", onClick);
    };
  }, [ready, editable, cb]);

  React.useEffect(() => {
    if (!ready) return;
    const { L, map } = ready;
    if (!coords) {
      if (layers.current) {
        layers.current.pin.remove();
        layers.current.circle.remove();
        layers.current.handle?.remove();
        layers.current = null;
      }
      map.setView(PERMIAN, 7);
      return;
    }

    const miles = Math.min(MAX_RADIUS_MI, Math.max(MIN_RADIUS_MI, radiusMiles));
    if (!layers.current) {
      const circle = L.circle([coords.lat, coords.lng], {
        radius: miles * METERS_PER_MILE,
        color: "#60A5FA",
        weight: 2,
        dashArray: "6 6",
        fillColor: "#3B82F6",
        fillOpacity: 0.12,
        interactive: false,
      }).addTo(map);
      const pin = L.marker([coords.lat, coords.lng], {
        draggable: editable,
        autoPan: true,
        keyboard: editable,
        title: editable ? "Drag to move the site" : undefined,
        icon: L.divIcon({ className: "", html: '<span class="dhs-pin"></span>', iconSize: [18, 18] }),
      }).addTo(map);
      let handle: Leaflet.Marker | null = null;
      if (editable) {
        handle = L.marker(eastEdge(coords, miles), {
          draggable: true,
          title: "Drag to resize the radius",
          icon: L.divIcon({ className: "", html: '<span class="dhs-handle"></span>', iconSize: [16, 16] }),
        }).addTo(map);
        handle.on("dragstart", () => {
          resizing.current = true;
        });
        handle.on("drag", () => {
          const center = pin.getLatLng();
          const next = Math.min(
            MAX_RADIUS_MI,
            Math.max(MIN_RADIUS_MI, map.distance(center, handle!.getLatLng()) / METERS_PER_MILE),
          );
          circle.setRadius(next * METERS_PER_MILE);
          emitted.current = { lat: round5(center.lat), lng: round5(center.lng), miles: next };
          cb.current.onRadiusChange?.(next);
        });
        handle.on("dragend", () => {
          resizing.current = false;
          const center = pin.getLatLng();
          const next = circle.getRadius() / METERS_PER_MILE;
          handle!.setLatLng(eastEdge(center, next));
          emitted.current = { lat: round5(center.lat), lng: round5(center.lng), miles: next };
          cb.current.onRadiusCommit?.(next);
        });
      }
      pin.on("drag", () => {
        const at = pin.getLatLng();
        circle.setLatLng(at);
        handle?.setLatLng(eastEdge(at, circle.getRadius() / METERS_PER_MILE));
      });
      pin.on("dragend", () => {
        const at = pin.getLatLng();
        const next = { lat: round5(at.lat), lng: round5(at.lng) };
        emitted.current = { ...next, miles: circle.getRadius() / METERS_PER_MILE };
        cb.current.onMove?.(next);
      });
      layers.current = { pin, circle, handle };
    } else {
      layers.current.pin.setLatLng([coords.lat, coords.lng]);
      layers.current.circle.setLatLng([coords.lat, coords.lng]);
      layers.current.circle.setRadius(miles * METERS_PER_MILE);
      const handle = layers.current.handle;
      // Don't yank the handle away from the cursor while it's being dragged.
      if (handle && !resizing.current) handle.setLatLng(eastEdge(coords, miles));
    }

    const last = emitted.current;
    const isEcho =
      last &&
      last.lat === round5(coords.lat) &&
      last.lng === round5(coords.lng) &&
      Math.abs(last.miles - radiusMiles) < 0.051;
    if (!isEcho) {
      map.fitBounds(layers.current.circle.getBounds(), { padding: [40, 40], maxZoom: 16 });
    }
  }, [ready, coords?.lat, coords?.lng, radiusMiles, editable, cb]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className={cn("relative isolate overflow-hidden rounded-xl border border-[#2D2D30]", className)}>
      <div
        ref={ref}
        className="dhs-map absolute inset-0"
        role="application"
        aria-label={editable ? "Site location map. Drag the pin to move the site." : "Site location map"}
      />
      {children}
    </div>
  );
}

export type MapPinSpec = {
  id: string;
  lat: number;
  lng: number;
  label: string;
  color: string;
  /** A person is a round pin holding `text` (initials), a site a diamond that is never clustered. Left out: a dot. */
  shape?: "person" | "site";
  text?: string;
  /** Draw a real-size geofence circle around the pin. */
  ringMeters?: number;
  ringColor?: string;
  flagCount?: number;
};

function escapeHtml(text: string) {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function pinHtml(pin: MapPinSpec, selected: boolean) {
  const flag = pin.flagCount ? `<span class="dhs-flag">${Number(pin.flagCount)}</span>` : "";
  return `<span class="dhs-${pin.shape ?? "dot"}${selected ? " dhs-dot-selected" : ""}" style="background:${escapeHtml(pin.color)}">${escapeHtml(pin.text ?? "")}</span>${flag}`;
}

const pinIcon = (L: LeafletLib, pin: MapPinSpec, selected: boolean) =>
  L.divIcon({ className: "", html: pinHtml(pin, selected), ...(pin.shape === "person" ? { iconSize: [28, 28], iconAnchor: [14, 36] } : { iconSize: [12, 12] }) });

/** Many sites on a real map, optionally clustered. Selection is controlled by the caller. */
export function PinsMap({
  pins,
  selectedId,
  onSelect,
  cluster = false,
  label = "Sites map",
  className,
  children,
}: {
  pins: MapPinSpec[];
  selectedId?: string | null;
  onSelect?: (id: string | null) => void;
  cluster?: boolean;
  /** For screen readers. */
  label?: string;
  className?: string;
  children?: React.ReactNode;
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  const ready = useLeafletMap(ref, "Streets");
  const markers = React.useRef(new Map<string, { marker: Leaflet.Marker; pin: MapPinSpec }>());
  const group = React.useRef<Leaflet.LayerGroup | null>(null);
  const fittedKey = React.useRef("");
  const cb = useLatest({ onSelect, selectedId });

  React.useEffect(() => {
    if (!ready) return;
    const onClick = () => cb.current.onSelect?.(null);
    ready.map.on("click", onClick);
    return () => {
      ready.map.off("click", onClick);
    };
  }, [ready, cb]);

  React.useEffect(() => {
    if (!ready) return;
    const { L, map } = ready;
    markers.current.clear();
    // Geofence rings live outside the (cluster) layer and only show once zoomed in to street
    // level, where a few-hundred-foot ring is actually visible.
    const rings = L.layerGroup();
    const syncRings = () => {
      if (map.getZoom() >= RING_MIN_ZOOM) rings.addTo(map);
      else rings.remove();
    };
    const colorOf = new Map<Leaflet.Marker, string>();
    const people = pins.some((pin) => pin.shape === "person");
    const sites = L.layerGroup();
    const layer: Leaflet.LayerGroup = cluster
      ? L.markerClusterGroup({
          chunkedLoading: true,
          showCoverageOnHover: false,
          maxClusterRadius: 45,
          iconCreateFunction: (c) => {
            const n = c.getChildCount();
            const size = n < 10 ? 30 : n < 100 ? 36 : 44;
            // A cluster takes its pins' colour only when they all share one; mixed clusters stay neutral.
            const colors = new Set(c.getAllChildMarkers().map((m) => colorOf.get(m)));
            const [only] = colors;
            const tint =
              colors.size === 1 && only
                ? `;border-color:${escapeHtml(only)};background:color-mix(in srgb, ${escapeHtml(only)} 25%, transparent)`
                : "";
            return L.divIcon({
              className: "",
              html: `<span class="dhs-cluster" style="width:${size}px;height:${size}px${tint}">${n}</span>`,
              iconSize: [size, size],
              // People stand on their point; so does a group of them.
              ...(people ? { iconAnchor: [size / 2, size + 8] as [number, number] } : {}),
            });
          },
        })
      : L.layerGroup();
    for (const pin of pins) {
      if (pin.ringMeters) {
        L.circle([pin.lat, pin.lng], {
          radius: pin.ringMeters,
          color: pin.ringColor ?? "#60A5FA",
          weight: 1.5,
          dashArray: "4 4",
          fillOpacity: 0.06,
          interactive: false,
        }).addTo(rings);
      }
      const marker = L.marker([pin.lat, pin.lng], {
        icon: pinIcon(L, pin, pin.id === cb.current.selectedId),
        keyboard: true,
        alt: pin.label,
        riseOnHover: true,
      });
      const tip = document.createElement("span");
      tip.textContent = pin.label;
      marker.bindTooltip(tip, { direction: "top", offset: [0, pin.shape === "person" ? -36 : -8], className: "dhs-tooltip" });
      marker.on("click", (e) => {
        L.DomEvent.stopPropagation(e);
        cb.current.onSelect?.(cb.current.selectedId === pin.id ? null : pin.id);
      });
      colorOf.set(marker, pin.color);
      marker.addTo(pin.shape === "site" ? sites : layer);
      markers.current.set(pin.id, { marker, pin });
    }
    sites.addTo(map);
    layer.addTo(map);
    group.current = layer;
    map.on("zoomend", syncRings);

    // Re-fit only when the set of sites changes (e.g. a search), not on every data refresh.
    const key = pins.map((p) => p.id).join("|");
    if (key !== fittedKey.current) {
      fittedKey.current = key;
      if (pins.length) {
        map.fitBounds(L.latLngBounds(pins.map((p) => [p.lat, p.lng] as [number, number])), {
          padding: [30, 30],
          maxZoom: 14,
        });
      }
    }
    syncRings();
    return () => {
      map.off("zoomend", syncRings);
      rings.remove();
      sites.remove();
      layer.remove();
    };
  }, [ready, pins, cluster, cb]);

  // Highlight the selected pin and bring it into view.
  const previous = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!ready) return;
    for (const id of [previous.current, selectedId ?? null]) {
      const hit = id ? markers.current.get(id) : undefined;
      if (hit) {
        hit.marker.setIcon(pinIcon(ready.L, hit.pin, id === selectedId));
      }
    }
    previous.current = selectedId ?? null;
    const hit = selectedId ? markers.current.get(selectedId) : undefined;
    if (!hit) return;
    const layer = group.current as Leaflet.MarkerClusterGroup | null;
    const center = () => ready.map.panTo(hit.marker.getLatLng());
    if (layer && "zoomToShowLayer" in layer && layer.hasLayer(hit.marker)) {
      layer.zoomToShowLayer(hit.marker, center);
    } else {
      center();
    }
  }, [ready, selectedId, pins]);

  return (
    <div className={cn("relative isolate overflow-hidden", className)}>
      <div ref={ref} className="dhs-map absolute inset-0" role="application" aria-label={label} />
      {children}
    </div>
  );
}
