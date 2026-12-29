"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DashboardBadge,
  DashboardStatCell,
  DashboardStatRow,
  DashboardToolbarButton,
  useConfirm,
} from "@dark-horse-safety/ui";
import { fleetApi, type FleetAsset, type FleetKpiCell } from "@/lib/fleet-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { PageLoader } from "@/features/loading/brand-loader";
import { fleetBadgeTone } from "./fleet-ui";
import { AssetFiltersDrawer, type AssetFilterState } from "./asset-filters";
import { useUrlParams } from "@/lib/use-url-search";
import { useSession } from "@/features/app-shell/session-context";

/** Chip and filters kept in the URL, so View → Back keeps them. The chip is the issue filter. */
const READINESS_DEFAULTS = { issue: "", readinessBelow: "", parent: "", location: "", type: "" };

/** Cells that aren't a filter open the screen behind the number. */
const CELL_LINKS: Record<string, string> = {
  "Assets Ready": "/fleet/assets?status=READY",
  "Trucks w/ Issues": "/fleet/trucks",
};

const CHIPS = [
  { id: "", label: "All exceptions" },
  { id: "CALIBRATION_EXPIRED", label: "Expired calib" },
  { id: "CALIBRATION_FAILED", label: "Failed calib" },
  { id: "FAILED_INSPECTION", label: "Failed insp" },
  { id: "OPEN_REPAIR", label: "Open repair" },
  { id: "OUT_OF_SERVICE", label: "Out of service" },
  { id: "UNCONFIRMED", label: "Not confirmed" },
  { id: "MISSING", label: "Missing" },
  { id: "LOW_STOCK", label: "Low stock" },
];

function barColor(readiness: number) {
  if (readiness < 75) return "bg-[#E06A7A]";
  if (readiness < 90) return "bg-[#C9A227]";
  return "bg-[#3DDC97]";
}

function actionLabel(row: FleetAsset) {
  if (row.exception === "FAILED_INSPECTION") return "Create repair";
  if (row.exception === "CALIBRATION_EXPIRED" || row.exception === "CALIBRATION_FAILED") return "Calibrate";
  if (row.exception === "UNCONFIRMED") return "Confirm location";
  if (row.exception === "MISSING") return "Open case";
  if (row.exception === "OUT_OF_SERVICE" || row.exception === "OPEN_REPAIR") return "Move asset";
  if (row.exception === "LOW_STOCK") return "Adjust qty";
  return "";
}

