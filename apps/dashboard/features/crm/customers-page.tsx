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
import { formatKpiValue } from "@/lib/crm-ui";
import { useCrmList } from "@/lib/use-crm-list";
import { useCrmLookups, lookupOptions, optionLabel } from "@/lib/use-crm-lookups";
import { useCrmSavedViews } from "@/lib/use-crm-saved-views";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { CrmListLoadGate } from "@/features/crm/crm-list-skeleton";
import { CrmListEmptyState } from "@/features/crm/crm-states";
import { useCrmDialogs } from "@/features/crm/use-crm-dialogs";
import { RecordSelect, useRecordData } from "@/features/records/record-list";
import { RecordTabs } from "@/features/records/record-tabs";
import { RequirementsPage } from "./requirements-page";
import { useCustomerNetSuite } from "./customer-netsuite";
import {
  CUSTOMERS_SORT_OPTIONS,
} from "./crm-constants";
import type { CustomerRow } from "./crm-types";
import { openListTab, useRememberListUrl, useUrlParams, useUrlReady, useUrlSearch, useUrlValue } from "@/lib/use-url-search";
import { useCanManage } from "@/features/app-shell/managers-only";
import { money } from "@/features/dashboard/cockpit-ui";
import { dayText, rangeText } from "@/features/dashboard/period-picker";
import { FigureRow, onlyFilter } from "@/features/records/figures";
import { ListSkeleton } from "@/features/loading/skeletons";

const CUSTOMERS_DEFAULT_FILTERS: DashboardListFiltersState = {
  ...DEFAULT_LIST_FILTERS,
};

type Opts = { value: string; label: string }[];

/** Filters, sort and page as they sit in the URL. ?rep= is also what the CRM dashboard's "View all" sends. */
const URL_DEFAULTS = {
  status: "", rep: "", field: "", type: "", msa: "", openJobs: "",
  pricing: "any", reqForms: "any", routeRules: "any",
  work: "", from: "", to: "", quiet: "", balance: "", netsuite: "",
  sort: "name", dir: "asc", page: "1", pageSize: "25",
};
type CustomerUrlState = typeof URL_DEFAULTS;

/** Filters the CRM dashboard's numbers open the list with; the list then shows the same figures and their total. */
const NO_FIGURES = { work: "", from: "", to: "", quiet: "", balance: "" };
type FigureFilters = typeof NO_FIGURES;
const FIGURE_SORTS = [
  { id: "billed", label: "Billed" },
  { id: "jobs", label: "Jobs" },
  { id: "lastJob", label: "Last job" },
  { id: "balance", label: "Owed" },
  { id: "overdue", label: "Overdue" },
];
const WORK_LABELS: Record<string, string> = { jobs: "Jobs", new: "First job", returning: "Jobs, not new", billed: "Billed" };
/** The chips of those filters, with the URL keys each one clears. */
function figureChips(f: FigureFilters) {
  const range = f.from && f.to ? rangeText({ from: f.from, to: f.to }) : f.from ? `from ${dayText(f.from)}` : f.to ? `up to ${dayText(f.to)}` : "";
  return [
    ...(f.work || range ? [{ id: "work", label: `${WORK_LABELS[f.work] ?? "Jobs"} ${range}`.trim(), clears: { work: "", from: "", to: "" } }] : []),
    ...(f.quiet ? [{ id: "quiet", label: "Gone quiet: regular work before, no job for 60 days", clears: { quiet: "" } }] : []),
    ...(f.balance ? [{ id: "balance", label: f.balance === "overdue" ? "Overdue balance" : "Owes us", clears: { balance: "" } }] : []),
  ];
}

const NETSUITE_LABELS: Record<string, string> = { yes: "Has NetSuite ID", no: "No NetSuite ID" };

const radio = (v: string) => (v === "yes" || v === "no" ? v : "any");

