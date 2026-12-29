"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DashboardBulkSelectBar,
  DashboardExportMenu,
  DashboardFilterChips,
  DashboardPagination,
  DashboardRowActionMenu,
  DashboardSaveNewViewModal,
  DashboardSaveViewsModal,
  DashboardSearchInput,
  DashboardToolbarButton,
  DashboardToolbarIcons,
  Dialog,
  DialogTitle,
  SheetContent,
  cn,
  nameCase,
  personCase,
  DashboardDateRange,
} from "@dark-horse-safety/ui";
import { ApiError } from "@dark-horse-safety/api-client";
import { crmApi, downloadCsv, downloadPdf, downloadXlsx, type CrmAfterQuote, type CrmQuote, type CrmQuoteFilters } from "@/lib/crm-api";
import { useCrmLookups, lookupOptions } from "@/lib/use-crm-lookups";
import { useCrmSavedViews } from "@/lib/use-crm-saved-views";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { CrmListEmptyState } from "@/features/crm/crm-states";
import { useCrmDialogs } from "@/features/crm/use-crm-dialogs";
import { PeriodPicker } from "@/features/dashboard/period-picker";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { FilterChoice, FilterFigures, RecordSelect, useRecordData } from "@/features/records/record-list";
import { RecordLink, money } from "@/features/records/record-parts";
import { RecordTable, type RecordColumn } from "@/features/records/record-table";
import { count, plainSubject, quoteStatus } from "./quote-parts";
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
import { useDebouncedValue, useRememberListUrl, useUrlParams, useUrlReady, useUrlSearch } from "@/lib/use-url-search";
import { formatYardDate, yardTodayYmd, yardYmd } from "@/lib/yard-time";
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

async function fileToBase64(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  let binary = "";
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

/* ─── filters ───────────────────────────────────────────────── */

const chipMoney = (v: string) =>
  Number(v).toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
// Date inputs give "YYYY-MM-DD" yard days.
const chipDate = (ymd: string) => (ymd ? formatYardDate(`${ymd}T00:00:00.000Z`) : "any");

/** The filters the figures on top set; pressing one replaces the others. */
const NO_FIGURE = { status: "", after: "", followUp: "" };
/** What "More filters" sets. Client quotes hold no expiry and no PO number, so these find quotes made here. */
const NO_MORE = { valueMin: "", valueMax: "", expiresMin: "", expiresMax: "", hasPo: "" };
const NO_FILTERS = { ...NO_FIGURE, ...NO_MORE, customerId: "", rep: "", period: "", createdMin: "", createdMax: "" };
/** Filters, sort and page as they sit in the URL (?after=NONE&sort=amount&page=2). */
const URL_DEFAULTS = { ...NO_FILTERS, sort: "createdAt", dir: "desc", page: "1", pageSize: "25" };
type Filters = typeof NO_FILTERS;
type MoreFilters = typeof NO_MORE;
const FILTER_KEYS = Object.keys(NO_FILTERS) as (keyof Filters)[];
const MORE_KEYS = Object.keys(NO_MORE) as (keyof MoreFilters)[];

const SORTS = [
  { value: "createdAt.desc", label: "Newest first" },
  { value: "createdAt.asc", label: "Oldest first" },
  { value: "amount.desc", label: "Highest amount first" },
  { value: "amount.asc", label: "Lowest amount first" },
  { value: "customer.asc", label: "Customer, A to Z" },
  { value: "owner.asc", label: "Rep, A to Z" },
];

/** A saved view from before the filters moved: its customer had another name, and its PO switch was a yes or no. */
function filtersFromView(saved: Record<string, unknown>): Filters {
  const known: Record<string, unknown> = { ...saved, customerId: saved.customerId ?? saved.customer };
  return Object.fromEntries(FILTER_KEYS.map((key) => [key, known[key] === true ? "true" : typeof known[key] === "string" ? known[key] : ""])) as Filters;
}

function FilterRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="shrink-0 font-sans text-[13px] text-[#E4E4E7]">
        {label}
      </span>
      <div className="flex min-w-0 max-w-[232px] flex-1 justify-end">{children}</div>
    </div>
  );
}