export function AssetReadinessPage() {
  const router = useRouter();
  const [loading, setLoading] = React.useState(true);
  const [items, setItems] = React.useState<FleetAsset[]>([]);
  const [cells, setCells] = React.useState<FleetKpiCell[]>([]);
  const [filters, setFilters] = useUrlParams(READINESS_DEFAULTS);
  const chip = filters.issue;
  const setChip = (issue: string) => setFilters({ issue });
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  const [busyId, setBusyId] = React.useState("");
  const [confirm, confirmDialog] = useConfirm();
  const { user } = useSession();
  // Moving, editing, calibrating and repairs are admins and supervisors only (the API refuses others too).
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const res = await fleetApi.assetReadiness();
      setItems(res.data.items);
      setCells(res.data.cells);
    } catch (err) {
      toastApiError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  const visible = items.filter((row) => {
    if (chip && row.exception !== chip) return false;
    const below = Number(filters.readinessBelow);
    if (filters.readinessBelow && (row.readiness == null || row.readiness >= below)) return false;
    if (filters.parent && row.parentTruck !== filters.parent) return false;
    if (filters.location && row.location !== filters.location) return false;
    if (filters.type && row.equipmentType !== filters.type) return false;
    return true;
  });

  // The client gave no replacement values; the column shows once an asset has one.
  const hasValues = items.some((row) => row.replacementValue != null);
  const columns = hasValues
    ? "grid-cols-[minmax(0,1.4fr)_minmax(190px,1fr)_minmax(0,1fr)_minmax(0,0.8fr)_minmax(0,0.9fr)_240px]"
    : "grid-cols-[minmax(0,1.4fr)_minmax(190px,1fr)_minmax(0,1fr)_minmax(0,0.9fr)_240px]";

  async function runAction(row: FleetAsset) {
    const label = actionLabel(row);
    setBusyId(row.id);
    try {
      if (label === "Create repair" && row.inspectionId) {
        const ok = await confirm(`Open a repair request for ${row.assetCode} from its failed inspection?`, { confirmLabel: "Create repair" });
        if (!ok) return;
        // The inspection's findings become the issue (server default).
        const res = await fleetApi.createRepairFromInspection(row.inspectionId, {});
        toastSuccess(res.data.message || `${res.data.code} opened`);
        await load();
        return;
      }
      if (label === "Calibrate" || label === "Move asset" || label === "Adjust qty") {
        const path = label === "Calibrate"
          ? `/fleet/calibration/new?asset=${encodeURIComponent(row.assetCode)}`
          : label === "Adjust qty"
            ? `/fleet/assets/${encodeURIComponent(row.assetCode)}/edit`
            : `/fleet/assets/${encodeURIComponent(row.assetCode)}/move`;
        router.push(path);
        return;
      }
      if (label === "Confirm location") {
        router.push(`/fleet/assets/${encodeURIComponent(row.assetCode)}?action=found`);
        return;
      }
      if (label === "Open case") {
        router.push(`/fleet/unaccounted?q=${encodeURIComponent(row.assetCode)}`);
        return;
      }
      toastSuccess(`No action for ${row.assetCode} here. Open the asset to work on it.`);
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusyId("");
    }
  }

  const activeFilters = [filters.readinessBelow, filters.parent, filters.location, filters.type].filter(Boolean).length;
  // Move / edit / calibrate / repair are manager actions; no second repair once the asset has an open one.
  const showAction = (row: FleetAsset) => {
    const label = actionLabel(row);
    if (!label) return false;
    if (!canManage && ["Move asset", "Confirm location", "Adjust qty", "Calibrate", "Create repair"].includes(label)) return false;
    return !(label === "Create repair" && row.repairId);
  };

  function view(row: FleetAsset) {
    router.push(`/fleet/assets/${encodeURIComponent(row.assetCode)}`);
  }

  if (loading && items.length === 0) {
    return (
      <PageLoader label="Loading readiness" />
    );
  }

  const exportRows = () => {
    const header = ["Asset", "Code", "Exception", "Readiness", "Value", "Can it go out?"];
    const body = visible.map((row) =>
      [row.assetLabel.replace(/\s+/g, " "), row.assetCode, row.exceptionLabel ?? "", row.readiness ?? "", row.valueLabel ?? "", row.checkoutLabel]
        .map((value) => `"${String(value).replace(/"/g, '""')}"`)
        .join(","),
    );
    const blob = new Blob([[header.join(","), ...body].join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "asset-readiness.csv";
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5 bg-[#09090B] p-5">
      <div className="flex items-center justify-between gap-3">
        <h1 className="font-sans text-[18px] font-[590] uppercase text-[#E4E4E7] md:text-[22px]">Asset Readiness</h1>
        <DashboardToolbarButton onClick={exportRows}>Export</DashboardToolbarButton>
      </div>
      <div className="space-y-3">
        {[cells.slice(0, 5), cells.slice(5)].map((row, index) => (
          <div key={index} className="rounded-lg border-[0.5px] border-[#27272A] bg-[#141414]">
            <DashboardStatRow columns={5}>
              {row.map((cell) => (
                <button
                  key={cell.title}
                  type="button"
                  className={`text-left ${cell.filterKey && chip === cell.filterKey ? "bg-[#18181B]" : ""}`}
                  aria-pressed={cell.filterKey ? chip === cell.filterKey : undefined}
                  onClick={() =>
                    cell.filterKey
                      ? setChip(chip === cell.filterKey ? "" : cell.filterKey)
                      : CELL_LINKS[cell.title] && router.push(CELL_LINKS[cell.title])
                  }
                >
                  <DashboardStatCell title={cell.title} value={cell.value} meta={cell.meta} />
                </button>
              ))}
            </DashboardStatRow>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {CHIPS.map((item) => (
          <button
            key={item.id || "all"}
            type="button"
            onClick={() => setChip(item.id)}
            className={`rounded-full px-3 py-1 font-sans text-[12px] uppercase ${chip === item.id ? "bg-[#E4E4E7] text-[#09090B]" : "bg-[#18181B] text-[#C8C8C8]"}`}
          >
            {item.label}
          </button>
        ))}
        <DashboardToolbarButton onClick={() => setFiltersOpen(true)}>
          Filters{activeFilters ? ` · ${activeFilters}` : ""}
        </DashboardToolbarButton>
      </div>
      {/* Scrolls sideways on narrow screens instead of squeezing the columns. */}
      <div className="overflow-x-auto rounded-lg border-[0.5px] border-[#27272A]">
        <div className="min-w-[1000px]">
        <div className={`grid ${columns} gap-3 border-b-[0.5px] border-[#27272A] px-4 py-2 font-sans text-[12px] uppercase tracking-[0.08em] text-[#71717B]`}>
          <span>Asset</span>
          <span>Exception</span>
          <span>Readiness / stock</span>
          {hasValues ? <span>Replacement value</span> : null}
          <span>Can it go out?</span>
          <span>Actions</span>
        </div>
        {visible.length === 0 ? (
          <p className="px-4 py-8 font-sans text-[13px] uppercase text-[#71717B]">
            {chip === "LOW_STOCK" ? "No consumable inventory is on file." : "No exceptions match these filters."}
          </p>
        ) : (
          visible.map((row) => (
            <div key={row.id} className={`grid ${columns} items-center gap-3 border-b-[0.5px] border-[#27272A] px-4 py-3 last:border-b-0`}>
              <div>
                <div className="font-sans text-[13px] uppercase text-[#E4E4E7]">{row.assetLabel}</div>
                <div className="font-sans text-[12px] uppercase text-[#71717B]">
                  {[row.parentTruck, row.assetCode].filter(Boolean).join(" · ")}
                </div>
              </div>
              <div>
                {row.exceptionLabel ? (
                  <DashboardBadge pill variant={fleetBadgeTone(row.exceptionTone || "danger")}>{row.exceptionLabel}</DashboardBadge>
                ) : null}
              </div>
              <div>
                {row.readiness == null ? (
                  <span className="font-sans text-[12px] uppercase text-[#71717B]">Excluded from truck score</span>
                ) : (
                  <div>
                    <div className="font-sans text-[13px] text-[#E4E4E7]">{row.readiness}%</div>
                    <div className="mt-1 h-1.5 w-24 overflow-hidden rounded-full bg-[#18181B]">
                      <div className={`h-full ${barColor(row.readiness)}`} style={{ width: `${row.readiness}%` }} />
                    </div>
                  </div>
                )}
              </div>
              {hasValues ? <div className="font-sans text-[13px] text-[#E4E4E7]">{row.valueLabel ?? "Not set"}</div> : null}
              <div className={`font-sans text-[13px] uppercase ${row.checkoutLabel?.startsWith("No") ? "text-[#FF8A9A]" : row.checkoutLabel === "Yes" ? "text-[#C8C8C8]" : "text-[#FFB900]"}`}>
                {row.checkoutLabel}
              </div>
              <div className="flex gap-2">
                <button type="button" onClick={() => view(row)} className="rounded-lg border-[0.5px] border-[#27272A] px-3 py-1.5 font-sans text-[12px] uppercase text-[#E4E4E7]">
                  View
                </button>
                {showAction(row) ? (
                  <button
                    type="button"
                    disabled={busyId === row.id}
                    onClick={() => void runAction(row)}
                    className="rounded-lg border-[0.5px] border-[#27272A] px-3 py-1.5 font-sans text-[12px] uppercase text-[#E4E4E7] disabled:opacity-50"
                  >
                    {actionLabel(row)}
                  </button>
                ) : null}
              </div>
            </div>
          ))
        )}
        </div>
      </div>
      <AssetFiltersDrawer
        open={filtersOpen}
        value={filters}
        parents={[...new Set(items.map((row) => row.parentTruck).filter((name): name is string => Boolean(name)))].sort()}
        locations={[...new Set(items.map((row) => row.location).filter((name): name is string => Boolean(name)))].sort()}
        types={[...new Set(items.map((row) => row.equipmentType).filter(Boolean))].sort()}
        onClose={() => setFiltersOpen(false)}
        onApply={(next: AssetFilterState) => { setFilters(next); setFiltersOpen(false); }}
      />
      {confirmDialog}
    </div>
  );
}
