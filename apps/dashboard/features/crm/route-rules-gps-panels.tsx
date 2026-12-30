"use client";

import * as React from "react";
import Link from "next/link";
import {
  DashboardPanel,
  DashboardPanelTitle,
  DashboardRowActionMenu,
  DashboardToolbarButton,
  DashboardToolbarIcons,
  cn,
  type DashboardMenuItem,
} from "@dark-horse-safety/ui";
import { PinsMap, type MapPinSpec } from "@/features/maps/site-maps";
import { formatYardDate, formatYardTime } from "@/lib/yard-time";

export type RouteViewMode = "split" | "list" | "map";

export type RouteMapSite = {
  id: string;
  locationId: string;
  label: string;
  customerId: string;
  customer: string;
  latitude: number | null;
  longitude: number | null;
  ruleSource: string;
  gpsMode: "required" | "optional" | "not_required";
  flagCount: number;
  radiusFt: number;
  radiusLabel: string;
  geofenceRadius: string;
};

export type RouteHierarchyItem = {
  id: string;
  name: string;
  detail: string;
  meta?: string;
  gpsTone?: "required" | "optional" | "not_required";
  locationId?: string | null;
  customerId?: string | null;
};

export type RouteGpsFlagRow = {
  id: string;
  site: string;
  siteId: string;
  customer: string;
  technician: string;
  technicianInitials: string;
  flaggedAt: string;
  flagType: string;
  distanceOutside: string | null;
  radiusApplied: string | null;
  ruleSource: string;
  outcome: string;
  routeRuleId: string | null;
};

export type RouteRuleActions = {
  onEdit?: (id: string) => void;
  onAdjustGeofence?: (id: string) => void;
  onTestCoordinate?: (id: string) => void;
  onCopyToSite?: (id: string) => void;
  onViewGpsFlags?: (id: string, label?: string) => void;
  onResetInherited?: (id: string) => void;
  onDelete?: (id: string) => void;
  onOpen?: (href: string) => void;
};

const SOURCE_COLOR: Record<string, string> = {
  SITE_OVERRIDE: "#3B82F6",
  CUSTOMER_DEFAULT: "#A855F7",
  SYSTEM_DEFAULT: "#6B7280",
};

const GPS_DOT: Record<string, string> = {
  required: "#4ADE80",
  optional: "#F5A623",
  not_required: "#6B6B6B",
};

function sourceLabel(source: string) {
  if (source === "SITE_OVERRIDE") return "Site override";
  if (source === "CUSTOMER_DEFAULT") return "Customer default";
  return "System default";
}

function formatFlagDateParts(iso: string) {
  const time = formatYardTime(iso);
  return { date: formatYardDate(iso).toUpperCase(), time: time && `${time} CT` };
}

function WarningTriangleIcon({ className }: { className?: string }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden
      className={className}
    >
      <path
        d="M12 3.5L22 20.5H2L12 3.5Z"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      <path
        d="M12 10v4.5M12 17.5h.01"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
    </svg>
  );
}

function FlagIcon({ className }: { className?: string }) {
  return (
    <svg
      width="10"
      height="10"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden
      className={className}
    >
      <path d="M5 3v18M5 4h10l-2 4 2 4H5" fill="currentColor" />
    </svg>
  );
}

function isSystemVirtualId(id: string) {
  return id === "system-default" || id.startsWith("system-");
}

function resolvedRuleText(site: RouteMapSite) {
  const gps =
    site.gpsMode === "required"
      ? "GPS REQUIRED"
      : site.gpsMode === "optional"
        ? "GPS OPTIONAL"
        : "GPS NOT REQUIRED";
  return `${gps} · ${site.radiusLabel}`;
}

