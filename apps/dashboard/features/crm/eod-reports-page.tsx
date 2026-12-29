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
  DashboardMenuPopover,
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
  SheetContent,
} from "@dark-horse-safety/ui";
import { crmApi, downloadCsv, downloadPdf, downloadXlsx } from "@/lib/crm-api";
import { eodRepLabel, mapEodReportRow } from "@/lib/crm-mappers";
import { formatYardDate } from "@/lib/yard-time";
import { kpiCellsFromApi } from "@/lib/crm-ui";
import { useCrmList } from "@/lib/use-crm-list";
import { useCrmLookups, lookupOptions, optionLabel } from "@/lib/use-crm-lookups";
import { useCrmSavedViews } from "@/lib/use-crm-saved-views";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { CrmListLoadGate } from "@/features/crm/crm-list-skeleton";
import { CrmListEmptyState } from "@/features/crm/crm-states";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { EOD_KPI_SHELL, EOD_SORT_OPTIONS } from "./crm-constants";
import type { EodReportRow } from "./crm-types";
import {
  EodSendReminderModal,
  type EodAttentionItem,
} from "./eod-flow-modals";
import { useUrlSearch } from "@/lib/use-url-search";
import { useCanManage } from "@/features/app-shell/managers-only";

function shortRepName(rep?: {
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
} | null) {
  if (!rep) return "—";
  const first = rep.firstName?.trim();
  const last = rep.lastName?.trim();
  if (first && last) return `${first.charAt(0)}. ${last}`.toUpperCase();
  return (first || last || rep.email || "—").toUpperCase();
}

/** "SEP 10, 2026": the report's yard day (date-only values keep their UTC day). */
const fmtAttentionDate = (iso?: string | null) => formatYardDate(iso).toUpperCase();

/** Sales Activity for one rep and day (`rep` is a user id or the name of a rep with no login). */
export function repDayActivitiesHref(rep: string | null | undefined, day: string) {
  const q = new URLSearchParams({ ...(rep ? { rep } : {}), from: day, to: day });
  return `/crm/sales?${q.toString()}`;
}

/** "Reminders sent to 1 rep · 2 not sent (no login or email)". */
function remindResult(data: { sent: number; results?: Array<{ sent: boolean }> }) {
  const notSent = (data.results ?? []).filter((r) => !r.sent).length;
  const sent = `Reminders sent to ${data.sent} rep${data.sent === 1 ? "" : "s"}`;
  return notSent ? `${sent} · ${notSent} not sent (no login or email)` : sent;
}

type EodFilters = {
  status: string;
  repId: string;
  dateFrom: string;
  dateTo: string;
  hasPipeline: boolean;
};

const DEFAULT_EOD_FILTERS: EodFilters = {
  status: "",
  repId: "",
  dateFrom: "",
  dateTo: "",
  hasPipeline: false,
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

export function ClockIcon({ className }: { className?: string }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden
      className={className}
    >
      <circle cx="12" cy="12" r="8" stroke="currentColor" strokeWidth="1.75" />
      <path
        d="M12 8v4.5l3 1.5"
        stroke="currentColor"
        strokeWidth="1.75"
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
          className="h-8 w-full appearance-none rounded-lg border-0 bg-[#18181B] py-0 pl-2.5 pr-8 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none"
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

function FilterDateRangeRow({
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
  const inputClass =
    "h-8 min-w-0 flex-1 rounded-lg border-0 bg-[#18181B] px-2 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none [color-scheme:dark]";
  return (
    <div className="flex items-center justify-between gap-3">
      <p className="min-w-0 shrink truncate font-sans text-[12px] uppercase text-[#E4E4E7]">
        {label}
      </p>
      <div className="flex min-w-0 max-w-[200px] flex-1 items-center gap-1.5">
        <input
          type="date"
          value={from}
          onChange={(e) => onFromChange(e.target.value)}
          className={inputClass}
          aria-label="Date from"
        />
        <span className="shrink-0 font-sans text-[13px] text-[#E4E4E7]" aria-hidden>
          –
        </span>
        <input
          type="date"
          value={to}
          onChange={(e) => onToChange(e.target.value)}
          className={inputClass}
          aria-label="Date to"
        />
      </div>
    </div>
  );
}

function FilterToggleRow({
  label,
  checked,
  onCheckedChange,
}: {
  label: string;
  checked: boolean;
  onCheckedChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <p className="min-w-0 shrink truncate font-sans text-[12px] uppercase text-[#E4E4E7]">
        {label}
      </p>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => onCheckedChange(!checked)}
        className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
          checked ? "bg-[#E4E4E7]" : "bg-[#27272A]"
        }`}
      >
        <span
          className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full transition-transform ${
            checked
              ? "translate-x-4 bg-[#18181B]"
              : "bg-[#71717B]"
          }`}
        />
      </button>
    </div>
  );
}

