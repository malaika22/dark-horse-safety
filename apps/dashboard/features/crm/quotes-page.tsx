"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DashboardBadge,
  DashboardBulkSelectBar,
  DashboardDataTable,
  DashboardExportMenu,
  DashboardFilterChips,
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
  DashboardTablePrimaryCell,
  DashboardToolbarButton,
  DashboardToolbarIcons,
  type DashboardDataTableColumn,
  type DashboardSortDirection,
  Dialog,
  DialogTitle,
  SheetContent,
} from "@dark-horse-safety/ui";
import { ApiError } from "@dark-horse-safety/api-client";
import { crmApi, downloadCsv, downloadPdf, downloadXlsx } from "@/lib/crm-api";
import { mapQuoteRow } from "@/lib/crm-mappers";
import { kpiCellsFromApi } from "@/lib/crm-ui";
import { useCrmList } from "@/lib/use-crm-list";
import { useCrmLookups, lookupOptions, optionLabel } from "@/lib/use-crm-lookups";
import { useCrmSavedViews } from "@/lib/use-crm-saved-views";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { CrmListLoadGate } from "@/features/crm/crm-list-skeleton";
import { CrmListEmptyState } from "@/features/crm/crm-states";
import { useCrmDialogs } from "@/features/crm/use-crm-dialogs";
import { QUOTES_KPI_SHELL, QUOTES_SORT_OPTIONS } from "./crm-constants";
import type { QuoteRow } from "./crm-types";
import {
  CannotConvertQuoteModal,
  ConversionFailedModal,
  ConvertQuoteToWorkOrderModal,
  QuoteCompareVersionsModal,
  QuoteVersionHistoryModal,
  ResendQuoteModal,
  WorkOrderCreatedModal,
  type CompareVersionRow,
  type ConvertQuotePayload,
  type QuoteVersionListItem,
  type ResendQuotePayload,
} from "./quote-flow-modals";
import type {
  CrmQuoteConvertEligibility,
  CrmQuoteConvertResult,
} from "@/lib/crm-api";
import { useDebouncedValue, useUrlParams, useUrlSearch } from "@/lib/use-url-search";
import { formatYardDate } from "@/lib/yard-time";
import { useCanManage } from "@/features/app-shell/managers-only";

function mergeJobTypeOptions(
  primary: { value: string; label: string }[],
  fallback: { value: string; label: string }[],
) {
  const seen = new Set<string>();
  const out: { value: string; label: string }[] = [];
  for (const o of [...primary, ...fallback]) {
    const key = o.value.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({ value: o.value, label: o.label || o.value });
  }
  return out;
}

function formatOpenQuotesSummary(amount: number, count: number | null) {
  // "—" only while unknown; a real zero shows as 0.
  if (count == null) return "Total — Across — Open Quotes";
  const compact =
    amount >= 1000
      ? `$${Math.round(amount / 1000)}K`
      : new Intl.NumberFormat("en-US", {
          style: "currency",
          currency: "USD",
          maximumFractionDigits: 0,
        }).format(amount);
  return `Total ${compact} Across ${count} Open Quotes`;
}

async function fileToBase64(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  let binary = "";
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

/* ─── filter state ──────────────────────────────────────────── */

type QuoteFilters = {
  status: string;
  customer: string;
  rep: string;
  valueMin: string;
  valueMax: string;
  createdMin: string;
  createdMax: string;
  expiresMin: string;
  expiresMax: string;
  hasPo: boolean;
  /** "yes": what the CRM dashboard's "Quotes to follow up" opens. */
  followUp: string;
};

const DEFAULT_FILTERS: QuoteFilters = {
  status: "", customer: "", rep: "",
  valueMin: "", valueMax: "",
  createdMin: "", createdMax: "",
  expiresMin: "", expiresMax: "",
  hasPo: false,
  followUp: "",
};

/** What removing each chip resets. */
const CHIP_RESET: Record<string, Partial<QuoteFilters>> = {
  status: { status: "" },
  customer: { customer: "" },
  rep: { rep: "" },
  value: { valueMin: "", valueMax: "" },
  created: { createdMin: "", createdMax: "" },
  expires: { expiresMin: "", expiresMax: "" },
  hasPo: { hasPo: false },
  followUp: { followUp: "" },
};

/* ─── sort ──────────────────────────────────────────────────── */


const chipMoney = (v: string) =>
  Number(v).toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
// Date inputs give "YYYY-MM-DD" yard days.
const chipDate = (ymd: string) => (ymd ? formatYardDate(`${ymd}T00:00:00.000Z`) : "any");

/** Filters, sort and page as they sit in the URL (?status=SENT&sort=amount&page=2). */
const URL_DEFAULTS = {
  status: "", customerId: "", rep: "",
  valueMin: "", valueMax: "",
  createdMin: "", createdMax: "",
  expiresMin: "", expiresMax: "",
  hasPo: "", followUp: "",
  sort: "quoteNumber", dir: "desc", page: "1", pageSize: "25",
};
type QuoteUrlState = typeof URL_DEFAULTS;

function filtersFromUrl(u: QuoteUrlState): QuoteFilters {
  return {
    status: u.status, customer: u.customerId, rep: u.rep,
    valueMin: u.valueMin, valueMax: u.valueMax,
    createdMin: u.createdMin, createdMax: u.createdMax,
    expiresMin: u.expiresMin, expiresMax: u.expiresMax,
    hasPo: u.hasPo === "true", followUp: u.followUp,
  };
}

function filtersToUrl(f: QuoteFilters): Partial<QuoteUrlState> {
  const { customer, hasPo, ...rest } = f;
  return { ...rest, customerId: customer, hasPo: hasPo ? "true" : "", page: "1" };
}

function FilterRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="shrink-0 font-sans text-[12px] uppercase text-[#E4E4E7]">
        {label}
      </span>
      <div className="flex min-w-0 max-w-[200px] flex-1 justify-end">{children}</div>
    </div>
  );
}