function hierarchyActionItems(
  item: RouteHierarchyItem,
  tone: "customer" | "site",
  actions?: RouteRuleActions,
): DashboardMenuItem[] {
  const items: DashboardMenuItem[] = [
    ...(tone === "site" && item.locationId
      ? [{ id: "site", label: "Open Site", onSelect: () => actions?.onOpen?.(`/crm/locations/${item.locationId}`) }]
      : []),
    ...(item.customerId
      ? [{ id: "customer", label: "Open Customer", onSelect: () => actions?.onOpen?.(`/crm/accounts/${item.customerId}`) }]
      : []),
    {
      id: "edit",
      label: "Edit Rule",
      onSelect: () => actions?.onEdit?.(item.id),
    },
    {
      id: "geofence",
      label: "Adjust Geofence on Map",
      onSelect: () => actions?.onAdjustGeofence?.(item.id),
    },
    {
      id: "test",
      label: "Test with a Sample Coordinate",
      onSelect: () => actions?.onTestCoordinate?.(item.id),
    },
    {
      id: "copy",
      label: "Copy to Another Site",
      onSelect: () => actions?.onCopyToSite?.(item.id),
    },
    {
      id: "flags",
      label: "View GPS Flags Raised Here",
      onSelect: () => actions?.onViewGpsFlags?.(item.id, item.name),
    },
  ];
  if (tone === "site") {
    items.push({
      id: "reset",
      label: "Reset to Inherited",
      onSelect: () => actions?.onResetInherited?.(item.id),
    });
  }
  items.push({
    id: "delete",
    label: "Delete Rule",
    destructive: true,
    onSelect: () => actions?.onDelete?.(item.id),
  });
  // People who may only read the rules get no edit action.
  if (!actions?.onEdit) return items.filter((action) => ["site", "customer", "test", "flags"].includes(action.id));
  return items;
}

export function RouteViewModeToggle({
  value,
  onChange,
}: {
  value: RouteViewMode;
  onChange: (v: RouteViewMode) => void;
}) {
  const modes: { id: RouteViewMode; label: string }[] = [
    { id: "split", label: "Split" },
    { id: "list", label: "List" },
    { id: "map", label: "Map" },
  ];
  return (
    <div className="inline-flex rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] p-0.5">
      {modes.map((m) => (
        <button
          key={m.id}
          type="button"
          onClick={() => onChange(m.id)}
          className={cn(
            "rounded-md px-3 py-1.5 font-sans text-[12px] font-normal uppercase transition-colors sm:px-3.5",
            value === m.id
              ? "bg-[#E4E4E7] text-[#09090B]"
              : "text-[#71717B] hover:text-[#E4E4E7]",
          )}
        >
          {m.label}
        </button>
      ))}
    </div>
  );
}

function HierarchyRow({
  item,
  tone,
  actions,
}: {
  item: RouteHierarchyItem;
  tone: "system" | "customer" | "site";
  actions?: RouteRuleActions;
}) {
  const bar =
    tone === "site"
      ? "bg-[#3B82F6]"
      : tone === "customer"
        ? "bg-[#A855F7]"
        : "bg-[#6B7280]";
  const gpsClass =
    item.gpsTone === "required"
      ? "text-[#4ADE80]"
      : item.gpsTone === "optional"
        ? "text-[#F5A623]"
        : item.gpsTone === "not_required"
          ? "text-[#71717B]"
          : "text-[#E4E4E7]";

  const showMenu = tone === "customer" || tone === "site";

  return (
    <div className="flex w-full items-stretch gap-0 border-b-[0.5px] border-[#27272A] text-left transition-colors last:border-b-0 hover:bg-[#18181B]">
      <span className={cn("w-1 shrink-0 self-stretch", bar)} />
      <div className="min-w-0 flex-1 px-3 py-3 sm:px-4">
        <p className="truncate font-sans text-[13px] font-normal uppercase text-[#E4E4E7]">
          {item.name}
        </p>
        <p
          className={cn(
            "mt-1.5 font-sans text-[12px] uppercase",
            gpsClass,
          )}
        >
          {item.detail}
        </p>
        {item.meta ? (
          <p className="mt-1 font-sans text-[12px] uppercase text-[#71717B]">
            {item.meta}
          </p>
        ) : null}
      </div>
      {showMenu ? (
        <div className="flex shrink-0 items-center pr-2 sm:pr-3">
          <DashboardRowActionMenu
            items={hierarchyActionItems(item, tone, actions)}
          />
        </div>
      ) : null}
    </div>
  );
}