function filtersFromUrl(u: CustomerUrlState): DashboardListFiltersState {
  return {
    ...CUSTOMERS_DEFAULT_FILTERS,
    status: u.status, assignedReps: u.rep, field: u.field, type: u.type, msaStatus: u.msa,
    hasOpenJobs: u.openJobs === "true",
    pricing: radio(u.pricing), reqForms: radio(u.reqForms), routeRules: radio(u.routeRules),
  };
}

function filtersToUrl(f: DashboardListFiltersState): Partial<CustomerUrlState> {
  return {
    status: f.status, rep: f.assignedReps, field: f.field.trim(), type: f.type.trim(), msa: f.msaStatus,
    openJobs: f.hasOpenJobs ? "true" : "",
    pricing: f.pricing, reqForms: f.reqForms, routeRules: f.routeRules, page: "1",
  };
}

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

/** In place of contact, sites and rules while the list answers a question about work or money. */
function figureColumns(work: boolean, quiet: boolean): DashboardDataTableColumn<CustomerRow>[] {
  const muted = (text: string) => <span className="text-[#A1A1AA]">{text}</span>;
  return [
    ...(work
      ? ([
          {
            id: "billed",
            header: quiet ? "Billed before" : "Billed",
            align: "right", strong: true,
            cell: ({ figures: f }) => (f?.billed == null ? muted("Not billed") : money(f.billed)),
          },
          { id: "work", header: "Jobs", align: "right", cell: ({ figures: f }) => f?.jobs?.toLocaleString("en-US") ?? null },
        ] satisfies DashboardDataTableColumn<CustomerRow>[])
      : []),
    { id: "lastJob", header: "Last job", cell: ({ figures: f }) => (f?.lastJob ? dayText(f.lastJob) : null) },
    {
      id: "owed",
      header: "Owed",
      align: "right",
      cell: ({ figures: f }) =>
        f?.balance == null ? muted("Not on file") : f.balance > 0 ? money(f.balance) : muted(f.balance < 0 ? `${money(-f.balance)} credit` : "Nothing"),
    },
    {
      id: "overdue",
      header: "Overdue",
      align: "right",
      cell: ({ figures: f }) =>
        f?.overdue ? (
          <span className="text-[#FFB900]">
            {money(f.overdue)}
            {f.daysOverdue ? ` · ${f.daysOverdue} days` : ""}
          </span>
        ) : null,
    },
  ];
}

/** CRM → Customers: the customers, and what they ask of you (each customer's own are on its Rules tab). */
export function CustomersPage() {
  useRememberListUrl();
  // The first render may still read the previous page's URL: wait for this page's filters.
  return useUrlReady() ? <CustomersTabs /> : <ListSkeleton {...SHAPE} tabs={2} />;
}

const SHAPE = { what: "customers", tiles: 4, filters: 5, cols: 10 };