function chipsFromFilters(
  f: QuoteFilters,
  opts: {
    statuses: { value: string; label: string }[];
    customers: { value: string; label: string }[];
    reps: { value: string; label: string }[];
  },
) {
  const chips: { id: string; label: string }[] = [];
  if (f.status)
    chips.push({ id: "status", label: optionLabel(opts.statuses, f.status) });
  if (f.customer)
    chips.push({
      id: "customer",
      label: optionLabel(opts.customers, f.customer),
    });
  if (f.rep)
    chips.push({ id: "rep", label: optionLabel(opts.reps, f.rep) });
  if (f.valueMin || f.valueMax)
    chips.push({
      id: "value",
      label: `Value: ${f.valueMin ? chipMoney(f.valueMin) : "$0"} – ${f.valueMax ? chipMoney(f.valueMax) : "any"}`,
    });
  if (f.createdMin || f.createdMax)
    chips.push({
      id: "created",
      label: `Created: ${chipDate(f.createdMin)} – ${chipDate(f.createdMax)}`,
    });
  if (f.expiresMin || f.expiresMax)
    chips.push({
      id: "expires",
      label: `Expires: ${chipDate(f.expiresMin)} – ${chipDate(f.expiresMax)}`,
    });
  if (f.hasPo) chips.push({ id: "hasPo", label: "Has PO" });
  if (f.followUp) chips.push({ id: "followUp", label: "To follow up: sent in the last 6 months, no job since" });
  return chips;
}

/* ─── filters drawer ────────────────────────────────────────── */