export function RouteRulesHierarchyList({
  systemDefault,
  customerDefaults,
  siteOverrides,
  compact,
  actions,
  empty,
}: {
  systemDefault: RouteHierarchyItem & { appliesTo?: number };
  customerDefaults: RouteHierarchyItem[];
  siteOverrides: RouteHierarchyItem[];
  compact?: boolean;
  actions?: RouteRuleActions;
  /** Under the system default when there is no rule to list. */
  empty: React.ReactNode;
}) {
  // The system default is always there; count only the rules someone set up.
  const custom = customerDefaults.length + siteOverrides.length;

  return (
    <DashboardPanel className="overflow-hidden">
      <div className="px-4 pt-4 pb-3 sm:px-5">
        <DashboardPanelTitle
          icon="activity"
          title="Route Rules"
          trailing={
            <span className="font-sans text-[12px] uppercase text-[#71717B]">
              {custom} custom {custom === 1 ? "rule" : "rules"} · Most specific wins
            </span>
          }
        />
        {!compact ? (
          <div className="mt-3 flex flex-wrap gap-3">
            {[
              { label: "Site Override", color: "#3B82F6" },
              { label: "Customer Default", color: "#A855F7" },
              { label: "System Default", color: "#6B7280" },
            ].map((l) => (
              <div key={l.label} className="flex items-center gap-1.5">
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: l.color }}
                />
                <span className="font-sans text-[12px] uppercase text-[#71717B]">
                  {l.label}
                </span>
              </div>
            ))}
          </div>
        ) : null}
      </div>

      <div className="border-t-[0.5px] border-[#27272A]">
        <p className="px-4 py-2 font-sans text-[12px] font-normal uppercase text-[#71717B] sm:px-5">
          System Default
        </p>
        <HierarchyRow
          tone="system"
          item={{
            ...systemDefault,
            meta:
              systemDefault.appliesTo != null
                ? `Applies to ${systemDefault.appliesTo} sites with no override`
                : systemDefault.meta,
          }}
        />

        {custom === 0 ? (
          empty
        ) : (
          <>
            <p className="px-4 py-2 font-sans text-[12px] font-normal uppercase text-[#71717B] sm:px-5">
              Customer Defaults · {customerDefaults.length}
            </p>
            {customerDefaults.length === 0 ? (
              <p className="px-4 py-3 font-sans text-[12px] uppercase text-[#71717B] sm:px-5">
                No customer defaults
              </p>
            ) : (
              customerDefaults.map((item) => (
                <HierarchyRow
                  key={item.id}
                  tone="customer"
                  item={item}
                  actions={actions}
                />
              ))
            )}

            <p className="px-4 py-2 font-sans text-[12px] font-normal uppercase text-[#71717B] sm:px-5">
              Site Overrides · {siteOverrides.length}
            </p>
            {siteOverrides.length === 0 ? (
              <p className="px-4 py-3 font-sans text-[12px] uppercase text-[#71717B] sm:px-5">
                No site overrides
              </p>
            ) : (
              siteOverrides.map((item) => (
                <HierarchyRow
                  key={item.id}
                  tone="site"
                  item={item}
                  actions={actions}
                />
              ))
            )}
          </>
        )}
      </div>
    </DashboardPanel>
  );
}

