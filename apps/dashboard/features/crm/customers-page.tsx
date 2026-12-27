"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DashboardBadge,
  DashboardBulkSelectBar,
  DashboardDataTable,
  DashboardExportMenu,
  DashboardFilterChips,
  DashboardFiltersDrawer,
  DashboardListToolbar,
  DashboardPagination,
  DashboardRowActionMenu,
  DashboardSaveNewViewModal,
  DashboardSaveViewsModal,
  DashboardSearchInput,
  DashboardSortMenu,
  DashboardStatCell,
  DashboardStatGrid,
  DashboardStatRow,
  DashboardTableBadgeStack,
  DashboardTablePrimaryCell,
  DashboardTableTruncatedText,
  DashboardToolbarButton,
  DashboardToolbarIcons,
  DEFAULT_LIST_FILTERS,
  type DashboardDataTableColumn,
  type DashboardListFiltersState,
  type DashboardSortDirection,
} from "@dark-horse-safety/ui";
import { crmApi, downloadCsv, downloadPdf, downloadXlsx } from "@/lib/crm-api";
import { mapCustomerRow } from "@/lib/crm-mappers";
import { kpiCellsFromApi } from "@/lib/crm-ui";
import { useCrmList } from "@/lib/use-crm-list";
import { useCrmLookups, lookupOptions, optionLabel } from "@/lib/use-crm-lookups";
import { useCrmSavedViews } from "@/lib/use-crm-saved-views";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { CrmListLoadGate } from "@/features/crm/crm-list-skeleton";
import { CrmListEmptyState } from "@/features/crm/crm-states";
import { useCrmDialogs } from "@/features/crm/use-crm-dialogs";
import {
  CUSTOMERS_KPI_SHELL,
  CUSTOMERS_SORT_OPTIONS,
} from "./crm-constants";
import type { CustomerRow } from "./crm-types";
import { useUrlSearch } from "@/lib/use-url-search";

const CUSTOMERS_DEFAULT_FILTERS: DashboardListFiltersState = {
  ...DEFAULT_LIST_FILTERS,
};

type Opts = { value: string; label: string }[];

/** What removing each chip resets. */
const CHIP_RESET: Record<string, Partial<DashboardListFiltersState>> = {
  field: { field: "" },
  type: { type: "" },
  status: { status: "" },
  msa: { msaStatus: "" },
  "open-jobs": { hasOpenJobs: false },
  pricing: { pricing: "any" },
  "req-forms": { reqForms: "any" },
  "route-rules": { routeRules: "any" },
  rep: { assignedReps: "" },
};

function chipsFromFilters(
  filters: DashboardListFiltersState,
  opts: { statuses: Opts; msa: Opts; reps: Opts },
) {
  const chips: { id: string; label: string }[] = [];
  if (filters.field.trim()) {
    chips.push({ id: "field", label: filters.field.trim() });
  }
  if (filters.type.trim()) {
    chips.push({ id: "type", label: filters.type.trim() });
  }
  if (filters.status) {
    chips.push({ id: "status", label: optionLabel(opts.statuses, filters.status) });
  }
  if (filters.msaStatus) {
    chips.push({ id: "msa", label: `MSA: ${optionLabel(opts.msa, filters.msaStatus)}` });
  }
  if (filters.hasOpenJobs) {
    chips.push({ id: "open-jobs", label: "Has open jobs" });
  }
  if (filters.pricing !== "any") {
    chips.push({ id: "pricing", label: `Pricing: ${filters.pricing}` });
  }
  if (filters.reqForms !== "any") {
    chips.push({ id: "req-forms", label: `Req forms: ${filters.reqForms}` });
  }
  if (filters.routeRules !== "any") {
    chips.push({ id: "route-rules", label: `Route rules: ${filters.routeRules}` });
  }
  if (filters.assignedReps) {
    chips.push({ id: "rep", label: optionLabel(opts.reps, filters.assignedReps) });
  }
  return chips;
}