function QuotesFiltersDrawer({
  open, onClose, value, onChange, onApply, onClearAll,
  statusOptions, customerOptions, repOptions,
}: {
  open: boolean;
  onClose: () => void;
  value: QuoteFilters;
  onChange: (v: QuoteFilters) => void;
  onApply: () => void;
  onClearAll: () => void;
  statusOptions: { value: string; label: string }[];
  customerOptions: { value: string; label: string }[];
  repOptions: { value: string; label: string }[];
}) {
  const sel = (field: keyof QuoteFilters, val: string) => onChange({ ...value, [field]: val });
  const range = (minKey: keyof QuoteFilters, maxKey: keyof QuoteFilters, minVal: string, maxVal: string) =>
    onChange({ ...value, [minKey]: minVal, [maxKey]: maxVal });

  const rangeError =
    value.valueMin && value.valueMax && Number(value.valueMin) > Number(value.valueMax)
      ? "Value: the minimum is above the maximum."
      : [["Created", value.createdMin, value.createdMax], ["Expires", value.expiresMin, value.expiresMax]]
          .filter(([, a, b]) => a && b && a > b)
          .map(([label]) => `${label}: the start date is after the end date.`)[0] ?? null;

  const controlClass =
    "h-8 w-full appearance-none rounded-md border-0 bg-[#18181B] px-2.5 pr-8 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none";

  // Render functions, not components: a component declared here remounts on every key and the input loses focus.
  const selectEl = (fieldKey: keyof QuoteFilters, label: string, options: { value: string; label: string }[]) => (
    <div className="relative w-full">
      <select
        aria-label={label}
        value={value[fieldKey] as string}
        onChange={(e) => sel(fieldKey, e.target.value)}
        className={controlClass}
      >
        <option value="" />
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <span className="pointer-events-none absolute inset-y-0 right-2 flex items-center text-[#E4E4E7]">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
          <path d="M6 9l6 6 6-6" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
    </div>
  );

  const rangePair = (minKey: keyof QuoteFilters, maxKey: keyof QuoteFilters, label: string, type = "text") => (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
      <input
        type={type}
        inputMode={type === "text" ? "decimal" : undefined}
        aria-label={`${label} from`}
        value={value[minKey] as string}
        onChange={(e) => range(minKey, maxKey, e.target.value, value[maxKey] as string)}
        className="h-8 w-full min-w-0 flex-1 rounded-md border-0 bg-[#18181B] px-2 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none sm:w-[72px] sm:flex-none"
      />
      <span className="text-[#E4E4E7]" aria-hidden>-</span>
      <input
        type={type}
        inputMode={type === "text" ? "decimal" : undefined}
        aria-label={`${label} to`}
        value={value[maxKey] as string}
        onChange={(e) => range(minKey, maxKey, value[minKey] as string, e.target.value)}
        className="h-8 w-full min-w-0 flex-1 rounded-md border-0 bg-[#18181B] px-2 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none sm:w-[72px] sm:flex-none"
      />
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-[min(100%,360px)] border-divider shadow-xl">
        <div className="flex items-center justify-between border-b-[0.5px] border-divider px-5 py-4">
          <DialogTitle asChild>
            <span className="font-sans text-[12px] font-normal uppercase text-[#E4E4E7]">
              Filters
            </span>
          </DialogTitle>
          <button type="button" onClick={onClose} className="text-[#E4E4E7] hover:opacity-70" aria-label="Close">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
              <path d="M12 4L4 12M4 4L12 12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5 scrollbar-hidden">
          <FilterRow label="Status">{selectEl("status", "Status", statusOptions)}</FilterRow>
          <FilterRow label="Customer">{selectEl("customer", "Customer", customerOptions)}</FilterRow>
          <FilterRow label="Rep">{selectEl("rep", "Rep", repOptions)}</FilterRow>
          <FilterRow label="Value">{rangePair("valueMin", "valueMax", "Value")}</FilterRow>
          <FilterRow label="Created">{rangePair("createdMin", "createdMax", "Created", "date")}</FilterRow>
          <FilterRow label="Expires">{rangePair("expiresMin", "expiresMax", "Expires", "date")}</FilterRow>
          {rangeError ? (
            <p role="alert" className="font-sans text-[12px] text-[#FF6B6B]">{rangeError}</p>
          ) : null}
          <div className="flex items-center justify-between gap-3">
            <span className="font-sans text-[12px] uppercase text-[#E4E4E7]">
              Has PO?
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={value.hasPo}
              onClick={() => onChange({ ...value, hasPo: !value.hasPo })}
              className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${value.hasPo ? "bg-[#E4E4E7]" : "bg-[#27272A]"}`}
            >
              <span
                className={`absolute h-3.5 w-3.5 rounded-full shadow transition-transform ${
                  value.hasPo ? "translate-x-[18px] bg-[#18181B]" : "translate-x-1 bg-[#71717B]"
                }`}
              />
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2 border-t-[0.5px] border-divider px-5 py-4">
          <DashboardToolbarButton onClick={onClose} className="flex-1 justify-center">
            Close
          </DashboardToolbarButton>
          <DashboardToolbarButton onClick={onClearAll} className="flex-1 justify-center">
            Clear All
          </DashboardToolbarButton>
          <DashboardToolbarButton
            variant="primary"
            disabled={Boolean(rangeError)}
            onClick={() => { onApply(); onClose(); }}
            className="flex-1 justify-center"
          >
            Apply
          </DashboardToolbarButton>
        </div>
      </SheetContent>
    </Dialog>
  );
}

/* ─── page ──────────────────────────────────────────────────── */

export function QuotesPage() {
  const canManage = useCanManage();
  const router = useRouter();
  const { askConfirm, dialogs } = useCrmDialogs();
  const [query, setQuery] = useUrlSearch();
  const debouncedQuery = useDebouncedValue(query);
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  // Filters, sort and page live in the URL; "View all quotes" on a customer links here with ?customerId=.
  const [urlState, setUrlState] = useUrlParams(URL_DEFAULTS);
  const appliedFilters = React.useMemo(() => filtersFromUrl(urlState), [urlState]);
  const [draftFilters, setDraftFilters] = React.useState<QuoteFilters>(appliedFilters);
  const setAppliedFilters = (f: QuoteFilters) => setUrlState(filtersToUrl(f));
  const sortField = urlState.sort;
  const sortDirection: DashboardSortDirection = urlState.dir === "asc" ? "asc" : "desc";
  const setSortField = (sort: string) => setUrlState({ sort, page: "1" });
  const setSortDirection = (dir: DashboardSortDirection) => setUrlState({ dir, page: "1" });
  const page = Math.max(1, Number(urlState.page) || 1);
  const pageSize = Number(urlState.pageSize) || 25;
  const setPage = (p: number) => setUrlState({ page: String(p) });
  const setPageSize = (size: number) => setUrlState({ pageSize: String(size), page: "1" });
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  const [sendOpen, setSendOpen] = React.useState(false);
  const [sendQuoteId, setSendQuoteId] = React.useState<string | null>(null);
  const [sendMeta, setSendMeta] = React.useState<{
    recipient: string;
    versionLabel: string;
    warning: string | null;
    message: string;
  }>({ recipient: "", versionLabel: "Quote V1", warning: null, message: "" });
  const [historyOpen, setHistoryOpen] = React.useState(false);
  const [historyQuoteId, setHistoryQuoteId] = React.useState<string | null>(null);
  const [historyMeta, setHistoryMeta] = React.useState<{
    quoteNumber: string;
    customer: string;
    versions: QuoteVersionListItem[];
  }>({ quoteNumber: "", customer: "", versions: [] });
  const [compareOpen, setCompareOpen] = React.useState(false);
  const [compareMeta, setCompareMeta] = React.useState<{
    leftLabel: string;
    rightLabel: string;
    rows: CompareVersionRow[];
  }>({ leftLabel: "V2", rightLabel: "V3", rows: [] });
  const [woCreatedOpen, setWoCreatedOpen] = React.useState(false);
  const [woResult, setWoResult] = React.useState<CrmQuoteConvertResult | null>(
    null,
  );
  const [convertTarget, setConvertTarget] = React.useState<{
    id: string;
    quoteNumber: string;
    customerName: string;
    customerId?: string;
    amount: number;
  } | null>(null);
  const [convertOpen, setConvertOpen] = React.useState(false);
  const [cannotOpen, setCannotOpen] = React.useState(false);
  const [failedOpen, setFailedOpen] = React.useState(false);
  const [failedReason, setFailedReason] = React.useState("");
  const [eligibility, setEligibility] =
    React.useState<CrmQuoteConvertEligibility | null>(null);
  const [pendingOverrideReason, setPendingOverrideReason] = React.useState<
    string | null
  >(null);
  const [lastConvertPayload, setLastConvertPayload] =
    React.useState<ConvertQuotePayload | null>(null);
  const [sitesLoading, setSitesLoading] = React.useState(false);
  const [convertOptions, setConvertOptions] = React.useState<{
    jobTypes: { value: string; label: string }[];
    sites: { value: string; label: string }[];
    defaultServiceDate: string;
  }>({ jobTypes: [], sites: [], defaultServiceDate: "" });
  const [savedViewsOpen, setSavedViewsOpen] = React.useState(false);
  const [saveNewViewOpen, setSaveNewViewOpen] = React.useState(false);
  const {
    savedViews,
    activeViewId,
    setActiveViewId,
    createView,
    deleteView,
  } = useCrmSavedViews("QUOTES");

  const { lookups, customers, repFilters: repUsers } = useCrmLookups({ includeLocations: false });

  const reps = React.useMemo(
    () => [{ value: "unassigned", label: "Unassigned" }, ...repUsers],
    [repUsers],
  );
  const statusOptions = lookupOptions(lookups, "quoteStatuses");
  const chips = chipsFromFilters(appliedFilters, { statuses: statusOptions, customers, reps });
  const lookupJobTypes = lookupOptions(lookups, "jobTypes");

  const extraParams = React.useMemo(() => {
    const params: Record<string, string | undefined> = {};
    if (appliedFilters.status) params.status = appliedFilters.status;
    if (appliedFilters.customer) params.customerId = appliedFilters.customer;
    if (appliedFilters.rep) params.ownerId = appliedFilters.rep;
    if (appliedFilters.valueMin) params.valueMin = appliedFilters.valueMin;
    if (appliedFilters.valueMax) params.valueMax = appliedFilters.valueMax;
    if (appliedFilters.createdMin) params.createdMin = appliedFilters.createdMin;
    if (appliedFilters.createdMax) params.createdMax = appliedFilters.createdMax;
    if (appliedFilters.expiresMin) params.expiresMin = appliedFilters.expiresMin;
    if (appliedFilters.expiresMax) params.expiresMax = appliedFilters.expiresMax;
    if (appliedFilters.hasPo) params.hasPo = "true";
    if (appliedFilters.followUp) params.followUp = "yes";
    return Object.keys(params).length ? params : undefined;
  }, [appliedFilters]);

  const { rows: rawRows, total, kpiData, loading, initialLoading, error, reload } = useCrmList({
    list: (p) => crmApi.listQuotes(p),
    mapRow: mapQuoteRow,
    // The KPI strip and total follow the same search and filters as the table.
    kpi: () => crmApi.quotesKpi({ q: debouncedQuery || undefined, ...extraParams }),
    q: debouncedQuery,
    page,
    pageSize,
    sort: sortField,
    direction: sortDirection,
    extraParams,
  });

  const rows = rawRows;

  const kpiCells = React.useMemo(
    () => kpiCellsFromApi(QUOTES_KPI_SHELL, kpiData),
    [kpiData],
  );

  const openQuotesSummary = React.useMemo(() => {
    const count = kpiData.openCount == null ? NaN : Number(kpiData.openCount);
    const amount = Number(kpiData.openAmount ?? 0);
    return formatOpenQuotesSummary(
      Number.isFinite(amount) ? amount : 0,
      Number.isFinite(count) ? count : null,
    );
  }, [kpiData.openAmount, kpiData.openCount]);

  const bulkOpen = selectedIds.length > 0;
  // Delete shows only when every selected quote is a draft on this page; sent client quotes are kept.
  const selectedAreDrafts = selectedIds.every((id) => rows.find((r) => r.id === id)?.status.label === "Draft");
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, pageCount);

  function currentViewPayload() {
    return {
      filters: appliedFilters,
      sortField,
      sortDirection,
      query,
    };
  }

  function applySavedViewPayload(payload: unknown) {
    if (!payload || typeof payload !== "object") return;
    const p = payload as {
      filters?: QuoteFilters;
      sortField?: string;
      sortDirection?: DashboardSortDirection;
      query?: string;
    };
    const nextFilters = { ...DEFAULT_FILTERS, ...p.filters };
    setUrlState({
      ...(p.filters ? filtersToUrl(nextFilters) : {}),
      ...(typeof p.sortField === "string" ? { sort: p.sortField } : {}),
      ...(p.sortDirection === "asc" || p.sortDirection === "desc" ? { dir: p.sortDirection } : {}),
      page: "1",
    });
    if (p.filters) setDraftFilters(nextFilters);
    if (typeof p.query === "string") setQuery(p.query);
  }

  async function runExport(opts?: {
    format?: "csv" | "pdf" | "xlsx";
    selectedOnly?: boolean;
    /** Every quote, ignoring the search and filters. */
    all?: boolean;
  }) {
    try {
      if (opts?.selectedOnly && selectedIds.length === 0) {
        toastApiError(new Error("Select at least one quote to export"));
        return;
      }
      const format = opts?.format ?? "csv";
      const res = await crmApi.exportQuotes({
        q: opts?.all ? undefined : query || undefined,
        sort: sortField,
        direction: sortDirection,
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

  async function handleDuplicate(id: string) {
    try {
      const res = await crmApi.duplicateQuote(id);
      toastSuccess("Quote duplicated");
      router.push(`/crm/quotes/${res.data.id}`);
    } catch (err) {
      toastApiError(err);
    }
  }

  async function handleMarkWon(id: string) {
    try {
      await crmApi.markQuoteWon(id);
      toastSuccess("Quote marked as won");
      reload();
    } catch (err) {
      toastApiError(err);
    }
  }

  async function handleMarkLost(id: string) {
    try {
      await crmApi.markQuoteLost(id);
      toastSuccess("Quote marked as lost");
      reload();
    } catch (err) {
      toastApiError(err);
    }
  }

  async function handleArchive(id: string) {
    const ok = await askConfirm({
      title: "Delete draft quote",
      description: "Delete this draft quote? It is removed from the quotes list.",
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!ok) return;
    try {
      await crmApi.archiveQuote(id);
      toastSuccess("Quote archived");
      reload();
    } catch (err) {
      toastApiError(err);
    }
  }

  async function handleBulkArchive() {
    const ok = await askConfirm({
      title: "Delete draft quotes",
      description: `Delete ${selectedIds.length} draft quote(s)? They are removed from the quotes list.`,
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!ok) return;
    try {
      await crmApi.bulkArchiveQuotes(selectedIds);
      toastSuccess("Quotes archived");
      setSelectedIds([]);
      reload();
    } catch (err) {
      toastApiError(err);
    }
  }

  async function handleConvertToWorkOrder(id: string) {
    const row = rows.find((r) => r.id === id);
    setPendingOverrideReason(null);
    setFailedOpen(false);
    setSitesLoading(true);
    try {
      const detail = await crmApi.getQuote(id);
      const q = detail.data;
      const target = {
        id,
        quoteNumber: q.quoteNumber ?? row?.quoteNumber ?? "—",
        customerName: q.customer?.name ?? row?.customer ?? "—",
        customerId: q.customer?.id,
        amount: Number(q.amount) || 0,
      };
      setConvertTarget(target);
      const elig = await crmApi.quoteConvertEligibility(id);
      setEligibility(elig.data);
      setConvertOptions({
        jobTypes: mergeJobTypeOptions(
          elig.data.jobTypeOptions ?? [],
          lookupJobTypes,
        ),
        sites: (elig.data.siteOptions ?? []).map((s) => ({
          value: s.value,
          label: s.label,
        })),
        defaultServiceDate: elig.data.defaultServiceDate ?? "",
      });
      if (elig.data.alreadyConverted) {
        toastSuccess("Quote already converted");
        return;
      }
      if (!elig.data.canConvert) {
        setCannotOpen(true);
        return;
      }
      setConvertOpen(true);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        router.push(
          `/operations/work-orders/new?quoteId=${encodeURIComponent(id)}`,
        );
        return;
      }
      toastApiError(err);
    } finally {
      setSitesLoading(false);
    }
  }

  async function submitListConvert(payload: ConvertQuotePayload) {
    if (!convertTarget) return;
    setLastConvertPayload(payload);
    try {
      const res = await crmApi.convertQuoteToWorkOrder(convertTarget.id, {
        ...payload,
        ...(pendingOverrideReason
          ? { overrideReason: pendingOverrideReason }
          : {}),
      });
      setPendingOverrideReason(null);
      setConvertOpen(false);
      setCannotOpen(false);
      setFailedOpen(false);
      setWoResult(res.data);
      setWoCreatedOpen(true);
      reload();
    } catch (err) {
      setConvertOpen(false);
      if (err instanceof ApiError && err.code === "CONVERT_BLOCKED") {
        try {
          const elig = await crmApi.quoteConvertEligibility(convertTarget.id);
          setEligibility(elig.data);
          setConvertOptions({
            jobTypes: mergeJobTypeOptions(
              elig.data.jobTypeOptions ?? [],
              lookupJobTypes,
            ),
            sites: (elig.data.siteOptions ?? []).map((s) => ({
              value: s.value,
              label: s.label,
            })),
            defaultServiceDate: elig.data.defaultServiceDate ?? "",
          });
        } catch {
          /* keep */
        }
        setCannotOpen(true);
        return;
      }
      setFailedReason(
        err instanceof Error ? err.message : "Conversion failed",
      );
      setFailedOpen(true);
    }
  }

  async function openSendQuote(row: QuoteRow) {
    try {
      const res = await crmApi.getQuote(row.id);
      const q = res.data;
      const recipient =
        q.contact?.email?.trim() ||
        "";
      const rev = q.revision ?? (Number(row.version.replace(/\D/g, "")) || 1);
      const versions = await crmApi.listQuoteVersions(row.id).catch(() => null);
      const prev = versions?.data.versions.find((v) => v.revision === rev - 1);
      const firstName =
        q.contact?.fullName?.trim().split(/\s+/)[0] ?? "there";
      setSendQuoteId(row.id);
      setSendMeta({
        recipient: recipient.toUpperCase(),
        versionLabel: `Quote V${rev}`,
        warning: prev
          ? `Re-sending V${rev}. The customer previously received V${prev.revision} on ${formatYardDate(
              prev.sentAt ?? prev.createdAt,
            ).toUpperCase()}.`
          : q.sentAt
            ? `Re-sending V${rev}. This quote was previously sent.`
            : null,
        message: `Hi ${firstName} — attaching the revised quote (V${rev}). Let me know if you have questions.`,
      });
      setSendOpen(true);
    } catch (err) {
      toastApiError(err);
    }
  }

  async function openVersionHistory(row: QuoteRow) {
    try {
      const res = await crmApi.listQuoteVersions(row.id);
      setHistoryQuoteId(row.id);
      setHistoryMeta({
        quoteNumber: res.data.quoteNumber,
        customer: res.data.customer,
        versions: res.data.versions,
      });
      setHistoryOpen(true);
    } catch (err) {
      toastApiError(err);
    }
  }

  async function openCompare(quoteId: string) {
    try {
      const res = await crmApi.compareQuoteVersions(quoteId);
      const leftDate = formatYardDate(res.data.left.date).toUpperCase();
      const rightDate = formatYardDate(res.data.right.date).toUpperCase();
      setCompareMeta({
        leftLabel: `${res.data.left.label} · ${leftDate}`,
        rightLabel: `${res.data.right.label} · ${rightDate}${
          res.data.right.isCurrent ? " · Current" : ""
        }`,
        rows: res.data.rows,
      });
      setCompareOpen(true);
    } catch (err) {
      toastApiError(err);
    }
  }

  async function handleSendConfirm(payload: ResendQuotePayload) {
    if (!sendQuoteId) return;
    try {
      await crmApi.sendQuote(sendQuoteId, {
        to: payload.recipient,
        subject: payload.versionLabel,
        message: payload.message,
        attachPdf: payload.attachPdf,
      });
      toastSuccess("Quote sent");
      setSendQuoteId(null);
      reload();
    } catch (err) {
      toastApiError(err);
      throw err;
    }
  }

  async function handleDownloadPdf(id: string) {
    try {
      const res = await crmApi.exportQuotes({
        format: "pdf",
        ids: id,
      });
      if (!res.data.pdf) throw new Error("No PDF");
      downloadPdf(res.data.pdf, res.data.filename);
      toastSuccess("PDF downloaded");
    } catch (err) {
      toastApiError(err);
    }
  }

  const columns: DashboardDataTableColumn<QuoteRow>[] = React.useMemo(
    () => [
      {
        id: "quoteNumber",
        header: "Quote #",
        // The full number: its last digits tell quotes apart (the date is in Created).
        className: "min-w-[150px]",
        cell: (row) => (
          <DashboardTablePrimaryCell
            title={row.quoteNumber}
            className="max-w-none"
            underline
          />
        ),
      },
      {
        id: "version",
        header: "Version",
        className: "min-w-[70px] hidden sm:table-cell",
        cell: (row) => row.version,
      },
      {
        id: "customer",
        header: "Customer",
        className: "min-w-[110px] max-w-[150px]",
        cell: (row) => (
          <span className="block truncate">{row.customer}</span>
        ),
      },
      {
        id: "contact",
        header: "Contact",
        className: "min-w-[90px] max-w-[130px] hidden md:table-cell",
        cell: (row) => (
          <span className="block truncate">{row.contact}</span>
        ),
      },
      {
        id: "amount",
        header: "Amount",
        className: "min-w-[90px]",
        cell: (row) => row.amount,
      },
      {
        id: "created",
        header: "Created",
        className: "min-w-[100px] hidden md:table-cell",
        cell: (row) => (
          <div>
            <div>{row.created}</div>
            {row.createdDetail ? (
              <div className="mt-0.5 text-[12px] uppercase text-[#71717B]">
                {row.createdDetail}
              </div>
            ) : null}
          </div>
        ),
      },
      {
        id: "expires",
        header: "Expires",
        className: "min-w-[90px] max-w-[120px] hidden lg:table-cell",
        cell: (row) => (
          <div className={row.expiresExpired ? "text-[#FF6B6B]" : undefined}>
            <div>{row.expires}</div>
            {row.expiresDetail ? (
              <div
                className={`mt-0.5 text-[12px] uppercase ${
                  row.expiresExpired ? "text-[#FF6B6B]" : "text-[#71717B]"
                }`}
              >
                {row.expiresDetail}
              </div>
            ) : null}
          </div>
        ),
      },
      {
        id: "owner",
        header: "Owner",
        className: "min-w-[90px] max-w-[120px] hidden lg:table-cell",
        cell: (row) => (
          <span>{row.owner}</span>
        ),
      },
      {
        id: "status",
        header: "Status",
        className: "min-w-[100px]",
        cell: (row) => (
          <DashboardBadge variant={row.status.variant} pill className="max-w-full">
            {row.status.label}
          </DashboardBadge>
        ),
      },
      {
        id: "approval",
        header: "Approval",
        className: "min-w-[90px] hidden xl:table-cell",
        cell: (row) => (
          <span
            className={
              row.approval === "—"
                ? "text-[#71717B]"
                : "uppercase text-[#E4E4E7]"
            }
          >
            {row.approval}
          </span>
        ),
      },
      {
        id: "approvedOn",
        header: "Approved On",
        className: "min-w-[100px] hidden xl:table-cell",
        cell: (row) => (
          <span className={row.approvedOn === "—" ? "text-[#71717B]" : undefined}>
            {row.approvedOn}
          </span>
        ),
      },
      {
        id: "actions",
        header: "",
        className: "w-12",
        cell: (row) => (
          <DashboardRowActionMenu
            items={[
              { id: "open",    label: "Open Quote",              onSelect: () => router.push(`/crm/quotes/${row.id}`) },
              { id: "edit",    label: "Edit",                    onSelect: () => router.push(`/crm/quotes/${row.id}/edit`) },
              { id: "dup",     label: "Duplicate Quote",         onSelect: () => void handleDuplicate(row.id) },
              {
                id: "send",
                label: "Send to Customer",
                onSelect: () => void openSendQuote(row),
              },
              {
                id: "versions",
                label: "Version History",
                onSelect: () => void openVersionHistory(row),
              },
              { id: "pdf",     label: "Download PDF",            onSelect: () => void handleDownloadPdf(row.id) },
              {
                id: "convert",
                label: "Convert to Work Order",
                onSelect: () => void handleConvertToWorkOrder(row.id),
              },
              { id: "won",     label: "Mark as Won",             onSelect: () => void handleMarkWon(row.id) },
              { id: "lost",    label: "Mark as Lost",            onSelect: () => void handleMarkLost(row.id) },
              // Only drafts can be deleted; the API refuses the rest.
              ...(row.status.label === "Draft"
                ? [{ id: "delete", label: "Delete Draft", destructive: true, onSelect: () => void handleArchive(row.id) }]
                : []),
            ].filter((item) => canManage || !["convert", "won", "lost", "delete"].includes(item.id))}
          />
        ),
      },
    ],
    [router, canManage],
  );

  return (
    <CrmListLoadGate
      loading={loading}
      hasData={!initialLoading}
      error={error}
      onRetry={reload}
      kpiCount={5}
    >
    <div className="space-y-5 overflow-x-hidden bg-shell p-5">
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
            <>
              {canManage && selectedAreDrafts ? (
                <DashboardToolbarButton
                  className="!border-[#4B212B] !bg-[#3D1F1F] !text-[#FFBBCA]"
                  onClick={() => void handleBulkArchive()}
                >
                  Delete
                </DashboardToolbarButton>
              ) : null}
              <DashboardExportMenu
                triggerLabel="Export selected"
                items={[
                  { id: "selected-csv", label: "Export selected view • CSV", onSelect: () => void runExport({ selectedOnly: true }) },
                  { id: "all-csv",      label: "Export all • CSV", onSelect: () => void runExport({ all: true }) },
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
              placeholder="Search Quote #, Customer, Notes..."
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
              onClick={() => { setDraftFilters(appliedFilters); setFiltersOpen(true); }}
            >
              Filter
            </DashboardToolbarButton>
          }
          actions={
            <>
              <DashboardSortMenu
                options={QUOTES_SORT_OPTIONS}
                field={sortField}
                direction={sortDirection}
                directionFormat={["amount", "createdAt", "expiresAt"].includes(sortField) ? "long" : "alpha"}
                onFieldChange={setSortField}
                onDirectionChange={setSortDirection}
              />
              <DashboardExportMenu
                items={[
                  { id: "view-csv", label: "Export current view • CSV", onSelect: () => void runExport() },
                  { id: "all-csv",  label: "Export all • CSV", onSelect: () => void runExport({ all: true }) },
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
              <DashboardToolbarButton onClick={() => setSavedViewsOpen(true)}>
                Saved Views
              </DashboardToolbarButton>
            </>
          }
          chips={
            chips.length > 0 ? (
              <DashboardFilterChips
                chips={chips.map((c) =>
                  // Customer names load after the chip is made (URL / saved view), so label it here.
                  c.id === "customer"
                    ? { ...c, label: optionLabel(customers, appliedFilters.customer, "Customer") }
                    : c,
                )}
                onRemove={(id) => {
                  const next = { ...appliedFilters, ...CHIP_RESET[id] };
                  setAppliedFilters(next);
                  setDraftFilters(next);
                }}
                onClearAll={() => {
                  setAppliedFilters(DEFAULT_FILTERS);
                  setDraftFilters(DEFAULT_FILTERS);
                }}
              />
            ) : null
          }
        />
      )}

      <p className="font-sans text-[12px] font-normal uppercase text-[#71717B] md:text-[13px]">
        {openQuotesSummary}
      </p>

      <DashboardDataTable
        columns={columns}
        rows={rows}
        getRowId={(row) => row.id}
        emptyMessage={
          <CrmListEmptyState
            query={query}
            filtersActive={chips.length > 0}
            emptyDescription="Create your first quote to get started."
            createLabel="+ New Quote"
            createHref="/crm/quotes/new"
            onClearFilters={() => {
              setAppliedFilters(DEFAULT_FILTERS);
              setDraftFilters(DEFAULT_FILTERS);
            }}
            onClearSearch={() => setQuery("")}
          />
        }
        selectable
        getRowLabel={(row) => `quote ${row.quoteNumber}`}
        selectedIds={selectedIds}
        onSelectedIdsChange={setSelectedIds}
        onRowClick={(row) => router.push(`/crm/quotes/${row.id}`)} rowHref={(row) => `/crm/quotes/${row.id}`}
      />

      <DashboardPagination
        page={safePage}
        pageSize={pageSize}
        total={total}
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
      />

      <QuotesFiltersDrawer
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        value={draftFilters}
        onChange={setDraftFilters}
        onApply={() => setAppliedFilters(draftFilters)}
        onClearAll={() => {
          setDraftFilters(DEFAULT_FILTERS);
          setAppliedFilters(DEFAULT_FILTERS);
        }}
        statusOptions={statusOptions}
        customerOptions={customers}
        repOptions={reps}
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
      <ResendQuoteModal
        open={sendOpen}
        onClose={() => {
          setSendOpen(false);
          setSendQuoteId(null);
        }}
        defaultRecipient={sendMeta.recipient}
        versionLabel={sendMeta.versionLabel}
        warning={sendMeta.warning}
        defaultMessage={sendMeta.message}
        onPreview={() => {
          if (sendQuoteId) router.push(`/crm/quotes/${sendQuoteId}/preview`);
        }}
        onSend={(payload) => handleSendConfirm(payload)}
      />
      <QuoteVersionHistoryModal
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        quoteNumber={historyMeta.quoteNumber}
        customer={historyMeta.customer}
        versions={historyMeta.versions}
        onCompare={() => {
          if (historyQuoteId) {
            setHistoryOpen(false);
            void openCompare(historyQuoteId);
          }
        }}
        onOpenCurrent={() => {
          if (historyQuoteId) {
            setHistoryOpen(false);
            router.push(`/crm/quotes/${historyQuoteId}`);
          }
        }}
      />
      <QuoteCompareVersionsModal
        open={compareOpen}
        onClose={() => setCompareOpen(false)}
        leftLabel={compareMeta.leftLabel}
        rightLabel={compareMeta.rightLabel}
        rows={compareMeta.rows}
        onKeepLeft={() => setCompareOpen(false)}
        onSendRight={() => {
          setCompareOpen(false);
          if (historyQuoteId) {
            const row = rows.find((r) => r.id === historyQuoteId);
            if (row) void openSendQuote(row);
          }
        }}
      />
      <ConvertQuoteToWorkOrderModal
        open={convertOpen && Boolean(convertTarget)}
        onClose={() => {
          setConvertOpen(false);
          setPendingOverrideReason(null);
        }}
        onConvert={submitListConvert}
        quoteNumber={convertTarget?.quoteNumber ?? "—"}
        customerName={convertTarget?.customerName ?? "—"}
        amount={convertTarget?.amount ?? 0}
        jobTypeOptions={convertOptions.jobTypes}
        siteOptions={convertOptions.sites}
        sitesLoading={sitesLoading}
        defaultJobType=""
        defaultSiteId=""
        defaultServiceDate={convertOptions.defaultServiceDate}
      />
      <CannotConvertQuoteModal
        open={cannotOpen}
        onClose={() => setCannotOpen(false)}
        eligibility={eligibility}
        onViewCustomer={() => {
          const cid =
            convertTarget?.customerId ?? eligibility?.customer?.id;
          if (cid) router.push(`/crm/accounts/${cid}`);
        }}
        onOverride={async (reason) => {
          setPendingOverrideReason(reason);
          setCannotOpen(false);
          setConvertOpen(true);
        }}
      />
      <ConversionFailedModal
        open={failedOpen}
        onClose={() => setFailedOpen(false)}
        quoteNumber={convertTarget?.quoteNumber ?? "—"}
        customerName={convertTarget?.customerName ?? "—"}
        reason={failedReason}
        onRetry={() => {
          setFailedOpen(false);
          if (lastConvertPayload && convertTarget) {
            void submitListConvert(lastConvertPayload);
          } else if (convertTarget) {
            void handleConvertToWorkOrder(convertTarget.id);
          }
        }}
      />
      <WorkOrderCreatedModal
        open={woCreatedOpen && Boolean(woResult)}
        onClose={() => {
          setWoCreatedOpen(false);
          setWoResult(null);
        }}
        result={woResult}
        quoteId={convertTarget?.id ?? woResult?.quoteId ?? undefined}
      />
      {dialogs}
    </div>
    </CrmListLoadGate>
  );
}
