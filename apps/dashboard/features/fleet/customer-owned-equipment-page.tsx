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
  OpsLoadingListState,
} from "@/features/operations/operations-states";
import { useUrlSearch } from "@/lib/use-url-search";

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
];

export function CustomerOwnedEquipmentPage() {
  const router = useRouter();
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [kpi, setKpi] = React.useState<FleetKpiCell[]>([]);
  const [rows, setRows] = React.useState<FleetCustomerOwned[]>([]);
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
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  const [busy, setBusy] = React.useState(false);

  const [detailOpen, setDetailOpen] = React.useState(false);
  const [detail, setDetail] = React.useState<FleetCustomerOwned | null>(null);

  const [freqOpen, setFreqOpen] = React.useState(false);
  const [freqRow, setFreqRow] = React.useState<FleetCustomerOwned | null>(null);
  const [freqDays, setFreqDays] = React.useState(365);

  const filterCount = countActiveFleetFilters(appliedFilters);
  const bulkOpen = selectedIds.length > 0;

  const reload = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [listRes, kpiRes] = await Promise.all([
        fleetApi.listCustomerOwned({
          page,
          pageSize,
          q: q.trim() || undefined,
          sort: sortField,
          direction: sortDirection,
          ...fleetFiltersToParams(appliedFilters),
        }),
        fleetApi.customerOwnedKpi(),
      ]);
      setRows(listRes.data.items ?? []);
      setTotal(listRes.data.total ?? 0);
      setKpi(kpiRes.data.cells ?? []);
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

  const kpiCells = React.useMemo(() => {
    const cells = [...kpi];
    if (cells.length < 5) {
      cells.push({
        title: "Total Registered",
        value: String(total),
        meta: "ON CUSTOMER SITES",
      });
    }
    return cells.slice(0, 5);
  }, [kpi, total]);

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

  function ownedBody(row: FleetCustomerOwned, patch: { operationalStatus?: string; frequency?: string }) {
    const date = (value?: string | null) => (value && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : undefined);
    return {
      name: row.description,
      type: row.type || "EQUIPMENT",
      customerName: row.customerName,
      customerId: row.customerId || undefined,
      serial: row.serial || undefined,
      location: row.wellSite || undefined,
      operationalStatus: patch.operationalStatus ?? row.operationalStatus,
      frequency: patch.frequency ?? row.frequency,
      formName: row.formName,
      nextDue: date(row.nextDueAt),
      lastInspected: date(row.lastInspectionAt),
      lastResult: row.lastInspectionResult || undefined,
      notes: row.notes,
      photoUrl: row.photoUrl,
    };
  }

  async function markOutOfService(row: FleetCustomerOwned) {
    setBusy(true);
    try {
      await fleetApi.saveCustomerOwned(ownedBody(row, { operationalStatus: "OUT OF SERVICE" }), row.id);
      toastSuccess(`${row.code} marked out of service`);
      void reload();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  async function submitFrequency() {
    if (!freqRow) return;
    setBusy(true);
    try {
      await fleetApi.saveCustomerOwned(ownedBody(freqRow, { frequency: `${freqDays} DAYS` }), freqRow.id);
      toastSuccess(`${freqRow.code} frequency saved`);
      setFreqOpen(false);
      void reload();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  const columns = React.useMemo<DashboardDataTableColumn<FleetCustomerOwned>[]>(
    () => [
      {
        id: "code",
        header: "Code",
        className: "w-[100px] max-w-[110px]",
        cell: (row) => (
          <button
            type="button"
            className="font-sans text-[12px] uppercase text-[#E4E4E7] underline underline-offset-2"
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
        className: "min-w-[130px] max-w-[170px]",
        cell: (row) => (
          <div>
            <div className="truncate font-sans text-[12px] uppercase text-[#E4E4E7]" title={row.description}>
              {row.description}
            </div>
            <DashboardBadge pill variant="review" className="mt-1">
              Customer Owned
            </DashboardBadge>
          </div>
        ),
      },
      {
        id: "type",
        header: "Type",
        className: "min-w-[80px] max-w-[100px]",
        cell: (row) => (
          <span className="block truncate font-sans text-[12px] uppercase text-[#C8C8C8]">
            {row.type ?? "—"}
          </span>
        ),
      },
      {
        id: "customer",
        header: "Owning Customer",
        className: "min-w-[100px] max-w-[130px]",
        cell: (row) => (
          <span className="block truncate font-sans text-[12px] uppercase text-[#C8C8C8]">
            {row.customerName}
          </span>
        ),
      },
      {
        id: "location",
        header: "Location / Well",
        className: "min-w-[100px] max-w-[130px]",
        cell: (row) => (
          <span className="block truncate font-sans text-[12px] uppercase text-[#C8C8C8]">
            {row.wellSite}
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
                onSelect: () => void openRecord(row),
              },
              {
                id: "edit",
                label: "Edit equipment",
                onSelect: () => router.push(`/fleet/customer-owned-equipment/${row.id}/edit`),
              },
              ...(row.photoUrl
                ? [{
                    id: "photo",
                    label: "Open photo",
                    onSelect: () => window.open(row.photoUrl, "_blank", "noopener,noreferrer"),
                  }]
                : []),
              {
                id: "freq",
                label: "Adjust Frequency",
                onSelect: () => {
                  setFreqRow(row);
                  setFreqDays(365);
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

  if (loading && rows.length === 0 && !error) {
    return <OpsLoadingListState />;
  }
  if (error && rows.length === 0) {
    return <OpsLoadFailedState description={error} onRetry={reload} />;
  }

  return (
    <div className="space-y-5 bg-[#09090B] p-5">
      <div className="rounded-lg border-[0.5px] border-[#2D4A6E] bg-[#121A24] px-4 py-3">
        <p className="font-sans text-[12px] uppercase leading-relaxed text-[#93C5FD]">
          Customer-owned equipment is tracked for inspection compliance only.
          Dark Horse does not own or maintain these assets — ownership remains
          with the customer.
        </p>
      </div>

      <DashboardStatGrid>
        <DashboardStatRow columns={5}>
          {kpiCells.map((cell) => (
            <DashboardStatCell key={cell.title} {...cell} />
          ))}
        </DashboardStatRow>
      </DashboardStatGrid>

      {bulkOpen ? (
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
              placeholder="Search customer, well, equipment…"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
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
              <DashboardSortMenu
                options={SORT_OPTIONS}
                field={sortField}
                direction={sortDirection}
                onFieldChange={setSortField}
                onDirectionChange={setSortDirection}
                showDirectionInTrigger={false}
              />
              <DashboardToolbarButton onClick={() => router.push("/fleet/customer-owned-equipment/new")}>
                Add equipment
              </DashboardToolbarButton>
              <DashboardExportMenu
                items={[
                  {
                    id: "csv",
                    label: "Export current view · CSV",
                    onSelect: () =>
                      downloadCsv(
                        "customer-owned.csv",
                        ["Code", "Equipment", "Customer", "Location", "Status", "Due"],
                        rows.map((row) => [row.code, row.description, row.customerName, row.wellSite, row.statusLabel, row.dueLabel]),
                      ),
                  },
                ]}
              />
            </>
          }
        />
      )}

      <DashboardDataTable
        columns={columns}
        rows={rows}
        getRowId={(row) => row.id}
        onRowClick={(row) => router.push(`/fleet/customer-owned-equipment/${row.id}/edit`)}
        rowHref={(row) => `/fleet/customer-owned-equipment/${row.id}/edit`}
        selectable
        selectedIds={selectedIds}
        onSelectedIdsChange={setSelectedIds}
        emptyMessage="No customer-owned equipment matches your filters"
      />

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

      <FleetFiltersDrawer
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        draft={draftFilters}
        onDraftChange={setDraftFilters}
        fields={["status", "asset", "dateFrom", "dateTo"]}
        statusOptions={CO_STATUSES}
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
        open={detailOpen}
        onClose={() => setDetailOpen(false)}
        title={detail ? detail.code : "Equipment"}
      >
        {detail ? (
          <div className="space-y-4 font-sans text-[12px] uppercase">
            <section>
              <p className="mb-2 text-[#71717B]">Equipment Info</p>
              <p className="text-[#E4E4E7]">{detail.description}</p>
              {detail.model ? (
                <p className="text-[#C8C8C8]">Model: {detail.model}</p>
              ) : null}
              {detail.serial ? (
                <p className="text-[#C8C8C8]">Serial: {detail.serial}</p>
              ) : null}
            </section>
            <section>
              <p className="mb-2 text-[#71717B]">Owning Customer</p>
              <p className="text-[#E4E4E7]">{detail.customerName}</p>
            </section>
            <section>
              <p className="mb-2 text-[#71717B]">Location / Well</p>
              <p className="text-[#E4E4E7]">
                {detail.wellSite ?? "—"}
                {detail.county ? ` · ${detail.county}` : ""}
              </p>
            </section>
            <section>
              <p className="mb-2 text-[#71717B]">Inspection History</p>
              <p className="text-[#C8C8C8]">
                Last: {detail.dateLabel ?? "—"}{" "}
                {detail.lastInspectionResult
                  ? `· ${detail.lastInspectionResult}`
                  : ""}
              </p>
              {detail.notes ? <p className="text-[#C8C8C8]">{detail.notes}</p> : null}
            </section>
          </div>
        ) : null}
      </DashboardModal>

      <DashboardModal
        open={freqOpen}
        onClose={() => setFreqOpen(false)}
        title="Adjust Frequency"
        footer={
          <>
            <DashboardToolbarButton onClick={() => setFreqOpen(false)}>
              Cancel
            </DashboardToolbarButton>
            <DashboardToolbarButton
              variant="primary"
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
            value={freqDays}
            onChange={(e) => setFreqDays(Number(e.target.value) || 1)}
            className="h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[12px] text-[#E4E4E7] outline-none"
          />
        </label>
      </DashboardModal>
    </div>
  );
}
