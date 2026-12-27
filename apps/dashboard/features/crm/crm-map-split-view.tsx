"use client";

import * as React from "react";
import {
  DashboardBadge,
  DashboardPanel,
  cn,
  type DashboardBadgeVariant,
} from "@dark-horse-safety/ui";
import { PinsMap, type MapPinSpec } from "@/features/maps/site-maps";

export type CrmMapPinStatus = "active" | "inactive" | "gps-missing";

export type CrmMapPin = {
  id: string;
  label: string;
  lat: number;
  lng: number;
  status?: CrmMapPinStatus;
  /** Show blue dashed geofence ring around pin */
  geofenced?: boolean;
  selected?: boolean;
  /** Popover fields (Locations map pin card) */
  customer?: string;
  openJobs?: number;
  gpsSet?: boolean;
  geofenceRadius?: string | null;
  /** @deprecated use status */
  highlighted?: boolean;
};

export type CrmLocationCard = {
  id: string;
  name: string;
  customer: string;
  customerId?: string;
  locationId?: string;
  geofenceRadius?: string;
  city: string;
  openJobs: number;
  gpsStatus: string;
  status: { label: string; variant: DashboardBadgeVariant };
};

type LegendItem = {
  label: string;
  tone: "active" | "inactive" | "gps-missing";
};

function MapPinIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M12 22s7-7.2 7-12a7 7 0 10-14 0c0 4.8 7 12 7 12z"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="10" r="2.25" fill="currentColor" />
    </svg>
  );
}

function pinTone(pin: CrmMapPin): CrmMapPinStatus {
  if (pin.status) return pin.status;
  if (pin.highlighted === false) return "inactive";
  return "active";
}

function MapLegend({ items }: { items: LegendItem[] }) {
  return (
    <div className="flex flex-wrap items-center gap-4">
      {items.map((item) => (
        <div key={item.label} className="flex items-center gap-2">
          <span
            className={
              item.tone === "active"
                ? "h-2.5 w-2.5 rounded-full bg-[#4ADE80]"
                : item.tone === "gps-missing"
                  ? "h-2.5 w-2.5 rounded-full bg-[#F87171]"
                  : "h-2.5 w-2.5 rounded-full bg-[#6B6B6B]"
            }
          />
          <span className="font-sans text-[12px] font-normal uppercase text-[#71717B] md:text-[12px]">
            {item.label}
          </span>
        </div>
      ))}
    </div>
  );
}

function MapPinPopover({
  pin,
  onOpenSite,
}: {
  pin: CrmMapPin;
  onOpenSite?: (id: string) => void;
}) {
  const gpsSet = pin.gpsSet ?? pin.status === "active";

  return (
    <div
      className="absolute top-3 right-3 z-[1000] w-[min(240px,calc(100vw-2rem))] max-w-[calc(100%-1.5rem)] rounded-lg border-[0.5px] border-[#27272A] bg-[#161616] p-4 shadow-2xl"
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <p className="font-sans text-[13px] font-[590] uppercase leading-tight text-[#E4E4E7]">
        {pin.label}
      </p>
      <p className="mt-1 font-sans text-[12px] uppercase text-[#71717B]">
        {pin.customer?.trim() || "—"}
      </p>

      <div className="mt-3 space-y-2.5 border-t-[0.5px] border-[#27272A] pt-3">
        <div className="flex items-center justify-between gap-3">
          <span className="font-sans text-[12px] uppercase text-[#71717B]">
            Open Jobs
          </span>
          <span className="font-sans text-[12px] uppercase text-[#E4E4E7]">
            {pin.openJobs ?? 0}
          </span>
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="font-sans text-[12px] uppercase text-[#71717B]">
            GPS Status
          </span>
          <DashboardBadge variant={gpsSet ? "success" : "error"} pill>
            {gpsSet ? "Set" : "Missing"}
          </DashboardBadge>
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="font-sans text-[12px] uppercase text-[#71717B]">
            Geofence Radius
          </span>
          <span className="font-sans text-[12px] uppercase text-[#E4E4E7]">
            {/* Bare numbers are feet; with none set, clock-in uses the 500 ft system default (as the detail page shows). */}
            {pin.geofenceRadius?.trim()
              ? /[a-z]/i.test(pin.geofenceRadius) ? pin.geofenceRadius.trim() : `${pin.geofenceRadius.trim()} FT`
              : "500 FT (default)"}
          </span>
        </div>
      </div>

      <button
        type="button"
        onClick={() => onOpenSite?.(pin.id)}
        className="mt-4 inline-flex items-center gap-1.5 font-sans text-[12px] font-normal uppercase text-[#4ADE80] transition-opacity hover:opacity-80"
      >
        Open Site
        <span aria-hidden>→</span>
      </button>
    </div>
  );
}