function MapPinPopover({
  site,
  onEditRule,
}: {
  site: RouteMapSite;
  onEditRule?: (ruleId: string) => void;
}) {
  const systemRule = isSystemVirtualId(site.id);
  const tooTight = site.flagCount >= 3 && site.radiusFt <= 600;

  return (
    <div
      className="absolute top-3 right-3 z-[1000] w-[260px] max-w-[calc(100%-1.5rem)] rounded-lg border-[0.5px] border-[#27272A] bg-[#161616] p-4 shadow-2xl"
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <p className="font-sans text-[13px] font-[590] uppercase leading-tight text-[#E4E4E7]">
        {site.label}
      </p>
      <p className="mt-1 font-sans text-[12px] uppercase text-[#71717B]">
        {site.customer?.trim() || "—"}
      </p>

      <div className="mt-3 space-y-2.5 border-t-[0.5px] border-[#27272A] pt-3">
        <div className="flex items-start justify-between gap-3">
          <span className="font-sans text-[12px] uppercase text-[#71717B]">
            Resolved Rule
          </span>
          <span className="max-w-[150px] text-right font-sans text-[12px] uppercase text-[#E4E4E7]">
            {resolvedRuleText(site)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="font-sans text-[12px] uppercase text-[#71717B]">
            Source
          </span>
          <span className="inline-flex items-center gap-1.5 font-sans text-[12px] uppercase text-[#E4E4E7]">
            <span
              className="h-2 w-2 rounded-full"
              style={{
                backgroundColor:
                  SOURCE_COLOR[site.ruleSource] ?? SOURCE_COLOR.SYSTEM_DEFAULT,
              }}
            />
            {sourceLabel(site.ruleSource)}
          </span>
        </div>
        {site.flagCount > 0 ? (
          <div className="flex items-center justify-between gap-3">
            <span className="font-sans text-[12px] uppercase text-[#71717B]">
              GPS Flags
            </span>
            <span className="font-sans text-[12px] uppercase text-[#F87171]">
              {tooTight
                ? `${site.flagCount} · Too tight?`
                : String(site.flagCount)}
            </span>
          </div>
        ) : null}
      </div>

      {!onEditRule ? null : systemRule ? (
        <Link
          href={`/crm/route-rules/new?customerId=${site.customerId}&locationId=${site.locationId}`}
          className="mt-4 inline-flex items-center gap-1.5 font-sans text-[12px] font-normal uppercase text-[#4ADE80] hover:opacity-80"
        >
          Create Site Rule
          <span aria-hidden>→</span>
        </Link>
      ) : (
        <button
          type="button"
          onClick={() => onEditRule?.(site.id)}
          className="mt-4 inline-flex items-center gap-1.5 font-sans text-[12px] font-normal uppercase text-[#4ADE80] transition-opacity hover:opacity-80"
        >
          Edit Rule
          <span aria-hidden>→</span>
        </button>
      )}
      <Link
        href={`/crm/locations/${site.locationId}`}
        className="mt-2 block font-sans text-[12px] uppercase text-[#60A5FA] hover:underline"
      >
        Open site
      </Link>
    </div>
  );
}

export function RouteGeofenceMap({
  sites,
  selectedId,
  onSelect,
  onEditRule,
  tall,
}: {
  sites: RouteMapSite[];
  selectedId?: string | null;
  onSelect?: (locationId: string | null) => void;
  onEditRule?: (ruleId: string) => void;
  tall?: boolean;
}) {
  const pins = React.useMemo<MapPinSpec[]>(
    () =>
      sites
        .filter((s) => s.latitude != null && s.longitude != null)
        .map((s) => ({
          id: s.locationId,
          lat: Number(s.latitude),
          lng: Number(s.longitude),
          label: s.label,
          color: GPS_DOT[s.gpsMode] ?? GPS_DOT.required,
          ringMeters: s.radiusFt * 0.3048,
          ringColor: SOURCE_COLOR[s.ruleSource] ?? SOURCE_COLOR.SYSTEM_DEFAULT,
          flagCount: s.flagCount,
        })),
    [sites],
  );

  const selectedPin = selectedId
    ? sites.find((s) => s.locationId === selectedId)
    : undefined;

  return (
    <DashboardPanel className="overflow-hidden">
      <div className="px-4 pt-4 pb-3 sm:px-5">
        <DashboardPanelTitle
          icon="activity"
          title="Map View"
          trailing={
            <span className="font-sans text-[12px] uppercase text-[#71717B]">
              Geofenced sites and route rules
            </span>
          }
        />
      </div>
      <PinsMap
        pins={pins}
        cluster
        selectedId={selectedId}
        onSelect={(id) => onSelect?.(id)}
        className={cn(
          "border-t-[0.5px] border-[#27272A] bg-[#09090B]",
          tall
            ? "h-[520px] md:h-[640px]"
            : "h-[360px] md:h-[480px]",
        )}
      >
        {selectedPin ? (
          <MapPinPopover site={selectedPin} onEditRule={onEditRule} />
        ) : null}
        {sites.length === 0 ? (
          <div className="absolute top-3 left-1/2 z-[1000] -translate-x-1/2 rounded-md bg-[#161616]/90 px-3 py-1.5 font-sans text-[12px] uppercase text-[#71717B]">
            No sites match
          </div>
        ) : null}

        <div className="absolute bottom-6 left-3 right-3 z-[1000] flex flex-wrap gap-x-4 gap-y-2 rounded-lg border-[0.5px] border-[#27272A] bg-[#161616]/90 px-3 py-2 backdrop-blur-sm">
          {[
            { label: "Required", color: GPS_DOT.required },
            { label: "Optional", color: GPS_DOT.optional },
            { label: "Not Required", color: GPS_DOT.not_required },
          ].map((l) => (
            <div key={l.label} className="flex items-center gap-1.5">
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: l.color }}
              />
              <span className="font-sans text-[12px] uppercase text-[#71717B]">
                {l.label}
              </span>
            </div>
          ))}
          <div className="flex items-center gap-1.5 text-[#DC2626]">
            <FlagIcon />
            <span className="font-sans text-[12px] uppercase text-[#71717B]">
              GPS Flags
            </span>
          </div>
          {[
            { label: "Site Override", color: SOURCE_COLOR.SITE_OVERRIDE },
            {
              label: "Customer Default",
              color: SOURCE_COLOR.CUSTOMER_DEFAULT,
            },
            { label: "System Default", color: SOURCE_COLOR.SYSTEM_DEFAULT },
          ].map((l) => (
            <div key={l.label} className="flex items-center gap-1.5">
              <span
                className="h-2.5 w-2.5 rounded-full border-[0.5px] border-dashed"
                style={{ borderColor: l.color }}
              />
              <span className="font-sans text-[12px] uppercase text-[#71717B]">
                {l.label}
              </span>
            </div>
          ))}
        </div>
      </PinsMap>
    </DashboardPanel>
  );
}