function moreChips(f: Filters) {
  return [
    f.valueMin || f.valueMax ? { id: "value", label: `Amount: ${f.valueMin ? chipMoney(f.valueMin) : "$0"} – ${f.valueMax ? chipMoney(f.valueMax) : "any"}`, reset: { valueMin: "", valueMax: "" } } : null,
    f.expiresMin || f.expiresMax ? { id: "expires", label: `Valid until: ${chipDate(f.expiresMin)} – ${chipDate(f.expiresMax)}`, reset: { expiresMin: "", expiresMax: "" } } : null,
    f.hasPo ? { id: "hasPo", label: "Has a PO", reset: { hasPo: "" } } : null,
  ].flatMap((chip) => chip ?? []);
}

/* ─── filters drawer ────────────────────────────────────────── */

function QuotesFiltersDrawer({
  open, onClose, value, onChange, onApply, onClearAll,
}: {
  open: boolean;
  onClose: () => void;
  value: MoreFilters;
  onChange: (v: MoreFilters) => void;
  onApply: () => void;
  onClearAll: () => void;
}) {
  const range = (minKey: keyof MoreFilters, maxKey: keyof MoreFilters, minVal: string, maxVal: string) =>
    onChange({ ...value, [minKey]: minVal, [maxKey]: maxVal });

  const rangeError =
    value.valueMin && value.valueMax && Number(value.valueMin) > Number(value.valueMax)
      ? "Amount: the minimum is above the maximum."
      : value.expiresMin && value.expiresMax && value.expiresMin > value.expiresMax
        ? "Valid until: the start date is after the end date."
        : null;

  // A render function, not a component: a component declared here remounts on every key and the input loses focus.
  const dateRange = (minKey: keyof MoreFilters, maxKey: keyof MoreFilters, label: string) => (
    <DashboardDateRange
      label={label}
      from={value[minKey]}
      to={value[maxKey]}
      onChange={({ from, to }) => range(minKey, maxKey, from, to)}
      className="h-8 w-full rounded-md border-0 text-[13px]"
    />
  );

  const rangePair = (minKey: keyof MoreFilters, maxKey: keyof MoreFilters, label: string) => (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
      <input
        inputMode="decimal"
        aria-label={`${label} from`}
        value={value[minKey]}
        onChange={(e) => range(minKey, maxKey, e.target.value, value[maxKey])}
        className="h-8 w-full min-w-0 flex-1 rounded-md border-0 bg-[#18181B] px-2 font-sans text-[13px] text-[#E4E4E7] outline-none sm:w-[72px] sm:flex-none"
      />
      <span className="text-[#E4E4E7]" aria-hidden>-</span>
      <input
        inputMode="decimal"
        aria-label={`${label} to`}
        value={value[maxKey]}
        onChange={(e) => range(minKey, maxKey, value[minKey], e.target.value)}
        className="h-8 w-full min-w-0 flex-1 rounded-md border-0 bg-[#18181B] px-2 font-sans text-[13px] text-[#E4E4E7] outline-none sm:w-[72px] sm:flex-none"
      />
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-[min(100%,360px)] border-divider shadow-xl">
        <div className="flex items-center justify-between border-b-[0.5px] border-divider px-5 py-4">
          <DialogTitle asChild>
            <span className="font-sans text-[14px] font-normal text-[#E4E4E7]">
              More filters
            </span>
          </DialogTitle>
          <button type="button" onClick={onClose} className="text-[#E4E4E7] hover:opacity-70" aria-label="Close">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
              <path d="M12 4L4 12M4 4L12 12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5 scrollbar-hidden">
          <FilterRow label="Amount">{rangePair("valueMin", "valueMax", "Amount")}</FilterRow>
          <FilterRow label="Valid until">{dateRange("expiresMin", "expiresMax", "Valid until")}</FilterRow>
          {rangeError ? (
            <p role="alert" className="font-sans text-[12px] text-[#FF6B6B]">{rangeError}</p>
          ) : null}
          <div className="flex items-center justify-between gap-3">
            <span className="font-sans text-[13px] text-[#E4E4E7]">
              Has a PO
            </span>
            <button
              type="button"
              role="switch"
              aria-label="Has a PO"
              aria-checked={Boolean(value.hasPo)}
              onClick={() => onChange({ ...value, hasPo: value.hasPo ? "" : "true" })}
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
            Clear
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

/** What came after a quote, for its row. Dates only: the client's files hold no answer to any quote. */
function AfterCell({ quote }: { quote: CrmQuote }) {
  const possible = quote.possibleJobs ?? 0;
  const [job, ...more] = quote.workOrders ?? [];
  if (job) {
    return (
      <>
        Became <RecordLink href={`/operations/work-orders/${job.id}`}>{job.code ?? "a job"}</RecordLink>
        {more.length ? <span className={cn("block", quiet)}>and {count(more.length, "more job")}</span> : null}
      </>
    );
  }
  if (possible) {
    return (
      <>
        <RecordLink href={`/crm/quotes/${quote.id}?tab=jobs`} className={plainLink}>{count(possible, "possible job")}</RecordLink>
        {quote.after === "SAME_ITEMS" ? <span className={cn("block", quiet)}>Same items billed</span> : null}
      </>
    );
  }
  if (quote.after === "LATER" && quote.nextJobDay) return <span className={quiet}>Next job {formatYardDate(quote.nextJobDay)}</span>;
  return <span className={quiet}>{quote.after ? "No job since" : "Not sent yet"}</span>;
}

const quiet = "text-[#A1A1AA]";
const plainLink = "no-underline hover:underline focus-visible:underline";
const repName = (quote: CrmQuote) => (quote.owner ? [quote.owner.firstName, quote.owner.lastName].filter(Boolean).join(" ") || quote.owner.email : quote.ownerName) || null;
/** A client quote has no answer on file: "Sent" alone could read as if one is still expected. */
const statusWords = ({ status, after }: CrmQuote) => (status === "SENT" && after !== "JOB" ? "Sent, no answer on file" : quoteStatus(status).label);
const APPROVALS: Record<string, string> = { APPROVED: "Approved by the customer", REJECTED: "Turned down by the customer" };

const COLUMNS: RecordColumn<CrmQuote>[] = [
  {
    id: "customer",
    header: "Customer and contact",
    cell: ({ customer, contact, sourceContact }) => {
      const person = contact?.fullName ?? sourceContact?.name;
      return (
        <>
          {customer ? <RecordLink href={`/crm/accounts/${customer.id}`} className={plainLink}>{nameCase(customer.name)}</RecordLink> : <span className={quiet}>No customer</span>}
          {person ? <span className={cn("block", quiet)}>{personCase(person)}</span> : null}
        </>
      );
    },
  },
  {
    id: "subject",
    header: "Quote for",
    cell: ({ subject }) => (subject ? <span className="line-clamp-2" title={plainSubject(subject)}>{plainSubject(subject)}</span> : <span className={quiet}>No items listed</span>),
  },
  {
    id: "date",
    header: "Date",
    className: "w-[120px]",
    cell: ({ createdAt, expiresAt }) => (
      <>
        {formatYardDate(createdAt)}
        {expiresAt ? (
          <span className={cn("block", yardYmd(expiresAt) < yardTodayYmd() ? "text-[#FFB900]" : quiet)}>
            {yardYmd(expiresAt) < yardTodayYmd() ? "Ended" : "Valid until"} {formatYardDate(expiresAt)}
          </span>
        ) : null}
      </>
    ),
  },
  { id: "rep", header: "Rep", className: "w-[140px]", cell: (quote) => (repName(quote) ? personCase(repName(quote)!) : <span className={quiet}>No rep</span>) },
  { id: "after", header: "After the quote", className: "w-[150px]", cell: (quote) => <AfterCell quote={quote} /> },
  { id: "amount", header: "Amount", align: "right", className: "w-[125px]", cell: ({ amount }) => money(Number(amount) || 0) },
];

export function QuotesPage() {
  useRememberListUrl();
  // The first render may still read the previous page's URL: wait for this page's filters.
  return useUrlReady() ? <QuoteList /> : <OpsDetailStateGate loading>{null}</OpsDetailStateGate>;
}

function QuoteList() {
  const canManage = useCanManage();
  const router = useRouter();
  const { askConfirm, dialogs } = useCrmDialogs();
  const [query, setQuery] = useUrlSearch();
  const q = useDebouncedValue(query.trim());
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  // Filters, sort and page live in the URL; the customer page and the CRM dashboard link here with them.
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  const [draftFilters, setDraftFilters] = React.useState<MoreFilters>(NO_MORE);
  const sortDirection = url.dir === "asc" ? ("asc" as const) : ("desc" as const);
  const page = Math.max(1, Number(url.page) || 1);
  const pageSize = Number(url.pageSize) || 25;
  /** Another filter starts at the first page. */
  const filter = (patch: Partial<Filters>) => setUrl({ ...patch, page: "1" });
  const clear = () => {
    setQuery("");
    filter(NO_FILTERS);
  };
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

  const { lookups } = useCrmLookups({ includeLocations: false });
  const lookupJobTypes = lookupOptions(lookups, "jobTypes");
  const chips = moreChips(url);

  const { rep, ...rest } = Object.fromEntries(FILTER_KEYS.flatMap((key) => (url[key] ? [[key, url[key]]] : []))) as Partial<Filters>;
  const extraParams = { ...rest, ...(rep ? { ownerId: rep } : {}) };
  const asked = { ...extraParams, ...(q ? { q } : {}) };
  const paging = { page, pageSize, sort: url.sort, direction: sortDirection };
  const list = useRecordData(JSON.stringify([asked, paging]), () => crmApi.listQuotes({ ...asked, ...paging }));
  const figures = useRecordData(JSON.stringify(asked), () => crmApi.quoteFilters(asked));
  const reload = () => {
    list.reload();
    figures.reload();
  };
  const rows = list.data?.items ?? [];
  const total = list.data?.total ?? 0;

  const bulkOpen = selectedIds.length > 0;
  // Delete shows only when every selected quote is a draft on this page; sent client quotes are kept.
  const selectedAreDrafts = selectedIds.every((id) => rows.find((r) => r.id === id)?.status === "DRAFT");

  function currentViewPayload() {
    return {
      filters: Object.fromEntries(FILTER_KEYS.map((key) => [key, url[key]])),
      sortField: url.sort,
      sortDirection,
      query,
    };
  }

  function applySavedViewPayload(payload: unknown) {
    if (!payload || typeof payload !== "object") return;
    const p = payload as {
      filters?: Record<string, unknown>;
      sortField?: string;
      sortDirection?: string;
      query?: string;
    };
    setUrl({
      ...(p.filters ? filtersFromView(p.filters) : {}),
      ...(typeof p.sortField === "string" ? { sort: p.sortField } : {}),
      ...(p.sortDirection === "asc" || p.sortDirection === "desc" ? { dir: p.sortDirection } : {}),
      page: "1",
    });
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
        q: opts?.all ? undefined : q || undefined,
        sort: url.sort,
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
        customerName: q.customer?.name ?? row?.customer?.name ?? "—",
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

  async function openSendQuote(row: { id: string }) {
    try {
      const res = await crmApi.getQuote(row.id);
      const q = res.data;
      const recipient =
        q.contact?.email?.trim() ||
        q.sourceContact?.email ||
        "";
      const rev = q.revision ?? 1;
      const versions = await crmApi.listQuoteVersions(row.id).catch(() => null);
      const prev = versions?.data.versions.find((v) => v.revision === rev - 1);
      const firstName =
        (q.contact?.fullName ?? q.sourceContact?.name)?.trim().split(/\s+/)[0] ?? "there";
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
        message: `Hi ${firstName},\n\nHere is ${rev > 1 ? `the revised quote ${q.quoteNumber} (version ${rev})` : `quote ${q.quoteNumber}`}. Let me know if you have any questions.`,
      });
      setSendOpen(true);
    } catch (err) {
      toastApiError(err);
    }
  }

  async function openVersionHistory(row: { id: string }) {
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

  const rowMenu = (quote: CrmQuote) =>
    [
      { id: "open", label: "Open quote", onSelect: () => router.push(`/crm/quotes/${quote.id}`) },
      { id: "edit", label: "Edit", onSelect: () => router.push(`/crm/quotes/${quote.id}/edit`) },
      { id: "dup", label: "Duplicate as a new draft", onSelect: () => void handleDuplicate(quote.id) },
      { id: "send", label: quote.sentAt ? "Send again" : "Send to customer", onSelect: () => void openSendQuote(quote) },
      { id: "versions", label: "Version history", onSelect: () => void openVersionHistory(quote) },
      { id: "pdf", label: "Download PDF", onSelect: () => void handleDownloadPdf(quote.id) },
      { id: "convert", label: "Turn into a work order", onSelect: () => void handleConvertToWorkOrder(quote.id) },
      { id: "won", label: "Mark as won", onSelect: () => void handleMarkWon(quote.id) },
      { id: "lost", label: "Mark as lost", onSelect: () => void handleMarkLost(quote.id) },
      // Only drafts can be deleted; the API refuses the rest.
      ...(quote.status === "DRAFT" ? [{ id: "delete", label: "Delete draft", destructive: true, onSelect: () => void handleArchive(quote.id) }] : []),
    ].filter((item) => canManage || !["convert", "won", "lost", "delete"].includes(item.id));

  const columns: RecordColumn<CrmQuote>[] = [
    {
      id: "quote",
      header: "Quote",
      className: "w-[200px]",
      cell: (quote) => (
        <div className="flex items-start gap-3">
          <input
            type="checkbox"
            aria-label={`Select quote ${quote.quoteNumber}`}
            checked={selectedIds.includes(quote.id)}
            onChange={(event) => setSelectedIds((ids) => (event.target.checked ? [...ids, quote.id] : ids.filter((id) => id !== quote.id)))}
            className="mt-0.5 size-4 shrink-0 cursor-pointer accent-[#E4E4E7]"
          />
          <div className="min-w-0">
            <RecordLink href={`/crm/quotes/${quote.id}`} className="font-[510]">{quote.quoteNumber}</RecordLink>
            {(quote.revision ?? 1) > 1 ? <span className={quiet}> version {quote.revision}</span> : null}
            <span className={cn("block", quiet)}>{statusWords(quote)}</span>
            {quote.approvalStatus && APPROVALS[quote.approvalStatus] ? <span className={cn("block", quiet)}>{APPROVALS[quote.approvalStatus]}</span> : null}
          </div>
        </div>
      ),
    },
    ...COLUMNS,
  ];

  if (!list.data || !figures.data) {
    const error = list.error ?? figures.error;
    return (
      <OpsDetailStateGate loading={!error} error={error ?? undefined} onRetry={reload}>
        {null}
      </OpsDetailStateGate>
    );
  }
  const { choices, period, shownAmount } = figures.data;

  return (
    <div data-readable className="space-y-4 bg-shell p-3 sm:p-5">
      <Figures data={figures.data} url={url} onPick={(patch) => filter({ ...NO_FIGURE, ...patch })} />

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
        <div className="flex flex-wrap items-center gap-2">
          <DashboardSearchInput
            containerClassName="w-full flex-none sm:w-[280px]"
            aria-label="Search quote, customer, rep or notes"
            placeholder="Search quote, customer, rep or notes"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              if (page !== 1) setUrl({ page: "1" });
            }}
          />
          <PeriodPicker
            what="quotes"
            period={period}
            onPick={(pick) => filter({ period: pick.period, createdMin: pick.from, createdMax: pick.to })}
            onAll={() => filter({ period: "", createdMin: "", createdMax: "" })}
          />
          <FilterChoice label="Customer" all="All customers" value={url.customerId} choices={choices.customerId} words={nameCase} onChange={(customerId) => filter({ customerId })} />
          <FilterChoice label="Rep" all="All reps" value={url.rep} choices={choices.ownerId} words={(name) => (name === "unassigned" ? "No rep" : personCase(name))} onChange={(next) => filter({ rep: next })} />
          <DashboardToolbarButton
            leftIcon={<DashboardToolbarIcons.Filter className="shrink-0" />}
            onClick={() => {
              setDraftFilters(Object.fromEntries(MORE_KEYS.map((key) => [key, url[key]])) as MoreFilters);
              setFiltersOpen(true);
            }}
          >
            More filters
          </DashboardToolbarButton>
          <RecordSelect
            label="Sort"
            value={SORTS.some(({ value }) => value === `${url.sort}.${url.dir}`) ? `${url.sort}.${url.dir}` : "createdAt.desc"}
            onChange={(next) => {
              const [sort, dir] = next.split(".");
              setUrl({ sort, dir, page: "1" });
            }}
            options={SORTS}
          />
          <DashboardExportMenu
            items={[
              { id: "view-csv", label: "Export this list (CSV)", onSelect: () => void runExport() },
              { id: "xlsx", label: "Export this list (Excel)", onSelect: () => void runExport({ format: "xlsx" }) },
              { id: "pdf", label: "Export this list (PDF)", onSelect: () => void runExport({ format: "pdf" }) },
              { id: "all-csv", label: "Export every quote (CSV)", onSelect: () => void runExport({ all: true }) },
            ]}
          />
          <DashboardToolbarButton onClick={() => setSavedViewsOpen(true)}>Saved views</DashboardToolbarButton>
        </div>
      )}

      {chips.length ? <DashboardFilterChips chips={chips} onRemove={(id) => filter(chips.find((chip) => chip.id === id)?.reset ?? {})} onClearAll={() => filter(NO_MORE)} /> : null}

      {Object.keys(asked).length ? (
        <div className="flex flex-wrap items-center gap-3 font-sans text-[13px] leading-5 text-[#A1A1AA]">
          <span>
            {count(total, "quote")}, {money(shownAmount)} in all
          </span>
          <DashboardToolbarButton onClick={clear}>Clear all filters</DashboardToolbarButton>
        </div>
      ) : null}

      {rows.length ? (
        <>
          {/* Old rows stay readable but dimmed while the next page loads. */}
          <div aria-busy={list.busy} className={cn("overflow-x-auto rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-4 pt-3 transition-opacity", list.busy && "pointer-events-none opacity-50")}>
            <RecordTable
              label="Quotes"
              className="sm:min-w-[1040px]"
              columns={columns}
              rows={rows}
              getKey={(quote) => quote.id}
              rowHref={(quote) => `/crm/quotes/${quote.id}`}
              menu={(quote) => <DashboardRowActionMenu items={rowMenu(quote)} />}
            />
          </div>
          <DashboardPagination
            page={page}
            pageSize={pageSize}
            total={total}
            onPageChange={(next) => setUrl({ page: String(next) })}
            onPageSizeChange={(size) => setUrl({ pageSize: String(size), page: "1" })}
          />
        </>
      ) : total ? (
        <DashboardToolbarButton onClick={() => setUrl({ page: "1" })}>Nothing on this page. Go to the first page</DashboardToolbarButton>
      ) : (
        <CrmListEmptyState
          query={q}
          filtersActive={Object.keys(extraParams).length > 0}
          emptyDescription="Create your first quote to get started."
          createLabel="+ New Quote"
          createHref="/crm/quotes/new"
          onClearFilters={() => filter(NO_FILTERS)}
          onClearSearch={() => setQuery("")}
        />
      )}

      <QuotesFiltersDrawer
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        value={draftFilters}
        onChange={setDraftFilters}
        onApply={() => filter(draftFilters)}
        onClearAll={() => {
          setDraftFilters(NO_MORE);
          filter(NO_MORE);
        }}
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
  );
}