export function CrmMapPanel({
  title,
  subtitle,
  pins,
  legend,
  selectedId,
  onPinClick,
  onOpenSite,
  className,
  size = "default",
}: {
  title: string;
  subtitle: string;
  pins: CrmMapPin[];
  legend?: LegendItem[];
  selectedId?: string | null;
  onPinClick?: (id: string) => void;
  /** Pin popover “Open Site” action */
  onOpenSite?: (id: string) => void;
  /** @deprecated ignored — status comes from each pin */
  pinMode?: "active" | "geofenced";
  className?: string;
  size?: "default" | "full";
}) {
  const legendItems: LegendItem[] = legend ?? [
    { label: "Active", tone: "active" },
    { label: "Inactive", tone: "inactive" },
    { label: "GPS Missing", tone: "gps-missing" },
  ];

  const mapH =
    size === "full"
      ? "h-[280px] sm:h-[420px] md:h-[680px]"
      : "h-[240px] sm:h-[360px] md:h-[520px]";

  const mapPins = React.useMemo<MapPinSpec[]>(
    () =>
      pins.map((pin) => {
        const tone = pinTone(pin);
        return {
          id: pin.id,
          lat: pin.lat,
          lng: pin.lng,
          label: pin.label,
          color: tone === "active" ? "#4ADE80" : tone === "gps-missing" ? "#F87171" : "#6B6B6B",
        };
      }),
    [pins],
  );

  const selectedPin = selectedId
    ? pins.find((p) => p.id === selectedId)
    : undefined;

  return (
    <DashboardPanel className={cn("overflow-visible", className)}>
      <div className="relative z-10 px-4 pt-4 pb-3 sm:px-5">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-[#18181B] text-[#E4E4E7]">
            <MapPinIcon />
          </span>
          <div className="min-w-0">
            <h2 className="font-sans text-[13px] font-normal uppercase leading-none text-[#E4E4E7] md:text-[13px]">
              {title}
            </h2>
            <p className="mt-1.5 font-sans text-[12px] font-normal uppercase leading-none text-[#71717B] md:text-[12px]">
              {subtitle}
            </p>
          </div>
        </div>
      </div>
      <PinsMap
        pins={mapPins}
        cluster
        selectedId={selectedId}
        onSelect={(id) => onPinClick?.(id ?? "")}
        className={cn("border-t-[0.5px] border-divider bg-[#09090B]", mapH)}
      >
        {pins.length === 0 ? (
          <div className="pointer-events-none absolute inset-0 z-[1000] flex items-center justify-center">
            <p className="rounded-md bg-[#0D0D0D]/85 px-3 py-2 font-sans text-[12px] uppercase text-[#71717B]">
              No wells to plot
            </p>
          </div>
        ) : null}

        {selectedPin ? (
          <MapPinPopover pin={selectedPin} onOpenSite={onOpenSite} />
        ) : null}

        <div className="pointer-events-none absolute bottom-6 left-3 z-[1000] rounded-md bg-[#0D0D0D]/80 px-2.5 py-1.5">
          <MapLegend items={legendItems} />
        </div>
      </PinsMap>
    </DashboardPanel>
  );
}

export function CrmLocationsListPanel({
  cards,
  countLabel,
  className,
  selectedId,
  onCardClick,
  renderCardActions,
}: {
  cards: CrmLocationCard[];
  countLabel: string;
  className?: string;
  selectedId?: string | null;
  onCardClick?: (id: string) => void;
  renderCardActions?: (card: CrmLocationCard) => React.ReactNode;
}) {
  return (
    <div className={`flex min-h-0 flex-col ${className ?? ""}`}>
      <p className="mb-3 font-sans text-[13px] font-normal uppercase leading-none text-[#71717B] md:text-[13px]">
        {countLabel}
      </p>
      <div className="max-h-[520px] space-y-3 overflow-y-auto pr-0.5 md:max-h-[560px]">
        {cards.map((card) => {
          const selected = selectedId === card.id;
          return (
            <div
              key={card.id}
              role={onCardClick ? "button" : undefined}
              tabIndex={onCardClick ? 0 : undefined}
              onClick={() => onCardClick?.(card.id)}
              onKeyDown={(e) => {
                if (!onCardClick) return;
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onCardClick(card.id);
                }
              }}
              className={`flex w-full items-start justify-between gap-3 rounded-[12px] border-[0.5px] px-4 py-3.5 text-left transition-colors ${
                selected
                  ? "border-[#E4E4E7]/35 bg-[#242424]"
                  : "border-transparent bg-[#1E1E1E] hover:bg-[#18181B]/60"
              }`}
            >
              <div className="min-w-0 flex-1">
                <p className="font-sans text-[13px] font-normal uppercase leading-tight text-[#E4E4E7] md:text-[14px]">
                  {card.name}
                </p>
                <p className="mt-1.5 font-sans text-[12px] font-normal uppercase leading-snug text-[#71717B] md:text-[12px]">
                  {card.city && card.city !== "—" ? `${card.customer} — ${card.city}` : card.customer}
                </p>
                <p className="mt-1 font-sans text-[12px] font-normal uppercase leading-snug text-[#71717B] md:text-[12px]">
                  {card.openJobs} Open Jobs · {card.gpsStatus}
                </p>
              </div>
              <div
                className="flex shrink-0 items-start gap-1"
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => e.stopPropagation()}
              >
                <DashboardBadge
                  variant={card.status.variant}
                  pill
                  className="max-w-full"
                >
                  {card.status.label}
                </DashboardBadge>
                {renderCardActions?.(card)}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function CrmViewModeToggle({
  value,
  onChange,
}: {
  value: "list" | "map" | "split";
  onChange: (v: "list" | "map" | "split") => void;
}) {
  const modes: { id: "list" | "map" | "split"; label: string }[] = [
    { id: "split", label: "Split" },
    { id: "list", label: "List" },
    { id: "map", label: "Map" },
  ];
  return (
    <div className="inline-flex shrink-0 overflow-hidden rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] p-0.5">
      {modes.map((mode) => (
        <button
          key={mode.id}
          type="button"
          onClick={() => onChange(mode.id)}
          className={`rounded-md px-4 py-2 font-sans text-[12px] font-normal uppercase leading-none transition-colors md:text-[13px] ${
            value === mode.id
              ? "bg-[#E4E4E7] text-[#0D0D0D]"
              : "bg-transparent text-[#71717B] hover:text-[#E4E4E7]"
          }`}
        >
          {mode.label}
        </button>
      ))}
    </div>
  );
}
