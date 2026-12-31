"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DashboardSelect,
  DashboardBulkSelectBar,
  DashboardDataTable,
  DashboardDrawer,
  DashboardMenuPopover,
  DashboardPagination,
  DashboardSaveNewViewModal,
  DashboardSaveViewsModal,
  DashboardStatCell,
  DashboardStatGrid,
  DashboardStatRow,
  DashboardToolbarButton,
  cn,
  type DashboardDataTableColumn,
  DashboardDateInput,
} from "@dark-horse-safety/ui";
import {
  downloadCsv,
  hrApi,
  type HrEmployee,
  type HrEmployeeFilterOptions,
  type HrListParams,
} from "@/lib/hr-api";
import { useCrmSavedViews, type CrmSavedViewItem } from "@/lib/use-crm-saved-views";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { useSession } from "@/features/app-shell/session-context";
import { WaitingSignUps } from "@/features/settings/waiting-sign-ups";
import { rangeText } from "@/features/dashboard/period-picker";
import type { DashboardPeriod } from "@/lib/operations-api";
import { useCrmDialogs } from "@/features/crm/use-crm-dialogs";
import {
  OffboardingChecklistModal,
  TerminationConfirmModal,
} from "@/features/hr/employee-offboarding-modals";
import {
  useDebouncedValue,
  useRememberListUrl,
  useUrlParams,
  useUrlReady,
  useUrlSearch,
} from "@/lib/use-url-search";
import { TableSkeleton, TileBones } from "@/features/loading/skeletons";

type SortKey = "name" | "code" | "role" | "status" | "hours";
type EmployeeFilters = {
  status: string;
  role: string;
  crew: string;
  staffType: string;
  supervisorId: string;
  assignedTruck: string;
  certificationHeld: string;
  certExpiringWithinDays: string;
  availableOnDate: string;
  hasOpenTimeEdit: boolean;
  missingBbs: boolean;
  onLeave: boolean;
  unassignedTruck: boolean;
};

const DEFAULT_FILTERS: EmployeeFilters = {
  status: "ANY",
  role: "ANY",
  crew: "ANY",
  // Employees only by default; "Any" adds training-file (TRN-) records.
  staffType: "STAFF",
  supervisorId: "",
  assignedTruck: "ANY",
  certificationHeld: "ANY",
  certExpiringWithinDays: "",
  availableOnDate: "",
  hasOpenTimeEdit: false,
  missingBbs: false,
  onLeave: false,
  unassignedTruck: false,
};

/** Filters, sort and page as they sit in the URL (?status=ACTIVE&sort=hours&page=2), so refresh and Back keep them. */
const URL_DEFAULTS = {
  status: "ANY", role: "ANY", crew: "ANY", type: "STAFF", supervisor: "", truck: "ANY", cert: "ANY",
  certDays: "", availableOn: "", openEdit: "", missingBbs: "", onLeave: "", unassigned: "",
  sort: "name", dir: "asc", page: "1", pageSize: "25",
};
type EmployeeUrlState = typeof URL_DEFAULTS;

function filtersFromUrl(u: EmployeeUrlState): EmployeeFilters {
  return {
    status: u.status, role: u.role, crew: u.crew, staffType: u.type, supervisorId: u.supervisor,
    assignedTruck: u.truck, certificationHeld: u.cert, certExpiringWithinDays: u.certDays,
    availableOnDate: u.availableOn, hasOpenTimeEdit: u.openEdit === "true", missingBbs: u.missingBbs === "true",
    onLeave: u.onLeave === "true", unassignedTruck: u.unassigned === "true",
  };
}

function filtersToUrl(f: EmployeeFilters): Partial<EmployeeUrlState> {
  const flag = (b: boolean) => (b ? "true" : "");
  return {
    status: f.status, role: f.role, crew: f.crew, type: f.staffType, supervisor: f.supervisorId,
    truck: f.assignedTruck, cert: f.certificationHeld, certDays: f.certExpiringWithinDays,
    availableOn: f.availableOnDate, openEdit: flag(f.hasOpenTimeEdit), missingBbs: flag(f.missingBbs),
    onLeave: flag(f.onLeave), unassigned: flag(f.unassignedTruck), page: "1",
  };
}

const SORT_KEYS: SortKey[] = ["name", "code", "role", "status", "hours"];

/**
 * The list request for a list URL's search string (?q=…&status=…). The detail and edit pages use it with the list
 * URL they came from, so Previous / Next follow the list's filters and sort.
 */
