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
  DashboardPanel,
  DashboardRowActionMenu,
  DashboardSaveNewViewModal,
  DashboardSaveViewsModal,
  DashboardSearchInput,
  DashboardSortMenu,
  DashboardStatCell,
  DashboardStatGrid,
  DashboardStatRow,
  DashboardTablePrimaryCell,
  DashboardToolbarButton,
  DashboardToolbarIcons,
  type DashboardDataTableColumn,
  type DashboardSortDirection,
  Dialog,
  DialogTitle,
  SheetContent,
} from "@dark-horse-safety/ui";
import { crmApi, downloadCsv, downloadPdf, downloadXlsx } from "@/lib/crm-api";
import { mapFormRuleRow } from "@/lib/crm-mappers";
import { kpiCellsFromApi } from "@/lib/crm-ui";
import { useCrmList } from "@/lib/use-crm-list";
import { useCrmLookups, lookupOptions } from "@/lib/use-crm-lookups";
import { useCrmSavedViews } from "@/lib/use-crm-saved-views";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { CrmListLoadGate } from "@/features/crm/crm-list-skeleton";
import { CrmListEmptyState } from "@/features/crm/crm-states";
import { useCrmDialogs } from "@/features/crm/use-crm-dialogs";
import { CrmHistoryModal, CrmPickModal } from "./crm-action-modals";
import { FORM_RULES_KPI_SHELL, FORM_RULES_SORT_OPTIONS } from "./crm-constants";
import type { FormRuleRow } from "./crm-types";
import { useUrlSearch } from "@/lib/use-url-search";

type FormRuleFilters = {
  customer: string;
  form: string;
  jobType: string;
  hardGate: boolean;
  payrollBlocking: boolean;
  status: string;
};

const DEFAULT_FILTERS: FormRuleFilters = {
  customer: "",
  form: "",
  jobType: "",
  hardGate: false,
  payrollBlocking: false,
  status: "",
};

function FilterCheckMarkIcon({ className }: { className?: string }) {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden
      className={className}
    >
      <path
        d="M5 12.5l4.5 4.5L19 7"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function FilterChevronIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M6 9l6 6 6-6"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function FilterSelectRow({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <p className="min-w-0 shrink truncate font-sans text-[12px] uppercase text-[#E4E4E7]">
        {label}
      </p>
      <div className="relative min-w-0 max-w-[200px] flex-1">
        <select
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="h-8 w-full appearance-none rounded-md border-0 bg-[#18181B] py-0 pl-2.5 pr-8 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none"
        >
          <option value="" />
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <span className="pointer-events-none absolute inset-y-0 right-2 flex items-center text-[#E4E4E7]">
          <FilterChevronIcon />
        </span>
      </div>
    </div>
  );
}

