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
  OpsLoadingListState,
} from "@/features/operations/operations-states";
import { useUrlSearch } from "@/lib/use-url-search";

const SORT_OPTIONS = [{ id: "nextDueAt", label: "Next Due (Soonest)" }];

const STATUS_CHIPS = [
  { id: "OVERDUE", label: "Overdue" },
  { id: "DUE_SOON", label: "Due Soon" },
  { id: "CURRENT", label: "Current" },
  { id: "OUT_OF_SERVICE", label: "Out of Service" },
];

const CAL_STATUSES = ["OVERDUE", "DUE_SOON", "CURRENT", "OUT_OF_SERVICE"];

export function CalibrationPage() {
  const router = useRouter();
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [kpi, setKpi] = React.useState<FleetKpiCell[]>([]);
  const [emptyHints, setEmptyHints] = React.useState<
    Record<string, FleetEmptyHint>
  >({});
  const [rows, setRows] = React.useState<FleetCalibration[]>([]);
  const [total, setTotal] = React.useState(0);
  const [q, setQ] = useUrlSearch();
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(25);
  const [sortField, setSortField] = React.useState("nextDueAt");
  const [sortDirection, setSortDirection] =
    React.useState<DashboardSortDirection>("asc");
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  const [appliedFilters, setAppliedFilters] =
    React.useState<FleetFilterValues>(DEFAULT_FLEET_FILTERS);
  const [draftFilters, setDraftFilters] =
    React.useState<FleetFilterValues>(DEFAULT_FLEET_FILTERS);

  const [freqOpen, setFreqOpen] = React.useState(false);
  const [freqRow, setFreqRow] = React.useState<FleetCalibration | null>(null);
  const [freqDays, setFreqDays] = React.useState<number | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [confirm, confirmDialog] = useConfirm();

  const filterCount = countActiveFleetFilters(appliedFilters);

  const reload = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [listRes, kpiRes] = await Promise.all([
        fleetApi.listCalibrations({
          page,
          pageSize,
          q: q.trim() || undefined,
          sort: sortField,
          direction: sortDirection,
          ...fleetFiltersToParams(appliedFilters),
        }),
        fleetApi.calibrationsKpi(),
      ]);
      setRows(listRes.data.items ?? []);
      setTotal(listRes.data.total ?? 0);
      setKpi(kpiRes.data.cells ?? []);
      setEmptyHints(kpiRes.data.emptyHints ?? {});
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load");
      toastApiError(err);
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, q, sortField, sortDirection, appliedFilters]);

  React.useEffect(() => {
    void reload();
  }, [reload]);

  function applyStatusFilter(status: string) {
    const next = {
      ...appliedFilters,
      status: appliedFilters.status === status ? "" : status,
    };
    setAppliedFilters(next);
    setDraftFilters(next);
    setPage(1);
  }

  function clearStatusFilter() {
    const next = { ...appliedFilters, status: "" };
    setAppliedFilters(next);
    setDraftFilters(next);
    setPage(1);
  }

  async function markOutOfService(row: FleetCalibration) {
    if (
      !(await confirm(
        `Mark ${row.assetLabel} out of service? Asset cannot deploy until cleared.`,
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

  const needsAction = rows.filter(
    (r) =>
      r.status === "OVERDUE" ||
      r.status === "DUE_SOON" ||
      r.status === "OUT_OF_SERVICE",
  );
  const currentRows = rows.filter((r) => r.status === "CURRENT");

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
              {[row.serial, row.parentTruck].filter(Boolean).join(" · ") || row.assetLabel}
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
              {
                id: "add",
                label: "Add Calibration",
                onSelect: () =>
                  router.push(`/fleet/calibration/new?asset=${encodeURIComponent(row.assetCode)}`),
              },
              {
                id: "asset",
                label: "View Asset",
                onSelect: () => router.push(`/fleet/assets/${row.assetCode}`),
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
            ]}
          />
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const statusFilter = appliedFilters.status;
  const emptyHint = statusFilter ? emptyHints[statusFilter] : undefined;
  const showFilteredEmpty = !loading && total === 0 && Boolean(emptyHint);

  function renderTable(sectionRows: FleetCalibration[], title?: string) {
    if (!sectionRows.length) return null;
    return (
      <div className="space-y-2">
        {title ? (
          <p className="font-sans text-[13px] font-normal uppercase text-[#71717B]">
            {title}
          </p>
        ) : null}
        <DashboardDataTable
          columns={columns}
          rows={sectionRows}
          getRowId={(row) => row.id}
          onRowClick={(row) => router.push(`/fleet/calibration/${row.code}`)}
          rowHref={(row) => `/fleet/calibration/${row.code}`}
          emptyMessage="No calibration records"
        />
      </div>
    );
  }

  if (loading && rows.length === 0 && !error) {
    return <OpsLoadingListState />;
  }
  if (error && rows.length === 0) {
    return <OpsLoadFailedState description={error} onRetry={reload} />;
  }

  const grouped = !statusFilter && needsAction.length && currentRows.length;

  return (
    <div className="space-y-5 bg-[#09090B] p-5">
      {confirmDialog}
      <DashboardStatGrid>
        <DashboardStatRow columns={4}>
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
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
          />
        }
        filters={
          <div className="flex flex-wrap items-center gap-2">
            <DashboardToolbarButton
              leftIcon={<DashboardToolbarIcons.Filter className="shrink-0" />}
              onClick={() => {
                setDraftFilters(appliedFilters);
                setFiltersOpen(true);
              }}
            >
              {filterCount > 0 ? `Filter (${filterCount})` : "Filter"}
            </DashboardToolbarButton>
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
              onFieldChange={setSortField}
              onDirectionChange={setSortDirection}
              showDirectionInTrigger={false}
            />
            <span className="hidden font-sans text-[12px] uppercase text-[#71717B] sm:inline">
              Overdue rows stay pinned
            </span>
            <DashboardExportMenu
              items={[
                {
                  id: "csv",
                  label: "Export current view · CSV",
                  onSelect: () =>
                    downloadCsv(
                      "calibrations.csv",
                      ["Code", "Asset", "Serial", "Truck", "Last", "Next due", "Result", "Status"],
                      rows.map((row) => [row.code, row.assetLabel, row.serial, row.parentTruck, row.dateLabel, row.dueLabel, row.resultLabel, row.statusLabel]),
                    ),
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
            {statusFilter.replace(/_/g, " ")}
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
          {grouped ? (
            <>
              {renderTable(needsAction, "Needs Action")}
              {renderTable(currentRows, "Current")}
            </>
          ) : (
            renderTable(rows)
          )}

          <DashboardPagination
            page={page}
            pageSize={pageSize}
            total={total}
            onPageChange={setPage}
            onPageSizeChange={(size) => {
              setPageSize(size);
              setPage(1);
            }}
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
        onClearAll={() => {
          setDraftFilters(DEFAULT_FLEET_FILTERS);
          setAppliedFilters(DEFAULT_FLEET_FILTERS);
          setPage(1);
          setFiltersOpen(false);
        }}
        onApply={() => {
          setAppliedFilters(draftFilters);
          setPage(1);
          setFiltersOpen(false);
        }}
      />

      <DashboardModal
        open={freqOpen}
        onClose={() => setFreqOpen(false)}
        title="Adjust Calibration Frequency"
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
            Asset: {freqRow.assetLabel}
          </p>
        ) : null}
      </DashboardModal>
    </div>
  );
}