export function employeeListParams(search: string): HrListParams {
  const params = new URLSearchParams(search);
  const u = Object.fromEntries(
    Object.entries(URL_DEFAULTS).map(([k, d]) => [k, params.get(k) ?? d]),
  ) as EmployeeUrlState;
  const f = filtersFromUrl(u);
  const any = (v: string) => (v && v !== "ANY" ? v : undefined);
  return {
    q: params.get("q")?.trim() || undefined,
    page: Math.max(1, Number(u.page) || 1),
    pageSize: Number(u.pageSize) || 25,
    sort: SORT_KEYS.includes(u.sort as SortKey) ? u.sort : "name",
    direction: u.dir === "desc" ? "desc" : "asc",
    status: any(f.status),
    role: any(f.role),
    crew: any(f.crew),
    staffType: f.staffType,
    supervisorId: f.supervisorId || undefined,
    assignedTruck: any(f.assignedTruck),
    certificationHeld: any(f.certificationHeld),
    certExpiringWithinDays: f.certExpiringWithinDays || undefined,
    availableOnDate: f.availableOnDate || undefined,
    hasOpenTimeEdit: f.hasOpenTimeEdit ? "true" : undefined,
    missingBbs: f.missingBbs ? "true" : undefined,
    onLeave: f.onLeave ? "true" : undefined,
    unassignedTruck: f.unassignedTruck ? "true" : undefined,
  };
}

const VIEW_PRESETS: CrmSavedViewItem[] = [
  {
    id: "__preset_active_techs",
    label: "Active Technicians",
    builtin: true,
    payload: { filters: { ...DEFAULT_FILTERS, status: "ACTIVE" } },
  },
  {
    id: "__preset_certs_60d",
    label: "Certificates Expiring 60D",
    builtin: true,
    payload: {
      filters: { ...DEFAULT_FILTERS, certExpiringWithinDays: "60" },
    },
  },
  {
    id: "__preset_on_leave",
    label: "On Leave",
    builtin: true,
    payload: { filters: { ...DEFAULT_FILTERS, onLeave: true } },
  },
  {
    id: "__preset_unassigned",
    label: "Unassigned To A Truck",
    builtin: true,
    payload: { filters: { ...DEFAULT_FILTERS, unassignedTruck: true } },
  },
];

function SearchIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="11" cy="11" r="6.5" stroke="currentColor" strokeWidth="1.75" />
      <path d="M16 16l4 4" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
    </svg>
  );
}

function FilterCheckIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M5 12.5 9.5 17 19 7.5"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SortIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M8 6v12M5 9l3-3 3 3M16 18V6M13 15l3 3 3-3"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ExportGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M12 4v10M8 10l4 4 4-4M5 18h14"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function DocIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M7 3h7l5 5v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z"
        stroke="currentColor"
        strokeWidth="1.75"
      />
      <path d="M14 3v5h5" stroke="currentColor" strokeWidth="1.75" />
    </svg>
  );
}

function PlusPersonIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
      <circle cx="9" cy="7" r="3.5" stroke="currentColor" strokeWidth="1.75" />
      <path d="M19 8v6M16 11h6" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
    </svg>
  );
}

function KebabIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="5" r="1.5" fill="currentColor" />
      <circle cx="12" cy="12" r="1.5" fill="currentColor" />
      <circle cx="12" cy="19" r="1.5" fill="currentColor" />
    </svg>
  );
}

function statusTone(status: string) {
  const s = status.toUpperCase();
  if (s === "ACTIVE") return "bg-[#173404] text-[#C0DD97]";
  if (s === "NEED_REVIEW") return "bg-[#412402] text-[#FAC775]";
  if (s === "NO_RECENT_PAYCHECK") return "bg-[#2A2A2F] text-[#C4C4CC]";
  return "bg-[#2F0D68] text-[#C4B1FF]";
}

function certTone(tone: string) {
  const t = tone.toLowerCase();
  if (t === "none") return "bg-[#173404] text-[#C0DD97]";
  if (t === "warning") return "bg-[#412402] text-[#FAC775]";
  if (t === "error") return "bg-[#460809] text-[#FF8589]";
  return "bg-[#2A2A2F] text-[#C4C4CC]";
}

function bbsTone(bbs: string) {
  const b = bbs.toUpperCase();
  if (b === "SUBMITTED") return "bg-[#173404] text-[#C0DD97]";
  if (b === "PENDING") return "bg-[#412402] text-[#FAC775]";
  if (b === "MISSING") return "bg-[#460809] text-[#FF8589]";
  return "bg-[#2A2A2F] text-[#C4C4CC]";
}

function Toggle({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative h-6 w-11 rounded-full transition-colors",
        checked ? "bg-[#22C55E]" : "bg-[#27272A]",
      )}
    >
      <span
        className={cn(
          "absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white transition-transform",
          checked && "translate-x-5",
        )}
      />
    </button>
  );
}