const AFTER_FIGURES: Array<{ value: CrmAfterQuote; title: string; meta: string }> = [
  { value: "JOB", title: "Became a job", meta: "Work order made" },
  { value: "SAME_ITEMS", title: "Likely job found", meta: "Same items billed" },
  { value: "POSSIBLE", title: "Possible job", meta: "Within 60 days" },
  { value: "LATER", title: "Job later on", meta: "After 60 days" },
  { value: "NONE", title: "No job since", meta: "Customer had none" },
];

/** Every figure is a filter, and shows the number of quotes it gives. One with no quotes is left out. */
function Figures({ data, url, onPick }: { data: CrmQuoteFilters; url: Filters; onPick: (patch: Partial<typeof NO_FIGURE>) => void }) {
  const n = (key: keyof typeof NO_FIGURE, value: string) => data.choices[key].find((choice) => choice.value === value)?.n ?? 0;
  const figures: Array<{ title: string; n: number; value?: string; meta: string; patch: Partial<typeof NO_FIGURE> }> = [
    { title: "All quotes", n: data.all, meta: `${money(data.allAmount)} in all`, patch: {} },
    { title: "To follow up", n: n("followUp", "yes"), meta: "Recent, no job since", patch: { followUp: "yes" } },
    ...AFTER_FIGURES.map(({ value, title, meta }) => ({ title, n: n("after", value), meta, patch: { after: value } })),
    // Every client quote is "sent": said on the rows. Any other status comes from this app.
    ...data.choices.status.filter(({ value }) => value !== "SENT").map(({ value }) => ({ title: quoteStatus(value).label, n: n("status", value), meta: "Set in this app", patch: { status: value } })),
  ];
  const isOn = (patch: Partial<typeof NO_FIGURE>) => Object.entries({ ...NO_FIGURE, ...patch }).every(([key, value]) => url[key as keyof typeof NO_FIGURE] === value);
  return (
    <FilterFigures
      figures={figures
        .filter((figure, index) => !index || figure.n || isOn(figure.patch))
        .map((figure) => {
          const on = isOn(figure.patch);
          return { title: figure.title, value: figure.n.toLocaleString("en-US"), meta: figure.meta, on, onPick: () => onPick(on ? {} : figure.patch) };
        })}
    />
  );
}
