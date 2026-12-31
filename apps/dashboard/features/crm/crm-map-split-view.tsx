"use client";

import * as React from "react";
import { DashboardBadge, DashboardPanel, cn, nameCase } from "@dark-horse-safety/ui";
import { PinsMap, type MapPinSpec } from "@/features/maps/site-maps";
import type { CrmLocation, CrmMapPin } from "@/lib/crm-api";
import { count } from "./quote-parts";

const GREEN = "#4ADE80";
const GREY = "#6B6B6B";

/** The sites of the list on a map. Sites without coordinates are counted under it. */
export function CrmMapPanel({
  pins,
  loading,
  selectedId,
  onPinClick,
  onOpenSite,
  full,
}: {
  pins: CrmMapPin[];
  loading?: boolean;
  selectedId: string | null;
  onPinClick: (id: string) => void;
  onOpenSite: (id: string) => void;
  /** The map alone, taller than next to the list. */
  full?: boolean;
}) {
  const plotted = React.useMemo<MapPinSpec[]>(
    () =>
      pins.flatMap((pin) =>
        pin.latitude == null || pin.longitude == null
          ? []
          : [{ id: pin.id, lat: Number(pin.latitude), lng: Number(pin.longitude), label: nameCase(pin.name), color: pin.status === "ACTIVE" ? GREEN : GREY }],
      ),
    [pins],
  );
  const missing = pins.length - plotted.length;
  const selected = selectedId ? pins.find((pin) => pin.id === selectedId) : undefined;

  return (
    <DashboardPanel className="overflow-visible">
      <PinsMap
        pins={plotted}
        cluster
        selectedId={selectedId}
        onSelect={(id) => onPinClick(id ?? "")}
        className={cn("rounded-t-lg bg-[#09090B]", full ? "h-[280px] sm:h-[420px] md:h-[680px]" : "h-[240px] sm:h-[360px] md:h-[520px]")}
      >
        {plotted.length ? null : (
          <div className="pointer-events-none absolute inset-0 z-[1000] flex items-center justify-center">
            <p className="rounded-md bg-[#0D0D0D]/85 px-3 py-2 font-sans text-[13px] text-[#A1A1AA]">{loading ? "Loading the sites" : "None of these sites has coordinates"}</p>
          </div>
        )}
        {selected ? (
          <div className="absolute top-3 right-3 z-[1000] w-[min(240px,calc(100vw-2rem))] max-w-[calc(100%-1.5rem)] rounded-lg border-[0.5px] border-[#27272A] bg-[#161616] p-4 font-sans text-[13px] leading-5 text-[#A1A1AA] shadow-2xl">
            <p className="text-[14px] font-[590] text-[#E4E4E7]">{nameCase(selected.name)}</p>
            {selected.customer ? <p>{nameCase(selected.customer.name)}</p> : null}
            <p>{selected.jobs ? count(selected.jobs, "work order") : "No work orders"}</p>
            {selected.latitude == null || selected.longitude == null ? <p>No coordinates</p> : null}
            <button type="button" onClick={() => onOpenSite(selected.id)} className="mt-3 text-[#4ADE80] transition-opacity hover:opacity-80">
              Open site <span aria-hidden>→</span>
            </button>
          </div>
        ) : null}
      </PinsMap>
      <p className="px-4 py-3 font-sans text-[13px] leading-5 text-[#A1A1AA]">
        {count(plotted.length, "site")} on the map{missing ? `, ${missing.toLocaleString("en-US")} without coordinates` : ""}
      </p>
    </DashboardPanel>
  );
}

/** The sites next to the map: a press on one shows it there. */
export function CrmLocationsListPanel({
  sites,
  selectedId,
  onPick,
  renderSite,
  renderActions,
}: {
  sites: CrmLocation[];
  selectedId: string | null;
  onPick: (id: string) => void;
  /** The lines under the name. */
  renderSite: (site: CrmLocation) => React.ReactNode;
  renderActions: (site: CrmLocation) => React.ReactNode;
}) {
  return (
    <ul className="max-h-[520px] space-y-3 overflow-y-auto pr-0.5 md:max-h-[560px]" aria-label="Sites">
      {sites.map((site) => (
        <li
          key={site.id}
          className={cn(
            "flex items-start justify-between gap-3 rounded-[12px] border-[0.5px] px-4 py-3.5 font-sans text-[13px] leading-5 transition-colors",
            selectedId === site.id ? "border-[#E4E4E7]/35 bg-[#242424]" : "border-transparent bg-[#1E1E1E] hover:bg-[#18181B]/60",
          )}
        >
          <button type="button" aria-pressed={selectedId === site.id} onClick={() => onPick(site.id)} className="min-w-0 flex-1 text-left">
            <span className="flex flex-wrap items-center gap-2 text-[14px] text-[#E4E4E7]">
              {nameCase(site.name)}
              {site.latitude == null || site.longitude == null ? <DashboardBadge variant="warning">No GPS</DashboardBadge> : null}
            </span>
            {renderSite(site)}
          </button>
          {renderActions(site)}
        </li>
      ))}
    </ul>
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
          aria-pressed={value === mode.id}
          onClick={() => onChange(mode.id)}
          className={`rounded-md px-4 py-2 font-sans text-[12px] font-normal uppercase leading-none transition-colors md:text-[13px] ${
            value === mode.id
              ? "bg-[#E4E4E7] text-[#0D0D0D]"
              : "bg-transparent text-[#A1A1AA] hover:text-[#E4E4E7]"
          }`}
        >
          {mode.label}
        </button>
      ))}
    </div>
  );
}