function FilterToggleRow({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <p className="min-w-0 truncate font-sans text-[12px] uppercase text-[#E4E4E7]">
        {label}
      </p>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
          checked ? "bg-[#E4E4E7]" : "bg-[#27272A]"
        }`}
      >
        <span
          className={`absolute h-3.5 w-3.5 rounded-full shadow transition-transform ${
            checked
              ? "translate-x-[18px] bg-[#18181B]"
              : "translate-x-1 bg-[#E4E4E7]"
          }`}
        />
      </button>
    </div>
  );
}

function FormRulesFiltersDrawer({
  open,
  onClose,
  value,
  onChange,
  onApply,
  onClearAll,
  customerOptions,
  formOptions,
  jobTypeOptions,
  statusOptions,
}: {
  open: boolean;
  onClose: () => void;
  value: FormRuleFilters;
  onChange: (f: FormRuleFilters) => void;
  onApply: () => void;
  onClearAll: () => void;
  customerOptions: { value: string; label: string }[];
  formOptions: { value: string; label: string }[];
  jobTypeOptions: { value: string; label: string }[];
  statusOptions: { value: string; label: string }[];
}) {
  function patch(p: Partial<FormRuleFilters>) {
    onChange({ ...value, ...p });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetContent className="max-w-[360px]">
        <div className="flex shrink-0 items-center justify-between gap-3 border-b-[0.5px] border-[#27272A] px-5 py-4">
          <DialogTitle className="font-sans text-[13px] font-normal uppercase leading-none text-[#E4E4E7] md:text-[13px]">
            Filters
          </DialogTitle>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#E4E4E7] transition-colors hover:bg-[#27272A]"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
              <path
                d="M6 6l12 12M18 6L6 18"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-5 scrollbar-hidden">
          <FilterSelectRow
            label="Customer"
            value={value.customer}
            options={customerOptions}
            onChange={(v) => patch({ customer: v })}
          />
          <FilterSelectRow
            label="Form"
            value={value.form}
            options={formOptions}
            onChange={(v) => patch({ form: v })}
          />
          <FilterSelectRow
            label="Job Type"
            value={value.jobType}
            options={jobTypeOptions}
            onChange={(v) => patch({ jobType: v })}
          />
          <FilterSelectRow
            label="Status"
            value={value.status}
            options={statusOptions}
            onChange={(v) => patch({ status: v })}
          />
          <FilterToggleRow
            label="Hard Gate"
            checked={value.hardGate}
            onChange={(v) => patch({ hardGate: v })}
          />
          <FilterToggleRow
            label="Payroll Blocking"
            checked={value.payrollBlocking}
            onChange={(v) => patch({ payrollBlocking: v })}
          />
        </div>

        <div className="flex shrink-0 items-center justify-between gap-3 border-t-[0.5px] border-[#27272A] px-5 py-4">
          <DashboardToolbarButton onClick={onClose}>Close</DashboardToolbarButton>
          <div className="flex items-center gap-2">
            <DashboardToolbarButton onClick={onClearAll}>
              Clear All
            </DashboardToolbarButton>
            <DashboardToolbarButton
              variant="primary"
              onClick={() => {
                onApply();
                onClose();
              }}
            >
              Apply
            </DashboardToolbarButton>
          </div>
        </div>
      </SheetContent>
    </Dialog>
  );
}

export function FormRulesPage() {
  const router = useRouter();
  const { askConfirm, dialogs } = useCrmDialogs();
  const [query, setQuery] = useUrlSearch();
  const [sortField, setSortField] = React.useState("customer");
  const [sortDirection, setSortDirection] =
    React.useState<DashboardSortDirection>("asc");
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(25);
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  const [draftFilters, setDraftFilters] =
    React.useState<FormRuleFilters>(DEFAULT_FILTERS);
  const [appliedFilters, setAppliedFilters] =
    React.useState<FormRuleFilters>(DEFAULT_FILTERS);
  const [filtersApplied, setFiltersApplied] = React.useState(false);
  const [savedViewsOpen, setSavedViewsOpen] = React.useState(false);
  const [saveNewViewOpen, setSaveNewViewOpen] = React.useState(false);
  const [copyPickOpen, setCopyPickOpen] = React.useState(false);
  const [copyRuleId, setCopyRuleId] = React.useState<string | null>(null);
  const [copyExcludeCustomerId, setCopyExcludeCustomerId] = React.useState<
    string | undefined
  >();
  const [testPickOpen, setTestPickOpen] = React.useState(false);
  const [testRuleId, setTestRuleId] = React.useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = React.useState(false);
  const [historyTitle, setHistoryTitle] = React.useState("Form Rule History");
  const [historyEvents, setHistoryEvents] = React.useState<
    { id: string; at: string; label: string; detail?: string }[]
  >([]);
  const [templateOpen, setTemplateOpen] = React.useState(false);
  const [templateTitle, setTemplateTitle] = React.useState("Form Template");
  const [templateForm, setTemplateForm] = React.useState("");
  const [templateJobType, setTemplateJobType] = React.useState("");
  const [blockedTotal, setBlockedTotal] = React.useState(0);
  const [blockedJobs, setBlockedJobs] = React.useState(0);
  const [blockedTechs, setBlockedTechs] = React.useState(0);
  const [blockedItems, setBlockedItems] = React.useState<
    { id: string; label: string; reason: string }[]
  >([]);
  const [mostMissed, setMostMissed] = React.useState<
    { id: string; form: string; detail: string }[]
  >([]);
  const [coverageGaps, setCoverageGaps] = React.useState<
    { id: string; name: string }[]
  >([]);
  const [coverageGapTotal, setCoverageGapTotal] = React.useState(0);
  const {
    savedViews,
    activeViewId,
    setActiveViewId,
    createView,
    deleteView,
  } = useCrmSavedViews("FORM_RULES");

  const { lookups, customers } = useCrmLookups({ includeLocations: false });
  const formOptions = lookupOptions(lookups, "formTemplates");
  const jobTypeOptions = lookupOptions(lookups, "jobTypes");
  const statusOptions = lookupOptions(lookups, "formRuleStatuses");

  const extraParams = React.useMemo(() => {
    if (!filtersApplied) return undefined;
    const params: Record<string, string | boolean | undefined> = {};
    if (appliedFilters.customer) params.customerId = appliedFilters.customer;
    if (appliedFilters.form) params.formTemplate = appliedFilters.form;
    if (appliedFilters.jobType) params.jobType = appliedFilters.jobType;
    if (appliedFilters.hardGate) params.hardGate = true;
    if (appliedFilters.payrollBlocking) params.blocksToggle = true;
    if (appliedFilters.status) params.status = appliedFilters.status;
    return Object.keys(params).length ? params : undefined;
  }, [appliedFilters, filtersApplied]);

  const { rows, total, kpiData, loading, initialLoading, error, reload } = useCrmList({
    list: (p) => crmApi.listFormRules(p),
    mapRow: mapFormRuleRow,
    kpi: () => crmApi.formRulesKpi(),
    q: query,
    page,
    pageSize,
    sort: sortField,
    direction: sortDirection,
    extraParams,
  });

  const kpiCells = React.useMemo(
    () => kpiCellsFromApi(FORM_RULES_KPI_SHELL, kpiData),
    [kpiData],
  );

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await crmApi.formRulesInsights();
        if (cancelled) return;
        setBlockedTotal(res.data.currentlyBlocked?.total ?? 0);
        setBlockedJobs(res.data.currentlyBlocked?.jobs ?? 0);
        setBlockedTechs(res.data.currentlyBlocked?.technicians ?? 0);
        setBlockedItems(res.data.currentlyBlocked?.items ?? []);
        setMostMissed(res.data.mostMissed ?? []);
        setCoverageGaps(res.data.coverageGaps ?? []);
        setCoverageGapTotal(res.data.coverageGapTotal ?? res.data.coverageGaps?.length ?? 0);
      } catch (err) {
        if (!cancelled) toastApiError(err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const bulkOpen = selectedIds.length > 0;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, pageCount);

  React.useEffect(() => { setPage(1); }, [query, sortField, sortDirection, pageSize, filtersApplied]);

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
      filters?: FormRuleFilters;
      sortField?: string;
      sortDirection?: DashboardSortDirection;
      query?: string;
      filtersApplied?: boolean;
    };
    if (p.filters) {
      const nextFilters = { ...DEFAULT_FILTERS, ...p.filters };
      setAppliedFilters(nextFilters);
      setDraftFilters(nextFilters);
      setFiltersApplied(
        p.filtersApplied ??
          Object.values(nextFilters).some((v) =>
            typeof v === "boolean" ? v : Boolean(v),
          ),
      );
    } else if (typeof p.filtersApplied === "boolean") {
      setFiltersApplied(p.filtersApplied);
    }
    if (typeof p.sortField === "string") setSortField(p.sortField);
    if (p.sortDirection === "asc" || p.sortDirection === "desc") {
      setSortDirection(p.sortDirection);
    }
    if (typeof p.query === "string") setQuery(p.query);
  }

  async function runExport(opts?: {
    format?: "csv" | "pdf" | "xlsx";
    selectedOnly?: boolean;
  }) {
    try {
      if (opts?.selectedOnly && selectedIds.length === 0) {
        toastApiError(new Error("Select at least one form rule to export"));
        return;
      }
      const format = opts?.format ?? "csv";
      const res = await crmApi.exportFormRules({
        q: query || undefined,
        sort: sortField,
        direction: sortDirection,
        format: format === "csv" ? undefined : format,
        ids: opts?.selectedOnly ? selectedIds.join(",") : undefined,
        ...extraParams,
      });
      if (format === "pdf") {
        if (!res.data.pdf) throw new Error("No PDF");
        downloadPdf(res.data.pdf, res.data.filename);
        toastSuccess("PDF downloaded");
        return;
      }
      if (format === "xlsx") {
        if (!res.data.xlsx) throw new Error("No Excel file");
        downloadXlsx(res.data.xlsx, res.data.filename);
        toastSuccess("Excel downloaded");
        return;
      }
      if (!res.data.csv) throw new Error("No CSV");
      downloadCsv(res.data.csv, res.data.filename);
      toastSuccess("Export downloaded");
    } catch (err) {
      toastApiError(err);
    }
  }

  async function handleArchive(id: string) {
    const ok = await askConfirm({
      title: "Delete form rule",
      description: "Delete this form rule? This cannot be undone.",
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!ok) return;
    try {
      await crmApi.archiveFormRule(id);
      toastSuccess("Form rule deleted");
      reload();
    } catch (err) {
      toastApiError(err);
    }
  }

  async function handleBulkDelete() {
    const ok = await askConfirm({
      title: "Delete form rules",
      description: `Delete ${selectedIds.length} form rule(s)? This cannot be undone.`,
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!ok) return;
    try {
      await crmApi.bulkDeleteFormRules(selectedIds);
      toastSuccess("Form rules deleted");
      setSelectedIds([]);
      reload();
    } catch (err) {
      toastApiError(err);
    }
  }

  function openCopyPicker(id: string, currentCustomerId?: string) {
    setCopyRuleId(id);
    setCopyExcludeCustomerId(currentCustomerId);
    setCopyPickOpen(true);
  }

  async function handleCopyConfirm(customerId: string) {
    if (!copyRuleId) return;
    try {
      await crmApi.copyFormRuleToCustomer(copyRuleId, customerId);
      const name =
        customers.find((c) => c.value === customerId)?.label ?? "customer";
      toastSuccess(`Copied to ${name}`);
      reload();
    } catch (err) {
      toastApiError(err);
      throw err;
    }
  }

  function openTestPicker(id: string) {
    setTestRuleId(id);
    setTestPickOpen(true);
  }

  async function handleTestConfirm(jobType: string) {
    if (!testRuleId) return;
    try {
      const res = await crmApi.testFormRule(testRuleId, jobType);
      const { matches, reason } = res.data;
      toastSuccess(
        matches
          ? `Match · ${reason}`
          : `No match · ${reason}`,
      );
    } catch (err) {
      toastApiError(err);
      throw err;
    }
  }

  async function handleViewHistory(id: string, label?: string) {
    try {
      const res = await crmApi.formRuleHistory(id);
      setHistoryTitle(label ? `History · ${label}` : "Form Rule History");
      setHistoryEvents(res.data.events ?? []);
      setHistoryOpen(true);
    } catch (err) {
      toastApiError(err);
    }
  }

  async function handleViewTemplate(row: FormRuleRow) {
    try {
      let formTemplate = row.formTemplate;
      let jobType = row.jobType;
      if (!formTemplate || formTemplate === "—") {
        const res = await crmApi.getFormRule(row.id);
        formTemplate = res.data.formTemplate || "—";
        jobType = res.data.jobType ?? res.data.appliesTo ?? jobType;
      }
      setTemplateTitle(formTemplate);
      setTemplateForm(formTemplate);
      setTemplateJobType(jobType || "—");
      setTemplateOpen(true);
    } catch (err) {
      toastApiError(err);
    }
  }

  const copyOptions = React.useMemo(
    () =>
      customers
        .filter((c) => c.value !== copyExcludeCustomerId)
        .map((c) => ({ value: c.value, label: c.label })),
    [customers, copyExcludeCustomerId],
  );

  const testJobTypeOptions = React.useMemo(
    () => jobTypeOptions.map((o) => ({ value: o.value, label: o.label })),
    [jobTypeOptions],
  );

  const columns: DashboardDataTableColumn<FormRuleRow>[] = React.useMemo(
    () => [
      {
        id: "customer",
        header: "Customer",
        className: "min-w-[110px] max-w-[150px]",
        cell: (row) => (
          <DashboardTablePrimaryCell
            title={row.customer}
            subtitle={row.code}
            underline
          />
        ),
      },
      {
        id: "template",
        header: "Form Template",
        className: "min-w-[100px] max-w-[120px]",
        cell: (row) => row.formTemplate,
      },
      {
        id: "status",
        header: "Status",
        className: "min-w-[80px] max-w-[110px]",
        cell: (row) => (
          <DashboardBadge
            variant={row.status.variant}
            pill
            className="max-w-full"
          >
            {row.status.label}
          </DashboardBadge>
        ),
      },
      {
        id: "trigger",
        header: "Trigger",
        className: "hidden min-w-[80px] max-w-[110px] md:table-cell",
        cell: (row) => row.trigger,
      },
      {
        id: "enforcement",
        header: "Enforcement",
        className: "hidden min-w-[80px] max-w-[110px] md:table-cell",
        cell: (row) => (
          <DashboardBadge
            variant={row.enforcement.variant}
            pill
            className="max-w-full"
          >
            {row.enforcement.label}
          </DashboardBadge>
        ),
      },
      {
        id: "appliesTo",
        header: "Applies To",
        className: "hidden min-w-[80px] max-w-[110px] lg:table-cell",
        cell: (row) => row.appliesTo,
      },
      {
        id: "version",
        header: "Version",
        className: "hidden min-w-[60px] max-w-[80px] lg:table-cell",
        cell: (row) => (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void handleViewTemplate(row);
            }}
            className="font-sans text-[12px] uppercase text-[#E4E4E7] underline underline-offset-2 hover:opacity-70"
          >
            {row.version}
          </button>
        ),
      },
      {
        id: "owner",
        header: "Last Changed By",
        className: "hidden min-w-[80px] max-w-[100px] xl:table-cell",
        cell: (row) => row.owner,
      },
      {
        id: "dueBy",
        header: "Due By",
        className: "hidden min-w-[80px] max-w-[100px] xl:table-cell",
        cell: (row) => row.dueBy,
      },
      {
        id: "blocksPayroll",
        header: "Blocks Payroll",
        className: "hidden min-w-[80px] max-w-[110px] xl:table-cell",
        cell: (row) => (
          <DashboardBadge
            variant={row.blocksPayroll.variant}
            pill
            className="max-w-full"
          >
            {row.blocksPayroll.label}
          </DashboardBadge>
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
                id: "edit",
                label: "Edit Rule",
                onSelect: () =>
                  router.push(`/crm/form-rules/${row.id}/edit`),
              },
              {
                id: "view-tpl",
                label: "View Form Template",
                onSelect: () => void handleViewTemplate(row),
              },
              {
                id: "test",
                label: "Test Rule Against a Job Type",
                onSelect: () => openTestPicker(row.id),
              },
              {
                id: "copy",
                label: "Copy Rules to Another Customer",
                onSelect: () => openCopyPicker(row.id, row.customerId),
              },
              {
                id: "history",
                label: "View History",
                onSelect: () => void handleViewHistory(row.id, row.customer),
              },
              {
                id: "delete",
                label: "Delete Rule",
                destructive: true,
                onSelect: () => void handleArchive(row.id),
              },
            ]}
          />
        ),
      },
    ],
    [router],
  );

  return (
    <CrmListLoadGate
      loading={loading}
      hasData={!initialLoading}
      error={error}
      onRetry={reload}
      kpiCount={4}
    >
    <div className="space-y-5 overflow-x-hidden bg-shell p-5">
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
                onClick={() => void handleBulkDelete()}
              >
                Delete
              </DashboardToolbarButton>
              <DashboardExportMenu
                triggerLabel="Export selected"
                items={[
                  { id: "selected-csv", label: "Export selected view • CSV", onSelect: () => void runExport({ selectedOnly: true }) },
                  { id: "all-csv", label: "Export all • CSV", onSelect: () => void runExport() },
                  {
                    id: "xlsx",
                    label: "Export as Excel",
                    onSelect: () => void runExport({ format: "xlsx", selectedOnly: true }),
                  },
                  {
                    id: "pdf",
                    label: "Export as PDF",
                    onSelect: () => void runExport({ format: "pdf", selectedOnly: true }),
                  },
                ]}
              />
            </>
          }
        />
      ) : (
        <DashboardListToolbar
          search={
            <DashboardSearchInput
              placeholder="Search Form Rules"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          }
          filters={
            <DashboardToolbarButton
              leftIcon={<DashboardToolbarIcons.Filter className="shrink-0" />}
              rightIcon={
                <FilterCheckMarkIcon className="shrink-0 text-[#71717B]" />
              }
              onClick={() => {
                setDraftFilters(appliedFilters);
                setFiltersOpen(true);
              }}
            >
              Filter
            </DashboardToolbarButton>
          }
          actions={
            <>
              <DashboardSortMenu
                options={FORM_RULES_SORT_OPTIONS}
                field={sortField}
                direction={sortDirection}
                onFieldChange={setSortField}
                onDirectionChange={setSortDirection}
                showDirectionInTrigger={false}
              />
              <DashboardExportMenu
                items={[
                  { id: "view-csv", label: "Export current view • CSV", onSelect: () => void runExport() },
                  { id: "all-csv", label: "Export all • CSV", onSelect: () => void runExport() },
                  {
                    id: "xlsx",
                    label: "Export as Excel",
                    onSelect: () => void runExport({ format: "xlsx" }),
                  },
                  {
                    id: "pdf",
                    label: "Export as PDF",
                    onSelect: () => void runExport({ format: "pdf" }),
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
        onRowClick={(row) => router.push(`/crm/form-rules/${row.id}/edit`)}
        rowHref={(row) => `/crm/form-rules/${row.id}/edit`}
        emptyMessage={
          <CrmListEmptyState
            query={query}
            filtersActive={Boolean(filtersApplied)}
            emptyDescription="Create your first form rule to get started."
            createLabel="+ New Form Rule"
            createHref="/crm/form-rules/new"
            onClearFilters={() => {
              setFiltersApplied(false);
              setDraftFilters(DEFAULT_FILTERS);
              setAppliedFilters(DEFAULT_FILTERS);
            }}
            onClearSearch={() => setQuery("")}
          />
        }
        selectable
        selectedIds={selectedIds}
        onSelectedIdsChange={setSelectedIds}
      />

      <DashboardPagination
        page={safePage}
        pageSize={pageSize}
        total={total}
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Currently Blocked */}
        <DashboardPanel className="flex flex-col overflow-hidden">
          <div className="flex items-center justify-between gap-3 px-4 pt-4 pb-3 sm:px-5">
            <h2 className="font-sans text-[12px] font-normal uppercase text-[#71717B] md:text-[13px]">
              Currently Blocked
            </h2>
            <span className="shrink-0 font-sans text-[12px] font-normal uppercase text-[#71717B]">
              Real-Time
            </span>
          </div>
          <div className="px-4 pb-4 sm:px-5">
            <div className="flex flex-wrap items-end gap-x-2.5 gap-y-1">
              <span className="font-sans text-[36px] font-[590] leading-none text-[#FF4D4D] md:text-[40px]">
                {blockedTotal > 0 ? blockedTotal : "—"}
              </span>
              <span className="pb-1 font-sans text-[12px] font-normal uppercase leading-tight text-[#FF4D4D]">
                Blocked by a Hard Gate
              </span>
            </div>
            <p className="mt-2.5 font-sans text-[12px] font-normal uppercase text-[#E4E4E7]">
              {blockedJobs} Jobs · {blockedTechs} Technicians
            </p>
          </div>
          <div className="mt-auto divide-y divide-[#27272A] border-t-[0.5px] border-[#27272A]">
            {blockedItems.length === 0 ? (
              <p className="px-4 py-3.5 font-sans text-[12px] uppercase text-[#71717B] sm:px-5">
                No hard-gate blocks
              </p>
            ) : (
              blockedItems.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-3 px-4 py-3.5 sm:px-5"
                >
                  <span className="min-w-0 truncate font-sans text-[13px] uppercase text-[#E4E4E7]">
                    {item.label}
                  </span>
                  <span className="shrink-0 font-sans text-[12px] font-normal uppercase text-[#FF4D4D]">
                    {item.reason}
                  </span>
                </div>
              ))
            )}
          </div>
        </DashboardPanel>

        {/* Most-Missed Forms */}
        <DashboardPanel className="flex flex-col overflow-hidden">
          <div className="flex items-center justify-between gap-3 px-4 pt-4 pb-3 sm:px-5">
            <h2 className="font-sans text-[12px] font-normal uppercase text-[#71717B] md:text-[13px]">
              Most-Missed Forms
            </h2>
            <span className="shrink-0 font-sans text-[12px] font-normal uppercase text-[#71717B]">
              Last 30 Days
            </span>
          </div>
          <div className="divide-y divide-[#27272A] border-t-[0.5px] border-[#27272A]">
            {mostMissed.length === 0 ? (
              <p className="px-4 py-3.5 font-sans text-[12px] uppercase text-[#71717B] sm:px-5">
                No missed forms
              </p>
            ) : (
              mostMissed.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-3 px-4 py-3.5 sm:px-5"
                >
                  <span className="min-w-0 truncate font-sans text-[13px] uppercase text-[#E4E4E7]">
                    {item.form}
                  </span>
                  <span className="shrink-0 font-sans text-[12px] font-normal uppercase text-[#E8C07A]">
                    {item.detail}
                  </span>
                </div>
              ))
            )}
          </div>
        </DashboardPanel>

        {/* Coverage */}
        <DashboardPanel className="flex flex-col overflow-hidden">
          <div className="flex items-center justify-between gap-3 px-4 pt-4 pb-2 sm:px-5">
            <h2 className="font-sans text-[12px] font-normal uppercase text-[#71717B] md:text-[13px]">
              Coverage
            </h2>
            <span className="shrink-0 font-sans text-[12px] font-normal uppercase text-[#71717B]">
              {coverageGapTotal} Gap{coverageGapTotal === 1 ? "" : "s"}
              {coverageGapTotal > coverageGaps.length ? ` · first ${coverageGaps.length} shown` : ""}
            </span>
          </div>
          <p className="px-4 pb-3 font-sans text-[12px] uppercase text-[#71717B] sm:px-5">
            Customers with no form rules
          </p>
          <div className="flex-1 divide-y divide-[#27272A] border-t-[0.5px] border-[#27272A]">
            {coverageGaps.length === 0 ? (
              <p className="px-4 py-3.5 font-sans text-[12px] uppercase text-[#71717B] sm:px-5">
                All customers covered
              </p>
            ) : (
              coverageGaps.map((item) => (
                <div
                  key={item.id}
                  className="px-4 py-3.5 font-sans text-[13px] uppercase text-[#E4E4E7] sm:px-5"
                >
                  {item.name}
                </div>
              ))
            )}
          </div>
          <div className="mt-auto border-t-[0.5px] border-[#27272A] px-4 py-3.5 sm:px-5">
            <button
              type="button"
              onClick={() => router.push("/crm/form-rules/new")}
              className="inline-flex h-9 items-center justify-center rounded-lg bg-[#E4E4E7] px-4 font-sans text-[12px] font-normal uppercase text-[#09090B] transition-opacity hover:opacity-90"
            >
              + Add Form Rule
            </button>
          </div>
        </DashboardPanel>
      </div>

      <FormRulesFiltersDrawer
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        value={draftFilters}
        onChange={setDraftFilters}
        onApply={() => {
          setAppliedFilters(draftFilters);
          setFiltersApplied(true);
        }}
        onClearAll={() => {
          setDraftFilters(DEFAULT_FILTERS);
          setAppliedFilters(DEFAULT_FILTERS);
          setFiltersApplied(false);
        }}
        customerOptions={customers}
        formOptions={formOptions}
        jobTypeOptions={jobTypeOptions}
        statusOptions={statusOptions}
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
            const source = savedViews.find((v) => v.id === viewId);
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

      <CrmPickModal
        open={copyPickOpen}
        title="Copy Rule to Customer"
        label="Customer"
        options={copyOptions}
        confirmLabel="Copy"
        onClose={() => {
          setCopyPickOpen(false);
          setCopyRuleId(null);
        }}
        onConfirm={handleCopyConfirm}
      />

      <CrmPickModal
        open={testPickOpen}
        title="Test Rule Against Job Type"
        label="Job Type"
        options={testJobTypeOptions}
        confirmLabel="Run test"
        onClose={() => {
          setTestPickOpen(false);
          setTestRuleId(null);
        }}
        onConfirm={handleTestConfirm}
      />

      <CrmHistoryModal
        open={historyOpen}
        title={historyTitle}
        events={historyEvents}
        onClose={() => setHistoryOpen(false)}
      />

      <DashboardModal
        open={templateOpen}
        onClose={() => setTemplateOpen(false)}
        title="Form Template"
        widthClassName="max-w-lg"
        footer={
          <DashboardToolbarButton onClick={() => setTemplateOpen(false)}>
            Close
          </DashboardToolbarButton>
        }
      >
        <div className="space-y-3">
          <div>
            <p className="font-sans text-[12px] uppercase text-[#71717B]">Template</p>
            <p className="mt-1 font-sans text-[13px] uppercase text-[#E4E4E7]">
              {templateForm || templateTitle || "—"}
            </p>
          </div>
          <div>
            <p className="font-sans text-[12px] uppercase text-[#71717B]">Job Type</p>
            <p className="mt-1 font-sans text-[13px] uppercase text-[#E4E4E7]">
              {templateJobType || "—"}
            </p>
          </div>
        </div>
      </DashboardModal>
      {dialogs}
    </div>
    </CrmListLoadGate>
  );
}