export function CustomersPage() {
  const router = useRouter();
  const { askConfirm, askPick, dialogs } = useCrmDialogs();
  const [query, setQuery] = useUrlSearch();
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  const [draftFilters, setDraftFilters] =
    React.useState<DashboardListFiltersState>(CUSTOMERS_DEFAULT_FILTERS);
  const [appliedFilters, setAppliedFilters] =
    React.useState<DashboardListFiltersState>(CUSTOMERS_DEFAULT_FILTERS);
  const [chips, setChips] = React.useState<{ id: string; label: string }[]>([]);
  const [filtersApplied, setFiltersApplied] = React.useState(false);
  const [sortField, setSortField] = React.useState("name");
  const [sortDirection, setSortDirection] =
    React.useState<DashboardSortDirection>("asc");
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(25);
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  const [savedViewsOpen, setSavedViewsOpen] = React.useState(false);
  const [saveNewViewOpen, setSaveNewViewOpen] = React.useState(false);
  const {
    savedViews,
    activeViewId,
    setActiveViewId,
    createView,
    deleteView,
  } = useCrmSavedViews("CUSTOMERS");

  const { lookups, reps, repFilters } = useCrmLookups({ includeLocations: false });
  const statusOptions = lookupOptions(lookups, "customerStatuses");
  const msaOptions = lookupOptions(lookups, "msaStatuses");
  // Users, then account owners known only by name (handoff v8.7 reps have no login).
  const repOptions = React.useMemo(
    () => [{ value: "unassigned", label: "Unassigned" }, ...repFilters],
    [repFilters],
  );
  const chipOpts = { statuses: statusOptions, msa: msaOptions, reps: repOptions };

  const extraParams = React.useMemo(() => {
    if (!filtersApplied) return undefined;
    const f = appliedFilters;
    const params: Record<string, string | boolean | undefined> = {};
    if (f.status) params.status = f.status;
    if (f.assignedReps) params.assignedRepId = f.assignedReps;
    if (f.field.trim()) params.industry = f.field.trim();
    if (f.type.trim()) params.customerType = f.type.trim();
    if (f.msaStatus) params.msaStatus = f.msaStatus;
    if (f.hasOpenJobs) params.hasOpenJobs = "yes";
    if (f.pricing !== "any") params.hasPricing = f.pricing;
    if (f.reqForms !== "any") params.hasFormRules = f.reqForms;
    if (f.routeRules !== "any") params.hasRouteRules = f.routeRules;
    return Object.keys(params).length ? params : undefined;
  }, [appliedFilters, filtersApplied]);

  const { rows, total, kpiData, loading, initialLoading, error, reload } = useCrmList({
    list: (p) => crmApi.listCustomers(p),
    mapRow: mapCustomerRow,
    kpi: () => crmApi.customersKpi(),
    q: query,
    page,
    pageSize,
    sort: sortField,
    direction: sortDirection,
    extraParams,
  });

  const kpiCells = React.useMemo(
    () => kpiCellsFromApi(CUSTOMERS_KPI_SHELL, kpiData),
    [kpiData],
  );

  const bulkOpen = selectedIds.length > 0;

  function clearListFilters() {
    setChips([]);
    setFiltersApplied(false);
    setAppliedFilters(CUSTOMERS_DEFAULT_FILTERS);
    setDraftFilters(CUSTOMERS_DEFAULT_FILTERS);
  }

  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, pageCount);

  React.useEffect(() => {
    setPage(1);
  }, [query, appliedFilters, sortField, sortDirection, pageSize]);

  // The CRM dashboard's "View all" links here with ?rep=<user id or rep name>.
  const [repParam] = useUrlSearch("rep");
  const repApplied = React.useRef(false);
  React.useEffect(() => {
    if (!repParam || repApplied.current) return;
    repApplied.current = true;
    applySavedViewPayload({ filters: { assignedReps: repParam }, filtersApplied: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repParam]);

  function currentViewPayload() {
    return {
      filters: appliedFilters,
      sortField,
      sortDirection,
      query,
      filtersApplied,
    };
  }

  function applySavedViewPayload(payload: unknown) {
    if (!payload || typeof payload !== "object") return;
    const p = payload as {
      filters?: DashboardListFiltersState;
      sortField?: string;
      sortDirection?: DashboardSortDirection;
      query?: string;
      filtersApplied?: boolean;
    };
    if (p.filters) {
      const nextFilters = { ...CUSTOMERS_DEFAULT_FILTERS, ...p.filters };
      const nextChips = chipsFromFilters(nextFilters, chipOpts);
      setAppliedFilters(nextFilters);
      setDraftFilters(nextFilters);
      setChips(nextChips);
      setFiltersApplied(
        p.filtersApplied ?? nextChips.length > 0,
      );
    }
    if (typeof p.sortField === "string") setSortField(p.sortField);
    if (p.sortDirection === "asc" || p.sortDirection === "desc") {
      setSortDirection(p.sortDirection);
    }
    if (typeof p.query === "string") setQuery(p.query);
  }

  async function exportCustomers(opts: {
    ids?: string;
    format?: "csv" | "pdf" | "xlsx";
  }) {
    const res = await crmApi.exportCustomers({
      q: query || undefined,
      sort: sortField,
      direction: sortDirection,
      ids: opts.ids,
      format: opts.format,
      ...extraParams,
    });
    if (opts.format === "pdf") {
      if (!res.data.pdf) throw new Error("No PDF");
      downloadPdf(res.data.pdf, res.data.filename);
      toastSuccess("PDF downloaded");
      return;
    }
    if (opts.format === "xlsx") {
      if (!res.data.xlsx) throw new Error("No Excel file");
      downloadXlsx(res.data.xlsx, res.data.filename);
      toastSuccess("Excel downloaded");
      return;
    }
    if (!res.data.csv) throw new Error("No CSV");
    downloadCsv(res.data.csv, res.data.filename);
    toastSuccess("Export downloaded");
  }

  async function handleExportSelected(format?: "csv" | "pdf" | "xlsx") {
    if (selectedIds.length === 0) {
      toastApiError(new Error("Select at least one customer to export"));
      return;
    }
    try {
      await exportCustomers({
        ids: selectedIds.join(","),
        format,
      });
    } catch (err) {
      toastApiError(err);
    }
  }

  async function handleExportAll(format?: "csv" | "pdf" | "xlsx") {
    try {
      await exportCustomers({ format });
    } catch (err) {
      toastApiError(err);
    }
  }

  async function handleBulkSetStatus() {
    if (selectedIds.length === 0) return;
    const status = await askPick({
      title: "Set customer status",
      label: "Status",
      confirmLabel: "Continue",
      options: [
        { value: "ACTIVE", label: "Active" },
        { value: "INACTIVE", label: "Inactive" },
        { value: "NEEDS_REVIEW", label: "Needs review" },
      ],
    });
    if (!status) return;
    const ok = await askConfirm({
      title: "Update status",
      description: `Set ${selectedIds.length} customer(s) to ${status.replace(/_/g, " ").toLowerCase()}?`,
      confirmLabel: "Update",
    });
    if (!ok) return;
    try {
      await crmApi.bulkUpdateCustomers({ ids: selectedIds, status });
      toastSuccess("Status updated");
      setSelectedIds([]);
      reload();
    } catch (err) {
      toastApiError(err);
    }
  }

  async function handleBulkAssignRep() {
    if (selectedIds.length === 0) return;
    if (reps.length === 0) {
      toastApiError(new Error("No reps available"));
      return;
    }
    const assignedRepId = await askPick({
      title: "Assign sales rep",
      label: "Rep",
      confirmLabel: "Continue",
      options: reps.map((r) => ({ value: r.value, label: r.label })),
    });
    if (!assignedRepId) return;
    const ok = await askConfirm({
      title: "Assign rep",
      description: `Assign ${selectedIds.length} customer(s) to this rep?`,
      confirmLabel: "Assign",
    });
    if (!ok) return;
    try {
      await crmApi.bulkUpdateCustomers({ ids: selectedIds, assignedRepId });
      toastSuccess("Rep assigned");
      setSelectedIds([]);
      reload();
    } catch (err) {
      toastApiError(err);
    }
  }

  async function handleArchive(id: string, name: string) {
    const ok = await askConfirm({
      title: "Archive customer",
      description: `Archive ${name}? This can be restored later from archived records.`,
      confirmLabel: "Archive",
      destructive: true,
    });
    if (!ok) return;
    try {
      await crmApi.archiveCustomer(id);
      toastSuccess("Customer archived");
      reload();
    } catch (err) {
      toastApiError(err);
    }
  }

  async function handleBulkArchive() {
    if (selectedIds.length === 0) return;
    const ok = await askConfirm({
      title: "Archive customers",
      description: `Archive ${selectedIds.length} customer(s)?`,
      confirmLabel: "Archive",
      destructive: true,
    });
    if (!ok) return;
    try {
      await crmApi.bulkArchiveCustomers(selectedIds);
      toastSuccess("Customers archived");
      setSelectedIds([]);
      reload();
    } catch (err) {
      toastApiError(err);
    }
  }

  const columns: DashboardDataTableColumn<CustomerRow>[] = React.useMemo(
    () => [
      {
        id: "customer",
        header: "Customer",
        className: "min-w-[130px] max-w-[180px]",
        cell: (row) => (
          <DashboardTablePrimaryCell
            title={row.name}
            subtitle={row.code}
            underline
          />
        ),
      },
      {
        id: "owner",
        header: "Account Owner",
        className: "min-w-[100px] max-w-[120px]",
        cell: (row) => (
          <DashboardTableTruncatedText className="min-w-0 max-w-[12rem] sm:max-w-[14rem]">
            {row.accountOwner}
          </DashboardTableTruncatedText>
        ),
      },
      {
        id: "status",
        header: "Status",
        className: "min-w-[90px] max-w-[130px]",
        cell: (row) => (
          <DashboardBadge variant={row.status.variant} pill className="max-w-full">
            {row.status.label}
          </DashboardBadge>
        ),
      },
      {
        id: "contact",
        header: "Primary Contact",
        className: "hidden min-w-[100px] max-w-[120px] lg:table-cell",
        cell: (row) => (
          <DashboardTableTruncatedText className="min-w-0 max-w-[12rem] sm:max-w-[14rem]">
            {row.primaryContact}
          </DashboardTableTruncatedText>
        ),
      },
      {
        id: "jobs",
        header: "Open jobs",
        align: "center",
        className: "min-w-[70px] max-w-[90px]",
        cell: (row) => row.openJobs,
      },
      {
        id: "locations",
        header: "Location / Wells",
        className: "hidden min-w-[110px] max-w-[140px] md:table-cell",
        cell: (row) => (
          <DashboardTableTruncatedText className="min-w-0 max-w-[12rem] sm:max-w-[16rem]">
            {row.locations > 1 ? `${row.locationWell} +${row.locations - 1} more` : row.locationWell}
          </DashboardTableTruncatedText>
        ),
      },
      {
        id: "route",
        header: "Route / GPS",
        className: "hidden min-w-[110px] max-w-[150px] xl:table-cell",
        cell: (row) =>
          row.routeGps.length === 0 ? (
            "—"
          ) : (
          <DashboardTableBadgeStack>
            {row.routeGps.map((item) => (
              <DashboardBadge key={item.label} variant={item.variant} pill className="max-w-full">
                {item.label}
              </DashboardBadge>
            ))}
          </DashboardTableBadgeStack>
          ),
      },
      {
        id: "requirements",
        header: "Requirements",
        className: "hidden min-w-[110px] max-w-[150px] xl:table-cell",
        cell: (row) =>
          row.requirements.length === 0 ? (
            "—"
          ) : (
          <DashboardTableBadgeStack>
            {row.requirements.map((item) => (
              <DashboardBadge key={item.label} variant={item.variant} pill className="max-w-full">
                {item.label}
              </DashboardBadge>
            ))}
          </DashboardTableBadgeStack>
          ),
      },
      {
        id: "actions",
        header: "",
        className: "w-12",
        cell: (row) => (
          <DashboardRowActionMenu
            items={[
              {
                id: "open",
                label: "Open customer",
                onSelect: () => router.push(`/crm/accounts/${row.id}`),
              },
              {
                id: "edit",
                label: "Edit customer",
                onSelect: () => router.push(`/crm/accounts/${row.id}/edit`),
              },
              {
                id: "add-contact",
                label: "Add contact",
                onSelect: () =>
                  router.push(
                    `/crm/contacts/new?customerId=${encodeURIComponent(row.id)}&customer=${encodeURIComponent(row.name)}`,
                  ),
              },
              {
                id: "add-location",
                label: "Add location",
                onSelect: () =>
                  router.push(
                    `/crm/locations/new?customerId=${encodeURIComponent(row.id)}&customer=${encodeURIComponent(row.name)}`,
                  ),
              },
              {
                id: "create-quote",
                label: "Create quote",
                onSelect: () =>
                  router.push(
                    `/crm/quotes/new?customerId=${encodeURIComponent(row.id)}&customer=${encodeURIComponent(row.name)}`,
                  ),
              },
              {
                id: "create-wo",
                label: "Create work order",
                onSelect: () =>
                  router.push(
                    `/operations/work-orders/new?customerId=${encodeURIComponent(row.id)}`,
                  ),
              },
              {
                id: "view-wo",
                label: "View work orders",
                onSelect: () =>
                  router.push(
                    `/operations/work-orders?customerId=${encodeURIComponent(row.id)}`,
                  ),
              },
              {
                id: "archive",
                label: "Archive customer",
                destructive: true,
                onSelect: () => void handleArchive(row.id, row.name),
              },
            ]}
          />
        ),
      },
    ],
    [router, reload],
  );

  return (
    <CrmListLoadGate
      loading={loading}
      hasData={!initialLoading}
      error={error}
      onRetry={reload}
      kpiCount={4}
    >
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <DashboardStatGrid>
        <DashboardStatRow columns={4}>
          {kpiCells.map((cell) => (
            <DashboardStatCell key={cell.title} {...cell} />
          ))}
        </DashboardStatRow>
      </DashboardStatGrid>

      {bulkOpen ? (
        <DashboardBulkSelectBar
          selectedCount={selectedIds.length}
          actions={
            <>
              <DashboardToolbarButton
                className="!border-[#4B212B] !bg-[#3D1F1F] !text-[#FFBBCA]"
                onClick={() => void handleBulkArchive()}
              >
                Archive
              </DashboardToolbarButton>
              <DashboardToolbarButton onClick={() => void handleBulkSetStatus()}>
                Set status
              </DashboardToolbarButton>
              <DashboardExportMenu
                triggerLabel="Export selected"
                items={[
                  {
                    id: "selected-csv",
                    label: "Export selected view • CSV",
                    onSelect: () => void handleExportSelected(),
                  },
                  {
                    id: "all-csv",
                    label: "Export all • CSV",
                    onSelect: () => void handleExportAll(),
                  },
                  {
                    id: "xlsx",
                    label: "Export as Excel",
                    onSelect: () => void handleExportSelected("xlsx"),
                  },
                  {
                    id: "pdf",
                    label: "Export as PDF",
                    onSelect: () => void handleExportSelected("pdf"),
                  },
                ]}
              />
              <DashboardToolbarButton onClick={() => void handleBulkAssignRep()}>
                Assign rep
              </DashboardToolbarButton>
            </>
          }
        />
      ) : (
        <DashboardListToolbar
          search={
            <DashboardSearchInput
              placeholder="Search customers"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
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
              {chips.length > 0 ? `Filters (${chips.length})` : "Filters"}
            </DashboardToolbarButton>
          }
          actions={
            <>
              <DashboardToolbarButton onClick={() => setSavedViewsOpen(true)}>
                Saved views
              </DashboardToolbarButton>
              <DashboardExportMenu
                items={[
                  {
                    id: "view-csv",
                    label: "Export current view • CSV",
                    onSelect: () => void handleExportAll(),
                  },
                  {
                    id: "all-csv",
                    label: "Export all • CSV",
                    onSelect: () => void handleExportAll(),
                  },
                  {
                    id: "xlsx",
                    label: "Export as Excel",
                    onSelect: () => void handleExportAll("xlsx"),
                  },
                  {
                    id: "pdf",
                    label: "Export as PDF",
                    onSelect: () => void handleExportAll("pdf"),
                  },
                ]}
              />
              <DashboardSortMenu
                options={CUSTOMERS_SORT_OPTIONS}
                field={sortField}
                direction={sortDirection}
                onFieldChange={setSortField}
                onDirectionChange={setSortDirection}
              />
            </>
          }
          chips={
            chips.length > 0 ? (
              <DashboardFilterChips
                chips={chips}
                onRemove={(id) => {
                  const next = { ...appliedFilters, ...CHIP_RESET[id] };
                  const nextChips = chipsFromFilters(next, chipOpts);
                  setAppliedFilters(next);
                  setDraftFilters(next);
                  setChips(nextChips);
                  setFiltersApplied(nextChips.length > 0);
                }}
                onClearAll={() => {
                  clearListFilters();
                }}
              />
            ) : null
          }
        />
      )}

      <DashboardDataTable
        columns={columns}
        rows={rows}
        getRowId={(row) => row.id}
        emptyMessage={
          <CrmListEmptyState
            query={query}
            filtersActive={filtersApplied || chips.length > 0}
            emptyDescription="Create your first customer to get started."
            createLabel="+ New Customer"
            createHref="/crm/accounts/new"
            onClearFilters={clearListFilters}
            onClearSearch={() => setQuery("")}
          />
        }
        selectable
        selectedIds={selectedIds}
        onSelectedIdsChange={setSelectedIds}
        onRowClick={(row) => router.push(`/crm/accounts/${row.id}`)} rowHref={(row) => `/crm/accounts/${row.id}`}
      />

      <DashboardPagination
        page={safePage}
        pageSize={pageSize}
        total={total}
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
      />

      <DashboardFiltersDrawer
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        value={draftFilters}
        onChange={setDraftFilters}
        onApply={() => {
          setAppliedFilters(draftFilters);
          setChips(chipsFromFilters(draftFilters, chipOpts));
          setFiltersApplied(true);
        }}
        onClearAll={() => {
          setDraftFilters(CUSTOMERS_DEFAULT_FILTERS);
          setAppliedFilters(CUSTOMERS_DEFAULT_FILTERS);
          setChips([]);
          setFiltersApplied(false);
        }}
        statusOptions={statusOptions}
        msaOptions={msaOptions}
        repOptions={repOptions}
      />

      <DashboardSaveViewsModal
        open={savedViewsOpen}
        onClose={() => setSavedViewsOpen(false)}
        views={savedViews}
        activeViewId={activeViewId}
        onSelectView={(viewId) => {
          setActiveViewId(viewId);
          const view = savedViews.find((v) => v.id === viewId);
          if (view?.payload != null) applySavedViewPayload(view.payload);
        }}
        onSaveNewView={() => setSaveNewViewOpen(true)}
        onViewAction={(viewId, action) => {
          if (action === "delete") void deleteView(viewId);
          if (action === "duplicate") {
            const source = savedViews.find((view) => view.id === viewId);
            if (source) {
              void createView(
                `${source.label} copy`,
                (source.payload as Record<string, unknown> | undefined) ??
                  currentViewPayload(),
              );
            }
          }
        }}
      />

      <DashboardSaveNewViewModal
        open={saveNewViewOpen}
        onClose={() => setSaveNewViewOpen(false)}
        onConfirm={({ name }) => {
          void createView(name, currentViewPayload());
        }}
      />
      {dialogs}
    </div>
    </CrmListLoadGate>
  );
}
