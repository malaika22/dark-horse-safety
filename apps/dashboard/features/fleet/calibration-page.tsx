"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DashboardBadge,
  DashboardDataTable,
  DashboardExportMenu,
  DashboardListToolbar,
  DashboardModal,
  DashboardPagination,
  DashboardRowActionMenu,
  DashboardSearchInput,
  DashboardSortMenu,
  DashboardStatCell,
  DashboardStatGrid,
  DashboardStatRow,
  DashboardToolbarButton,
  DashboardToolbarIcons,
  cn,
  useConfirm,
  type DashboardDataTableColumn,
  type DashboardSortDirection,
} from "@dark-horse-safety/ui";
import {
  fleetApi,
  type FleetCalibration,
  type FleetEmptyHint,
  type FleetKpiCell,
} from "@/lib/fleet-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import {
  countActiveFleetFilters,
  DEFAULT_FLEET_FILTERS,
  FleetFiltersDrawer,
  fleetFiltersToParams,
  type FleetFilterValues,
} from "./fleet-filters-drawer";
import { FleetFilteredEmptyState } from "./fleet-empty-state";
import { downloadCsv, fleetBadgeTone } from "./fleet-ui";
import {
  OpsLoadFailedState,
} from "@/features/operations/operations-states";
import { useSession } from "@/features/app-shell/session-context";
import { useDebouncedValue, useRememberListUrl, useUrlParams, useUrlSearch } from "@/lib/use-url-search";
import { CrmListSkeleton } from "@/features/crm/crm-list-skeleton";

const SORT_OPTIONS = [
  { id: "nextDueAt", label: "Next Due" },
  { id: "lastCal", label: "Last Calibration" },
  { id: "asset", label: "Asset" },
  { id: "status", label: "Status" },
];

const STATUS_CHIPS = [
  { id: "OVERDUE", label: "Overdue" },
  { id: "DUE_SOON", label: "Due Soon" },
  { id: "CURRENT", label: "Current" },
  { id: "NO_INTERVAL", label: "No Interval" },
  { id: "OUT_OF_SERVICE", label: "Failed / Out of Service" },
];

const CAL_STATUSES = STATUS_CHIPS.map((chip) => chip.id);

/** List state kept in the URL, so reload and Back keep it. */
const URL_DEFAULTS = {
  status: "",
  asset: "",
  truck: "",
  from: "",
  to: "",
  sort: "nextDueAt",
  dir: "asc",
  page: "1",
  pageSize: "25",
};

