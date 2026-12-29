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
  DashboardPanel,
  DashboardPanelTitle,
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
import { mapPricingRuleRow } from "@/lib/crm-mappers";
import { kpiCellsFromApi } from "@/lib/crm-ui";
import { useCrmList } from "@/lib/use-crm-list";
import { useCrmLookups, lookupOptions } from "@/lib/use-crm-lookups";
import { useCrmSavedViews } from "@/lib/use-crm-saved-views";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { toIsoDate } from "@/lib/crm-ui";
import { CrmListLoadGate } from "@/features/crm/crm-list-skeleton";
import { CrmListEmptyState } from "@/features/crm/crm-states";
import { useCrmDialogs } from "@/features/crm/use-crm-dialogs";
import { CrmHistoryModal, CrmPromptFieldsModal } from "./crm-action-modals";
import { PRICING_KPI_SHELL, PRICING_SORT_OPTIONS } from "./crm-constants";
import type { PricingRuleRow } from "./crm-types";
import { useDebouncedValue, useUrlParams, useUrlSearch } from "@/lib/use-url-search";
import { formatYardDate, formatYardDateTime } from "@/lib/yard-time";
import { useCanEditPrice, useCanManage } from "@/features/app-shell/managers-only";

type PricingFilters = {
  customer: string;
  serviceType: string;
  rateType: string;
  status: string;
  effectiveFrom: string;
  effectiveTo: string;
};

const DEFAULT_PRICING_FILTERS: PricingFilters = {
  customer: "",
  serviceType: "",
  rateType: "",
  status: "",
  effectiveFrom: "",
  effectiveTo: "",
};

/** Filters, sort and page as they sit in the URL, so refresh, Back and shared links keep them. */
const URL_DEFAULTS = { ...DEFAULT_PRICING_FILTERS, sort: "customer", dir: "asc", page: "1", pageSize: "25" };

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

