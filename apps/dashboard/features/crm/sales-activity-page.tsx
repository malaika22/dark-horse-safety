"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DashboardSelect,
  DashboardBadge,
  DashboardBulkSelectBar,
  DashboardExportMenu,
  DashboardFilterChips,
  DashboardFilterTabs,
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
  plainText,
} from "@dark-horse-safety/ui";
import {
  crmApi,
  downloadCsv,
  downloadPdf,
  downloadXlsx,
  type CrmSalesFilters,
  type CrmSalesShow,
  type CrmTask,
} from "@/lib/crm-api";
import { mapSalesActivityRow } from "@/lib/crm-mappers";
import { WAY_KIND, WAY_WORDS, wordKind } from "@/lib/sales-activity-words";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { useCrmLookups, lookupOptions, optionLabel, type SelectOption } from "@/lib/use-crm-lookups";
import { useCrmSavedViews } from "@/lib/use-crm-saved-views";
import { useCrmDialogs } from "@/features/crm/use-crm-dialogs";
import { CrmListEmptyState } from "@/features/crm/crm-states";
import { count } from "@/features/dashboard/dashboard-parts";
import { PeriodPicker, dayText, rangeText, type PeriodInfo } from "@/features/dashboard/period-picker";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { FilterChoice, RecordSelect, useRecordData } from "@/features/records/record-list";
import { RecordEmpty, RecordLink } from "@/features/records/record-parts";
import { RecordTable, type RecordColumn } from "@/features/records/record-table";
import type { SalesActivityRow } from "./crm-types";
import {
  CreateTaskModal,
  TaskCreatedSuccessModal,
  type CreateTaskFormPayload,
} from "./create-task-modals";
import { SalesCalendar } from "./sales-calendar";
import { RepFilter } from "./sales-rep-filter";
import { SalesSummary, nextStepWords } from "./sales-summary";
import { calendarDays, calendarStart, repsIn, viewOf } from "./sales-views";
import { useDebouncedValue, useRememberListUrl, useUrlParams, useUrlReady, useUrlSearch } from "@/lib/use-url-search";
import { addDaysYmd, yardDateTimeToIso, yardTodayYmd } from "@/lib/yard-time";
import { useCanManage } from "@/features/app-shell/managers-only";
import { FigureRow, type Figure } from "@/features/records/figures";
import { KindDot } from "@/features/records/kinds";
import { ListSkeleton } from "@/features/loading/skeletons";

/** The figures on top set one of these; pressing one replaces the other. */
const NO_FIGURE = { way: "", show: "" };
/** What "More filters" sets. The client's logs hold no quote, expense, location or follow-up date, so these find what was logged here. */
const NO_MORE = { customerId: "", locationId: "", outcome: "", followUpStatus: "", hasLinkedQuote: "", hasExpenseLogged: "" };
const NO_FILTERS = { ...NO_FIGURE, ...NO_MORE, rep: "", nextAction: "", contactId: "", automatic: "" };
/** Without dates the page opens on the latest 90 days that have activity; "all" is every date. */
const OPENS_ON = "90d";
/** `date` is the day the calendar was on: with new dates for the list, the calendar follows them the next time it opens. */
const NO_DATES = { period: "", from: "", to: "", date: "" };
/** Plain names, so other screens can link here (?rep=&from=&to=, ?period=all&customerId=). */
/** `view` and `date` are the calendar's; the list keeps its own dates next to them. */
const URL_DEFAULTS = { ...NO_FILTERS, ...NO_DATES, tab: "", view: "week", sort: "activityAt", dir: "desc", page: "1", pageSize: "25" };
export type SalesFilters = typeof NO_FILTERS;
type MoreFilters = typeof NO_MORE;
const FILTER_KEYS = Object.keys(NO_FILTERS) as (keyof SalesFilters)[];
const DATE_KEYS = ["period", "from", "to"] as const;

const SORTS = [
  { value: "activityAt.desc", label: "Newest first" },
  { value: "activityAt.asc", label: "Oldest first" },
  { value: "customer.asc", label: "Company, A to Z" },
  { value: "rep.asc", label: "Rep, A to Z" },
  { value: "outcome.desc", label: "Highest potential first" },
  { value: "followUpAt.asc", label: "Follow-up date" },
];

/** A saved view from before the filters moved: the rep and the type had other names, switches were a yes or no, and it covered every date. */
function filtersFromView(saved: Record<string, unknown>) {
  const known: Record<string, unknown> = { period: saved.from || saved.to ? "" : "all", ...saved, rep: saved.rep ?? saved.repId, way: saved.way ?? (saved.type === "OTHER" ? "" : saved.type) };
  return Object.fromEntries([...FILTER_KEYS, ...DATE_KEYS].map((key) => [key, known[key] === true ? "true" : typeof known[key] === "string" ? known[key] : ""])) as SalesFilters & Omit<typeof NO_DATES, "date">;
}

