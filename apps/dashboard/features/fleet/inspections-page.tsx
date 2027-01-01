"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DashboardBadge,
  DashboardBulkSelectBar,
  DashboardDataTable,
  DashboardExportMenu,
  DashboardListToolbar,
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
  personCase,
  sentenceCase,
  useConfirm,
  type DashboardDataTableColumn,
  type DashboardSortDirection,
} from "@dark-horse-safety/ui";
import {
  fleetApi,
  type FleetEmptyHint,
  type FleetInspection,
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
import { fleetBadgeTone } from "./fleet-ui";
import { CorrectiveActionModal } from "./corrective-action-modal";
import {
  OpsLoadFailedState,
} from "@/features/operations/operations-states";
import { useSession } from "@/features/app-shell/session-context";
import {
  useDebouncedValue,
  useRememberListUrl,
  useUrlParams,
  useUrlReady,
  useUrlSearch,
} from "@/lib/use-url-search";
import { ListSkeleton } from "@/features/loading/skeletons";

const SORT_OPTIONS = [
  { id: "inspected", label: "Date" },
  { id: "asset", label: "Asset" },
  { id: "inspector", label: "Inspector" },
  { id: "result", label: "Result" },
  { id: "status", label: "Status" },
  { id: "type", label: "Type" },
];

const INSPECTION_RESULTS = [
  "FAILED_OR_FINDINGS",
  "FAILED",
  "PASS",
  "PASS_WITH_FINDINGS",
  "NOT_DONE",
];

// List state kept in the URL, so refresh and Back from a record keep it.
const URL_DEFAULTS = {
  status: "",
  result: "",
  type: "",
  asset: "",
  truck: "",
  inspector: "",
  from: "",
  to: "",
  linked: "",
  sort: "inspected",
  dir: "desc",
  page: "1",
  pageSize: "25",
};

const FILTER_LABELS: Array<[keyof FleetFilterValues, string]> = [
  ["status", "Status"],
  ["result", "Result"],
  ["type", "Type"],
  ["asset", "Asset"],
  ["parentTruck", "Truck"],
  ["inspector", "Inspector"],
  ["dateFrom", "From"],
  ["dateTo", "To"],
];

/** A repair is raised from a failed inspection or one with findings only, and not twice or after the item passed again. */
const canRaiseRepair = (row: FleetInspection) =>
  (row.result === "FAILED" || row.result === "PASS_WITH_FINDINGS") && !row.hasLinkedRepair && row.followUp !== "PASSED_SINCE";

/** "MISSING" is the stored word for an inspection without a result. */
const filterWords = (value: string) => (value === "MISSING" || value === "NOT_DONE" ? "No result" : sentenceCase(value.replace(/_/g, " ")));
const columnsFor = (cells: number) => (Math.min(5, Math.max(1, cells)) as 1 | 2 | 3 | 4 | 5);

export function InspectionsPage() {
  const router = useRouter();
  const { user } = useSession();
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const [confirm, confirmDialog] = useConfirm();
  const [loaded, setLoaded] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [kpi, setKpi] = React.useState<FleetKpiCell[]>([]);
  const [typeOptions, setTypeOptions] = React.useState<string[]>([]);
  const [emptyHints, setEmptyHints] = React.useState<
    Record<string, FleetEmptyHint>
  >({});
  const [rows, setRows] = React.useState<FleetInspection[]>([]);
  const [total, setTotal] = React.useState(0);
  const [q, setQ] = useUrlSearch();
  const debouncedQ = useDebouncedValue(q.trim());
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  const urlReady = useUrlReady();
  useRememberListUrl();
  const page = Math.max(1, Number(url.page) || 1);
  const pageSize = Number(url.pageSize) || 25;
  const sortField = url.sort;
  const sortDirection: DashboardSortDirection = url.dir === "asc" ? "asc" : "desc";
  const appliedFilters = React.useMemo<FleetFilterValues>(
    () => ({
      ...DEFAULT_FLEET_FILTERS,
      status: url.status,
      result: url.result,
      type: url.type,
      asset: url.asset,
      parentTruck: url.truck,
      inspector: url.inspector,
      dateFrom: url.from,
      dateTo: url.to,
      hasLinkedRepair: url.linked === "1",
    }),
    [url],
  );
  const setAppliedFilters = (f: FleetFilterValues) =>
    setUrl({
      status: f.status,
      result: f.result,
      type: f.type,
      asset: f.asset,
      truck: f.parentTruck,
      inspector: f.inspector,
      from: f.dateFrom,
      to: f.dateTo,
      linked: f.hasLinkedRepair ? "1" : "",
      page: "1",
    });
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  const [draftFilters, setDraftFilters] =
    React.useState<FleetFilterValues>(DEFAULT_FLEET_FILTERS);
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  const [busy, setBusy] = React.useState(false);

  const [caInspection, setCaInspection] = React.useState<FleetInspection | null>(null);

  const filterCount = countActiveFleetFilters(appliedFilters);
  const bulkOpen = selectedIds.length > 0;

  // Counts and type options: on open and after a write, not on every keystroke.
  const reloadKpi = React.useCallback(
    () =>
      fleetApi
        .inspectionsKpi()
        .then((kpiRes) => {
          setKpi(kpiRes.data.cells ?? []);
          setTypeOptions(kpiRes.data.types ?? []);
          setEmptyHints(kpiRes.data.emptyHints ?? {});
        })
        .catch(toastApiError),
    [],
  );

  const requestId = React.useRef(0);
  const reload = React.useCallback(async () => {
    if (!urlReady) return;
    const id = ++requestId.current;
    setError(null);
    try {
      const listRes = await fleetApi.listInspections({
        page,
        pageSize,
        q: debouncedQ || undefined,
        sort: sortField,
        direction: sortDirection,
        ...fleetFiltersToParams(appliedFilters),
      });
      // A slower, older request must not overwrite a newer one.
      if (id !== requestId.current) return;
      setRows(listRes.data.items ?? []);
      setTotal(listRes.data.total ?? 0);
    } catch (err) {
      if (id !== requestId.current) return;
      setError(err instanceof Error ? err.message : "Failed to load");
      toastApiError(err);
    } finally {
      if (id === requestId.current) setLoaded(true);
    }
  }, [urlReady, page, pageSize, debouncedQ, sortField, sortDirection, appliedFilters]);

  React.useEffect(() => {
    void reload();
  }, [reload]);

  React.useEffect(() => {
    void reloadKpi();
  }, [reloadKpi]);

  function openRecord(row: FleetInspection) {
    router.push(`/fleet/inspections/${row.id}`);
  }

  function applyStatusFilter(status: string) {
    setAppliedFilters({
      ...appliedFilters,
      status: appliedFilters.status === status ? "" : status,
    });
  }

  function clearFilter(key: keyof FleetFilterValues) {
    setAppliedFilters({ ...appliedFilters, [key]: DEFAULT_FLEET_FILTERS[key] });
  }

  async function markReviewed(ids: string[]) {
    if (!ids.length) return;
    const ok = await confirm(
      `Mark ${ids.length} inspection${ids.length === 1 ? "" : "s"} reviewed? This clears “Needs review” and records your name.`,
      { confirmLabel: "Mark Reviewed" },
    );
    if (!ok) return;
    setBusy(true);
    try {
      await fleetApi.markInspectionsReviewed(ids);
      toastSuccess(`${ids.length} inspection(s) marked reviewed`);
      setSelectedIds([]);
      void reload();
      void reloadKpi();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  async function raiseRepair(row: FleetInspection) {
    const ok = await confirm(`Raise a repair request for ${row.assetCode} from ${row.code}?`, {
      confirmLabel: "Raise Repair",
    });
    if (!ok) return;
    try {
      const res = await fleetApi.createRepairFromInspection(row.id);
      toastSuccess(res.data.message);
      void reload();
      void reloadKpi();
    } catch (err) {
      toastApiError(err);
    }
  }

  const columns: DashboardDataTableColumn<FleetInspection>[] = [
    {
      id: "code",
      header: "INS#",
      cell: (row) => (
        <button
          type="button"
          className="font-sans text-[13px] text-[#E4E4E7] underline underline-offset-2"
          onClick={(e) => {
            e.stopPropagation();
            openRecord(row);
          }}
        >
          {row.code}
        </button>
      ),
    },
    {
      id: "asset",
      header: "Asset",
      cell: (row) => (
        <div className="max-w-[260px] font-sans text-[13px]">
          <div className="text-[#E4E4E7]">{row.assetCode}</div>
          <div className="truncate text-[#A1A1AA]" title={row.assetLabel}>
            {sentenceCase(row.assetLabel)}
          </div>
        </div>
      ),
    },
    {
      id: "type",
      header: "Type",
      cell: (row) => (
        <span className="font-sans text-[13px] text-[#C8C8C8]">{row.type ? sentenceCase(row.type) : "Not recorded"}</span>
      ),
    },
    {
      id: "inspector",
      header: "Inspector",
      cell: (row) => (
        <span className="font-sans text-[13px] text-[#C8C8C8]">
          {personCase(row.inspectorName)}
        </span>
      ),
    },
    {
      id: "date",
      header: "Date/Due",
      cell: (row) => (
        <div className="font-sans text-[13px]">
          <div className="text-[#E4E4E7]">{row.dateLabel ? personCase(row.dateLabel) : "No date"}</div>
          {row.dueLabel ? (
            <div className="text-[#A1A1AA]">{row.dueLabel}</div>
          ) : null}
        </div>
      ),
    },
    {
      id: "result",
      header: "Result",
      cell: (row) => (
        <div className="space-y-1">
          <DashboardBadge variant={fleetBadgeTone(row.resultTone)}>
            {sentenceCase(row.resultLabel)}
          </DashboardBadge>
          {row.clientResult && row.clientResult.toUpperCase() !== row.resultLabel ? (
            <div className="max-w-[180px] truncate font-sans text-[13px] text-[#A1A1AA]" title={row.clientResult}>
              {sentenceCase(row.clientResult)}
            </div>
          ) : null}
        </div>
      ),
    },
    {
      id: "status",
      header: "Status",
      cell: (row) => (
        <DashboardBadge variant={fleetBadgeTone(row.statusTone)}>
          {sentenceCase(row.statusLabel)}
        </DashboardBadge>
      ),
    },
    {
      id: "actions",
      header: "",
      cell: (row) => (
        <DashboardRowActionMenu
          items={[
            { id: "open", label: "Open Record", onSelect: () => openRecord(row) },
            ...(canManage && row.result === "FAILED"
              ? [{ id: "ca", label: "Create Corrective Action", onSelect: () => setCaInspection(row) }]
              : []),
            ...(canManage && canRaiseRepair(row)
              ? [{ id: "repair", label: "Raise Repair", onSelect: () => void raiseRepair(row) }]
              : []),
            // The client's forms are read-only (the API refuses them too).
            ...(canManage && !row.clientRecord && row.status !== "REVIEWED"
              ? [{ id: "reviewed", label: "Mark Reviewed", onSelect: () => void markReviewed([row.id]) }]
              : []),
          ]}
        />
      ),
    },
  ];

  const statusFilter = appliedFilters.status;
  const emptyHint = statusFilter ? emptyHints[statusFilter] : undefined;
  const showFilteredEmpty = loaded && total === 0 && Boolean(emptyHint);
  const chips = FILTER_LABELS.filter(([key]) => appliedFilters[key]).map(([key, label]) => ({
    key,
    label: `${label}: ${["status", "result"].includes(key) ? filterWords(String(appliedFilters[key])) : appliedFilters[key]}`,
  }));
  if (appliedFilters.hasLinkedRepair) chips.push({ key: "hasLinkedRepair", label: "Has linked repair" });

  // The full-page loader only before the first answer; later refetches keep the table and the search focus.
  if (!loaded && !error) {
    return <ListSkeleton what="inspections" className="p-3 sm:p-5" tiles={4} filters={3} cols={columns.length} />;
  }
  if (error && rows.length === 0) {
    return <OpsLoadFailedState className="m-5" description={error} onRetry={reload} />;
  }

  return (
    <div data-readable className="space-y-5 bg-[#09090B] p-3 sm:p-5">
      <DashboardStatGrid>
        <DashboardStatRow columns={columnsFor(kpi.length)}>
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
                <DashboardStatCell title={sentenceCase(cell.title)} value={cell.value} meta={cell.meta && sentenceCase(cell.meta)} />
              </button>
            );
          })}
        </DashboardStatRow>
      </DashboardStatGrid>

      {bulkOpen && canManage ? (
        <DashboardBulkSelectBar
          selectedCount={selectedIds.length}
          actions={
            <DashboardToolbarButton
              disabled={busy}
              onClick={() => void markReviewed(selectedIds)}
            >
              Mark Selected as Reviewed
            </DashboardToolbarButton>
          }
        />
      ) : null}

      <DashboardListToolbar
        search={
          <DashboardSearchInput
            placeholder="Search INS #, Asset, Inspector, WO..."
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              if (page !== 1) setUrl({ page: "1" });
            }}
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
        actions={
          <>
            {canManage ? (
              <DashboardToolbarButton
                variant="primary"
                onClick={() => router.push("/fleet/inspections/new")}
              >
                Add Record
              </DashboardToolbarButton>
            ) : null}
            <DashboardSortMenu
              options={SORT_OPTIONS}
              field={sortField}
              direction={sortDirection}
              onFieldChange={(sort) => setUrl({ sort, page: "1" })}
              onDirectionChange={(dir) => setUrl({ dir, page: "1" })}
              showDirectionInTrigger={false}
            />
            <DashboardExportMenu
              items={[
                {
                  id: "csv",
                  label: "Export current view · CSV",
                  onSelect: () => {
                    const header = [
                      "INS#",
                      "Asset Code",
                      "Asset",
                      "Type",
                      "Inspector",
                      "Date",
                      "Result",
                      "Client Result",
                      "Status",
                    ];
                    const lines = rows.map((r) =>
                      [
                        r.code,
                        r.assetCode,
                        r.assetLabel,
                        r.type,
                        r.inspectorName,
                        r.dateLabel,
                        r.resultLabel,
                        r.clientResult,
                        r.statusLabel,
                      ]
                        .map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`)
                        .join(","),
                    );
                    const blob = new Blob(
                      [[header.join(","), ...lines].join("\n")],
                      { type: "text/csv" },
                    );
                    const href = URL.createObjectURL(blob);
                    const a = document.createElement("a");
                    a.href = href;
                    a.download = "inspections.csv";
                    a.click();
                    URL.revokeObjectURL(href);
                  },
                },
              ]}
            />
          </>
        }
      />

      {chips.length ? (
        <div className="flex flex-wrap items-center gap-2 font-sans text-[13px] text-[#A1A1AA]">
          <span>Filtered by:</span>
          {chips.map((chip) => (
            <span
              key={chip.key}
              className="inline-flex items-center gap-1.5 rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] px-2 py-1 text-[#E4E4E7]"
            >
              {chip.label}
              <button type="button" onClick={() => clearFilter(chip.key)} aria-label={`Clear ${chip.label}`}>
                ×
              </button>
            </span>
          ))}
          <button
            type="button"
            className="text-[#A1A1AA] underline underline-offset-2"
            onClick={() => setAppliedFilters(DEFAULT_FLEET_FILTERS)}
          >
            Clear Filters
          </button>
        </div>
      ) : null}

      {showFilteredEmpty && emptyHint ? (
        <FleetFilteredEmptyState
          title={sentenceCase(emptyHint.title)}
          subtitle={sentenceCase(emptyHint.subtitle)}
          actionLabel={sentenceCase(emptyHint.actionLabel)}
          onAction={() => clearFilter("status")}
        />
      ) : (
        <>
          <DashboardDataTable
            columns={columns}
            rows={rows}
            getRowId={(row) => row.id}
            onRowClick={(row) => router.push(`/fleet/inspections/${row.id}`)}
            rowHref={(row) => `/fleet/inspections/${row.id}`}
            selectable={canManage && rows.some((row) => !row.clientRecord)}
            selectedIds={selectedIds}
            onSelectedIdsChange={(ids) => setSelectedIds(ids.filter((id) => !rows.find((row) => row.id === id)?.clientRecord))}
            emptyMessage="No inspections match your filters"
          />

          <DashboardPagination
            page={page}
            pageSize={pageSize}
            total={total}
            onPageChange={(p) => setUrl({ page: String(p) })}
            onPageSizeChange={(size) => setUrl({ pageSize: String(size), page: "1" })}
          />
        </>
      )}

      <FleetFiltersDrawer
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        draft={draftFilters}
        onDraftChange={setDraftFilters}
        fields={[
          "status",
          "result",
          "type",
          "asset",
          "parentTruck",
          "inspector",
          "dateFrom",
          "dateTo",
          "hasLinkedRepair",
        ]}
        // Only the statuses some inspection has, as in the figures above, and the one in use.
        statusOptions={[...new Set([...kpi.flatMap((cell) => cell.filterKey ?? []), ...(draftFilters.status ? [draftFilters.status] : [])])]}
        resultOptions={INSPECTION_RESULTS}
        typeOptions={typeOptions}
        onClearAll={() => {
          setDraftFilters(DEFAULT_FLEET_FILTERS);
          setAppliedFilters(DEFAULT_FLEET_FILTERS);
          setFiltersOpen(false);
        }}
        onApply={() => {
          setAppliedFilters(draftFilters);
          setFiltersOpen(false);
        }}
      />

      <CorrectiveActionModal
        key={caInspection?.id ?? "none"}
        inspection={caInspection}
        onClose={() => setCaInspection(null)}
        onCreated={() => {
          void reload();
          void reloadKpi();
        }}
      />
      {confirmDialog}
    </div>
  );
}