function countTrailing(label: string) {
  return (
    <span className="font-sans text-[12px] font-normal uppercase text-[#71717B] md:text-[13px]">
      {label}
    </span>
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
  const id = React.useId();
  return (
    <div className="flex items-center justify-between gap-3">
      <label htmlFor={id} className="min-w-0 shrink font-sans text-[12px] uppercase text-[#E4E4E7]">
        {label}
      </label>
      <div className="relative min-w-0 max-w-[200px] flex-1">
        <select
          id={id}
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

function FilterRangeRow({
  label,
  from,
  to,
  onFromChange,
  onToChange,
}: {
  label: string;
  from: string;
  to: string;
  onFromChange: (v: string) => void;
  onToChange: (v: string) => void;
}) {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
      <p className="min-w-0 shrink truncate font-sans text-[12px] uppercase text-[#E4E4E7]">
        {label}
      </p>
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <input
          type="date"
          aria-label={`${label} from`}
          value={from}
          onChange={(e) => onFromChange(e.target.value)}
          className="h-8 w-full min-w-0 flex-1 rounded-md border-0 bg-[#18181B] px-2 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none sm:w-[118px] sm:flex-none"
        />
        <span className="font-sans text-[12px] text-[#E4E4E7]" aria-hidden>
          -
        </span>
        <input
          type="date"
          aria-label={`${label} to`}
          value={to}
          onChange={(e) => onToChange(e.target.value)}
          className="h-8 w-full min-w-0 flex-1 rounded-md border-0 bg-[#18181B] px-2 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none sm:w-[118px] sm:flex-none"
        />
      </div>
    </div>
  );
}

function PricingFiltersDrawer({
  open,
  onClose,
  value,
  onChange,
  onApply,
  onClearAll,
  customerOptions,
  serviceOptions,
  rateTypeOptions,
  statusOptions,
}: {
  open: boolean;
  onClose: () => void;
  value: PricingFilters;
  onChange: (f: PricingFilters) => void;
  onApply: () => void;
  onClearAll: () => void;
  customerOptions: { value: string; label: string }[];
  serviceOptions: { value: string; label: string }[];
  rateTypeOptions: { value: string; label: string }[];
  statusOptions: { value: string; label: string }[];
}) {
  function patch(p: Partial<PricingFilters>) {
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
            label="Service Type"
            value={value.serviceType}
            options={serviceOptions}
            onChange={(v) => patch({ serviceType: v })}
          />
          <FilterSelectRow
            label="Rate Type"
            value={value.rateType}
            options={rateTypeOptions}
            onChange={(v) => patch({ rateType: v })}
          />
          <FilterSelectRow
            label="Status"
            value={value.status}
            options={statusOptions}
            onChange={(v) => patch({ status: v })}
          />
          <FilterRangeRow
            label="Effective Date"
            from={value.effectiveFrom}
            to={value.effectiveTo}
            onFromChange={(v) => patch({ effectiveFrom: v })}
            onToChange={(v) => patch({ effectiveTo: v })}
          />
        </div>

        <div className="flex shrink-0 items-center justify-between gap-3 border-t-[0.5px] border-[#27272A] px-5 py-4">
          <DashboardToolbarButton onClick={onClose}>
            Close
          </DashboardToolbarButton>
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

export function PricingRulesPage() {
  const canManage = useCanManage();
  const canEditPrice = useCanEditPrice();
  const router = useRouter();
  const { askConfirm, askPick, dialogs } = useCrmDialogs();

  const [query, setQuery] = useUrlSearch();
  // One list request per pause in typing, not per key.
  const debouncedQuery = useDebouncedValue(query);
  const [urlState, setUrlState] = useUrlParams(URL_DEFAULTS);
  const sortField = urlState.sort;
  const sortDir: DashboardSortDirection = urlState.dir === "desc" ? "desc" : "asc";
  const setSortField = (sort: string) => setUrlState({ sort, page: "1" });
  const setSortDir = (dir: DashboardSortDirection) => setUrlState({ dir, page: "1" });
  const page = Math.max(1, Number(urlState.page) || 1);
  const pageSize = Number(urlState.pageSize) || 25;
  const setPage = (p: number) => setUrlState({ page: String(p) });
  const setPageSize = (size: number) => setUrlState({ pageSize: String(size), page: "1" });
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  const appliedFilters: PricingFilters = React.useMemo(
    () => ({
      customer: urlState.customer,
      serviceType: urlState.serviceType,
      rateType: urlState.rateType,
      status: urlState.status,
      effectiveFrom: urlState.effectiveFrom,
      effectiveTo: urlState.effectiveTo,
    }),
    [urlState],
  );
  const [draftFilters, setDraftFilters] = React.useState<PricingFilters>(appliedFilters);
  const setAppliedFilters = (f: PricingFilters) => setUrlState({ ...f, page: "1" });
  const filtersApplied = Object.values(appliedFilters).some(Boolean);
  const [savedViewsOpen, setSavedViewsOpen] = React.useState(false);
  const [saveNewOpen, setSaveNewOpen] = React.useState(false);
  const [historyOpen, setHistoryOpen] = React.useState(false);
  const [historyTitle, setHistoryTitle] = React.useState("Rule History");
  const [historyEvents, setHistoryEvents] = React.useState<
    { id: string; at: string; label: string; detail?: string }[]
  >([]);
  const [datesModal, setDatesModal] = React.useState<{
    id: string;
    from: string;
    to: string;
  } | null>(null);
  const [sidePanels, setSidePanels] = React.useState<{
    rateChanges: {
      id: string;
      label: string;
      from: string;
      to: string;
      cycle?: string;
      changedBy?: string;
      date?: string;
      reason?: string;
    }[];
    scheduleChanges: {
      id: string;
      customer: string;
      from?: string;
      to?: string;
      cycle?: string;
      scheduledBy?: string;
      effective: string;
    }[];
  }>({ rateChanges: [], scheduleChanges: [] });
  const {
    savedViews,
    activeViewId,
    setActiveViewId,
    createView,
    deleteView,
  } = useCrmSavedViews("PRICING_RULES");

  const { lookups, customers } = useCrmLookups({ includeLocations: false });
  const serviceOptions = React.useMemo(
    () => [...lookupOptions(lookups, "serviceItemsInUse")].sort((a, b) => a.label.localeCompare(b.label)),
    [lookups],
  );
  const rateTypeOptions = lookupOptions(lookups, "rateTypesInUse");
  const statusOptions = lookupOptions(lookups, "pricingStatuses");

  const extraParams = React.useMemo(() => {
    const params: Record<string, string | undefined> = {};
    if (appliedFilters.customer) params.customerId = appliedFilters.customer;
    if (appliedFilters.status) params.status = appliedFilters.status;
    if (appliedFilters.serviceType) params.serviceItem = appliedFilters.serviceType;
    if (appliedFilters.rateType) params.rateType = appliedFilters.rateType;
    const from = toIsoDate(appliedFilters.effectiveFrom);
    const to = toIsoDate(appliedFilters.effectiveTo);
    if (from) params.effectiveFrom = from;
    if (to) params.effectiveTo = to;
    return Object.keys(params).length ? params : undefined;
  }, [appliedFilters]);

  const { rows, total, loading, initialLoading, error, reload: reloadList } = useCrmList({
    list: (p) => crmApi.listPricingRules(p),
    mapRow: mapPricingRuleRow,
    q: debouncedQuery,
    page,
    pageSize,
    sort: sortField,
    direction: sortDir,
    extraParams,
  });
  // The KPI strip ignores search and filters: load it once and after changes, not on every search.
  const [kpiData, setKpiData] = React.useState<Record<string, number | string>>({});
  const [kpiKey, setKpiKey] = React.useState(0);
  React.useEffect(() => {
    let cancelled = false;
    crmApi
      .pricingRulesKpi()
      .then((res) => {
        if (!cancelled) setKpiData(res.data);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [kpiKey]);
  const reload = React.useCallback(() => {
    reloadList();
    setKpiKey((k) => k + 1);
  }, [reloadList]);

  const kpiCells = React.useMemo(
    () => kpiCellsFromApi(PRICING_KPI_SHELL, kpiData),
    [kpiData],
  );

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await crmApi.pricingRulesSidePanels();
        if (cancelled) return;
        setSidePanels({
          rateChanges: res.data.rateChanges ?? [],
          scheduleChanges: res.data.scheduleChanges ?? [],
        });
      } catch {
        if (!cancelled) {
          setSidePanels({
            rateChanges: [],
            scheduleChanges: [],
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reload]);

  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, pageCount);

  function currentViewPayload() {
    return {
      filters: appliedFilters,
      sortField,
      sortDirection: sortDir,
      query,
      filtersApplied,
    };
  }

  function applySavedViewPayload(payload: unknown) {
    if (!payload || typeof payload !== "object") return;
    const p = payload as {
      filters?: PricingFilters;
      sortField?: string;
      sortDirection?: DashboardSortDirection;
      query?: string;
      filtersApplied?: boolean;
    };
    const nextFilters =
      p.filters && p.filtersApplied !== false ? { ...DEFAULT_PRICING_FILTERS, ...p.filters } : DEFAULT_PRICING_FILTERS;
    setUrlState({
      ...nextFilters,
      ...(typeof p.sortField === "string" ? { sort: p.sortField } : {}),
      ...(p.sortDirection === "asc" || p.sortDirection === "desc" ? { dir: p.sortDirection } : {}),
      page: "1",
    });
    setDraftFilters(nextFilters);
    if (typeof p.query === "string") setQuery(p.query);
  }

  async function runExport(opts?: {
    format?: "csv" | "pdf" | "xlsx";
    selectedOnly?: boolean;
    /** Every rule, ignoring the search and filters. */
    all?: boolean;
  }) {
    try {
      if (opts?.selectedOnly && selectedIds.length === 0) {
        toastApiError(new Error("Select at least one pricing rule to export"));
        return;
      }
      const format = opts?.format ?? "csv";
      const res = await crmApi.exportPricingRules({
        q: opts?.all ? undefined : query || undefined,
        sort: sortField,
        direction: sortDir,
        format: format === "csv" ? undefined : format,
        ids: opts?.selectedOnly ? selectedIds.join(",") : undefined,
        ...(opts?.all ? {} : extraParams),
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

  async function handleViewHistory(id: string, label?: string) {
    try {
      const res = await crmApi.pricingRuleHistory(id);
      setHistoryTitle(label ? `History · ${label}` : "Rule History");
      setHistoryEvents(
        (res.data.events ?? []).map((ev) => ({ ...ev, at: formatYardDateTime(ev.at) })),
      );
      setHistoryOpen(true);
    } catch (err) {
      toastApiError(err);
    }
  }

  async function handleDelete(id: string) {
    const ok = await askConfirm({
      title: "Delete pricing rule",
      description: "Delete this pricing rule? This cannot be undone.",
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!ok) return;
    try {
      await crmApi.deletePricingRule(id);
      toastSuccess("Pricing rule deleted");
      reload();
    } catch (err) {
      toastApiError(err);
    }
  }

  async function handleDuplicateToCustomer(row: PricingRuleRow) {
    const options = customers.filter((c) => c.value !== row.customerId);
    if (options.length === 0) {
      toastApiError(new Error("No other customers available"));
      return;
    }
    const customerId = await askPick({
      title: "Duplicate to Another Customer",
      label: "Customer",
      options,
      confirmLabel: "Duplicate",
    });
    if (!customerId) return;
    try {
      await crmApi.duplicatePricingRule(row.id, { customerId });
      toastSuccess("Pricing rule duplicated to customer");
      reload();
    } catch (err) {
      toastApiError(err);
    }
  }

  function openSetEffectiveDates(row: PricingRuleRow) {
    setDatesModal({
      id: row.id,
      from: row.effective !== "—" ? row.effective : "",
      to: row.expires !== "—" ? row.expires : "",
    });
  }

  async function handleSaveEffectiveDates(values: Record<string, string>) {
    if (!datesModal) return;
    const effectiveFrom = toIsoDate(values.from ?? "");
    const effectiveTo = toIsoDate(values.to ?? "");
    try {
      await crmApi.updatePricingRule(datesModal.id, {
        effectiveFrom: effectiveFrom ?? null,
        effectiveTo: effectiveTo ?? null,
      });
      toastSuccess("Effective dates updated");
      setDatesModal(null);
      reload();
    } catch (err) {
      toastApiError(err);
    }
  }

  async function handleBulkDelete() {
    const ok = await askConfirm({
      title: "Delete pricing rules",
      description: `Delete ${selectedIds.length} pricing rule(s)? This cannot be undone.`,
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!ok) return;
    try {
      await crmApi.bulkDeletePricingRules(selectedIds);
      toastSuccess("Pricing rules deleted");
      setSelectedIds([]);
      reload();
    } catch (err) {
      toastApiError(err);
    }
  }

  const columns: DashboardDataTableColumn<PricingRuleRow>[] = React.useMemo(
    () => [
      {
        id: "customer",
        header: "Customer",
        className: "min-w-[160px] max-w-[240px]",
        cell: (row) => (
          <DashboardTablePrimaryCell
            title={row.customer}
            subtitle={row.code}
            underline
          />
        ),
      },
      {
        id: "service",
        header: "Service / Item",
        // Air truck names differ only at the end, so wrap instead of cutting them off.
        className: "min-w-[180px] max-w-[280px]",
        wrap: true,
        cell: (row) => <span>{row.service}</span>,
      },
      {
        id: "status",
        header: "Status",
        className: "min-w-[90px] max-w-[140px]",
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
        id: "rate",
        header: "Rate",
        className: "min-w-[90px] max-w-[110px]",
        cell: (row) => row.rate,
      },
      {
        id: "unit",
        header: "Unit",
        className: "hidden min-w-[70px] max-w-[110px] md:table-cell",
        cell: (row) => row.unit,
      },
      {
        id: "effective",
        header: "Effective",
        className: "hidden min-w-[100px] max-w-[140px] lg:table-cell",
        cell: (row) => row.effective,
      },
      {
        id: "expires",
        header: "Expires",
        className: "hidden min-w-[100px] max-w-[140px] lg:table-cell",
        cell: (row) => row.expires,
      },
      {
        id: "owner",
        header: "Last Changed By",
        className: "hidden min-w-[120px] max-w-[160px] xl:table-cell",
        cell: (row) => row.owner,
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
                label: "Edit Rate",
                onSelect: () =>
                  router.push(`/crm/pricing-rules/${row.id}/edit`),
              },
              ...(row.approvalStatus?.toUpperCase() === "PENDING"
                ? [
                    {
                      id: "approve",
                      label: "Approve Rate",
                      onSelect: () => {
                        void (async () => {
                          try {
                            await crmApi.approvePricingRule(row.id);
                            toastSuccess("Pricing rule approved");
                            reload();
                          } catch (err) {
                            toastApiError(err);
                          }
                        })();
                      },
                    },
                  ]
                : []),
              {
                id: "dup-customer",
                label: "Duplicate to Another Customer",
                onSelect: () => void handleDuplicateToCustomer(row),
              },
              {
                id: "history",
                label: "View Change History",
                onSelect: () =>
                  void handleViewHistory(row.id, row.customer),
              },
              {
                id: "dates",
                label: "Set Effective Dates",
                onSelect: () => openSetEffectiveDates(row),
              },
              {
                id: "delete",
                label: "Delete",
                destructive: true,
                onSelect: () => void handleDelete(row.id),
              },
            ].filter((item) => canManage || item.id === "history" || (canEditPrice(row) && ["edit", "dates"].includes(item.id)))}
          />
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- handlers close over stable routers/toasts
    [router, customers, canManage],
  );

  const bulkOpen = selectedIds.length > 0;
  // Memoised: the modal resets its inputs whenever `fields` changes.
  const datesFields = React.useMemo(
    () => [
      { key: "from", label: "Effective From", type: "date", defaultValue: datesModal?.from ?? "" },
      { key: "to", label: "Effective To (blank = open-ended)", type: "date", defaultValue: datesModal?.to ?? "" },
    ],
    [datesModal],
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
              {canManage ? (
                <>
                  <DashboardToolbarButton
                    className="!border-[#4B212B] !bg-[#3D1F1F] !text-[#FFBBCA]"
                    onClick={() => void handleBulkDelete()}
                  >
                    Delete
                  </DashboardToolbarButton>
                  <DashboardToolbarButton
                    onClick={() => {
                      void (async () => {
                        try {
                          await Promise.all(
                            selectedIds.map((id) =>
                              crmApi.updatePricingRule(id, { status: "ACTIVE" }),
                            ),
                          );
                          toastSuccess("Status set to Active");
                          setSelectedIds([]);
                          reload();
                        } catch (err) {
                          toastApiError(err);
                        }
                      })();
                    }}
                  >
                    Set Status
                  </DashboardToolbarButton>
                </>
              ) : null}
              <DashboardExportMenu
                triggerLabel="Export selected"
                items={[
                  {
                    id: "csv",
                    label: "Export selected • CSV",
                    onSelect: () => void runExport({ selectedOnly: true }),
                  },
                  {
                    id: "all",
                    label: "Export all • CSV",
                    onSelect: () => void runExport({ all: true }),
                  },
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
              placeholder="Search Pricing Rules"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                if (page !== 1) setPage(1);
              }}
            />
          }
          filters={
            <DashboardToolbarButton
              leftIcon={<DashboardToolbarIcons.Filter className="shrink-0" />}
              rightIcon={
                filtersApplied ? <FilterCheckMarkIcon className="shrink-0 text-[#71717B]" /> : undefined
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
                options={PRICING_SORT_OPTIONS}
                field={sortField}
                direction={sortDir}
                onFieldChange={setSortField}
                onDirectionChange={setSortDir}
                showDirectionInTrigger={false}
              />
              <DashboardExportMenu
                items={[
                  { id: "view-csv", label: "Export current view • CSV", onSelect: () => void runExport() },
                  { id: "all-csv", label: "Export all • CSV", onSelect: () => void runExport({ all: true }) },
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
                  {
                    id: "views",
                    label: "Saved views…",
                    onSelect: () => setSavedViewsOpen(true),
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
        onRowClick={canManage ? (row) => router.push(`/crm/pricing-rules/${row.id}/edit`) : undefined}
        rowHref={canManage ? (row) => `/crm/pricing-rules/${row.id}/edit` : undefined}
        emptyMessage={
          <CrmListEmptyState
            query={query}
            filtersActive={Boolean(filtersApplied)}
            emptyDescription="Create your first pricing rule to get started."
            createLabel="+ New Pricing Rule"
            createHref="/crm/pricing-rules/new"
            onClearFilters={() => {
              setDraftFilters(DEFAULT_PRICING_FILTERS);
              setAppliedFilters(DEFAULT_PRICING_FILTERS);
            }}
            onClearSearch={() => setQuery("")}
          />
        }
        selectable
        getRowLabel={(row) => `${row.code} · ${row.customer}`}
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

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <DashboardPanel className="overflow-hidden">
          <div className="px-4 pt-4 pb-2 sm:px-5">
            <DashboardPanelTitle
              icon="lightning"
              title="Rate Change History"
              trailing={countTrailing(
                `${sidePanels.rateChanges.length} Rate Change${sidePanels.rateChanges.length === 1 ? "" : "s"}`,
              )}
            />
          </div>
          <div className="divide-y divide-[#27272A] pb-1">
            {sidePanels.rateChanges.length === 0 ? (
              <p className="px-4 py-3 font-sans text-[12px] uppercase text-[#71717B] sm:px-5">
                No rate changes yet
              </p>
            ) : (
              sidePanels.rateChanges.map((item) => (
                <div key={item.id} className="px-4 py-3.5 sm:px-5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <p className="min-w-0 font-sans text-[13px] font-normal uppercase text-[#E4E4E7]">
                      {item.label}
                    </p>
                    <p className="shrink-0 font-sans text-[13px] uppercase">
                      {item.from && item.from !== "—" ? (
                        <>
                          <span className="text-[#71717B] line-through">{item.from}</span>
                          <span className="mx-1.5 text-[#71717B]">→</span>
                        </>
                      ) : null}
                      <span className="font-normal text-[#F5A623]">{item.to}</span>
                    </p>
                  </div>
                  <p className="mt-2 font-sans text-[12px] uppercase leading-relaxed text-[#71717B]">
                    {[
                      item.cycle,
                      item.changedBy && item.changedBy !== "—" ? `Changed by ${item.changedBy}` : null,
                      item.date ? formatYardDate(item.date) : null,
                      item.reason ? `"${item.reason}"` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
              ))
            )}
          </div>
        </DashboardPanel>

        <DashboardPanel className="overflow-hidden">
          <div className="px-4 pt-4 pb-2 sm:px-5">
            <DashboardPanelTitle
              icon="lightning"
              title="Scheduled Rate Changes"
              trailing={countTrailing(
                `${sidePanels.scheduleChanges.length} Change${sidePanels.scheduleChanges.length === 1 ? "" : "s"}`,
              )}
            />
          </div>
          <div className="divide-y divide-[#27272A] pb-1">
            {sidePanels.scheduleChanges.length === 0 ? (
              <p className="px-4 py-3 font-sans text-[12px] uppercase text-[#71717B] sm:px-5">
                No scheduled changes
              </p>
            ) : (
              sidePanels.scheduleChanges.map((item) => (
                <div
                  key={item.id}
                  className="flex items-start gap-3 px-4 py-3.5 sm:px-5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <p className="min-w-0 font-sans text-[13px] font-normal uppercase text-[#E4E4E7]">
                        {item.customer}
                      </p>
                      {item.from && item.to ? (
                        <p className="shrink-0 font-sans text-[13px] uppercase">
                          <span className="text-[#71717B] line-through">
                            {item.from}
                          </span>
                          <span className="mx-1.5 text-[#71717B]">→</span>
                          <span className="font-normal text-[#4ADE80]">
                            {item.to}
                          </span>
                        </p>
                      ) : (
                        <p className="shrink-0 font-sans text-[12px] font-normal uppercase text-[#E4E4E7]">
                          Effective {formatYardDate(/^\d{4}-\d{2}-\d{2}$/.test(item.effective) ? `${item.effective}T00:00:00.000Z` : null)}
                        </p>
                      )}
                    </div>
                    <p className="mt-2 font-sans text-[12px] uppercase leading-relaxed text-[#71717B]">
                      {[
                        item.cycle,
                        item.scheduledBy
                          ? `Scheduled by ${item.scheduledBy}`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </div>
                  {canManage ? (
                    <DashboardRowActionMenu
                      items={[
                        {
                          id: "edit",
                          label: "Edit",
                          onSelect: () =>
                            router.push(`/crm/pricing-rules/${item.id}/edit`),
                        },
                        {
                          id: "delete",
                          label: "Delete",
                          destructive: true,
                          onSelect: () => void handleDelete(item.id),
                        },
                      ]}
                    />
                  ) : null}
                </div>
              ))
            )}
          </div>
        </DashboardPanel>
      </div>

      <PricingFiltersDrawer
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        value={draftFilters}
        onChange={setDraftFilters}
        onApply={() => setAppliedFilters(draftFilters)}
        onClearAll={() => {
          setDraftFilters(DEFAULT_PRICING_FILTERS);
          setAppliedFilters(DEFAULT_PRICING_FILTERS);
        }}
        customerOptions={customers}
        serviceOptions={serviceOptions}
        rateTypeOptions={rateTypeOptions}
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
        onSaveNewView={() => setSaveNewOpen(true)}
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
        open={saveNewOpen}
        onClose={() => setSaveNewOpen(false)}
        onConfirm={({ name }) => {
          void createView(name, currentViewPayload());
        }}
      />

      <CrmHistoryModal
        open={historyOpen}
        title={historyTitle}
        events={historyEvents}
        onClose={() => setHistoryOpen(false)}
      />
      <CrmPromptFieldsModal
        open={Boolean(datesModal)}
        title="Set Effective Dates"
        confirmLabel="Save"
        fields={datesFields}
        onClose={() => setDatesModal(null)}
        onConfirm={(values) => void handleSaveEffectiveDates(values)}
      />
      {dialogs}
    </div>
    </CrmListLoadGate>
  );
}