function FilterSelectRow({
  label,
  value,
  options,
  onChange,
  placeholder,
  hint,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
  placeholder?: string;
  hint?: string;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-3">
        <p className="min-w-0 shrink truncate font-sans text-[12px] text-[#E4E4E7]">
          {label}
        </p>
        <div className="relative min-w-0 max-w-[200px] flex-1">
          <DashboardSelect
            aria-label={label}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            className="h-8 w-full rounded-md border-0 bg-[#18181B] px-2.5 font-sans text-[12px] text-[#E4E4E7] outline-none"
          >
            <option value="">{placeholder || "Any"}</option>
            {options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </DashboardSelect>
        </div>
      </div>
      {hint ? (
        <p className="font-sans text-[12px] text-[#A1A1AA]">
          {hint}
        </p>
      ) : null}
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
      <p className="min-w-0 shrink truncate font-sans text-[12px] text-[#E4E4E7]">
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
            checked ? "translate-x-4 bg-[#18181B]" : "bg-[#71717B]"
          }`}
        />
      </button>
    </div>
  );
}

function SalesFiltersDrawer({
  open,
  onClose,
  value,
  onChange,
  onApply,
  onClearAll,
  customers,
  locations,
  outcomes,
  followUps,
}: {
  open: boolean;
  onClose: () => void;
  value: MoreFilters;
  onChange: (f: MoreFilters) => void;
  onApply: () => void;
  onClearAll: () => void;
  customers: SelectOption[];
  locations: SelectOption[];
  outcomes: SelectOption[];
  followUps: SelectOption[];
}) {
  const patch = (p: Partial<MoreFilters>) => onChange({ ...value, ...p });
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetContent className="max-w-[360px]">
        <div className="flex shrink-0 items-center justify-between gap-3 border-b-[0.5px] border-[#27272A] px-5 py-4">
          <DialogTitle className="font-sans text-[14px] font-normal leading-none text-[#E4E4E7]">More filters</DialogTitle>
          <button type="button" aria-label="Close" onClick={onClose} className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#E4E4E7] transition-colors hover:bg-[#27272A]">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
              <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
            </svg>
          </button>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-5 scrollbar-hidden">
          <FilterSelectRow label="Customer" value={value.customerId} options={customers} placeholder="All customers" onChange={(v) => patch({ customerId: v, locationId: "" })} />
          {value.customerId ? <FilterSelectRow label="Location" value={value.locationId} options={locations} placeholder="All locations" onChange={(v) => patch({ locationId: v })} /> : null}
          <FilterSelectRow label="Outcome" value={value.outcome} options={outcomes} placeholder="Any outcome" onChange={(v) => patch({ outcome: v })} />
          <FilterSelectRow label="Follow-up" value={value.followUpStatus} options={followUps} placeholder="Any" onChange={(v) => patch({ followUpStatus: v })} />
          <FilterToggleRow label="Has a linked quote" checked={Boolean(value.hasLinkedQuote)} onCheckedChange={(v) => patch({ hasLinkedQuote: v ? "true" : "" })} />
          <FilterToggleRow label="Has an expense" checked={Boolean(value.hasExpenseLogged)} onCheckedChange={(v) => patch({ hasExpenseLogged: v ? "true" : "" })} />
        </div>
        <div className="flex shrink-0 items-center justify-between gap-3 border-t-[0.5px] border-[#27272A] px-5 py-4">
          <DashboardToolbarButton onClick={onClose}>Close</DashboardToolbarButton>
          <div className="flex items-center gap-2">
            <DashboardToolbarButton onClick={onClearAll}>Clear</DashboardToolbarButton>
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

const QUIET = "text-[#A1A1AA]";
const plainLink = "no-underline hover:underline focus-visible:underline";

function combineDueAt(date: string, time: string) {
  return yardDateTimeToIso(`${date}T${time || "10:00"}`);
}

function fileToBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? "");
      const base64 = result.includes(",") ? result.split(",")[1]! : result;
      resolve(base64);
    };
    reader.onerror = () => reject(reader.error ?? new Error("Read failed"));
    reader.readAsDataURL(file);
  });
}

const SHOW_FIGURES: Array<{ show: CrmSalesShow } & Pick<Figure, "kind" | "label" | "about" | "tone">> = [
  { show: "companies", kind: "customer", label: "Companies reached", about: "The last contact with each" },
  { show: "potential", kind: "star", label: "Potential 4 or 5", about: "Out of 5, as the rep scored it" },
  { show: "callBack", kind: "call", label: "Companies to call back", about: "Potential 4 or 5, no quote or job since", tone: "act" },
  { show: "open", kind: "waiting", label: "Next step still open", about: "Nothing with them on file after it", tone: "act" },
];

/** Every figure is a filter, and shows the number of rows it gives. One with none is left out. */
function Figures({ data, url, onPick }: { data: CrmSalesFilters; url: typeof NO_FIGURE; onPick: (patch: Partial<typeof NO_FIGURE>) => void }) {
  const figure = (n: number, patch: Partial<typeof NO_FIGURE>, words: Omit<Figure, "value">): Figure => {
    const wanted = { ...NO_FIGURE, ...patch };
    const on = url.way === wanted.way && url.show === wanted.show;
    return { ...words, value: n.toLocaleString("en-US"), on, onPick: () => onPick(on ? {} : patch) };
  };
  return (
    <div className="space-y-1.5">
      <FigureRow
        figures={[
          figure(data.all, {}, { label: "All activity", about: "Every way of contact" }),
          ...data.ways.map(({ way, n }) => figure(n, { way }, { kind: WAY_KIND[way], label: WAY_WORDS[way], note: `${Math.round((n / data.all) * 100)}%`, about: "Share of all activity" })),
        ]}
      />
      <FigureRow figures={SHOW_FIGURES.filter(({ show }) => data.shows[show] || url.show === show).map(({ show, ...words }) => figure(data.shows[show], { show }, words))} />
    </div>
  );
}

/** Which days the page shows, and the way to today's when it opened on earlier ones. */
function Heading({ period, today, onCurrent, onLatest }: { period: PeriodInfo; today: { from: string; to: string }; onCurrent: () => void; onLatest: () => void }) {
  const isCurrent = period.id === "custom" && period.from === today.from && period.to === today.to;
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 font-sans">
      <div>
        <h1 className="text-[18px] font-[590] leading-6 text-[#E4E4E7]">{rangeText(period)}</h1>
        <p className={cn("mt-1 text-[13px] leading-5", QUIET)}>
          {isCurrent ? "Last 90 days" : period.label}
          {period.dataEnds ? `. The last sales activity on file is from ${dayText(period.dataEnds)}` : null}
        </p>
      </div>
      {period.dataEnds ? <DashboardToolbarButton onClick={isCurrent ? onLatest : onCurrent}>{isCurrent ? "Back to the latest activity" : "Show the last 90 days"}</DashboardToolbarButton> : null}
    </div>
  );
}

export function SalesActivityPage() {
  useRememberListUrl();
  // The old calendar wrote ?rep=A&rep=B.
  React.useEffect(() => {
    const address = new URL(window.location.href);
    const reps = address.searchParams.getAll("rep");
    if (reps.length < 2) return;
    address.searchParams.set("rep", reps.join(","));
    window.history.replaceState(window.history.state, "", address);
  }, []);
  // The first render may still read the previous page's URL: wait for this page's filters.
  return useUrlReady() ? <SalesList /> : LOADING;
}

const LOADING = <ListSkeleton what="sales activity" look="records" heading tiles={[6, 4]} filterTabs={3} filters={7} cols={7} />;

function SalesList() {
  const canManage = useCanManage();
  const router = useRouter();
  const { askConfirm, dialogs } = useCrmDialogs();
  const [query, setQuery] = useUrlSearch();
  const q = useDebouncedValue(query.trim());
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  const sortDirection = url.dir === "asc" ? ("asc" as const) : ("desc" as const);
  const page = Math.max(1, Number(url.page) || 1);
  const pageSize = Number(url.pageSize) || 25;
  /** Another filter starts at the first page. */
  const filter = (patch: Partial<typeof URL_DEFAULTS>) => setUrl({ ...patch, page: "1" });
  const clear = () => {
    setQuery("");
    filter(NO_FILTERS);
  };

  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  const [draft, setDraft] = React.useState<MoreFilters>(NO_MORE);
  const [savedViewsOpen, setSavedViewsOpen] = React.useState(false);
  const [saveNewViewOpen, setSaveNewViewOpen] = React.useState(false);
  const [createTaskFor, setCreateTaskFor] = React.useState<SalesActivityRow | null>(null);
  const [createTaskBusy, setCreateTaskBusy] = React.useState(false);
  const [createdTask, setCreatedTask] = React.useState<CrmTask | null>(null);
  const [tasksMade, setTasksMade] = React.useState(0);
  const { savedViews, activeViewId, setActiveViewId, createView, deleteView } = useCrmSavedViews("SALES_ACTIVITIES");

  const { lookups, reps, repFilters, customers } = useCrmLookups({ includeLocations: false });
  const [locations, setLocations] = React.useState<SelectOption[]>([]);
  const sitesOf = (filtersOpen ? draft.customerId : "") || url.customerId;
  React.useEffect(() => {
    if (!sitesOf) return;
    let live = true;
    crmApi
      .lookupLocations(undefined, sitesOf)
      .then((res) => live && setLocations((res.data ?? []).map((l) => ({ value: l.id, label: l.code ? `${l.name} (${l.code})` : l.name }))))
      .catch(() => live && setLocations([]));
    return () => {
      live = false;
    };
  }, [sitesOf]);
  const outcomes = lookupOptions(lookups, "activityOutcomes");
  const followUps = lookupOptions(lookups, "followUpStatuses");

  const { rep, ...rest } = Object.fromEntries(FILTER_KEYS.flatMap((key) => (url[key] ? [[key, url[key]]] : []))) as Partial<SalesFilters>;
  const calendar = url.tab === "calendar" && !url.automatic;
  const view = viewOf(url.view);
  const day = /^\d{4}-\d{2}-\d{2}$/.test(url.date) ? url.date : yardTodayYmd();
  const days = calendarDays(view, day);
  const listDates: Record<string, string> = url.period ? { period: url.period } : url.from || url.to ? { ...(url.from ? { from: url.from } : {}), ...(url.to ? { to: url.to } : {}) } : { period: OPENS_ON };
  const filters: Record<string, string> = { ...rest, ...(rep ? { repId: rep } : {}), ...(q ? { q } : {}) };
  // The figures, the choices and the export go by the days on the screen.
  const asked = { ...filters, ...(calendar ? { from: days[0]!, to: days[days.length - 1]! } : listDates) };
  const paging = { page, pageSize, sort: url.sort, direction: sortDirection };
  const list = useRecordData(calendar ? "calendar" : JSON.stringify([asked, paging]), () => (calendar ? new Promise<never>(() => {}) : crmApi.listSalesActivities({ ...asked, ...paging })));
  const figures = useRecordData(JSON.stringify(asked), () => crmApi.salesActivityFilters(asked));
  const reload = () => {
    list.reload();
    figures.reload();
  };
  const rows = (list.data?.items ?? []).map(mapSalesActivityRow);
  const total = list.data?.total ?? 0;
  const filtered = Boolean(q || rep || Object.keys(rest).length);

  const chips = [
    url.customerId ? { id: "customer", label: optionLabel(customers, url.customerId), reset: { customerId: "", locationId: "" } } : null,
    url.locationId ? { id: "location", label: optionLabel(locations, url.locationId), reset: { locationId: "" } } : null,
    url.contactId ? { id: "contact", label: "One contact", reset: { contactId: "" } } : null,
    url.outcome ? { id: "outcome", label: `Outcome: ${optionLabel(outcomes, url.outcome)}`, reset: { outcome: "" } } : null,
    url.followUpStatus ? { id: "followUp", label: `Follow-up: ${optionLabel(followUps, url.followUpStatus)}`, reset: { followUpStatus: "" } } : null,
    url.hasLinkedQuote ? { id: "quote", label: "Has a linked quote", reset: { hasLinkedQuote: "" } } : null,
    url.hasExpenseLogged ? { id: "expense", label: "Has an expense", reset: { hasExpenseLogged: "" } } : null,
  ].flatMap((chip) => chip ?? []);

  const currentView = () => ({
    filters: Object.fromEntries([...FILTER_KEYS, ...DATE_KEYS].map((key) => [key, url[key]])),
    sortField: url.sort,
    sortDirection,
    query,
  });
  const applyView = (payload: unknown) => {
    if (!payload || typeof payload !== "object") return;
    const view = payload as { filters?: Record<string, unknown>; filtersApplied?: boolean; sortField?: string; sortDirection?: string; query?: string };
    setUrl({
      ...(view.filters ? filtersFromView(view.filtersApplied === false ? {} : view.filters) : {}),
      ...(typeof view.sortField === "string" ? { sort: view.sortField } : {}),
      ...(view.sortDirection === "asc" || view.sortDirection === "desc" ? { dir: view.sortDirection } : {}),
      ...(calendar ? {} : { date: "" }),
      page: "1",
    });
    if (typeof view.query === "string") setQuery(view.query);
  };

  async function runExport({ format = "csv", selected, all }: { format?: "csv" | "pdf" | "xlsx"; selected?: boolean; all?: boolean } = {}) {
    try {
      const { data } = await crmApi.exportSalesActivities({
        sort: url.sort,
        direction: sortDirection,
        ...(format === "csv" ? {} : { format }),
        ...(all ? {} : asked),
        ...(selected ? { ids: selectedIds.join(",") } : {}),
      });
      if (format === "pdf" && data.pdf) downloadPdf(data.pdf, data.filename);
      else if (format === "xlsx" && data.xlsx) downloadXlsx(data.xlsx, data.filename);
      else if (format === "csv" && data.csv) downloadCsv(data.csv, data.filename);
      else throw new Error("The export came back empty");
      toastSuccess("Export downloaded");
    } catch (err) {
      toastApiError(err);
    }
  }

  async function handleBulkFollowUp() {
    const followUpAt = new Date(Date.now() + 86_400_000).toISOString();
    const results = await Promise.allSettled(selectedIds.map((id) => crmApi.followUpSalesActivity(id, { followUpAt })));
    const failed = results.filter((r) => r.status === "rejected").length;
    if (failed > 0) toastApiError(new Error(`${failed} follow-up(s) failed`));
    else toastSuccess("Follow-ups logged");
    setSelectedIds([]);
    reload();
  }

  async function handleDeleteActivity(row: SalesActivityRow) {
    const ok = await askConfirm({
      title: "Delete activity?",
      description: `Archive ${row.activityId}? This removes it from the list.`,
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!ok) return;
    try {
      await crmApi.archiveSalesActivity(row.id);
      toastSuccess("Activity deleted");
      reload();
    } catch (err) {
      toastApiError(err);
    }
  }

  async function handleCreateTask(payload: CreateTaskFormPayload) {
    if (!createTaskFor) return;
    setCreateTaskBusy(true);
    try {
      let attachmentUrl: string | undefined;
      let attachmentFileName: string | undefined;
      if (payload.file) {
        const contentBase64 = await fileToBase64(payload.file);
        const uploaded = await crmApi.uploadFile({
          folder: "crm-tasks",
          fileName: payload.file.name,
          mimeType: payload.file.type || undefined,
          contentBase64,
        });
        attachmentUrl = uploaded.data.url;
        attachmentFileName = uploaded.data.fileName;
      }
      const relatedParts = [
        createTaskFor.customer,
        createTaskFor.activityId,
        createTaskFor.linkedQuoteNumber,
      ].filter(Boolean);
      const res = await crmApi.createTask({
        taskType: payload.taskType.trim(),
        title: payload.notes.trim() || payload.taskType.trim(),
        priority: payload.priority,
        dueAt: combineDueAt(payload.dueDate, payload.dueTime),
        reminder: payload.reminder === "NONE" ? undefined : payload.reminder,
        notes: payload.notes.trim() || undefined,
        relatedLabel: payload.relatedTo.trim() || relatedParts.join(" · "),
        salesActivityId: createTaskFor.id,
        customerId: createTaskFor.customerId,
        quoteId: createTaskFor.linkedQuoteId,
        assigneeId: payload.assignedTo,
        attachmentUrl,
        attachmentFileName,
      });
      setCreateTaskFor(null);
      setCreatedTask(res.data);
      setTasksMade((n) => n + 1);
      toastSuccess("Task created");
    } catch (err) {
      toastApiError(err);
    } finally {
      setCreateTaskBusy(false);
    }
  }

  const rowMenu = (row: SalesActivityRow) => [
    { id: "open", label: "Open activity", onSelect: () => router.push(`/crm/sales/${row.id}`) },
    // The client's own log stays as the rep wrote it, and the app's notes as it wrote them.
    ...(row.clientRecord || row.byApp ? [] : [{ id: "edit", label: "Edit", onSelect: () => router.push(`/crm/sales/${row.id}/edit`) }]),
    { id: "create-task", label: "Create follow-up task", onSelect: () => setCreateTaskFor(row) },
    ...(row.linkedQuoteId ? [{ id: "quote", label: "Open linked quote", onSelect: () => router.push(`/crm/quotes/${row.linkedQuoteId}`) }] : []),
    // Typed-name customers have no record to open.
    ...(row.customerId ? [{ id: "customer", label: "Open customer", onSelect: () => router.push(`/crm/accounts/${row.customerId}`) }] : []),
    ...(canManage && !row.clientRecord ? [{ id: "delete", label: "Delete", destructive: true, onSelect: () => void handleDeleteActivity(row) }] : []),
  ];

  const columns: RecordColumn<SalesActivityRow>[] = [
    {
      id: "company",
      header: "Company and contact",
      className: "w-[230px]",
      cell: (row) => (
        <div className="flex items-start gap-3">
          <input
            type="checkbox"
            aria-label={`Select ${row.activityId}`}
            checked={selectedIds.includes(row.id)}
            onChange={(event) => setSelectedIds((ids) => (event.target.checked ? [...ids, row.id] : ids.filter((id) => id !== row.id)))}
            className="mt-0.5 size-4 shrink-0 cursor-pointer accent-[#E4E4E7]"
          />
          <div className="min-w-0">
            <RecordLink href={`/crm/sales/${row.id}`} className={plainLink}>
              {row.byApp ?? (row.customer ? nameCase(row.customer) : row.contact ? personCase(row.contact) : <span className={QUIET}>No company named</span>)}
            </RecordLink>
            {row.byApp && row.customer ? <span className={cn("block", QUIET)}>{nameCase(row.customer)}</span> : null}
            {row.customer && row.contact ? <span className={cn("block", QUIET)}>{personCase(row.contact)}</span> : null}
          </div>
        </div>
      ),
    },
    {
      id: "date",
      header: "Date",
      className: "w-[120px]",
      cell: (row) => (
        <span title={row.activityId}>
          {row.date}
          {row.time ? <span className={cn("block", QUIET)}>{row.time}</span> : null}
        </span>
      ),
    },
    {
      id: "kind",
      header: "Type",
      className: "w-[130px]",
      cell: (row) => (
        <>
          <span className="inline-flex items-center gap-1.5">
            <KindDot kind={wordKind(row.kind)} />
            {row.kind}
          </span>
          {row.purpose ? <span className={cn("block", QUIET)}>{row.purpose}</span> : null}
        </>
      ),
    },
    {
      id: "notes",
      header: url.automatic ? "Message" : "What the rep wrote",
      cell: (row) => (row.notes ? <span className="line-clamp-2" title={plainText(row.notes)}>{plainText(row.notes)}</span> : <span className={QUIET}>No note</span>),
    },
    { id: "rep", header: "Rep", className: "w-[130px]", cell: (row) => (row.rep ? personCase(row.rep) : <span className={QUIET}>Not named</span>) },
    // The columns below are there when a row on the page has something to say in them.
    ...(rows.some((row) => row.result)
      ? [{ id: "result", header: "Result", className: "w-[120px]", cell: (row: SalesActivityRow) => (row.result ? (row.result.label === "Potential" ? `Potential ${row.result.value}` : row.result.value) : <span className={QUIET}>Not given</span>) }]
      : []),
    ...(rows.some((row) => row.followUp)
      ? [{ id: "followUp", header: "Follow up", className: "w-[130px]", cell: (row: SalesActivityRow) => (row.followUp ? <DashboardBadge variant={row.followUp.variant}>{row.followUp.label}</DashboardBadge> : <span className={QUIET}>None</span>) }]
      : []),
  ];

  if ((!list.data && !calendar) || !figures.data) {
    const error = list.error ?? figures.error;
    return (
      <OpsDetailStateGate loading={!error} skeleton={LOADING} error={error ?? undefined} onRetry={reload}>
        {null}
      </OpsDetailStateGate>
    );
  }
  const { choices, period, all } = figures.data;
  const last90 = { from: addDaysYmd(period.today, -89), to: period.today };
  const summary = url.tab === "summary" && !url.automatic;
  const isList = !summary && !calendar;
  /** A figure opens the rows it counts, in the view that is open. */
  const rowsTab = calendar ? "calendar" : "";
  const openTab = (tab: string) => setUrl({ tab: tab === "list" ? "" : tab, ...(tab === "calendar" ? { date: calendarStart(url.date, period.to, period.today) } : {}) });

  return (
    <div data-readable className="space-y-4 bg-shell p-3 sm:p-5">
      {url.automatic ? (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 font-sans">
          <div>
            <h1 className="text-[18px] font-[590] leading-6 text-[#E4E4E7]">Reminders to reps still open</h1>
            <p className={cn("mt-1 text-[13px] leading-5", QUIET)}>The app sent these. They are not sales work, so no sales figure counts them.</p>
          </div>
          <DashboardToolbarButton
            onClick={() => {
              clear();
              filter(NO_DATES);
            }}
          >
            Back to sales activity
          </DashboardToolbarButton>
        </div>
      ) : (
        <>
          {calendar ? (
            <div className="font-sans">
              <h1 className="text-[18px] font-[590] leading-6 text-[#E4E4E7]">{rangeText({ from: days[0]!, to: days[days.length - 1]! })}</h1>
              <p className={cn("mt-1 text-[13px] leading-5", QUIET)}>
                Calls, visits, meetings, emails and tasks of the sales reps. Jobs are on the <RecordLink href="/operations/dispatch">Dispatch Calendar</RecordLink>.
              </p>
            </div>
          ) : (
            <Heading period={period} today={last90} onCurrent={() => filter({ ...NO_DATES, ...last90 })} onLatest={() => filter(NO_DATES)} />
          )}
          {all ? <Figures data={figures.data} url={url} onPick={(patch) => filter({ ...NO_FIGURE, ...patch, tab: rowsTab })} /> : null}
          <DashboardFilterTabs
            ariaLabel="Sales"
            value={summary ? "summary" : calendar ? "calendar" : "list"}
            onChange={openTab}
            tabs={[
              { id: "list", label: "List" },
              { id: "calendar", label: "Calendar" },
              { id: "summary", label: "Summary" },
            ]}
          />
        </>
      )}

      {selectedIds.length && isList ? (
        <DashboardBulkSelectBar
          selectedCount={selectedIds.length}
          actions={
            <>
              {/* A follow-up date is written on the activity itself, and the client's own log stays as it is. */}
              {selectedIds.every((id) => rows.some((row) => row.id === id && !row.clientRecord && !row.byApp)) ? (
                <DashboardToolbarButton onClick={() => void handleBulkFollowUp()}>Follow up tomorrow</DashboardToolbarButton>
              ) : null}
              <DashboardExportMenu
                triggerLabel="Export selected"
                items={[
                  { id: "csv", label: "Selected rows (CSV)", onSelect: () => void runExport({ selected: true }) },
                  { id: "xlsx", label: "Selected rows (Excel)", onSelect: () => void runExport({ format: "xlsx", selected: true }) },
                  { id: "pdf", label: "Selected rows (PDF)", onSelect: () => void runExport({ format: "pdf", selected: true }) },
                ]}
              />
              <DashboardToolbarButton onClick={() => setSelectedIds([])}>Clear selection</DashboardToolbarButton>
            </>
          }
        />
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <DashboardSearchInput
            containerClassName="w-full flex-none sm:w-[280px]"
            aria-label="Search company, contact, rep or notes"
            placeholder="Search company, contact, rep or notes"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              if (page !== 1) setUrl({ page: "1" });
            }}
          />
          {calendar ? null : <PeriodPicker what="activities" period={period} onPick={(pick) => filter({ ...pick, date: "" })} onAll={() => filter({ ...NO_DATES, period: "all" })} />}
          <RepFilter value={url.rep} choices={choices.repId} others={repFilters.filter(({ value }) => calendar || repsIn(url.rep).includes(value.toUpperCase()))} onChange={(next) => filter({ rep: next })} />
          <FilterChoice label="Next step" all="Any next step" value={url.nextAction} choices={choices.nextAction} words={nextStepWords} onChange={(nextAction) => filter({ nextAction })} />
          <DashboardToolbarButton
            leftIcon={<DashboardToolbarIcons.Filter className="shrink-0" />}
            onClick={() => {
              setDraft(Object.fromEntries((Object.keys(NO_MORE) as (keyof MoreFilters)[]).map((key) => [key, url[key]])) as MoreFilters);
              setFiltersOpen(true);
            }}
          >
            More filters
          </DashboardToolbarButton>
          {isList ? (
            <RecordSelect
              label="Sort"
              value={SORTS.some(({ value }) => value === `${url.sort}.${url.dir}`) ? `${url.sort}.${url.dir}` : "activityAt.desc"}
              onChange={(next) => {
                const [sort, dir] = next.split(".");
                setUrl({ sort, dir, page: "1" });
              }}
              options={SORTS}
            />
          ) : null}
          <DashboardExportMenu
            items={[
              { id: "csv", label: "Export this list (CSV)", onSelect: () => void runExport() },
              { id: "xlsx", label: "Export this list (Excel)", onSelect: () => void runExport({ format: "xlsx" }) },
              { id: "pdf", label: "Export this list (PDF)", onSelect: () => void runExport({ format: "pdf" }) },
              { id: "all", label: "Export every activity (CSV)", onSelect: () => void runExport({ all: true }) },
            ]}
          />
          <DashboardToolbarButton onClick={() => setSavedViewsOpen(true)}>Saved views</DashboardToolbarButton>
        </div>
      )}

      {chips.length ? <DashboardFilterChips chips={chips} onRemove={(id) => filter(chips.find((chip) => chip.id === id)?.reset ?? {})} onClearAll={() => filter({ ...NO_MORE, contactId: "" })} /> : null}

      {summary ? (
        <SalesSummary params={asked} version={tasksMade} onPick={(patch) => filter({ ...NO_FIGURE, ...patch, tab: "" })} />
      ) : calendar ? (
        <>
          {filtered ? (
            <div>
              <DashboardToolbarButton onClick={clear}>Clear all filters</DashboardToolbarButton>
            </div>
          ) : null}
          <SalesCalendar
            view={view}
            date={day}
            onMove={setUrl}
            filters={filters}
            customers={customers}
            logins={reps}
            repNames={repFilters.slice(reps.length)}
            onChanged={figures.reload}
          />
        </>
      ) : (
        <>
          {filtered && !url.automatic ? (
            <div className={cn("flex flex-wrap items-center gap-3 font-sans text-[13px] leading-5", QUIET)}>
              <span>{count(total, "activity", "activities")}</span>
              <DashboardToolbarButton onClick={clear}>Clear all filters</DashboardToolbarButton>
            </div>
          ) : null}
          {rows.length ? (
            <>
              {/* Old rows stay readable but dimmed while the next page loads. */}
              <div aria-busy={list.busy} className={cn("overflow-x-auto rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-4 pt-3 sm:px-2 sm:pt-2 transition-opacity", list.busy && "pointer-events-none opacity-50")}>
                <RecordTable
                  label="Sales activity"
                  className="sm:min-w-[1040px]"
                  columns={columns}
                  rows={rows}
                  getKey={(row) => row.id}
                  rowHref={(row) => `/crm/sales/${row.id}`}
                  menu={(row) => <DashboardRowActionMenu items={rowMenu(row)} />}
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
          ) : filtered ? (
            <CrmListEmptyState query={q} filtersActive={Boolean(rep || Object.keys(rest).length)} onClearFilters={() => filter(NO_FILTERS)} onClearSearch={() => setQuery("")} />
          ) : (
            <NothingLogged period={period} onLatest={() => filter(NO_DATES)} />
          )}
        </>
      )}

      <SalesFiltersDrawer
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        value={draft}
        onChange={setDraft}
        onApply={() => filter(draft)}
        onClearAll={() => {
          setDraft(NO_MORE);
          filter(NO_MORE);
        }}
        customers={customers}
        locations={locations}
        outcomes={outcomes}
        followUps={followUps}
      />

      <CreateTaskModal
        open={Boolean(createTaskFor)}
        onClose={() => setCreateTaskFor(null)}
        busy={createTaskBusy}
        defaults={{
          relatedTo: createTaskFor ? [createTaskFor.customer, createTaskFor.activityId, createTaskFor.linkedQuoteNumber].filter(Boolean).join(" · ") : "",
          assignedTo: createTaskFor?.repId ?? "",
          notes: "",
        }}
        reps={reps}
        onCreate={handleCreateTask}
      />
      <TaskCreatedSuccessModal
        open={Boolean(createdTask)}
        task={createdTask}
        onClose={() => setCreatedTask(null)}
        onCreateAnother={() => {
          const row = rows.find((r) => r.id === createdTask?.salesActivityId);
          setCreatedTask(null);
          if (row) setCreateTaskFor(row);
        }}
      />
      {dialogs}

      <DashboardSaveViewsModal
        open={savedViewsOpen}
        onClose={() => setSavedViewsOpen(false)}
        views={savedViews}
        activeViewId={activeViewId}
        onSelectView={(viewId) => {
          setActiveViewId(viewId);
          applyView(savedViews.find((v) => v.id === viewId)?.payload);
        }}
        onSaveNewView={() => setSaveNewViewOpen(true)}
        onViewAction={(viewId, action) => {
          if (action === "delete") void deleteView(viewId);
          const source = savedViews.find((v) => v.id === viewId);
          if (action === "duplicate" && source) void createView(`${source.label} copy`, (source.payload as Record<string, unknown> | undefined) ?? currentView());
        }}
      />
      <DashboardSaveNewViewModal
        open={saveNewViewOpen}
        onClose={() => setSaveNewViewOpen(false)}
        onConfirm={({ name }) => {
          void createView(name, currentView());
        }}
      />
    </div>
  );
}

/** No filter is on, so these dates hold nothing: said with the way to the ones that do. */
function NothingLogged({ period, onLatest }: { period: PeriodInfo; onLatest: () => void }) {
  if (!period.months.length) {
    return <RecordEmpty icon="activity" title="No sales activity yet" later="Calls, visits, emails and meetings the reps log show here." action={{ label: "Log activity", href: "/crm/sales/new" }} />;
  }
  return (
    <RecordEmpty
      icon="activity"
      title="Nothing was logged in these dates"
      why={period.dataEnds ? `The last sales activity on file is from ${dayText(period.dataEnds)}.` : null}
      action={{ label: "Show the latest activity", onClick: onLatest }}
      link={{ label: "Log activity", href: "/crm/sales/new" }}
    />
  );
}