function chipsFromFilters(
  f: EodFilters,
  opts: {
    statuses: { value: string; label: string }[];
    reps: { value: string; label: string }[];
  },
) {
  const chips: { id: string; label: string }[] = [];
  if (f.repId) {
    chips.push({ id: "rep", label: optionLabel(opts.reps, f.repId) });
  }
  if (f.status) {
    chips.push({
      id: "status",
      label: optionLabel(opts.statuses, f.status),
    });
  }
  if (f.dateFrom || f.dateTo) {
    // Date inputs hold yard days; show them as the table does.
    const from = f.dateFrom ? fmtAttentionDate(`${f.dateFrom}T00:00:00.000Z`) : "…";
    const to = f.dateTo ? fmtAttentionDate(`${f.dateTo}T00:00:00.000Z`) : "…";
    chips.push({ id: "dates", label: `${from} – ${to}` });
  }
  if (f.hasPipeline) {
    chips.push({ id: "pipeline", label: "Has Pipeline" });
  }
  return chips;
}

function filtersAreActive(f: EodFilters) {
  return Boolean(
    f.status || f.repId || f.dateFrom || f.dateTo || f.hasPipeline,
  );
}

function EodFiltersDrawer({
  open,
  onClose,
  value,
  onChange,
  onApply,
  onClearAll,
  statusOptions,
  repOptions,
}: {
  open: boolean;
  onClose: () => void;
  value: EodFilters;
  onChange: (f: EodFilters) => void;
  onApply: () => void;
  onClearAll: () => void;
  statusOptions: { value: string; label: string }[];
  repOptions: { value: string; label: string }[];
}) {
  function patch(p: Partial<EodFilters>) {
    onChange({ ...value, ...p });
  }
  const badRange = Boolean(value.dateFrom && value.dateTo && value.dateFrom > value.dateTo);

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetContent label="Filters" className="max-w-[360px]">
        <div className="flex shrink-0 items-center justify-between gap-3 border-b-[0.5px] border-[#27272A] px-5 py-4">
          {/* Screen readers get the sheet's own "Filters" title. */}
          <p aria-hidden className="font-sans text-[13px] font-normal uppercase leading-none text-[#E4E4E7] md:text-[13px]">
            Filters
          </p>
          <button
            type="button"
            aria-label="Close filters"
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

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-5 scrollbar-hidden">
          {repOptions.length > 0 ? (
            <FilterSelectRow
              label="Rep"
              value={value.repId}
              options={repOptions}
              onChange={(v) => patch({ repId: v })}
            />
          ) : null}
          <FilterSelectRow
            label="Status"
            value={value.status}
            options={statusOptions}
            onChange={(v) => patch({ status: v })}
          />
          <FilterDateRangeRow
            label="Date Range"
            from={value.dateFrom}
            to={value.dateTo}
            onFromChange={(v) => patch({ dateFrom: v })}
            onToChange={(v) => patch({ dateTo: v })}
          />
          {badRange ? (
            <p role="alert" className="font-sans text-[12px] uppercase text-[#FF6B6B]">
              The start date is after the end date.
            </p>
          ) : null}
          <FilterToggleRow
            label="Has Pipeline Value?"
            checked={value.hasPipeline}
            onCheckedChange={(v) => patch({ hasPipeline: v })}
          />
        </div>

        <div className="flex shrink-0 items-center justify-between gap-3 border-t-[0.5px] border-[#27272A] px-5 py-4">
          <DashboardToolbarButton onClick={onClose}>Close</DashboardToolbarButton>
          <div className="flex items-center gap-2">
            <DashboardToolbarButton onClick={onClearAll}>Clear All</DashboardToolbarButton>
            <DashboardToolbarButton
              variant="primary"
              disabled={badRange}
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

function StackedCell({
  title,
  subtitle,
}: {
  title: string;
  subtitle: string;
}) {
  return (
    <div className="min-w-0">
      <div className="truncate">{title}</div>
      {subtitle ? (
        <div className="truncate text-[12px] uppercase text-[#71717B]">
          {subtitle}
        </div>
      ) : null}
    </div>
  );
}

export function AttentionPanel({
  items,
  onRemind,
  onView,
}: {
  items: {
    id: string;
    kind: "missing" | "late";
    date: string;
    rep: string;
    detail: string;
  }[];
  /** Each is left out for people who may not do it. */
  onRemind?: (id: string) => void;
  onView?: (id: string) => void;
}) {
  if (items.length === 0) return null;
  const missing = items.filter((i) => i.kind === "missing").length;
  const late = items.filter((i) => i.kind === "late").length;
  const summary = [
    missing ? `${missing} Missing` : null,
    late ? `${late} Late` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="overflow-hidden rounded-lg border-[0.5px] border-[#27272A] bg-panel">
      <div className="flex flex-wrap items-center gap-2 border-b-[0.5px] border-[#27272A] px-4 py-3 sm:px-5">
        <span className="text-[#E8C07A]" aria-hidden>
          ⚠
        </span>
        <p className="font-sans text-[12px] font-normal uppercase text-[#E4E4E7]">
          Needs Attention — Not Submitted
          {summary ? (
            <span className="text-[#71717B]"> ({summary})</span>
          ) : null}
        </p>
      </div>
      <ul className="divide-y divide-[#27272A]">
        {items.map((item) => (
          <li
            key={item.id}
            className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-3">
              <DashboardBadge
                variant={item.kind === "missing" ? "error" : "warning"}
                pill
              >
                {item.kind === "missing" ? "Missing" : "Late"}
              </DashboardBadge>
              <span className="font-sans text-[13px] uppercase text-[#E4E4E7]">
                {item.date}
              </span>
              <span className="font-sans text-[13px] uppercase text-[#E4E4E7]">
                {item.rep}
              </span>
              <span
                className={`font-sans text-[12px] uppercase ${
                  item.kind === "missing" ? "text-[#FF6B6B]" : "text-[#71717B]"
                }`}
              >
                {item.detail}
              </span>
            </div>
            {item.kind === "missing" ? (
              onRemind ? (
                <DashboardToolbarButton
                  variant="primary"
                  onClick={() => onRemind(item.id)}
                >
                  Remind
                </DashboardToolbarButton>
              ) : null
            ) : onView ? (
              <DashboardToolbarButton onClick={() => onView(item.id)}>
                View
              </DashboardToolbarButton>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function EodReportsPage() {
  const canManage = useCanManage();
  const router = useRouter();
  const [query, setQuery] = useUrlSearch();
  // Filters and sort live in the URL too, so reload, Back and shared links keep them.
  const [sortParam, setSortField] = useUrlSearch("sort");
  const [dirParam, setDirParam] = useUrlSearch("dir");
  const sortField = sortParam || "reportDate";
  const sortDirection: DashboardSortDirection = dirParam === "asc" ? "asc" : "desc";
  const setSortDirection = (d: DashboardSortDirection) => setDirParam(d === "desc" ? "" : d);
  const [statusParam, setStatusParam] = useUrlSearch("status");
  const [repParam, setRepParam] = useUrlSearch("rep");
  const [fromParam, setFromParam] = useUrlSearch("from");
  const [toParam, setToParam] = useUrlSearch("to");
  const [pipelineParam, setPipelineParam] = useUrlSearch("pipeline");
  const appliedFilters = React.useMemo<EodFilters>(
    () => ({ status: statusParam, repId: repParam, dateFrom: fromParam, dateTo: toParam, hasPipeline: pipelineParam === "1" }),
    [statusParam, repParam, fromParam, toParam, pipelineParam],
  );
  const filtersApplied = filtersAreActive(appliedFilters);
  function setAppliedFilters(f: EodFilters) {
    setStatusParam(f.status);
    setRepParam(f.repId);
    setFromParam(f.dateFrom);
    setToParam(f.dateTo);
    setPipelineParam(f.hasPipeline ? "1" : "");
  }
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(25);
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  const [draftFilters, setDraftFilters] =
    React.useState<EodFilters>(DEFAULT_EOD_FILTERS);
  const [savedViewsOpen, setSavedViewsOpen] = React.useState(false);
  const [saveNewViewOpen, setSaveNewViewOpen] = React.useState(false);
  const [attention, setAttention] = React.useState<
    {
      id: string;
      kind: "missing" | "late";
      date: string;
      rep: string;
      detail: string;
    }[]
  >([]);
  const [reminderItems, setReminderItems] = React.useState<EodAttentionItem[]>(
    [],
  );
  const [sendReminderOpen, setSendReminderOpen] = React.useState(false);
  const [attentionTick, setAttentionTick] = React.useState(0);
  const {
    savedViews,
    activeViewId,
    setActiveViewId,
    createView,
    deleteView,
  } = useCrmSavedViews("EOD_REPORTS");

  const remindMenuRef = React.useRef<HTMLButtonElement>(null);
  const [remindMenuOpen, setRemindMenuOpen] = React.useState(false);

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await crmApi.listEodAttention();
        if (cancelled) return;
        const raw = res.data.items ?? [];
        setAttention(
          raw.map((r) => ({
            id: r.id,
            kind: r.kind,
            date: fmtAttentionDate(r.reportDate),
            rep: r.rep ? shortRepName(r.rep) : eodRepLabel(r.repName),
            detail: r.detail,
          })),
        );
        setReminderItems(
          raw.map((r) => ({
            id: r.id,
            kind: r.kind,
            repName: r.rep ? shortRepName(r.rep) : eodRepLabel(r.repName),
            dateLabel: fmtAttentionDate(r.reportDate),
            detail: r.detail,
            selectedByDefault: r.selectedByDefault !== false,
            noLogin: !r.rep,
          })),
        );
      } catch {
        if (!cancelled) {
          setAttention([]);
          setReminderItems([]);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [attentionTick]);

  const { lookups, repFilters } = useCrmLookups({ includeLocations: false });
  // "C. RUIZ", as the Rep column shows reps.
  const reps = React.useMemo(() => repFilters.map((r) => ({ ...r, label: eodRepLabel(r.label) })), [repFilters]);
  const statusOptions = React.useMemo(
    () => lookupOptions(lookups, "eodStatuses"),
    [lookups],
  );

  const chips = React.useMemo(
    () =>
      filtersApplied
        ? chipsFromFilters(appliedFilters, { statuses: statusOptions, reps })
        : [],
    [appliedFilters, filtersApplied, reps, statusOptions],
  );

  const extraParams = React.useMemo(() => {
    if (!filtersApplied) return undefined;
    const params: Record<string, string | boolean | undefined> = {};
    if (appliedFilters.status) params.status = appliedFilters.status;
    if (appliedFilters.repId) params.repId = appliedFilters.repId;
    if (appliedFilters.dateFrom) params.dateFrom = appliedFilters.dateFrom;
    if (appliedFilters.dateTo) params.dateTo = appliedFilters.dateTo;
    if (appliedFilters.hasPipeline) params.hasPipeline = true;
    return Object.keys(params).length ? params : undefined;
  }, [appliedFilters, filtersApplied]);

  const { rows, total, kpiData, loading, initialLoading, error, reload } = useCrmList({
    list: (p) => crmApi.listEodReports(p),
    mapRow: mapEodReportRow,
    kpi: () => crmApi.eodReportsKpi(),
    q: query,
    page,
    pageSize,
    sort: sortField,
    direction: sortDirection,
    extraParams,
  });

  const kpiCells = React.useMemo(
    () => kpiCellsFromApi(EOD_KPI_SHELL, kpiData),
    [kpiData],
  );

  const bulkOpen = selectedIds.length > 0;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, pageCount);

  React.useEffect(() => {
    setPage(1);
  }, [query, sortField, sortDirection, pageSize, appliedFilters]);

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
      filters?: EodFilters;
      sortField?: string;
      sortDirection?: DashboardSortDirection;
      query?: string;
      filtersApplied?: boolean;
    };
    if (p.filters) {
      const nextFilters =
        p.filtersApplied === false ? DEFAULT_EOD_FILTERS : { ...DEFAULT_EOD_FILTERS, ...p.filters };
      setAppliedFilters(nextFilters);
      setDraftFilters(nextFilters);
    } else if (p.filtersApplied === false) {
      setAppliedFilters(DEFAULT_EOD_FILTERS);
    }
    if (typeof p.sortField === "string") setSortField(p.sortField);
    if (p.sortDirection === "asc" || p.sortDirection === "desc") {
      setSortDirection(p.sortDirection);
    }
    if (typeof p.query === "string") setQuery(p.query);
  }

  async function handleExport(opts?: { ids?: string[]; all?: boolean }) {
    try {
      const ids =
        opts?.all ? undefined : opts?.ids?.length
          ? opts.ids.join(",")
          : selectedIds.length
            ? selectedIds.join(",")
            : undefined;
      const res = await crmApi.exportEodReports({
        // "Export all" ignores the search and filters.
        q: opts?.all ? undefined : query || undefined,
        sort: sortField,
        direction: sortDirection,
        ids,
        ...(opts?.all ? {} : extraParams),
      });
      if (!res.data.csv) throw new Error("No CSV");
      downloadCsv(res.data.csv, res.data.filename);
      toastSuccess("Export downloaded");
    } catch (err) {
      toastApiError(err);
    }
  }

  async function handleExportPdf(opts?: { ids?: string[]; all?: boolean }) {
    try {
      const ids =
        opts?.all ? undefined : opts?.ids?.length
          ? opts.ids.join(",")
          : selectedIds.length
            ? selectedIds.join(",")
            : undefined;
      const res = await crmApi.exportEodReports({
        // "Export all" ignores the search and filters.
        q: opts?.all ? undefined : query || undefined,
        sort: sortField,
        direction: sortDirection,
        format: "pdf",
        ids,
        ...(opts?.all ? {} : extraParams),
      });
      if (!res.data.pdf) throw new Error("No PDF");
      downloadPdf(res.data.pdf, res.data.filename);
      toastSuccess("PDF downloaded");
    } catch (err) {
      toastApiError(err);
    }
  }

  async function handleExportExcel(opts?: { ids?: string[]; all?: boolean }) {
    try {
      const ids =
        opts?.all ? undefined : opts?.ids?.length
          ? opts.ids.join(",")
          : selectedIds.length
            ? selectedIds.join(",")
            : undefined;
      const res = await crmApi.exportEodReports({
        // "Export all" ignores the search and filters.
        q: opts?.all ? undefined : query || undefined,
        sort: sortField,
        direction: sortDirection,
        format: "xlsx",
        ids,
        ...(opts?.all ? {} : extraParams),
      });
      if (!res.data.xlsx) throw new Error("No Excel file");
      downloadXlsx(res.data.xlsx, res.data.filename);
      toastSuccess("Excel downloaded");
    } catch (err) {
      toastApiError(err);
    }
  }

  async function handleRemind(id: string) {
    try {
      const res = await crmApi.remindEodReport(id, { viaEmail: true, viaPush: true });
      toastSuccess(res.data.sent ? "Reminder sent" : "Not sent: this rep has no login or email");
      reload();
      setAttentionTick((t) => t + 1);
    } catch (err) {
      toastApiError(err);
    }
  }

  async function openSendReminderModal() {
    setAttentionTick((t) => t + 1);
    setSendReminderOpen(true);
  }

  async function handleSendReminderPayload(payload: {
    ids: string[];
    message: string;
    viaPush: boolean;
    viaEmail: boolean;
  }) {
    try {
      const res = await crmApi.bulkRemindEodReports(payload.ids, {
        message: payload.message,
        viaPush: payload.viaPush,
        viaEmail: payload.viaEmail,
      });
      toastSuccess(remindResult(res.data));
      setSelectedIds([]);
      reload();
      setAttentionTick((t) => t + 1);
    } catch (err) {
      toastApiError(err);
      throw err;
    }
  }

  async function handleAcknowledge(id: string) {
    try {
      // The API records the signed-in user and the time.
      await crmApi.acknowledgeEodReport(id);
      toastSuccess("Report acknowledged");
      reload();
      setAttentionTick((t) => t + 1);
    } catch (err) {
      toastApiError(err);
    }
  }

  async function handleBulkRemind() {
    try {
      const ids =
        selectedIds.length > 0
          ? selectedIds
          : attention.filter((a) => a.kind === "missing").map((a) => a.id);
      if (ids.length === 0) {
        toastApiError(new Error("No reports to remind"));
        return;
      }
      const res = await crmApi.bulkRemindEodReports(ids, {
        viaEmail: true,
        viaPush: true,
      });
      toastSuccess(remindResult(res.data));
      setSelectedIds([]);
      reload();
      setAttentionTick((t) => t + 1);
    } catch (err) {
      toastApiError(err);
    }
  }

  function applyExceptionFilter() {
    const next: EodFilters = {
      ...appliedFilters,
      status: "EXCEPTIONS",
    };
    setDraftFilters(next);
    setAppliedFilters(next);
    toastSuccess("Showing missing and late reports");
  }

  function clearChip(id: string) {
    let next = { ...appliedFilters };
    if (id === "status") {
      next = { ...next, status: "" };
    } else if (id === "rep") {
      next = { ...next, repId: "" };
    } else if (id === "dates") {
      next = { ...next, dateFrom: "", dateTo: "" };
    } else if (id === "pipeline") {
      next = { ...next, hasPipeline: false };
    }
    setAppliedFilters(next);
    setDraftFilters(next);
  }

  useSetHeaderActions(
    canManage ? <div className="relative">
      <DashboardToolbarButton
        ref={remindMenuRef}
        variant="primary"
        showChevron
        leftIcon={<ClockIcon className="shrink-0" />}
        onClick={() => setRemindMenuOpen((o) => !o)}
      >
        Send Reminder
      </DashboardToolbarButton>
      <DashboardMenuPopover
        open={remindMenuOpen}
        onClose={() => setRemindMenuOpen(false)}
        anchorRef={remindMenuRef}
        align="right"
        className="min-w-[220px]"
        items={[
          {
            id: "compose",
            label: "Open Reminder Composer",
            onSelect: () => void openSendReminderModal(),
          },
          {
            id: "missing",
            label: "Remind Missing Reports",
            onSelect: () => void handleBulkRemind(),
          },
          {
            id: "selected",
            label: "Remind Selected",
            onSelect: () => {
              if (selectedIds.length === 0) {
                toastApiError(new Error("Select reports first"));
                return;
              }
              void handleBulkRemind();
            },
          },
          {
            id: "exceptions",
            label: "Review Exceptions",
            onSelect: applyExceptionFilter,
          },
        ]}
      />
    </div> : null,
    [remindMenuOpen, selectedIds, attention, reminderItems, canManage],
  );

  const columns: DashboardDataTableColumn<EodReportRow>[] = React.useMemo(
    () => [
      {
        id: "reportId",
        header: "Report ID",
        className: "min-w-[160px]",
        cell: (row) => (
          <DashboardTablePrimaryCell
            title={row.reportId}
            subtitle={row.submittedTime}
            underline
          />
        ),
      },
      {
        id: "date",
        header: "Date",
        className: "min-w-[104px] whitespace-nowrap",
        cell: (row) => row.date,
      },
      {
        id: "rep",
        header: "Rep",
        className: "min-w-[88px]",
        cell: (row) => row.rep,
      },
      {
        id: "activities",
        header: "Activities",
        className: "min-w-[72px]",
        cell: (row) => row.activities,
      },
      {
        id: "calls",
        header: "Calls",
        className: "min-w-[56px] hidden md:table-cell",
        cell: (row) => row.calls,
      },
      {
        id: "visits",
        header: "Visits",
        // Visits, Meetings, Quotes and Pipeline open up on wider screens so the table fits at about 1200 px.
        className: "min-w-[70px] hidden xl:table-cell",
        cell: (row) => (
          <StackedCell title={row.visits} subtitle={row.visitsDetail} />
        ),
      },
      {
        id: "meetings",
        header: "Meetings",
        className: "min-w-[80px] hidden 2xl:table-cell",
        cell: (row) =>
          row.meetingsMissing ? (
            <span className="text-[#71717B]">Missing</span>
          ) : (
            row.meetings
          ),
      },
      {
        id: "quotes",
        header: "Quotes",
        className: "min-w-[80px] hidden 2xl:table-cell",
        cell: (row) => row.quotesLabel,
      },
      {
        id: "pipeline",
        header: "Pipeline",
        className: "min-w-[72px] hidden 2xl:table-cell",
        cell: (row) => row.pipelineLabel,
      },
      {
        id: "status",
        header: "Status",
        className: "min-w-[100px]",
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
        id: "reviewed",
        header: "Reviewed",
        className: "min-w-[110px] max-w-[150px] hidden lg:table-cell",
        cell: (row) =>
          row.reviewed.state === "reviewed" ? (
            <span className="inline-flex min-w-0 items-center gap-1.5 font-sans text-[12px] uppercase text-[#4ADE80]">
              <span aria-hidden>✓</span>
              <span className="truncate">
                Reviewed{" "}
                <span className="text-[#71717B]">{row.reviewed.detail}</span>
              </span>
            </span>
          ) : (
            <span className="font-sans text-[12px] uppercase text-[#71717B]">
              Awaiting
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
              {
                id: "open",
                label: "Open Report",
                onSelect: () => router.push(`/crm/eod-reports/${row.id}`),
              },
              {
                id: "activities",
                label: "View Reps Activities That Day",
                onSelect: () => router.push(repDayActivitiesHref(row.repId, row.reportDay)),
              },
              // A reminder is for a report not in yet; acknowledging is once.
              ...(!canManage || row.status.label !== "Missing" ? [] : [{
                id: "reminder",
                label: "Send Reminder",
                onSelect: () => {
                  const match = reminderItems.find((i) => i.id === row.id);
                  setReminderItems((prev) => {
                    if (match) {
                      return prev.map((i) => ({
                        ...i,
                        selectedByDefault: i.id === row.id,
                      }));
                    }
                    return [
                      {
                        id: row.id,
                        kind: "missing" as const,
                        repName: row.rep,
                        dateLabel: row.date,
                        detail: row.submittedTime || "Needs reminder",
                        selectedByDefault: true,
                      },
                      ...prev.map((i) => ({
                        ...i,
                        selectedByDefault: false,
                      })),
                    ];
                  });
                  setSendReminderOpen(true);
                },
              }]),
              ...(!canManage || row.reviewed.state === "reviewed" ? [] : [{
                id: "ack",
                label: "Acknowledge",
                onSelect: () => void handleAcknowledge(row.id),
              }]),
              {
                id: "contact",
                label: "Contact Rep",
                onSelect: () => {
                  const match = reminderItems.find((i) => i.id === row.id);
                  void (async () => {
                    try {
                      const res = await crmApi.getEodReport(row.id);
                      const email = res.data.rep?.email;
                      if (email) {
                        window.location.href = `mailto:${email}?subject=${encodeURIComponent(
                          `EOD ${row.reportId}`,
                        )}`;
                      } else {
                        toastApiError(
                          new Error(
                            match
                              ? `No email on file for ${match.repName}`
                              : "No email on file for this rep",
                          ),
                        );
                      }
                    } catch (err) {
                      toastApiError(err);
                    }
                  })();
                },
              },
              {
                id: "export",
                label: "Export",
                onSelect: () => void handleExport({ ids: [row.id] }),
              },
            ]}
          />
        ),
      },
    ],
    [router, reminderItems, canManage],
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
              {canManage ? (
                <DashboardToolbarButton onClick={() => void handleBulkRemind()}>
                  Send reminder
                </DashboardToolbarButton>
              ) : null}
              <DashboardExportMenu
                triggerLabel="Export selected"
                items={[
                  {
                    id: "selected-csv",
                    label: "Export selected view • CSV",
                    onSelect: () => void handleExport({ ids: selectedIds }),
                  },
                  {
                    id: "all-csv",
                    label: "Export all • CSV",
                    onSelect: () => void handleExport({ all: true }),
                  },
                  {
                    id: "xlsx",
                    label: "Export as Excel",
                    onSelect: () => void handleExportExcel({ ids: selectedIds }),
                  },
                  {
                    id: "pdf",
                    label: "Export as PDF",
                    onSelect: () => void handleExportPdf({ ids: selectedIds }),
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
              placeholder="Rep · Date · Report ID"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          }
          filters={
            <DashboardToolbarButton
              leftIcon={<DashboardToolbarIcons.Filter className="shrink-0" />}
              rightIcon={
                filtersApplied ? (
                  <FilterCheckMarkIcon className="shrink-0 text-[#71717B]" />
                ) : undefined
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
              <DashboardToolbarButton onClick={() => setSavedViewsOpen(true)}>
                Saved Views
              </DashboardToolbarButton>
              <DashboardSortMenu
                options={EOD_SORT_OPTIONS}
                field={sortField}
                direction={sortDirection}
                onFieldChange={setSortField}
                onDirectionChange={setSortDirection}
                showDirectionInTrigger
                directionFormat="long"
              />
              <DashboardExportMenu
                items={[
                  {
                    id: "view-csv",
                    label: "Export current view • CSV",
                    onSelect: () => void handleExport(),
                  },
                  {
                    id: "all-csv",
                    label: "Export all • CSV",
                    onSelect: () => void handleExport({ all: true }),
                  },
                  {
                    id: "xlsx",
                    label: "Export as Excel",
                    onSelect: () => void handleExportExcel(),
                  },
                  {
                    id: "pdf",
                    label: "Export as PDF",
                    onSelect: () => void handleExportPdf(),
                  },
                ]}
              />
            </>
          }
          chips={
            chips.length > 0 ? (
              <DashboardFilterChips
                chips={chips}
                onRemove={clearChip}
                onClearAll={() => {
                  setDraftFilters(DEFAULT_EOD_FILTERS);
                  setAppliedFilters(DEFAULT_EOD_FILTERS);
                }}
              />
            ) : null
          }
        />
      )}

      <AttentionPanel
        items={attention}
        onRemind={canManage ? (id) => void handleRemind(id) : undefined}
        onView={(id) => router.push(`/crm/eod-reports/${id}`)}
      />

      {/* Rows from the previous search stay dimmed until the new ones arrive. */}
      <div className={loading ? "pointer-events-none opacity-40 transition-opacity" : "transition-opacity"} aria-busy={loading}>
      <DashboardDataTable
        columns={columns}
        rows={rows}
        getRowId={(row) => row.id}
        emptyMessage={
          <CrmListEmptyState
            query={query}
            filtersActive={Boolean(filtersApplied)}
            emptyDescription="No EOD reports yet for this view."
            onClearFilters={() => {
              setDraftFilters(DEFAULT_EOD_FILTERS);
              setAppliedFilters(DEFAULT_EOD_FILTERS);
            }}
            onClearSearch={() => setQuery("")}
          />
        }
        selectable
        getRowLabel={(row) => row.reportId}
        selectedIds={selectedIds}
        onSelectedIdsChange={setSelectedIds}
        onRowClick={(row) => router.push(`/crm/eod-reports/${row.id}`)} rowHref={(row) => `/crm/eod-reports/${row.id}`}
      />
      </div>

      <DashboardPagination
        page={safePage}
        pageSize={pageSize}
        total={total}
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
      />

      <EodFiltersDrawer
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        value={draftFilters}
        onChange={setDraftFilters}
        onApply={() => setAppliedFilters(draftFilters)}
        onClearAll={() => {
          setDraftFilters(DEFAULT_EOD_FILTERS);
          setAppliedFilters(DEFAULT_EOD_FILTERS);
        }}
        statusOptions={statusOptions}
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

      <EodSendReminderModal
        open={sendReminderOpen}
        onClose={() => setSendReminderOpen(false)}
        items={reminderItems}
        onSend={handleSendReminderPayload}
      />
    </div>
    </CrmListLoadGate>
  );
}