function FieldSelect({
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
    <label className="flex items-center justify-between gap-3 py-2.5">
      <span className="shrink-0 font-sans text-[12px] uppercase text-[#E4E4E7]">
        {label}
      </span>
      <DashboardSelect
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-9 min-w-[140px] max-w-[180px] rounded-lg border-0 bg-[#18181B] px-3 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none"
      >
        {options.map((o) => (
          <option key={o.value || o.label} value={o.value}>
            {o.label}
          </option>
        ))}
      </DashboardSelect>
    </label>
  );
}

export function EmployeesPage() {
  const router = useRouter();
  const { askPrompt, dialogs } = useCrmDialogs();
  const saved = useCrmSavedViews("EMPLOYEES");
  const { user } = useSession();
  // Employee writes are admins and supervisors only (the API refuses others too).
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [rows, setRows] = React.useState<HrEmployee[]>([]);
  const [total, setTotal] = React.useState(0);
  const [search, setSearch] = useUrlSearch();
  // Starts at the URL's search, so a reload asks once with it (no unfiltered flash).
  const debouncedQ = useDebouncedValue(search.trim(), 250);
  // Filters, sort and page live in the URL, so refresh, Back and shared links keep them.
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  const urlReady = useUrlReady();
  useRememberListUrl();
  const filters = React.useMemo(() => filtersFromUrl(url), [url]);
  const setFilters = (f: EmployeeFilters) => setUrl(filtersToUrl(f));
  const sortKey: SortKey = SORT_KEYS.includes(url.sort as SortKey) ? (url.sort as SortKey) : "name";
  const sortDir: "asc" | "desc" = url.dir === "desc" ? "desc" : "asc";
  const setSort = (sort: SortKey, dir: "asc" | "desc") => setUrl({ sort, dir, page: "1" });
  const page = Math.max(1, Number(url.page) || 1);
  const pageSize = Number(url.pageSize) || 25;
  const setPage = (p: number) => setUrl({ page: String(p) });
  const [draftFilters, setDraftFilters] =
    React.useState<EmployeeFilters>(DEFAULT_FILTERS);
  const [filterOpen, setFilterOpen] = React.useState(false);
  const [sortOpen, setSortOpen] = React.useState(false);
  const [exportOpen, setExportOpen] = React.useState(false);
  const [viewsOpen, setViewsOpen] = React.useState(false);
  const [saveNewOpen, setSaveNewOpen] = React.useState(false);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [rowMenuId, setRowMenuId] = React.useState<string | null>(null);
  const [offboardOpen, setOffboardOpen] = React.useState(false);
  const [terminateOpen, setTerminateOpen] = React.useState(false);
  const [offboardEmployeeId, setOffboardEmployeeId] = React.useState<
    string | null
  >(null);
  const [reloadKey, setReloadKey] = React.useState(0);
  const [options, setOptions] = React.useState<HrEmployeeFilterOptions | null>(
    null,
  );
  const [kpiLoaded, setKpiLoaded] = React.useState(false);
  const [kpi, setKpi] = React.useState({
    active: 0,
    activeDelta: 0,
    period: null as DashboardPeriod | null,
    hoursThisCycle: 0,
    hoursAvg: 0,
    pendingRequests: 0,
    pendingEdits: 0,
    pendingTimeOff: 0,
    trainingFlags: 0,
    trainingFlagsMeta: "Clear",
  });

  const sortRef = React.useRef<HTMLButtonElement>(null);
  const exportRef = React.useRef<HTMLButtonElement>(null);
  const rowMenuRef = React.useRef<HTMLButtonElement>(null);

  // A new search goes back to page 1 (not on the first render, which keeps the URL's page).
  const lastQ = React.useRef(debouncedQ);
  React.useEffect(() => {
    if (lastQ.current === debouncedQ) return;
    lastQ.current = debouncedQ;
    if (page !== 1) setUrl({ page: "1" });
  }, [debouncedQ, page, setUrl]);

  // Filter options once per visit.
  React.useEffect(() => {
    void hrApi.employeeFilterOptions().then((res) => setOptions(res.data)).catch(() => null);
  }, []);

  // KPIs do not depend on the filters: once per visit, and again after a change.
  React.useEffect(() => {
    let cancelled = false;
    void hrApi
      .employeesKpi()
      .then((res) => {
        if (cancelled) return;
        setKpi({
          active: res.data.active ?? 0,
          activeDelta: res.data.activeDelta ?? 0,
          period: res.data.period ?? null,
          hoursThisCycle: res.data.hoursThisCycle ?? 0,
          hoursAvg: res.data.hoursAvg ?? 0,
          pendingRequests: res.data.pendingRequests ?? 0,
          pendingEdits: res.data.pendingEdits ?? 0,
          pendingTimeOff: res.data.pendingTimeOff ?? 0,
          trainingFlags: res.data.trainingFlags ?? 0,
          trainingFlagsMeta: res.data.trainingFlagsMeta ?? "Clear",
        });
      })
      .catch(toastApiError)
      .finally(() => setKpiLoaded(true));
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const listQuery = React.useMemo(() => {
    const params = new URLSearchParams(
      Object.entries(url).filter(([k, v]) => v !== URL_DEFAULTS[k as keyof EmployeeUrlState]),
    );
    if (debouncedQ) params.set("q", debouncedQ);
    return params.toString();
  }, [url, debouncedQ]);

  // One request per change; a late answer for an older query is dropped.
  const requestId = React.useRef(0);
  const load = React.useCallback(async () => {
    if (!urlReady) return;
    const id = ++requestId.current;
    setLoading(true);
    try {
      const res = await hrApi.listEmployees(employeeListParams(listQuery));
      if (id !== requestId.current) return;
      setRows(res.data.items ?? []);
      setTotal(res.data.total ?? 0);
    } catch (err) {
      if (id !== requestId.current) return;
      toastApiError(err);
      setRows([]);
      setTotal(0);
    } finally {
      if (id === requestId.current) setLoading(false);
    }
    // reloadKey: reload after an edit made from this page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listQuery, reloadKey, urlReady]);

  React.useEffect(() => {
    void load();
  }, [load]);

  useSetHeaderActions(
    canManage ? (
      <DashboardToolbarButton
        variant="primary"
        leftIcon={<PlusPersonIcon />}
        onClick={() => router.push("/hr/employees/new")}
      >
        Add Employee
      </DashboardToolbarButton>
    ) : null,
    [router, canManage],
  );

  function toggleSelect(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelectAll() {
    if (selected.size === rows.length) {
      setSelected(new Set());
      return;
    }
    setSelected(new Set(rows.map((r) => r.id)));
  }

  /** Every employee matching the filters, built by the API (not just this page). */
  async function exportAll() {
    setBusy(true);
    try {
      const res = await hrApi.exportEmployees(employeeListParams(listQuery));
      downloadCsv(res.data.csv, res.data.filename);
      toastSuccess(`Exported ${res.data.count} rows`);
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  /** The selected rows (selection is per page). */
  function handleExport() {
    const source = rows.filter((r) => selected.has(r.id));
    const header = [
      "Name",
      "Code",
      "Role",
      "Status",
      "Supervisor",
      "Truck",
      "Hours",
      "Certs",
      "BBS",
    ];
    const lines = source.map((r) =>
      [
        r.name,
        r.code,
        r.roleTitle,
        r.status,
        r.supervisor?.name ?? "",
        r.assignedTruck ?? "",
        r.hoursThisCycle,
        r.certExpiringLabel,
        r.bbsThisWeek,
      ]
        // A leading = + - @ would run as a formula in a spreadsheet.
        .map((v) => `"${String(v).replace(/^[=+\-@]/, "'$&").replace(/"/g, '""')}"`)
        .join(","),
    );
    downloadCsv([header.join(","), ...lines].join("\n"), "employees.csv");
    toastSuccess("Export downloaded");
  }

  async function bulkAssign(kind: "crew" | "supervisor" | "training") {
    const ids = [...selected];
    if (!ids.length) return;
    setBusy(true);
    try {
      if (kind === "crew") {
        const crew = await askPrompt({
          title: "Assign Crew",
          label: "Crew",
          placeholder: "Alpha",
          confirmLabel: "Assign",
        });
        if (crew == null) return;
        await hrApi.bulkAssignEmployees({ ids, crew: crew.trim() });
      } else if (kind === "supervisor") {
        const supervisorId = await askPrompt({
          title: "Assign Supervisor",
          label: "Supervisor ID",
          placeholder: "Enter supervisor ID",
          confirmLabel: "Assign",
        });
        if (supervisorId == null) return;
        await hrApi.bulkAssignEmployees({
          ids,
          supervisorId: supervisorId.trim(),
        });
      } else {
        const training = await askPrompt({
          title: "Assign Training",
          label: "Certification",
          placeholder: "H2S",
          confirmLabel: "Assign",
        });
        if (training == null) return;
        await hrApi.bulkAssignEmployees({
          ids,
          trainingLabel: training.trim(),
        });
      }
      toastSuccess("Assignment updated");
      setSelected(new Set());
      setReloadKey((k) => k + 1);
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  function applyViewPayload(payload: unknown) {
    const p = (payload ?? {}) as {
      filters?: Partial<EmployeeFilters>;
      onLeave?: boolean;
      unassignedTruck?: boolean;
      q?: string;
      sort?: SortKey;
      direction?: "asc" | "desc";
    };
    // Views saved before these two were filters kept them beside the filters.
    const next = {
      ...DEFAULT_FILTERS,
      ...(p.filters ?? {}),
      ...(p.onLeave ? { onLeave: true } : {}),
      ...(p.unassignedTruck ? { unassignedTruck: true } : {}),
    };
    setUrl({
      ...filtersToUrl(next),
      ...(p.sort && SORT_KEYS.includes(p.sort) ? { sort: p.sort } : {}),
      ...(p.direction ? { dir: p.direction } : {}),
    });
    setDraftFilters(next);
    if (p.q != null) setSearch(p.q);
  }

  const allViews = React.useMemo(
    () => [...VIEW_PRESETS, ...saved.savedViews],
    [saved.savedViews],
  );

  // While the current pay cycle is empty, the hours are those of the latest worked one: say which.
  const hoursLabel = !kpi.period || kpi.period.isCurrent ? "Hours This Cycle" : `Hours ${rangeText({ from: kpi.period.startDate.slice(0, 10), to: kpi.period.endDate.slice(0, 10) })}`;
  const columns = React.useMemo<DashboardDataTableColumn<HrEmployee>[]>(
    () => [
      {
        id: "select",
        header: (
          <input
            type="checkbox"
            checked={rows.length > 0 && selected.size === rows.length}
            onChange={toggleSelectAll}
            aria-label="Select all"
          />
        ),
        className: "w-10",
        cell: (row) => (
          <input
            type="checkbox"
            checked={selected.has(row.id)}
            onChange={() => toggleSelect(row.id)}
            aria-label={`Select ${row.name}`}
            onClick={(e) => e.stopPropagation()}
          />
        ),
      },
      {
        id: "name",
        header: "Name",
        className: "min-w-[160px]",
        cell: (row) => (
          <button
            type="button"
            className="min-w-0 text-left"
            onClick={() => router.push(`/hr/employees/${row.id}`)}
          >
            <p className="whitespace-nowrap font-sans text-[13px] uppercase text-[#E4E4E7] underline decoration-[#52525B] underline-offset-2">
              {row.name}
            </p>
            <span className="mt-1 block font-sans text-[12px] uppercase text-[#A1A1AA]">
              {row.code}
            </span>
          </button>
        ),
      },
      {
        id: "role",
        header: "Role",
        className: "min-w-[140px]",
        cell: (row) => (
          // Long roles wrap, so Hours, Certs and BBS fit at 1280 px without the table scrolling.
          <span className="block font-sans text-[13px] uppercase text-[#E4E4E7]">
            {row.roleTitle || "—"}
          </span>
        ),
      },
      {
        id: "status",
        header: "Status",
        className: "min-w-[90px]",
        cell: (row) => (
          <span
            className={cn(
              "inline-flex rounded-md px-2 py-0.5 font-sans text-[12px] uppercase",
              statusTone(row.status),
            )}
          >
            {row.status.replaceAll("_", " ")}
          </span>
        ),
      },
      {
        id: "supervisor",
        header: "Supervisor",
        className: "min-w-[120px]",
        cell: (row) => (
          <span className="font-sans text-[13px] uppercase text-[#E4E4E7]">
            {row.supervisor?.name ?? "—"}
          </span>
        ),
      },
      {
        id: "truck",
        header: "Assigned Truck",
        className: "min-w-[90px]",
        cell: (row) => (
          <span className="font-sans text-[13px] uppercase text-[#E4E4E7]">
            {row.assignedTruck ?? "Unassigned"}
          </span>
        ),
      },
      {
        id: "hours",
        header: kpi.period?.isCurrent === false ? "Hours" : "Hours This Cycle",
        className: "min-w-[90px]",
        cell: (row) => (
          <span className="font-sans text-[13px] uppercase tabular-nums text-[#E4E4E7]">
            {row.hoursThisCycle ? `${row.hoursThisCycle.toFixed(1)} Hrs` : "None"}
          </span>
        ),
      },
      {
        id: "certs",
        header: "Certs Expiring",
        className: "min-w-[90px]",
        cell: (row) => (
          <span
            className={cn(
              "inline-flex rounded-md px-2 py-0.5 font-sans text-[12px] uppercase",
              certTone(row.certExpiringTone),
            )}
          >
            {row.certExpiringLabel}
          </span>
        ),
      },
      {
        id: "bbs",
        header: "BBS This Week",
        className: "min-w-[90px]",
        cell: (row) => (
          <span
            className={cn(
              "inline-flex rounded-md px-2 py-0.5 font-sans text-[12px] uppercase",
              bbsTone(row.bbsThisWeek),
            )}
          >
            {row.bbsThisWeek}
          </span>
        ),
      },
      {
        id: "actions",
        header: "",
        className: "w-12",
        cell: (row) => (
          <button
            type="button"
            aria-label="Row actions"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#A1A1AA] hover:bg-[#27272A] hover:text-[#E4E4E7]"
            onClick={(e) => {
              e.stopPropagation();
              rowMenuRef.current = e.currentTarget;
              setRowMenuId((id) => (id === row.id ? null : row.id));
            }}
          >
            <KebabIcon />
          </button>
        ),
      },
    ],
    [rows, selected, router, kpi.period],
  );

  const rowMenu = rows.find((r) => r.id === rowMenuId) ?? null;

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      {user?.role?.toUpperCase() === "ADMIN" ? <WaitingSignUps /> : null}
      {kpiLoaded ? (
        <DashboardStatGrid>
          <DashboardStatRow columns={4}>
            <DashboardStatCell
              title="Active"
              value={String(kpi.active)}
              meta={`+${kpi.activeDelta} This Month`}
              icon="document"
            />
            <DashboardStatCell
              title={hoursLabel}
              value={kpi.hoursThisCycle.toFixed(1)}
              meta={`Per Tech Avg ${kpi.hoursAvg.toFixed(1)}H`}
              icon="time"
            />
            <DashboardStatCell
              title="Pending Requests"
              value={String(kpi.pendingRequests)}
              meta={`${kpi.pendingEdits} Edits · ${kpi.pendingTimeOff} Time Off`}
              icon="folder"
            />
            <DashboardStatCell
              title="Training Flags"
              value={String(kpi.trainingFlags)}
              meta={kpi.trainingFlagsMeta}
              icon="lightning"
            />
          </DashboardStatRow>
        </DashboardStatGrid>
      ) : (
        <TileBones kind="list" count={4} icons />
      )}

      {selected.size > 0 ? (
        <DashboardBulkSelectBar
          selectedCount={selected.size}
          actions={
            <>
              <DashboardToolbarButton
                disabled={busy}
                onClick={handleExport}
              >
                Export
              </DashboardToolbarButton>
              {canManage ? (
                <>
                  <DashboardToolbarButton
                    disabled={busy}
                    onClick={() => void bulkAssign("training")}
                  >
                    Assign Training
                  </DashboardToolbarButton>
                  <DashboardToolbarButton
                    disabled={busy}
                    onClick={() => void bulkAssign("crew")}
                  >
                    Assign Crew
                  </DashboardToolbarButton>
                  <DashboardToolbarButton
                    disabled={busy}
                    onClick={() => void bulkAssign("supervisor")}
                  >
                    Assign Supervisor
                  </DashboardToolbarButton>
                </>
              ) : null}
            </>
          }
        />
      ) : (
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1 sm:max-w-[280px]">
          <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[#A1A1AA]">
            <SearchIcon />
          </span>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search Name, Employee ID, E…"
            className="h-8 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] pr-3 pl-9 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none placeholder:text-[#A1A1AA]"
          />
        </div>
        <DashboardToolbarButton
          leftIcon={<FilterCheckIcon />}
          onClick={() => {
            setDraftFilters(filters);
            setFilterOpen(true);
          }}
        >
          Filter
        </DashboardToolbarButton>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <div className="relative">
            <DashboardToolbarButton
              ref={sortRef}
              leftIcon={<SortIcon />}
              showChevron
              onClick={() => setSortOpen((o) => !o)}
            >
              Sort:{" "}
              {sortKey === "name"
                ? sortDir === "asc" ? "Name (A-Z)" : "Name (Z-A)"
                : sortKey === "hours"
                  ? "Hours"
                  : sortKey === "status"
                    ? "Status"
                    : sortKey === "role"
                      ? "Role"
                      : "Code"}
            </DashboardToolbarButton>
            <DashboardMenuPopover
              open={sortOpen}
              onClose={() => setSortOpen(false)}
              anchorRef={sortRef}
              align="right"
              className="min-w-[180px]"
              items={[
                {
                  id: "name",
                  label: "Name (A-Z)",
                  onSelect: () => setSort("name", "asc"),
                },
                {
                  id: "hours",
                  label: hoursLabel,
                  onSelect: () => setSort("hours", "desc"),
                },
                {
                  id: "status",
                  label: "Status",
                  onSelect: () => setSort("status", "asc"),
                },
                {
                  id: "role",
                  label: "Role",
                  onSelect: () => setSort("role", "asc"),
                },
                {
                  id: "code",
                  label: "Employee Code",
                  onSelect: () => setSort("code", "asc"),
                },
                {
                  id: "direction",
                  label: sortDir === "asc" ? "Reverse (Descending)" : "Reverse (Ascending)",
                  onSelect: () => setSort(sortKey, sortDir === "asc" ? "desc" : "asc"),
                },
              ]}
            />
          </div>
          <DashboardToolbarButton
            leftIcon={<DocIcon />}
            onClick={() => router.push("/hr/payroll")}
          >
            Payroll
          </DashboardToolbarButton>
          <div className="relative">
            <DashboardToolbarButton
              ref={exportRef}
              leftIcon={<ExportGlyph />}
              showChevron
              onClick={() => setExportOpen((o) => !o)}
            >
              Export
            </DashboardToolbarButton>
            <DashboardMenuPopover
              open={exportOpen}
              onClose={() => setExportOpen(false)}
              anchorRef={exportRef}
              align="right"
              className="min-w-[180px]"
              items={[
                { id: "csv", label: "Export CSV", onSelect: () => void exportAll() },
                {
                  id: "views",
                  label: "Save View",
                  onSelect: () => setViewsOpen(true),
                },
              ]}
            />
          </div>
        </div>
      </div>
      )}

      {loading && rows.length === 0 ? (
        <TableSkeleton what="employees" cols={columns.length} records={false} />
      ) : (
        <div className={cn("space-y-5 transition-opacity", loading && "opacity-60")} aria-busy={loading}>
          <DashboardDataTable
            columns={columns}
            rows={rows}
            getRowId={(r) => r.id}
            emptyMessage="No employees found"
            onRowClick={(row) => router.push(`/hr/employees/${row.id}`)} rowHref={(row) => `/hr/employees/${row.id}`}
          />
          <DashboardPagination
            page={page}
            pageSize={pageSize}
            total={total}
            onPageChange={setPage}
            onPageSizeChange={(size) => setUrl({ pageSize: String(size), page: "1" })}
          />
        </div>
      )}

      <DashboardDrawer
        open={filterOpen}
        onClose={() => setFilterOpen(false)}
        title="Filters"
        widthClassName="max-w-[420px]"
        footer={
          <div className="flex items-center justify-between gap-2">
            <DashboardToolbarButton onClick={() => setFilterOpen(false)}>
              Close
            </DashboardToolbarButton>
            <div className="flex gap-2">
              <DashboardToolbarButton
                onClick={() => {
                  setDraftFilters(DEFAULT_FILTERS);
                  setFilters(DEFAULT_FILTERS);
                  setFilterOpen(false);
                }}
              >
                Clear All
              </DashboardToolbarButton>
              <DashboardToolbarButton
                variant="primary"
                onClick={() => {
                  setFilters(draftFilters);
                  setFilterOpen(false);
                }}
              >
                Apply
              </DashboardToolbarButton>
            </div>
          </div>
        }
      >
        <div className="divide-y divide-[#27272A] px-1">
          <FieldSelect
            label="Status"
            value={draftFilters.status}
            options={options?.statuses ?? [{ value: "ANY", label: "Any" }]}
            onChange={(v) => setDraftFilters((f) => ({ ...f, status: v }))}
          />
          <FieldSelect
            label="Role"
            value={draftFilters.role}
            options={options?.roles ?? [{ value: "ANY", label: "Any" }]}
            onChange={(v) => setDraftFilters((f) => ({ ...f, role: v }))}
          />
          {(options?.crews.length ?? 0) > 1 ? (
            <FieldSelect
              label="Crew"
              value={draftFilters.crew}
              options={options?.crews ?? [{ value: "ANY", label: "Any" }]}
              onChange={(v) => setDraftFilters((f) => ({ ...f, crew: v }))}
            />
          ) : null}
          <FieldSelect
            label="Type"
            value={draftFilters.staffType}
            options={[
              { value: "ANY", label: "Any" },
              { value: "STAFF", label: "Payroll staff" },
              { value: "NOT_ON_PAYROLL", label: "Listed, not on payroll" },
            ]}
            onChange={(v) => setDraftFilters((f) => ({ ...f, staffType: v }))}
          />
          <FieldSelect
            label="Supervisor"
            value={draftFilters.supervisorId}
            options={options?.supervisors ?? [{ value: "", label: "Any" }]}
            onChange={(v) =>
              setDraftFilters((f) => ({ ...f, supervisorId: v }))
            }
          />
          <FieldSelect
            label="Assigned Truck"
            value={draftFilters.assignedTruck}
            options={options?.trucks ?? [{ value: "ANY", label: "Any" }]}
            onChange={(v) =>
              setDraftFilters((f) => ({ ...f, assignedTruck: v }))
            }
          />
          {(options?.certifications.length ?? 0) > 1 ? (
            <FieldSelect
              label="Certification Held"
              value={draftFilters.certificationHeld}
              options={
                options?.certifications ?? [{ value: "ANY", label: "Any" }]
              }
              onChange={(v) =>
                setDraftFilters((f) => ({ ...f, certificationHeld: v }))
              }
            />
          ) : null}
          <label className="flex items-center justify-between gap-3 py-2.5">
            <span className="font-sans text-[12px] uppercase text-[#E4E4E7]">
              Certification Expiring Within N Days
            </span>
            <input
              value={draftFilters.certExpiringWithinDays}
              onChange={(e) =>
                setDraftFilters((f) => ({
                  ...f,
                  certExpiringWithinDays: e.target.value,
                }))
              }
              className="h-9 w-[100px] rounded-lg border-0 bg-[#18181B] px-3 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none"
            />
          </label>
          <label className="flex items-center justify-between gap-3 py-2.5">
            <span className="font-sans text-[12px] uppercase text-[#E4E4E7]">
              Available On A Date
            </span>
            <DashboardDateInput
              value={draftFilters.availableOnDate}
              onChange={(e) =>
                setDraftFilters((f) => ({
                  ...f,
                  availableOnDate: e.target.value,
                }))
              }
              className="h-9 rounded-lg border-0 bg-[#18181B] px-3 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none"
            />
          </label>
          <label className="flex items-center justify-between gap-3 py-2.5">
            <span className="font-sans text-[12px] uppercase text-[#E4E4E7]">
              Has Open Time Edit
            </span>
            <Toggle
              checked={draftFilters.hasOpenTimeEdit}
              onChange={(v) =>
                setDraftFilters((f) => ({ ...f, hasOpenTimeEdit: v }))
              }
            />
          </label>
          {(
            [
              ["missingBbs", "Missing BBS"],
              ["onLeave", "On Leave Today"],
              ["unassignedTruck", "Unassigned To A Truck"],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="flex items-center justify-between gap-3 py-2.5">
              <span className="font-sans text-[12px] uppercase text-[#E4E4E7]">{label}</span>
              <Toggle
                checked={draftFilters[key]}
                onChange={(v) => setDraftFilters((f) => ({ ...f, [key]: v }))}
              />
            </label>
          ))}
        </div>
      </DashboardDrawer>

      <DashboardSaveViewsModal
        open={viewsOpen}
        onClose={() => setViewsOpen(false)}
        views={allViews}
        activeViewId={saved.activeViewId}
        onSelectView={(id) => {
          saved.setActiveViewId(id);
          const view = allViews.find((v) => v.id === id);
          applyViewPayload(view?.payload);
          setViewsOpen(false);
        }}
        onSaveNewView={() => {
          setViewsOpen(false);
          setSaveNewOpen(true);
        }}
        onViewAction={(id, action) => {
          if (action === "delete") void saved.deleteView(id);
        }}
      />

      <DashboardSaveNewViewModal
        open={saveNewOpen}
        onClose={() => setSaveNewOpen(false)}
        onConfirm={({ name }) => {
          void saved.createView(name, {
            filters,
            q: debouncedQ,
            sort: sortKey,
            direction: sortDir,
          });
          setSaveNewOpen(false);
        }}
      />

      <DashboardMenuPopover
        open={Boolean(rowMenu)}
        onClose={() => setRowMenuId(null)}
        anchorRef={rowMenuRef}
        align="right"
        className="min-w-[240px]"
        items={
          rowMenu
            ? [
                // Writes: admins and supervisors only.
                ...(canManage ? [{
                  id: "truck",
                  label: "Assign Truck",
                  onSelect: () => {
                    void (async () => {
                      const truck = await askPrompt({
                        title: "Assign Truck",
                        label: "Truck ID",
                        placeholder: "TRK-14",
                        confirmLabel: "Assign",
                      });
                      if (truck == null) return;
                      try {
                        await hrApi.updateEmployee(rowMenu.id, {
                          assignedTruck: truck.trim() || null,
                        });
                        toastSuccess("Truck assigned");
                        setReloadKey((k) => k + 1);
                      } catch (err) {
                        toastApiError(err);
                      }
                    })();
                  },
                },
                {
                  id: "supervisor",
                  label: "Assign Supervisor",
                  onSelect: () => {
                    void (async () => {
                      const supervisorId = await askPrompt({
                        title: "Assign Supervisor",
                        label: "Supervisor employee ID",
                        placeholder: options?.supervisors[1]?.value ?? "",
                        confirmLabel: "Assign",
                      });
                      if (supervisorId == null) return;
                      try {
                        await hrApi.updateEmployee(rowMenu.id, {
                          supervisorId: supervisorId.trim() || null,
                        });
                        toastSuccess("Supervisor assigned");
                        setReloadKey((k) => k + 1);
                      } catch (err) {
                        toastApiError(err);
                      }
                    })();
                  },
                },
                {
                  id: "add-training",
                  label: "Add Training Record",
                  onSelect: () => {
                    void (async () => {
                      const cert = await askPrompt({
                        title: "Add Training Record",
                        label: "Certification",
                        placeholder: "H2S",
                        confirmLabel: "Add",
                      });
                      if (cert == null) return;
                      try {
                        await hrApi.addEmployeeTraining(rowMenu.id, {
                          name: cert.trim(),
                        });
                        toastSuccess("Training recorded");
                        setReloadKey((k) => k + 1);
                      } catch (err) {
                        toastApiError(err);
                      }
                    })();
                  },
                },
                {
                  id: "reset-password",
                  label: "Reset Password",
                  onSelect: () => {
                    void (async () => {
                      try {
                        const res = await hrApi.resetEmployeePassword(
                          rowMenu.id,
                        );
                        toastSuccess(res.data.message);
                      } catch (err) {
                        toastApiError(err);
                      }
                    })();
                  },
                }] : []),
                {
                  id: "preview",
                  label: "Preview As This User",
                  onSelect: () => {
                    toastSuccess(
                      `Preview mode · ${rowMenu.name} (session scoped)`,
                    );
                    router.push(`/hr/employees/${rowMenu.id}`);
                  },
                },
                {
                  id: "print",
                  label: "Print Profile",
                  onSelect: () => {
                    router.push(`/hr/employees/${rowMenu.id}?print=1`);
                  },
                },
                ...(canManage ? [{
                  id: "offboard",
                  label: "Start Offboarding",
                  destructive: true,
                  onSelect: () => {
                    setOffboardEmployeeId(rowMenu.id);
                    setOffboardOpen(true);
                  },
                }] : []),
              ]
            : []
        }
      />

      <OffboardingChecklistModal
        open={offboardOpen}
        employeeId={offboardEmployeeId}
        onClose={() => {
          setOffboardOpen(false);
          setOffboardEmployeeId(null);
        }}
        onProceed={() => {
          setOffboardOpen(false);
          setTerminateOpen(true);
        }}
        onSaved={() => setReloadKey((k) => k + 1)}
      />
      <TerminationConfirmModal
        open={terminateOpen}
        employeeId={offboardEmployeeId}
        onClose={() => {
          setTerminateOpen(false);
          setOffboardEmployeeId(null);
        }}
        onBackToChecklist={() => {
          setTerminateOpen(false);
          setOffboardOpen(true);
        }}
        onTerminated={() => setReloadKey((k) => k + 1)}
      />

      {dialogs}
    </div>
  );
}