export function CalibrationPage() {
  const router = useRouter();
  const { user } = useSession();
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const [loading, setLoading] = React.useState(true);
  const [loaded, setLoaded] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [kpi, setKpi] = React.useState<FleetKpiCell[]>([]);
  const [emptyHints, setEmptyHints] = React.useState<
    Record<string, FleetEmptyHint>
  >({});
  const [rows, setRows] = React.useState<FleetCalibration[]>([]);
  const [total, setTotal] = React.useState(0);
  const [q, setQ] = useUrlSearch();
  const debouncedQ = useDebouncedValue(q.trim(), 300);
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  useRememberListUrl();
  const page = Math.max(1, Number(url.page) || 1);
  const pageSize = Number(url.pageSize) || 25;
  const sortField = url.sort;
  const sortDirection: DashboardSortDirection = url.dir === "desc" ? "desc" : "asc";
  const appliedFilters = React.useMemo<FleetFilterValues>(
    () => ({
      ...DEFAULT_FLEET_FILTERS,
      status: url.status,
      asset: url.asset,
      parentTruck: url.truck,
      dateFrom: url.from,
      dateTo: url.to,
    }),
    [url.status, url.asset, url.truck, url.from, url.to],
  );
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  const [draftFilters, setDraftFilters] =
    React.useState<FleetFilterValues>(DEFAULT_FLEET_FILTERS);

  const [freqOpen, setFreqOpen] = React.useState(false);
  const [freqRow, setFreqRow] = React.useState<FleetCalibration | null>(null);
  const [freqDays, setFreqDays] = React.useState<number | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [confirm, confirmDialog] = useConfirm();

  const filterCount = countActiveFleetFilters(appliedFilters);

  function setFilters(next: FleetFilterValues) {
    setUrl({
      status: next.status,
      asset: next.asset,
      truck: next.parentTruck,
      from: next.dateFrom,
      to: next.dateTo,
      page: "1",
    });
  }

  // A new search starts at page 1; the first render keeps the page from the URL.
  const lastQ = React.useRef(debouncedQ);
  React.useEffect(() => {
    if (lastQ.current === debouncedQ) return;
    lastQ.current = debouncedQ;
    setUrl({ page: "1" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedQ]);

  const listParams = React.useMemo(
    () => ({
      q: debouncedQ || undefined,
      sort: sortField,
      direction: sortDirection,
      ...fleetFiltersToParams(appliedFilters),
    }),
    [debouncedQ, sortField, sortDirection, appliedFilters],
  );

  const reload = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [listRes, kpiRes] = await Promise.all([
        fleetApi.listCalibrations({ ...listParams, page, pageSize }),
        fleetApi.calibrationsKpi(),
      ]);
      setRows(listRes.data.items ?? []);
      setTotal(listRes.data.total ?? 0);
      setKpi(kpiRes.data.cells ?? []);
      setEmptyHints(kpiRes.data.emptyHints ?? {});
      setLoaded(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load");
      toastApiError(err);
    } finally {
      setLoading(false);
    }
  }, [listParams, page, pageSize]);

  React.useEffect(() => {
    void reload();
  }, [reload]);

  function applyStatusFilter(status: string) {
    setFilters({ ...appliedFilters, status: appliedFilters.status === status ? "" : status });
  }

  function clearStatusFilter() {
    setFilters({ ...appliedFilters, status: "" });
  }

  async function markOutOfService(row: FleetCalibration) {
    if (
      !(await confirm(
        `Mark ${row.assetCode} · ${row.assetLabel} out of service? Asset cannot deploy until cleared.`,
        { confirmLabel: "Mark out of service", destructive: true },
      ))
    ) {
      return;
    }
    setBusy(true);
    try {
      await fleetApi.markCalibrationOutOfService(row.id);
      toastSuccess("Marked out of service");
      void reload();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  async function submitFrequency() {
    if (!freqRow || !freqDays) return;
    setBusy(true);
    try {
      await fleetApi.adjustCalibrationFrequency(freqRow.id, freqDays);
      toastSuccess("Calibration frequency updated");
      setFreqOpen(false);
      void reload();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  async function exportAll() {
    // Every row the filters match, not only this page.
    try {
      const all: FleetCalibration[] = [];
      for (let next = 1; ; next++) {
        const res = await fleetApi.listCalibrations({ ...listParams, page: next, pageSize: 200 });
        all.push(...(res.data.items ?? []));
        if (all.length >= (res.data.total ?? 0) || !(res.data.items ?? []).length) break;
      }
      downloadCsv(
        "calibrations.csv",
        ["Code", "Asset", "Serial", "Truck", "Last", "Next due", "Result", "Status"],
        all.map((row) => [row.code, `${row.assetCode} ${row.assetLabel}`, row.serial, row.parentTruck, row.dateLabel, row.dueLabel, row.resultLabel, row.statusLabel]),
      );
    } catch (err) {
      toastApiError(err);
    }
  }

  const columns = React.useMemo<DashboardDataTableColumn<FleetCalibration>[]>(
    () => [
      {
        id: "asset",
        header: "Asset",
        className: "min-w-[150px] max-w-[240px]",
        // Figma: underlined asset code, then serial · truck (label as tooltip).
        cell: (row) => (
          <div className="min-w-0" title={row.assetLabel}>
            <div className="truncate font-sans text-[12px] uppercase text-[#E4E4E7] underline underline-offset-2">
              {row.assetCode}
            </div>
            <div className="truncate font-sans text-[12px] uppercase text-[#71717B]">
              {[row.serial || "—", row.parentTruck].filter(Boolean).join(" · ")}
            </div>
          </div>
        ),
      },
      {
        id: "model",
        header: "Model",
        cell: (row) => (
          <span className="font-sans text-[12px] uppercase text-[#C8C8C8]">
            {row.model}
          </span>
        ),
      },
      {
        id: "lastCal",
        header: "Last Cal",
        cell: (row) => (
          <span className="font-sans text-[12px] uppercase text-[#C8C8C8]">
            {row.dateLabel ?? "—"}
          </span>
        ),
      },
      {
        id: "nextDue",
        header: "Next Due",
        cell: (row) => (
          <div className="font-sans text-[12px] uppercase">
            <div className="text-[#E4E4E7]">{row.dueLabel ?? "—"}</div>
          </div>
        ),
      },
      {
        id: "result",
        header: "Result",
        cell: (row) => (
          <DashboardBadge pill variant={fleetBadgeTone(row.resultTone)}>
            {row.resultLabel}
          </DashboardBadge>
        ),
      },
      {
        id: "status",
        header: "Status",
        cell: (row) => (
          <DashboardBadge pill variant={fleetBadgeTone(row.statusTone)}>
            {row.statusLabel}
          </DashboardBadge>
        ),
      },
      {
        id: "actions",
        header: "",
        cell: (row) => (
          <DashboardRowActionMenu
            items={[
              {
                id: "open",
                label: "Open Record",
                onSelect: () => router.push(`/fleet/calibration/${row.code}`),
              },
              ...(canManage
                ? [{
                    id: "add",
                    label: "Add Calibration",
                    onSelect: () =>
                      router.push(`/fleet/calibration/new?asset=${encodeURIComponent(row.assetCode)}`),
                  }]
                : []),
              {
                id: "asset",
                label: "View Asset",
                onSelect: () => router.push(`/fleet/assets/${encodeURIComponent(row.assetCode)}`),
              },
              {
                id: "cert",
                label: "Download Certificate",
                onSelect: () => {
                  void fleetApi.getCalibration(row.code).then((res) => {
                    const item = res.data;
                    const lines = [
                      `Calibration ${item.code}`,
                      `Asset ${item.assetLabel} (${item.assetCode})`,
                      item.serial ? `Serial ${item.serial}` : null,
                      item.parentTruck ? `Truck ${item.parentTruck}` : null,
                      `Result ${item.resultLabel}`,
                      item.dateLabel ? `Calibrated ${item.dateLabel}` : null,
                      item.dueLabel ? `Next due ${item.dueLabel}` : null,
                      item.lot ? `Lot ${item.lot}` : null,
                      item.lotExpiry ? `Lot expiry ${item.lotExpiry}` : null,
                      item.technician ? `Technician ${item.technician}` : null,
                    ].filter(Boolean);
                    const blob = new Blob([lines.join("\n")], { type: "text/plain" });
                    const url = URL.createObjectURL(blob);
                    const link = document.createElement("a");
                    link.href = url;
                    link.download = `${item.code}.txt`;
                    link.click();
                    URL.revokeObjectURL(url);
                  }).catch(toastApiError);
                },
              },
              ...(canManage
                ? [
                    {
                      id: "freq",
                      label: "Adjust Frequency",
                      onSelect: () => {
                        setFreqRow(row);
                        setFreqDays(row.frequencyDays);
                        setFreqOpen(true);
                      },
                    },
                    {
                      id: "oos",
                      label: "Mark Out of Service",
                      destructive: true,
                      onSelect: () => void markOutOfService(row),
                    },
                  ]
                : []),
            ]}
          />
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canManage],
  );

  const statusFilter = appliedFilters.status;
  const emptyHint = statusFilter ? emptyHints[statusFilter] : undefined;
  const showFilteredEmpty = !loading && total === 0 && Boolean(emptyHint) && !debouncedQ;

  // The full-page loader only before the first answer; later refetches keep the table (and the search box focus).
  if (!loaded && !error) {
    return <CrmListSkeleton kpiCount={5} />;
  }
  if (error && !loaded) {
    return <OpsLoadFailedState className="m-5" description={error} onRetry={reload} />;
  }

  return (
    <div className="space-y-5 bg-[#09090B] p-5">
      {confirmDialog}
      <DashboardStatGrid>
        <DashboardStatRow columns={5}>
          {kpi.map((cell) => {
            const key = cell.filterKey ?? "";
            const active = Boolean(key && statusFilter === key);
            return (
              <button
                key={cell.title}
                type="button"
                onClick={() => key && applyStatusFilter(key)}
                className={cn(
                  "text-left transition-colors",
                  active && "border-b-2 border-[#E4E4E7]",
                )}
              >
                <DashboardStatCell {...cell} />
              </button>
            );
          })}
        </DashboardStatRow>
      </DashboardStatGrid>

      <DashboardListToolbar
        search={
          <DashboardSearchInput
            placeholder="Search asset, model, serial…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        }
        filters={
          <DashboardToolbarButton
            leftIcon={<DashboardToolbarIcons.Filter className="shrink-0" />}
            onClick={() => {
              setDraftFilters(appliedFilters);
              setFiltersOpen(true);
            }}
          >
            {filterCount > 0 ? `Filter (${filterCount})` : "Filter"}
          </DashboardToolbarButton>
        }
        chips={
          <div className="flex flex-wrap items-center gap-2">
            {STATUS_CHIPS.map((chip) => (
              <button
                key={chip.id}
                type="button"
                onClick={() => applyStatusFilter(chip.id)}
                className={`rounded-md border-[0.5px] px-2.5 py-1 font-sans text-[12px] uppercase transition-colors ${
                  statusFilter === chip.id
                    ? "border-[#3B82F6] bg-[#1E3A5F] text-[#93C5FD]"
                    : "border-[#27272A] text-[#71717B] hover:text-[#E4E4E7]"
                }`}
              >
                {chip.label}
              </button>
            ))}
          </div>
        }
        actions={
          <>
            <DashboardSortMenu
              options={SORT_OPTIONS}
              field={sortField}
              direction={sortDirection}
              onFieldChange={(field) => setUrl({ sort: field, page: "1" })}
              onDirectionChange={(dir) => setUrl({ dir, page: "1" })}
            />
            <DashboardExportMenu
              items={[
                {
                  id: "csv",
                  label: "Export filtered rows · CSV",
                  onSelect: () => void exportAll(),
                },
              ]}
            />
          </>
        }
      />

      {statusFilter ? (
        <div className="flex flex-wrap items-center gap-2 font-sans text-[12px] uppercase text-[#71717B]">
          <span>Filtered by:</span>
          <span className="inline-flex items-center gap-1.5 rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] px-2 py-1 text-[#E4E4E7]">
            {STATUS_CHIPS.find((chip) => chip.id === statusFilter)?.label ?? statusFilter.replace(/_/g, " ")}
            <button type="button" onClick={clearStatusFilter} aria-label="Clear">
              ×
            </button>
          </span>
          <button
            type="button"
            className="text-[#A1A1AA] underline underline-offset-2"
            onClick={clearStatusFilter}
          >
            Clear Filter
          </button>
        </div>
      ) : null}

      {showFilteredEmpty && emptyHint ? (
        <FleetFilteredEmptyState
          title={emptyHint.title}
          subtitle={emptyHint.subtitle}
          actionLabel={emptyHint.actionLabel}
          onAction={clearStatusFilter}
        />
      ) : (
        <>
          {!loading && total === 0 ? (
            <div className="rounded-lg border-[0.5px] border-[#27272A] bg-[#141414] px-6 py-10 text-center">
              <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">No calibrations match</p>
              <p className="mt-1 font-sans text-[12px] uppercase text-[#71717B]">
                {debouncedQ ? `Nothing found for “${debouncedQ}” with these filters.` : "No records with these filters."}
              </p>
            </div>
          ) : (
            <DashboardDataTable
              columns={columns}
              rows={rows}
              getRowId={(row) => row.id}
              onRowClick={(row) => router.push(`/fleet/calibration/${row.code}`)}
              rowHref={(row) => `/fleet/calibration/${row.code}`}
              emptyMessage="No calibration records"
            />
          )}

          <DashboardPagination
            page={page}
            pageSize={pageSize}
            total={total}
            onPageChange={(next) => setUrl({ page: String(next) })}
            onPageSizeChange={(size) => setUrl({ pageSize: String(size), page: "1" })}
          />
        </>
      )}

      <FleetFiltersDrawer
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        draft={draftFilters}
        onDraftChange={setDraftFilters}
        fields={["status", "asset", "parentTruck", "dateFrom", "dateTo"]}
        statusOptions={CAL_STATUSES}
        dateLabel="Next due"
        onClearAll={() => {
          setDraftFilters(DEFAULT_FLEET_FILTERS);
          setFilters(DEFAULT_FLEET_FILTERS);
          setFiltersOpen(false);
        }}
        onApply={() => {
          setFilters(draftFilters);
          setFiltersOpen(false);
        }}
      />

      <DashboardModal
        open={freqOpen}
        onClose={() => setFreqOpen(false)}
        title={freqRow ? `Adjust frequency · ${freqRow.assetCode}` : "Adjust Calibration Frequency"}
        footer={
          <>
            <DashboardToolbarButton onClick={() => setFreqOpen(false)}>
              Cancel
            </DashboardToolbarButton>
            <DashboardToolbarButton
              variant="primary"
              disabled={busy || !freqDays}
              onClick={() => void submitFrequency()}
            >
              Save
            </DashboardToolbarButton>
          </>
        }
      >
        <label className="block">
          <span className="mb-1.5 block font-sans text-[12px] uppercase text-[#71717B]">
            Frequency (Days)
          </span>
          <input
            type="number"
            min={1}
            value={freqDays ?? ""}
            onChange={(e) => setFreqDays(Number(e.target.value) || null)}
            className="h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[12px] text-[#E4E4E7] outline-none"
          />
        </label>
        {freqRow ? (
          <p className="mt-3 font-sans text-[12px] uppercase text-[#71717B]">
            Asset: {freqRow.assetCode} · {freqRow.assetLabel}. Next due moves to the last calibration plus this interval; the change is logged.
          </p>
        ) : null}
      </DashboardModal>
    </div>
  );
}