function sourceTextClass(source: string) {
  if (source === "SITE_OVERRIDE") return "text-[#60A5FA]";
  if (source === "CUSTOMER_DEFAULT") return "text-[#C084FC]";
  return "text-[#A1A1AA]";
}

function outcomePillClass(outcome: string) {
  if (/accept/i.test(outcome)) {
    return "border-[0.5px] border-[#3A3A3A] bg-[#18181B] text-[#C8C8C8]";
  }
  if (/reject/i.test(outcome)) {
    return "border-[0.5px] border-[#5C1F1F] bg-[#2A1212] text-[#F87171]";
  }
  return "border-[0.5px] border-[#5C3A1E] bg-[#2A1F12] text-[#E8C07A]";
}

function isAwaitingOutcome(outcome: string) {
  return /awaiting|pending|explanation/i.test(outcome);
}

export function RouteGpsFlagsSection({
  flags,
  summary,
  insight,
  groupBy,
  onGroupByChange,
  onAdjustRadius,
  onReview,
  onOpenFilters,
}: {
  flags: RouteGpsFlagRow[];
  summary: { total: number; sites: number };
  insight: { site: string; message: string; routeRuleId: string | null } | null;
  groupBy: "site" | "date";
  onGroupByChange: (v: "site" | "date") => void;
  onAdjustRadius?: (routeRuleId: string | null) => void;
  onReview?: (flagId: string) => void;
  onOpenFilters?: () => void;
}) {
  const sorted = React.useMemo(() => {
    const rows = [...flags];
    if (groupBy === "site") {
      rows.sort(
        (a, b) =>
          a.site.localeCompare(b.site) ||
          b.flaggedAt.localeCompare(a.flaggedAt),
      );
    } else {
      rows.sort((a, b) => b.flaggedAt.localeCompare(a.flaggedAt));
    }
    return rows;
  }, [flags, groupBy]);

  return (
    <DashboardPanel className="overflow-hidden">
      <div className="px-4 pt-4 pb-3 sm:px-5">
        <DashboardPanelTitle
          icon="lightning"
          title="GPS Flags · Last 30 Days"
          className="!flex-row !flex-wrap !items-center !justify-start gap-x-3 gap-y-2"
          trailing={
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="rounded-md bg-[#5C3A1E] px-2 py-0.5 font-sans text-[12px] font-normal uppercase text-[#F5A623]">
                {summary.total} Flags
              </span>
              <span className="rounded-md bg-[#5C3A1E] px-2 py-0.5 font-sans text-[12px] font-normal uppercase text-[#F5A623]">
                {summary.sites} Sites
              </span>
            </div>
          }
        />
      </div>

      {insight ? (
        <div className="mx-4 mb-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border-[0.5px] border-[#8B6914]/60 bg-[#1C160C] px-3 py-2.5 sm:mx-5">
          <div className="flex min-w-0 flex-1 items-start gap-2.5">
            <WarningTriangleIcon className="mt-0.5 shrink-0 text-[#E8C07A]" />
            <p className="min-w-0 font-sans text-[12px] uppercase leading-relaxed text-[#E8C07A]">
              {insight.message}
            </p>
          </div>
          {onAdjustRadius ? (
            <DashboardToolbarButton
              variant="primary"
              onClick={() => onAdjustRadius(insight.routeRuleId)}
              className="shrink-0"
            >
              Adjust Radius
            </DashboardToolbarButton>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t-[0.5px] border-[#27272A] px-4 py-2.5 sm:px-5">
        <div className="inline-flex items-center gap-2">
          <span className="font-sans text-[12px] uppercase text-[#71717B]">
            Group by
          </span>
          {(["site", "date"] as const).map((g) => (
            <button
              key={g}
              type="button"
              onClick={() => onGroupByChange(g)}
              className={cn(
                "rounded-md px-2.5 py-1 font-sans text-[12px] font-normal uppercase transition-colors",
                groupBy === g
                  ? "bg-[#18181B] text-[#E4E4E7]"
                  : "text-[#71717B] hover:text-[#E4E4E7]",
              )}
            >
              By {g}
            </button>
          ))}
        </div>
        {onOpenFilters ? (
          <DashboardToolbarButton
            leftIcon={<DashboardToolbarIcons.Filter className="shrink-0" />}
            onClick={onOpenFilters}
          >
            Filters
          </DashboardToolbarButton>
        ) : null}
      </div>

      <div className="overflow-x-auto border-t-[0.5px] border-[#27272A]">
        <table className="w-full min-w-[980px] border-collapse text-left">
          <thead>
            <tr className="border-b-[0.5px] border-[#27272A]">
              {[
                "Site",
                "Technician",
                "Date / Time",
                "Flag Type",
                "Distance",
                "Rule Source",
                "Outcome",
                "",
              ].map((h) => (
                <th
                  key={h || "actions"}
                  className="px-3 py-2.5 font-sans text-[12px] font-normal uppercase text-[#71717B] sm:px-4"
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sorted.length === 0 ? (
              <tr>
                <td
                  colSpan={8}
                  className="px-4 py-6 font-sans text-[12px] uppercase text-[#71717B]"
                >
                  No GPS flags in the last 30 days
                </td>
              </tr>
            ) : (
              sorted.map((row) => {
                const { date, time } = formatFlagDateParts(row.flaggedAt);
                const showReview = isAwaitingOutcome(row.outcome);
                return (
                  <tr
                    key={row.id}
                    className="border-b-[0.5px] border-[#27272A] last:border-b-0"
                  >
                    <td className="px-3 py-3.5 sm:px-4">
                      <p className="font-sans text-[13px] font-normal uppercase leading-tight text-[#E4E4E7]">
                        {row.site}
                      </p>
                      <p className="mt-1 font-sans text-[12px] uppercase text-[#71717B]">
                        {row.customer}
                      </p>
                    </td>
                    <td className="px-3 py-3.5 sm:px-4">
                      <div className="flex items-center gap-2">
                        <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#3A4556] font-sans text-[12px] font-normal text-[#DCE3EE]">
                          {row.technicianInitials}
                        </span>
                        <span className="font-sans text-[12px] font-normal uppercase text-[#E4E4E7]">
                          {row.technician}
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-3.5 sm:px-4">
                      <p className="font-sans text-[13px] font-normal uppercase tabular-nums text-[#E4E4E7]">
                        {date}
                      </p>
                      {time ? (
                        <p className="mt-1 font-sans text-[12px] uppercase tabular-nums text-[#71717B]">
                          {time}
                        </p>
                      ) : null}
                    </td>
                    <td className="px-3 py-3.5 sm:px-4">
                      <span className="font-sans text-[12px] font-normal uppercase text-[#E4E4E7]">
                        {row.flagType}
                      </span>
                    </td>
                    <td className="px-3 py-3.5 sm:px-4">
                      <p className="font-sans text-[13px] font-normal uppercase text-[#E4E4E7]">
                        {row.distanceOutside ?? "—"}
                      </p>
                      {row.radiusApplied ? (
                        <p className="mt-1 font-sans text-[12px] uppercase text-[#71717B]">
                          Radius {row.radiusApplied}
                        </p>
                      ) : null}
                    </td>
                    <td className="px-3 py-3.5 sm:px-4">
                      <span
                        className={cn(
                          "font-sans text-[12px] font-normal uppercase",
                          sourceTextClass(row.ruleSource),
                        )}
                      >
                        {sourceLabel(row.ruleSource)}
                      </span>
                    </td>
                    <td className="px-3 py-3.5 sm:px-4">
                      <span
                        className={cn(
                          "inline-flex whitespace-nowrap rounded-full px-2.5 py-1 font-sans text-[12px] font-normal uppercase",
                          outcomePillClass(row.outcome),
                        )}
                      >
                        {row.outcome.replace(/_/g, " ")}
                      </span>
                    </td>
                    <td className="px-3 py-3.5 text-right sm:px-4">
                      {showReview ? (
                        <button
                          type="button"
                          onClick={() => onReview?.(row.id)}
                          className="font-sans text-[12px] font-normal uppercase text-[#4ADE80] hover:underline"
                        >
                          Review
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            onAdjustRadius?.(row.routeRuleId)
                          }
                          className="font-sans text-[12px] font-normal uppercase text-[#E8C07A] hover:underline"
                        >
                          Adjust Radius
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </DashboardPanel>
  );
}