function CustomersTabs() {
  const tab = useUrlValue("tab");
  // The whole lists, whatever the filters under the tabs.
  const customers = useRecordData("customers", () => crmApi.listCustomers({ page: 1, pageSize: 1 }));
  const requirements = useRecordData("requirements", () => crmApi.listRequirements({ page: 1, pageSize: 1 }));
  const recount = React.useCallback(() => {
    customers.reload();
    requirements.reload();
    // Both only bump a counter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="space-y-4 overflow-x-hidden bg-[#09090B] p-5">
      <RecordTabs
        label="Customers"
        value={tab}
        onChange={openListTab}
        tabs={[
          { id: "customers", label: "Customers", count: customers.data?.total, render: () => <CustomerList onChanged={recount} /> },
          { id: "requirements", label: "Requirements", count: requirements.data?.total, render: () => <RequirementsPage onChanged={recount} /> },
        ]}
      />
    </div>
  );
}

function CustomerList({ onChanged }: { onChanged: () => void }) {
  const canManage = useCanManage();
  const router = useRouter();
  const { askConfirm, askPick, dialogs } = useCrmDialogs();
  const [query, setQuery] = useUrlSearch();
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  // Filters, sort and page live in the URL, so refresh, Back and shared links keep them.
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  const appliedFilters = React.useMemo(() => filtersFromUrl(url), [url]);
  const setAppliedFilters = (f: DashboardListFiltersState) => setUrl(filtersToUrl(f));
  const [draftFilters, setDraftFilters] =
    React.useState<DashboardListFiltersState>(appliedFilters);
  const sortField = url.sort;
  const sortDirection: DashboardSortDirection = url.dir === "desc" ? "desc" : "asc";
  const setSortField = (sort: string) => setUrl({ sort, page: "1" });
  const setSortDirection = (dir: DashboardSortDirection) => setUrl({ dir, page: "1" });
  const page = Math.max(1, Number(url.page) || 1);
  const pageSize = Number(url.pageSize) || 25;
  const setPage = (p: number) => setUrl({ page: String(p) });
  const setPageSize = (size: number) => setUrl({ pageSize: String(size), page: "1" });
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
  const chips = chipsFromFilters(appliedFilters, chipOpts);
  const figureFilters = figureChips(url);
  const allChips = [
    ...chips,
    ...figureFilters.map(({ id, label }) => ({ id, label })),
    ...(NETSUITE_LABELS[url.netsuite] ? [{ id: "netsuite", label: NETSUITE_LABELS[url.netsuite]! }] : []),
  ];
  const filtersApplied = allChips.length > 0;
  const showWork = Boolean(url.work || url.from || url.to || url.quiet);
  const showFigures = figureFilters.length > 0;
  // Their sorts mean nothing once the last of them is gone.
  const sortWithout = (clears: Partial<FigureFilters>) =>
    !figureChips({ ...url, ...clears }).length && FIGURE_SORTS.some((s) => s.id === url.sort) ? { sort: "name", dir: "asc" } : {};

  const extraParams = React.useMemo(() => {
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
    for (const key of Object.keys(NO_FIGURES) as (keyof FigureFilters)[]) if (url[key]) params[key] = url[key];
    if (NETSUITE_LABELS[url.netsuite]) params.netsuite = url.netsuite;
    return Object.keys(params).length ? params : undefined;
  }, [appliedFilters, url]);

  const { rows, total, totals, kpiData, loading, initialLoading, error, reload: reloadList } = useCrmList({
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

  const reload = React.useCallback(() => {
    reloadList();
    onChanged();
  }, [reloadList, onChanged]);

  const netsuite = useCustomerNetSuite(reload);

  // These two numbers are customers, so the list can show them; the other two count jobs and requirements.
  const only = onlyFilter({ ...URL_DEFAULTS, sort: "", dir: "", page: "", pageSize: "" }, { ...url, sort: "", dir: "", page: "", pageSize: "" }, query, ({ status, pricing }) => {
    clearListFilters();
    setUrl({ status, pricing });
    setQuery("");
  });

  const bulkOpen = selectedIds.length > 0;

  function clearListFilters() {
    setUrl({ ...filtersToUrl(CUSTOMERS_DEFAULT_FILTERS), ...NO_FIGURES, netsuite: "", ...sortWithout(NO_FIGURES) });
    setDraftFilters(CUSTOMERS_DEFAULT_FILTERS);
  }

  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, pageCount);

  function currentViewPayload() {
    return {
      filters: appliedFilters,
      figures: Object.fromEntries(Object.keys(NO_FIGURES).map((key) => [key, url[key as keyof FigureFilters]])),
      netsuite: url.netsuite,
      sortField,
      sortDirection,
      query,
    };
  }

  function applySavedViewPayload(payload: unknown) {
    if (!payload || typeof payload !== "object") return;
    const p = payload as {
      filters?: DashboardListFiltersState;
      figures?: Partial<FigureFilters>;
      netsuite?: string;
      sortField?: string;
      sortDirection?: DashboardSortDirection;
      query?: string;
    };
    const nextFilters = { ...CUSTOMERS_DEFAULT_FILTERS, ...p.filters };
    setUrl({
      ...(p.filters ? { ...filtersToUrl(nextFilters), ...NO_FIGURES, ...p.figures, netsuite: p.netsuite ?? "" } : {}),
      ...(typeof p.sortField === "string" ? { sort: p.sortField } : {}),
      ...(p.sortDirection === "asc" || p.sortDirection === "desc" ? { dir: p.sortDirection } : {}),
      page: "1",
    });
    if (p.filters) setDraftFilters(nextFilters);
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
          <DashboardBadge variant={row.status.variant} className="max-w-full">
            {row.status.label}
          </DashboardBadge>
        ),
      },
      {
        id: "netsuite",
        header: "NetSuite ID",
        className: "hidden min-w-[110px] max-w-[150px] md:table-cell",
        cell: (row) =>
          row.netsuiteId ? (
            <>
              {row.netsuiteId}
              {row.ownCode ? <span className="block text-[12px] text-[#A1A1AA]">Our code {row.ownCode}</span> : null}
            </>
          ) : (
            <span className="text-[#A1A1AA]">No NetSuite ID</span>
          ),
      },
      ...(showFigures ? figureColumns(showWork, Boolean(url.quiet)) : [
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
              <DashboardBadge key={item.label} variant={item.variant} className="max-w-full">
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
              <DashboardBadge key={item.label} variant={item.variant} className="max-w-full">
                {item.label}
              </DashboardBadge>
            ))}
          </DashboardTableBadgeStack>
          ),
      },
      ] satisfies DashboardDataTableColumn<CustomerRow>[]),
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
              ...netsuite.items(row),
              {
                id: "archive",
                label: "Archive customer",
                destructive: true,
                onSelect: () => void handleArchive(row.id, row.name),
              },
            ].filter((item) => canManage || !["create-wo", "archive"].includes(item.id))}
          />
        ),
      },
    ],
    [router, reload, canManage, showFigures, showWork, url.quiet],
  );

  return (
    <CrmListLoadGate
      loading={loading}
      hasData={!initialLoading}
      error={error}
      onRetry={reload}
      skeleton={<ListSkeleton {...SHAPE} look="bare" className="space-y-5" />}
    >
    <div className="space-y-5 overflow-x-hidden">
      <FigureRow
        figures={[
          { kind: "customer", label: "Active customers", value: formatKpiValue(kpiData.active), ...only({ status: "ACTIVE" }) },
          { kind: "price", label: "Without own prices", value: formatKpiValue(kpiData.pricingRulesMissing), about: "Active customers on list price", ...only({ status: "ACTIVE", pricing: "no" }) },
          { kind: "job", label: "Open jobs", value: formatKpiValue(kpiData.openJobs) },
          { kind: "rule", label: "Requirements to review", value: formatKpiValue(kpiData.requirementsToReview), tone: "act" },
        ]}
      />

      {bulkOpen ? (
        <DashboardBulkSelectBar
          selectedCount={selectedIds.length}
          actions={
            <>
              {canManage ? (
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
                </>
              ) : null}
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
              {canManage ? (
                <DashboardToolbarButton onClick={() => void handleBulkAssignRep()}>
                  Assign rep
                </DashboardToolbarButton>
              ) : null}
            </>
          }
        />
      ) : (
        <DashboardListToolbar
          search={
            <DashboardSearchInput
              placeholder="Search customers"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                if (page !== 1) setPage(1);
              }}
            />
          }
          filters={
            <>
            <RecordSelect
              label="NetSuite ID"
              value={NETSUITE_LABELS[url.netsuite] ? url.netsuite : ""}
              onChange={(next) => setUrl({ netsuite: next, page: "1" })}
              options={[{ value: "", label: "NetSuite ID: all" }, ...Object.entries(NETSUITE_LABELS).map(([value, label]) => ({ value, label }))]}
            />
            <DashboardToolbarButton
              leftIcon={<DashboardToolbarIcons.Filter className="shrink-0" />}
              onClick={() => {
                setDraftFilters(appliedFilters);
                setFiltersOpen(true);
              }}
            >
              {allChips.length > 0 ? `Filters (${allChips.length})` : "Filters"}
            </DashboardToolbarButton>
            </>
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
                options={showFigures ? [...FIGURE_SORTS.filter((s) => showWork || !["billed", "jobs"].includes(s.id)), ...CUSTOMERS_SORT_OPTIONS] : CUSTOMERS_SORT_OPTIONS}
                field={sortField}
                direction={sortDirection}
                // "Created (A-Z)" reads wrong; dates and ids say Ascending / Descending.
                directionFormat={sortField === "name" ? "alpha" : "long"}
                onFieldChange={setSortField}
                onDirectionChange={setSortDirection}
              />
            </>
          }
          chips={
            allChips.length > 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <DashboardFilterChips
                  chips={allChips}
                  onRemove={(id) => {
                    if (id === "netsuite") {
                      setUrl({ netsuite: "", page: "1" });
                      return;
                    }
                    const figure = figureFilters.find((f) => f.id === id);
                    if (figure) {
                      setUrl({ ...figure.clears, ...sortWithout(figure.clears), page: "1" });
                      return;
                    }
                    const next = { ...appliedFilters, ...CHIP_RESET[id] };
                    setAppliedFilters(next);
                    setDraftFilters(next);
                  }}
                  onClearAll={() => {
                    clearListFilters();
                  }}
                />
                {canManage && url.netsuite === "no" ? <DashboardToolbarButton onClick={() => void netsuite.matchByName()}>Find NetSuite IDs by name</DashboardToolbarButton> : null}
              </div>
            ) : null
          }
        />
      )}

      {totals ? (
        <p className="font-sans text-[13px] uppercase leading-5 text-[#A1A1AA]">
          {[
            `All ${total.toLocaleString("en-US")} together`,
            showWork ? `${money(totals.billed)} billed${url.quiet ? " in the year before they stopped" : ""}` : null,
            showWork ? `${totals.jobs.toLocaleString("en-US")} jobs` : null,
            totals.owed ? `${money(totals.owed)} owed` : null,
            totals.overdue ? `${money(totals.overdue)} overdue` : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      ) : null}

      <DashboardDataTable
        columns={columns}
        rows={rows}
        getRowId={(row) => row.id}
        emptyMessage={
          <CrmListEmptyState
            query={query}
            filtersActive={filtersApplied}
            emptyDescription="Create your first customer to get started."
            createLabel="+ New Customer"
            createHref="/crm/accounts/new"
            onClearFilters={clearListFilters}
            onClearSearch={() => setQuery("")}
          />
        }
        selectable
        getRowLabel={(row) => row.name}
        selectedIds={selectedIds}
        onSelectedIdsChange={setSelectedIds}
        onRowClick={(row) => router.push(`/crm/accounts/${row.id}`)} rowHref={(row) => `/crm/accounts/${row.id}`}
      />

      {total > 0 ? (
        <DashboardPagination
          page={safePage}
          pageSize={pageSize}
          total={total}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
        />
      ) : null}

      <DashboardFiltersDrawer
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        value={draftFilters}
        onChange={setDraftFilters}
        onApply={() => setAppliedFilters(draftFilters)}
        onClearAll={clearListFilters}
        statusOptions={statusOptions}
        msaOptions={msaOptions}
        repOptions={repOptions}
        // No client customer has an industry or type, so those boxes could only return nothing.
        hideTextFilters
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
          setSavedViewsOpen(false);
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
      {netsuite.dialogs}
    </div>
    </CrmListLoadGate>
  );
}
