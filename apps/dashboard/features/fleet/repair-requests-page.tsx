"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DashboardBadge,
  DashboardBulkSelectBar,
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
  DashboardInput,
} from "@dark-horse-safety/ui";
import {
  fleetApi,
  type FleetEmptyHint,
  type FleetKpiCell,
  type FleetRepair,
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
import {
  useDebouncedValue,
  useRememberListUrl,
  useUrlParams,
  useUrlReady,
  useUrlSearch,
} from "@/lib/use-url-search";
import { formatYardDate } from "@/lib/yard-time";
import { useSession } from "@/features/app-shell/session-context";
import { PanelBones, Skeleton, TableBones, TileBones, ToolbarBones } from "@/features/loading/skeletons";

const SORT_OPTIONS = [
  { id: "priority", label: "Priority Then Age" },
  { id: "reportedAt", label: "Reported Date" },
  { id: "eta", label: "ETA" },
  { id: "status", label: "Status" },
];

const REPAIR_STATUSES = [
  "NOT_CLOSED",
  "OPEN",
  "IN_REPAIR",
  "AWAITING_PARTS",
  "CLOSED",
  "CANCELLED",
];

const REPAIR_PRIORITIES = ["URGENT", "HIGH", "MEDIUM", "LOW"];

type ModalKind = "vendor" | "eta" | "asset" | "po" | null;

// List state kept in the URL, so refresh and Back from a request keep it.
const URL_DEFAULTS = {
  status: "",
  priority: "",
  asset: "",
  truck: "",
  from: "",
  to: "",
  overdue: "",
  sort: "priority",
  dir: "desc",
  page: "1",
  pageSize: "25",
};

const FILTER_LABELS: Array<[keyof FleetFilterValues, string]> = [
  ["status", "Status"],
  ["priority", "Priority"],
  ["asset", "Asset"],
  ["parentTruck", "Truck"],
  ["dateFrom", "From"],
  ["dateTo", "To"],
];

export function RepairRequestsPage() {
  const router = useRouter();
  const { user } = useSession();
  // New requests, edit, cancel, resolve and parts are for admins and supervisors (the API refuses others).
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const [loaded, setLoaded] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [kpi, setKpi] = React.useState<FleetKpiCell[]>([]);
  const [emptyHints, setEmptyHints] = React.useState<
    Record<string, FleetEmptyHint>
  >({});
  const [rows, setRows] = React.useState<FleetRepair[]>([]);
  const [workflow, setWorkflow] = React.useState<
    Array<{
      status: string;
      statusLabel: string;
      count: number;
      items: FleetRepair[];
    }>
  >([]);
  const [total, setTotal] = React.useState(0);
  const [q, setQ] = useUrlSearch();
  const debouncedQ = useDebouncedValue(q.trim());
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  const urlReady = useUrlReady();
  useRememberListUrl();
  const page = Math.max(1, Number(url.page) || 1);
  const pageSize = Number(url.pageSize) || 25;
  const setPage = (p: number) => setUrl({ page: String(p) });
  const sortField = url.sort;
  const sortDirection: DashboardSortDirection = url.dir === "asc" ? "asc" : "desc";
  const overdueOnly = url.overdue === "1";
  const appliedFilters = React.useMemo<FleetFilterValues>(
    () => ({
      ...DEFAULT_FLEET_FILTERS,
      status: url.status,
      priority: url.priority,
      asset: url.asset,
      parentTruck: url.truck,
      dateFrom: url.from,
      dateTo: url.to,
    }),
    [url],
  );
  const setAppliedFilters = (f: FleetFilterValues, overdue = overdueOnly) =>
    setUrl({
      status: f.status,
      priority: f.priority,
      asset: f.asset,
      truck: f.parentTruck,
      from: f.dateFrom,
      to: f.dateTo,
      overdue: overdue ? "1" : "",
      page: "1",
    });
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  const [draftFilters, setDraftFilters] =
    React.useState<FleetFilterValues>(DEFAULT_FLEET_FILTERS);

  const [modalKind, setModalKind] = React.useState<ModalKind>(null);
  const [activeRow, setActiveRow] = React.useState<FleetRepair | null>(null);
  const [modalValue, setModalValue] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [confirm, confirmDialog] = useConfirm();
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  const [bulkKind, setBulkKind] = React.useState<"eta" | "vendor" | null>(null);
  const [bulkValue, setBulkValue] = React.useState("");

  const filterCount = countActiveFleetFilters(appliedFilters);

  // Counts and workflow: on open and after a write, not on every keystroke.
  const reloadSide = React.useCallback(
    () =>
      Promise.all([fleetApi.repairsKpi(), fleetApi.repairsWorkflow()])
        .then(([kpiRes, wfRes]) => {
          setKpi(kpiRes.data.cells ?? []);
          setEmptyHints(kpiRes.data.emptyHints ?? {});
          setWorkflow(wfRes.data.columns ?? []);
        })
        .catch(toastApiError),
    [],
  );

  const requestId = React.useRef(0);
  const reloadList = React.useCallback(async () => {
    if (!urlReady) return;
    const id = ++requestId.current;
    setError(null);
    try {
      const listRes = await fleetApi.listRepairs({
        page,
        pageSize,
        q: debouncedQ || undefined,
        sort: sortField,
        direction: sortDirection,
        overdueVsEta: overdueOnly || undefined,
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
  }, [urlReady, page, pageSize, debouncedQ, sortField, sortDirection, appliedFilters, overdueOnly]);

  const reload = React.useCallback(async () => {
    await Promise.all([reloadList(), reloadSide()]);
  }, [reloadList, reloadSide]);

  React.useEffect(() => {
    void reloadList();
  }, [reloadList]);

  React.useEffect(() => {
    void reloadSide();
  }, [reloadSide]);

  function applyStatusFilter(status: string) {
    if (status === "OVERDUE") {
      setAppliedFilters({ ...appliedFilters, status: "" }, !overdueOnly);
      return;
    }
    setAppliedFilters(
      { ...appliedFilters, status: appliedFilters.status === status ? "" : status },
      false,
    );
  }

  /** Empty-state action and "Clear filters": back to every request, overdue toggle included. */
  function clearAllFilters() {
    setAppliedFilters(DEFAULT_FLEET_FILTERS, false);
  }

  function openModal(kind: ModalKind, row: FleetRepair) {
    setModalKind(kind);
    setActiveRow(row);
    if (kind === "vendor") setModalValue(row.vendor ?? "");
    else if (kind === "eta") setModalValue(row.etaAt ? row.etaAt.slice(0, 10) : "");
    else if (kind === "asset") setModalValue(row.assignedName ?? "");
    else if (kind === "po") setModalValue(row.purchaseOrder ?? "");
    else setModalValue("");
  }

  async function submitModal() {
    if (!activeRow || !modalKind) return;
    setBusy(true);
    try {
      const body: Record<string, string> = {};
      if (modalKind === "vendor") body.vendorName = modalValue.trim();
      if (modalKind === "eta") body.etaAt = modalValue.trim();
      if (modalKind === "asset") body.assignedName = modalValue.trim();
      if (modalKind === "po") body.purchaseOrder = modalValue.trim();
      await fleetApi.updateRepair(activeRow.id, body);
      toastSuccess("Repair request updated");
      setModalKind(null);
      void reload();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  async function cancelRepair(row: FleetRepair) {
    if (!(await confirm(`Cancel repair request ${row.code}?`, { confirmLabel: "Cancel request", destructive: true }))) return;
    setBusy(true);
    try {
      await fleetApi.cancelRepair(row.id);
      toastSuccess(`${row.code} cancelled`);
      void reload();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  const columns: DashboardDataTableColumn<FleetRepair>[] = [
      {
        id: "code",
        header: "RR#",
        cell: (row) => (
          <span className="whitespace-nowrap font-sans text-[12px] uppercase text-[#A1A1AA]">
            {row.code}
          </span>
        ),
      },
      {
        id: "reportedAt",
        header: "Reported",
        cell: (row) => (
          <span className="whitespace-nowrap font-sans text-[12px] uppercase text-[#C8C8C8]">
            {row.reportedAt ? formatYardDate(row.reportedAt) : row.dateLabel ?? "—"}
          </span>
        ),
      },
      {
        id: "asset",
        header: "Asset",
        className: "min-w-[110px] max-w-[130px]",
        cell: (row) => (
          <div className="max-w-[130px]">
            <div className="truncate font-sans text-[12px] uppercase text-[#E4E4E7]">
              {row.assetCode}
            </div>
            <div className="truncate font-sans text-[12px] uppercase text-[#A1A1AA]">
              {row.assetLabel}
            </div>
          </div>
        ),
      },
      {
        id: "truck",
        header: "Parent Truck",
        className: "min-w-[80px] max-w-[90px]",
        cell: (row) => (
          <span className="block truncate font-sans text-[12px] uppercase text-[#C8C8C8]">
            {row.parentTruck ?? "—"}
          </span>
        ),
      },
      {
        id: "issue",
        header: "Issue",
        className: "min-w-[130px] max-w-[160px]",
        cell: (row) => (
          <span title={row.issue} className="line-clamp-2 whitespace-normal font-sans text-[12px] uppercase text-[#C8C8C8]">
            {row.issue}
          </span>
        ),
      },
      {
        id: "priority",
        header: "Priority",
        cell: (row) => (
          <DashboardBadge variant={fleetBadgeTone(row.priorityTone)}>
            {row.priorityLabel}
          </DashboardBadge>
        ),
      },
      {
        id: "vendor",
        header: "Vendor",
        className: "min-w-[80px] max-w-[120px]",
        cell: (row) => (
          <span className="block truncate font-sans text-[12px] uppercase text-[#C8C8C8]">
            {row.vendor ?? "—"}
          </span>
        ),
      },
      {
        id: "reported",
        header: "Reported By",
        className: "min-w-[80px] max-w-[100px]",
        cell: (row) => (
          <span className="block truncate font-sans text-[12px] uppercase text-[#C8C8C8]">
            {row.reportedBy ?? row.assignedName ?? "—"}
          </span>
        ),
      },
      {
        id: "eta",
        header: "ETA",
        className: "min-w-[80px]",
        cell: (row) => (
          <span
            className={cn(
              "font-sans text-[12px] uppercase",
              row.overdueVsEta ? "text-[#FFBBCA]" : "text-[#C8C8C8]",
            )}
          >
            {row.etaLabel ?? "—"}
          </span>
        ),
      },
      {
        id: "days",
        header: "Days Open",
        className: "w-[70px]",
        cell: (row) => (
          <span className="block truncate font-sans text-[12px] uppercase text-[#C8C8C8]">
            {row.daysOpen ?? "—"}
          </span>
        ),
      },
      {
        id: "status",
        header: "Status",
        cell: (row) => (
          <DashboardBadge variant={fleetBadgeTone(row.statusTone)}>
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
                label: "Open",
                onSelect: () => router.push(`/fleet/repair-requests/${row.code}`),
              },
              ...(canManage && row.status !== "CLOSED" && row.status !== "CANCELLED"
                ? [
              {
                id: "resolve",
                label: "Resolve",
                onSelect: () => router.push(`/fleet/repair-requests/${row.code}#resolve`),
              },
              {
                id: "vendor",
                label: "Reassign Vendor",
                onSelect: () => openModal("vendor", row),
              },
              {
                id: "eta",
                label: "Update ETA",
                onSelect: () => openModal("eta", row),
              },
              {
                id: "po",
                label: "Link Purchase Order",
                onSelect: () => openModal("po", row),
              },
              {
                id: "cancel",
                label: "Cancel Request",
                destructive: true,
                onSelect: () => void cancelRepair(row),
              },
                  ]
                : []),
              {
                id: "asset",
                label: "Move Asset",
                onSelect: () => router.push(`/fleet/assets/${encodeURIComponent(row.assetCode)}/move`),
              },
              {
                id: "print",
                label: "Print Work Ticket",
                onSelect: () => router.push(`/fleet/repair-requests/${row.code}#print`),
              },
            ]}
          />
        ),
      },
  ];

  const modalTitle =
    modalKind === "vendor"
      ? "Reassign Vendor"
      : modalKind === "eta"
        ? "Update ETA"
        : modalKind === "asset"
          ? "Move Asset"
          : modalKind === "po"
            ? "Link PO"
            : "";

  const statusFilter = appliedFilters.status;
  const emptyHint = overdueOnly
    ? emptyHints.OVERDUE
    : statusFilter
      ? emptyHints[statusFilter]
      : undefined;
  const showFilteredEmpty = loaded && total === 0 && Boolean(emptyHint);
  const chips = FILTER_LABELS.filter(([key]) => appliedFilters[key]).map(([key, label]) => ({
    key,
    label: `${label}: ${String(appliedFilters[key]).replace(/_/g, " ")}`,
  }));

  // The full-page loader only before the first answer; later refetches keep the table and the search focus.
  if (!loaded && !error) {
    return (
      <Skeleton what="repair requests" look="page">
        <TileBones kind="list" count={5} />
        <PanelBones icon={false} lines={3} />
        <ToolbarBones filters={3} />
        <TableBones cols={columns.length} />
      </Skeleton>
    );
  }
  if (error && rows.length === 0) {
    return <OpsLoadFailedState className="m-5" description={error} onRetry={reload} />;
  }

  return (
    <div className="space-y-5 bg-[#09090B] p-5">
      {confirmDialog}
      <DashboardStatGrid>
        <DashboardStatRow columns={5}>
          {kpi.map((cell) => {
            const key = cell.filterKey ?? "";
            const active = Boolean(
              key && (key === "OVERDUE" ? overdueOnly : statusFilter === key),
            );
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

      {workflow.length ? (
        <section className="overflow-x-auto rounded-lg border-[0.5px] border-[#27272A] bg-panel p-3 sm:p-4">
          <p className="mb-3 font-sans text-[13px] font-normal uppercase text-[#A1A1AA]">
            Workflow
          </p>
          <div className="flex min-w-max gap-3">
            {workflow.map((col) => (
              <div
                key={col.status}
                className="w-[160px] shrink-0 rounded-lg border-[0.5px] border-[#27272A] bg-[#141414] p-2"
              >
                <div className="mb-2 flex items-center justify-between">
                  <span className="font-sans text-[12px] uppercase text-[#E4E4E7]">
                    {col.statusLabel}
                  </span>
                  <span className="font-sans text-[12px] uppercase text-[#A1A1AA]">
                    {col.count}
                  </span>
                </div>
                <div className="space-y-1.5">
                  {col.items.slice(0, 4).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => router.push(`/fleet/repair-requests/${item.code}`)}
                      className="block w-full rounded border-[0.5px] border-[#27272A] px-2 py-1.5 text-left hover:bg-[#18181B]"
                    >
                      <p className="break-all font-sans text-[12px] uppercase text-[#A1A1AA]">
                        {item.code}
                      </p>
                      <p className="truncate font-sans text-[12px] uppercase text-[#C8C8C8]">
                        {item.assetLabel}
                      </p>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <DashboardListToolbar
        search={
          <DashboardSearchInput
            placeholder="Search RR#, asset, truck, reporter…"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              if (page !== 1) setPage(1);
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
              <DashboardToolbarButton onClick={() => router.push("/fleet/repair-requests/new")}>
                New request
              </DashboardToolbarButton>
            ) : null}
            <DashboardToolbarButton
              onClick={() => setAppliedFilters(appliedFilters, !overdueOnly)}
            >
              {overdueOnly ? "Overdue only ×" : "Overdue only"}
            </DashboardToolbarButton>
            <DashboardSortMenu
              options={SORT_OPTIONS}
              field={sortField}
              direction={sortDirection}
              onFieldChange={(sort) => setUrl({ sort, page: "1" })}
              onDirectionChange={(dir) => setUrl({ dir, page: "1" })}
              showDirectionInTrigger={false}
            />
            <span className="hidden font-sans text-[12px] uppercase text-[#A1A1AA] sm:inline">
              Urgent rows stay pinned
            </span>
            <DashboardExportMenu
              items={[
                {
                  id: "csv",
                  label: "Export current view · CSV",
                  onSelect: () =>
                    downloadCsv(
                      "repair-requests.csv",
                      ["Code", "Reported", "Asset", "Issue", "Truck", "Status", "Priority", "Vendor", "ETA"],
                      rows.map((row) => [row.code, row.dateLabel, row.assetLabel, row.issue, row.parentTruck, row.statusLabel, row.priorityLabel, row.vendorName, row.etaLabel]),
                    ),
                },
              ]}
            />
          </>
        }
      />

      {chips.length || overdueOnly ? (
        <div className="flex flex-wrap items-center gap-2 font-sans text-[12px] uppercase text-[#A1A1AA]">
          <span>Filtered by:</span>
          {chips.map((chip) => (
            <span
              key={chip.key}
              className="inline-flex items-center gap-1.5 rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] px-2 py-1 text-[#E4E4E7]"
            >
              {chip.label}
              <button
                type="button"
                onClick={() => setAppliedFilters({ ...appliedFilters, [chip.key]: DEFAULT_FLEET_FILTERS[chip.key] })}
                aria-label={`Clear ${chip.label}`}
              >
                ×
              </button>
            </span>
          ))}
          {overdueOnly ? (
            <span className="inline-flex items-center gap-1.5 rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] px-2 py-1 text-[#E4E4E7]">
              Overdue vs ETA
              <button type="button" onClick={() => setAppliedFilters(appliedFilters, false)} aria-label="Clear overdue">
                ×
              </button>
            </span>
          ) : null}
          <button
            type="button"
            className="text-[#A1A1AA] underline underline-offset-2"
            onClick={clearAllFilters}
          >
            Clear Filters
          </button>
        </div>
      ) : null}

      {showFilteredEmpty && emptyHint ? (
        <FleetFilteredEmptyState
          title={emptyHint.title}
          subtitle={emptyHint.subtitle}
          actionLabel={emptyHint.actionLabel}
          onAction={clearAllFilters}
        />
      ) : (
        <>
          {canManage && selectedIds.length > 0 ? (
            <DashboardBulkSelectBar
              selectedCount={selectedIds.length}
              actions={
                <div className="flex gap-2">
                  <DashboardToolbarButton onClick={() => { setBulkKind("eta"); setBulkValue(""); }}>Update ETA</DashboardToolbarButton>
                  <DashboardToolbarButton onClick={() => { setBulkKind("vendor"); setBulkValue(""); }}>Assign vendor</DashboardToolbarButton>
                </div>
              }
            />
          ) : null}
          <DashboardDataTable
            columns={columns}
            rows={rows}
            getRowId={(row) => row.id}
            onRowClick={(row) => router.push(`/fleet/repair-requests/${row.code}`)}
            rowHref={(row) => `/fleet/repair-requests/${row.code}`}
            selectable={canManage}
            selectedIds={selectedIds}
            onSelectedIdsChange={setSelectedIds}
            emptyMessage="No repair requests match your filters"
          />

          <DashboardPagination
            page={page}
            pageSize={pageSize}
            total={total}
            onPageChange={setPage}
            onPageSizeChange={(size) => setUrl({ pageSize: String(size), page: "1" })}
          />
        </>
      )}

      <FleetFiltersDrawer
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        draft={draftFilters}
        onDraftChange={setDraftFilters}
        fields={["status", "priority", "asset", "parentTruck", "dateFrom", "dateTo"]}
        statusOptions={REPAIR_STATUSES}
        priorityOptions={REPAIR_PRIORITIES}
        onClearAll={() => {
          setDraftFilters(DEFAULT_FLEET_FILTERS);
          clearAllFilters();
          setFiltersOpen(false);
        }}
        onApply={() => {
          setAppliedFilters(draftFilters);
          setFiltersOpen(false);
        }}
      />

      <DashboardModal
        open={Boolean(bulkKind)}
        onClose={() => setBulkKind(null)}
        title={bulkKind === "eta" ? "Update ETA" : "Assign vendor"}
        footer={
          <DashboardToolbarButton
            variant="primary"
            disabled={busy || !bulkValue.trim()}
            onClick={() => {
              void (async () => {
                setBusy(true);
                try {
                  await Promise.all(
                    selectedIds.map((id) =>
                      fleetApi.updateRepair(
                        id,
                        bulkKind === "eta" ? { etaAt: bulkValue.trim() } : { vendorName: bulkValue.trim() },
                      ),
                    ),
                  );
                  toastSuccess(`${selectedIds.length} repair${selectedIds.length === 1 ? "" : "s"} updated`);
                  setSelectedIds([]);
                  setBulkKind(null);
                  await reload();
                } catch (err) {
                  toastApiError(err);
                } finally {
                  setBusy(false);
                }
              })();
            }}
          >
            Save
          </DashboardToolbarButton>
        }
      >
        <DashboardInput
          type={bulkKind === "eta" ? "date" : "text"}
          value={bulkValue}
          onChange={(event) => setBulkValue(event.target.value)}
          placeholder={bulkKind === "eta" ? "" : "Vendor name"}
          className="h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[13px] uppercase text-[#E4E4E7] outline-none"
        />
      </DashboardModal>
      <DashboardModal
        open={Boolean(modalKind)}
        onClose={() => setModalKind(null)}
        title={modalTitle}
        footer={
          <>
            <DashboardToolbarButton onClick={() => setModalKind(null)}>
              Cancel
            </DashboardToolbarButton>
            <DashboardToolbarButton
              variant="primary"
              disabled={busy}
              onClick={() => void submitModal()}
            >
              Save
            </DashboardToolbarButton>
          </>
        }
      >
        <label className="block">
          <span className="mb-1.5 block font-sans text-[12px] uppercase text-[#A1A1AA]">
            {modalTitle}
          </span>
          <DashboardInput
            type={modalKind === "eta" ? "date" : "text"}
            value={modalValue}
            onChange={(e) => setModalValue(e.target.value)}
            className="h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none"
          />
        </label>
      </DashboardModal>
    </div>
  );
}
