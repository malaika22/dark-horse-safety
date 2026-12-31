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
} from "@dark-horse-safety/ui";
import {
  fleetApi,
  type FleetCustomerOwned,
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
import { downloadCsv, fleetBadgeTone } from "./fleet-ui";
import {
  OpsLoadFailedState,
} from "@/features/operations/operations-states";
import { useSession } from "@/features/app-shell/session-context";
import { RecordLink } from "@/features/records/record-parts";
import { useDebouncedValue, useRememberListUrl, useUrlParams, useUrlSearch } from "@/lib/use-url-search";
import { ListSkeleton } from "@/features/loading/skeletons";

const SORT_OPTIONS = [
  { id: "nextDueAt", label: "Next Due" },
  { id: "customer", label: "Customer" },
  { id: "asset", label: "Asset" },
  { id: "status", label: "Status" },
];

const CO_STATUSES = [
  "OVERDUE",
  "EXPIRING",
  "NEEDS_REVIEW",
  "CURRENT",
  "OUT_OF_SERVICE",
];

/** List state kept in the URL, so reload and Back keep it. */
const URL_DEFAULTS = {
  status: "",
  asset: "",
  from: "",
  to: "",
  sort: "nextDueAt",
  dir: "asc",
  page: "1",
  pageSize: "25",
};

export function CustomerOwnedEquipmentPage() {
  const router = useRouter();
  const { user } = useSession();
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const [loading, setLoading] = React.useState(true);
  const [loaded, setLoaded] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [kpi, setKpi] = React.useState<FleetKpiCell[]>([]);
  const [registered, setRegistered] = React.useState<number | null>(null);
  const [rows, setRows] = React.useState<FleetCustomerOwned[]>([]);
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
    () => ({ ...DEFAULT_FLEET_FILTERS, status: url.status, asset: url.asset, dateFrom: url.from, dateTo: url.to }),
    [url.status, url.asset, url.from, url.to],
  );
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  const [confirm, confirmDialog] = useConfirm();
  const [draftFilters, setDraftFilters] =
    React.useState<FleetFilterValues>(DEFAULT_FLEET_FILTERS);
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  const [busy, setBusy] = React.useState(false);

  const [detailOpen, setDetailOpen] = React.useState(false);
  const [detail, setDetail] = React.useState<FleetCustomerOwned | null>(null);

  const filterCount = countActiveFleetFilters(appliedFilters);
  const bulkOpen = selectedIds.length > 0;

  function setFilters(next: FleetFilterValues) {
    setUrl({ status: next.status, asset: next.asset, from: next.dateFrom, to: next.dateTo, page: "1" });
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
        fleetApi.listCustomerOwned({ ...listParams, page, pageSize }),
        fleetApi.customerOwnedKpi(),
      ]);
      setRows(listRes.data.items ?? []);
      setTotal(listRes.data.total ?? 0);
      setKpi(kpiRes.data.cells ?? []);
      setRegistered(kpiRes.data.total ?? null);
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

  // "Total Registered" is every record, not the filtered list count.
  const kpiCells = React.useMemo(() => {
    const cells = [...kpi];
    if (cells.length < 5 && registered != null) {
      cells.push({
        title: "Total Registered",
        value: String(registered),
        meta: "ON CUSTOMER SITES",
      });
    }
    return cells.slice(0, 5);
  }, [kpi, registered]);

  function applyStatusFilter(status: string) {
    setFilters({ ...appliedFilters, status: appliedFilters.status === status ? "" : status });
  }

  async function openRecord(row: FleetCustomerOwned) {
    try {
      const res = await fleetApi.getCustomerOwned(row.id);
      setDetail(res.data);
      setDetailOpen(true);
    } catch (err) {
      toastApiError(err);
    }
  }

  async function markReviewed(ids: string[]) {
    if (!ids.length) return;
    if (!(await confirm(`Mark ${ids.length} item(s) reviewed? Your name and the time are recorded on each.`, { confirmLabel: "Mark reviewed" }))) return;
    setBusy(true);
    try {
      await fleetApi.markCustomerOwnedReviewed(ids);
      toastSuccess(`${ids.length} item(s) marked reviewed`);
      setSelectedIds([]);
      void reload();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  async function markOutOfService(row: FleetCustomerOwned) {
    if (!(await confirm(`Mark ${row.code} · ${row.description} out of service?`, { confirmLabel: "Mark out of service", destructive: true }))) return;
    setBusy(true);
    try {
      await fleetApi.markCustomerOwnedOutOfService(row.id);
      toastSuccess(`${row.code} marked out of service`);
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
      const all: FleetCustomerOwned[] = [];
      for (let next = 1; ; next++) {
        const res = await fleetApi.listCustomerOwned({ ...listParams, page: next, pageSize: 200 });
        all.push(...(res.data.items ?? []));
        if (all.length >= (res.data.total ?? 0) || !(res.data.items ?? []).length) break;
      }
      downloadCsv(
        "customer-owned.csv",
        ["Code", "Equipment", "Serial", "Type", "Customer", "Location", "Last inspected", "Result", "Due", "Status"],
        all.map((row) => [row.code, row.description, row.serial, row.type, row.customerName, row.wellSite, row.dateLabel, row.lastInspectionResult, row.dueLabel, row.statusLabel]),
      );
    } catch (err) {
      toastApiError(err);
    }
  }

  const columns = React.useMemo<DashboardDataTableColumn<FleetCustomerOwned>[]>(
    () => [
      {
        id: "code",
        header: "Code",
        className: "min-w-[120px] max-w-[190px]",
        cell: (row) => (
          <button
            type="button"
            title={row.code}
            className="block max-w-full truncate font-sans text-[12px] uppercase text-[#E4E4E7] underline underline-offset-2"
            onClick={(e) => {
              e.stopPropagation();
              void openRecord(row);
            }}
          >
            {row.code}
          </button>
        ),
      },
      {
        id: "asset",
        header: "Equipment",
        className: "min-w-[160px] max-w-[240px]",
        cell: (row) => (
          <div className="min-w-0">
            <div className="truncate font-sans text-[12px] uppercase text-[#E4E4E7]" title={row.description}>
              {row.description}
            </div>
            <div className="truncate font-sans text-[12px] uppercase text-[#A1A1AA]" title={row.serial || undefined}>
              {row.serial ? `SN ${row.serial}` : "SN —"}
            </div>
            <DashboardBadge variant="review" className="mt-1">
              Customer Owned
            </DashboardBadge>
          </div>
        ),
      },
      {
        id: "type",
        header: "Type",
        className: "min-w-[90px] max-w-[140px]",
        cell: (row) => (
          <span className="block truncate font-sans text-[12px] uppercase text-[#C8C8C8]" title={row.type || undefined}>
            {row.type || "—"}
          </span>
        ),
      },
      {
        id: "customer",
        header: "Owning Customer",
        className: "min-w-[100px] max-w-[160px]",
        cell: (row) => (
          <span className="block truncate font-sans text-[12px] uppercase text-[#C8C8C8]" title={row.customerName || undefined}>
            {row.customerName || "—"}
          </span>
        ),
      },
      {
        id: "location",
        header: "Location / Well",
        className: "min-w-[100px] max-w-[160px]",
        cell: (row) => (
          <span className="block truncate font-sans text-[12px] uppercase text-[#C8C8C8]" title={row.wellSite || undefined}>
            {row.wellSite || "—"}
          </span>
        ),
      },
      {
        id: "last",
        header: "Last Inspected",
        className: "min-w-[80px] max-w-[100px]",
        cell: (row) => (
          <span className="block truncate font-sans text-[12px] uppercase text-[#C8C8C8]">
            {row.dateLabel ?? "—"}
          </span>
        ),
      },
      {
        id: "result",
        header: "Result",
        className: "min-w-[70px] max-w-[100px]",
        cell: (row) => (
          <span className="block truncate font-sans text-[12px] uppercase text-[#C8C8C8]">
            {row.lastInspectionResult ?? "—"}
          </span>
        ),
      },
      {
        id: "due",
        header: "Next Due",
        className: "min-w-[80px] max-w-[100px]",
        cell: (row) => (
          <span className="block truncate font-sans text-[12px] uppercase text-[#C8C8C8]">
            {row.dueLabel ?? "—"}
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
                label: "Open Record",
                onSelect: () => void openRecord(row),
              },
              ...(canManage
                ? [{
                    id: "edit",
                    label: "Edit equipment",
                    onSelect: () => router.push(`/fleet/customer-owned-equipment/${row.id}/edit`),
                  }]
                : []),
              ...(row.photoUrl
                ? [{
                    id: "photo",
                    label: "Open photo",
                    onSelect: () => window.open(row.photoUrl, "_blank", "noopener,noreferrer"),
                  }]
                : []),
              ...(canManage && row.operationalStatus !== "OUT OF SERVICE"
                ? [{
                    id: "oos",
                    label: "Mark Out of Service",
                    destructive: true,
                    onSelect: () => void markOutOfService(row),
                  }]
                : []),
            ]}
          />
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canManage],
  );

  // The full-page loader only before the first answer; later refetches keep the table (and the search box focus).
  if (!loaded && !error) {
    return <ListSkeleton what="the equipment" tiles={5} filters={3} cols={columns.length} />;
  }
  if (error && !loaded) {
    return <OpsLoadFailedState className="m-5" description={error} onRetry={reload} />;
  }

  return (
    <div className="space-y-5 bg-[#09090B] p-5">
      {confirmDialog}
      <div className="rounded-lg border-[0.5px] border-[#2D4A6E] bg-[#121A24] px-4 py-3">
        <p className="font-sans text-[12px] uppercase leading-relaxed text-[#93C5FD]">
          Customer-owned equipment is tracked for inspection compliance only.
          Dark Horse does not own or maintain these assets — ownership remains
          with the customer.
        </p>
      </div>

      <DashboardStatGrid>
        <DashboardStatRow columns={5}>
          {kpiCells.map((cell) => {
            const key = cell.filterKey ?? "";
            return key ? (
              <button
                key={cell.title}
                type="button"
                onClick={() => applyStatusFilter(key)}
                className={cn("text-left", appliedFilters.status === key && "border-b-2 border-[#E4E4E7]")}
              >
                <DashboardStatCell {...cell} />
              </button>
            ) : (
              <DashboardStatCell key={cell.title} {...cell} />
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
      ) : (
        <DashboardListToolbar
          search={
            <DashboardSearchInput
              placeholder="Search customer, well, equipment, serial…"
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
          actions={
            <>
              <DashboardSortMenu
                options={SORT_OPTIONS}
                field={sortField}
                direction={sortDirection}
                onFieldChange={(field) => setUrl({ sort: field, page: "1" })}
                onDirectionChange={(dir) => setUrl({ dir, page: "1" })}
                showDirectionInTrigger={false}
              />
              {canManage ? (
                <DashboardToolbarButton onClick={() => router.push("/fleet/customer-owned-equipment/new")}>
                  Add equipment
                </DashboardToolbarButton>
              ) : null}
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
      )}

      {!loading && total === 0 ? (
        <div className="rounded-lg border-[0.5px] border-[#27272A] bg-[#141414] px-6 py-10 text-center">
          <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">No customer-owned equipment matches</p>
          <p className="mt-1 font-sans text-[12px] uppercase text-[#A1A1AA]">
            {debouncedQ ? `Nothing found for “${debouncedQ}” with these filters.` : "No records with these filters."}
          </p>
          {filterCount > 0 ? (
            <button type="button" className="mt-3 font-sans text-[12px] uppercase text-[#A1A1AA] underline underline-offset-2" onClick={() => setFilters(DEFAULT_FLEET_FILTERS)}>
              Clear filters
            </button>
          ) : null}
        </div>
      ) : (
        <DashboardDataTable
          columns={columns}
          rows={rows}
          getRowId={(row) => row.id}
          onRowClick={(row) => void openRecord(row)}
          selectable={canManage}
          selectedIds={selectedIds}
          onSelectedIdsChange={setSelectedIds}
          emptyMessage="No customer-owned equipment matches your filters"
        />
      )}

      <DashboardPagination
        page={page}
        pageSize={pageSize}
        total={total}
        onPageChange={(next) => setUrl({ page: String(next) })}
        onPageSizeChange={(size) => setUrl({ pageSize: String(size), page: "1" })}
      />

      <FleetFiltersDrawer
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        draft={draftFilters}
        onDraftChange={setDraftFilters}
        fields={["status", "asset", "dateFrom", "dateTo"]}
        statusOptions={CO_STATUSES}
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
        open={detailOpen}
        onClose={() => setDetailOpen(false)}
        title={detail ? detail.code : "Equipment"}
        footer={
          detail && canManage ? (
            <DashboardToolbarButton onClick={() => router.push(`/fleet/customer-owned-equipment/${detail.id}/edit`)}>
              Edit equipment
            </DashboardToolbarButton>
          ) : undefined
        }
      >
        {detail ? (
          <div className="space-y-4 font-sans text-[12px] uppercase">
            <section>
              <p className="mb-2 text-[#A1A1AA]">Equipment Info</p>
              <p className="text-[#E4E4E7]">{detail.description}</p>
              {detail.model ? (
                <p className="text-[#C8C8C8]">Model: {detail.model}</p>
              ) : null}
              {detail.serial ? (
                <p className="text-[#C8C8C8]">Serial: {detail.serial}</p>
              ) : null}
            </section>
            <section>
              <p className="mb-2 text-[#A1A1AA]">Owning Customer</p>
              <p className="text-[#E4E4E7]"><RecordLink href={detail.customerId && `/crm/accounts/${detail.customerId}`}>{detail.customerName || "—"}</RecordLink></p>
              {detail.formCustomerName && detail.formCustomerName !== detail.customerName ? (
                <p className="text-[#A1A1AA]">On the client form: {detail.formCustomerName}</p>
              ) : null}
            </section>
            <section>
              <p className="mb-2 text-[#A1A1AA]">Location / Well</p>
              <p className="text-[#E4E4E7]">
                {detail.wellSite || "—"}
                {detail.county ? ` · ${detail.county}` : ""}
              </p>
            </section>
            <section>
              <p className="mb-2 text-[#A1A1AA]">Inspection History</p>
              <p className="text-[#C8C8C8]">
                Last: {detail.dateLabel ?? "—"}{" "}
                {detail.lastInspectionResult
                  ? `· ${detail.lastInspectionResult}`
                  : ""}
              </p>
              <p className="text-[#C8C8C8]">{detail.dueLabel ?? "No due date"}</p>
              {detail.formName ? <p className="text-[#C8C8C8]">Form: {detail.formName}</p> : null}
              {detail.submissionNumber ? <p className="text-[#C8C8C8]">Submission no.: {detail.submissionNumber}</p> : null}
              {detail.notes ? <p className="text-[#C8C8C8]">{detail.notes}</p> : null}
            </section>
          </div>
        ) : null}
      </DashboardModal>

    </div>
  );
}
