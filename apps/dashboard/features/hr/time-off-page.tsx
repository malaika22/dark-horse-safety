"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DashboardSelect,
  DashboardBadge,
  DashboardDataTable,
  DashboardDrawer,
  DashboardMenuPopover,
  DashboardPagination,
  DashboardStatCell,
  DashboardStatGrid,
  DashboardStatRow,
  DashboardToolbarButton,
  cn,
  type DashboardDataTableColumn,
} from "@dark-horse-safety/ui";
import {
  downloadCsv,
  hrApi,
  type HrTimeOffCalendar,
  type HrTimeOffKpi,
  type HrTimeOffRequest,
} from "@/lib/hr-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { useSession } from "@/features/app-shell/session-context";
import {
  ApproveTimeOffModal,
  DenyTimeOffModal,
  TimeOffDetailModal,
  timeOffStatusLabel,
} from "@/features/hr/time-off-modals";
import { TimeOffCalendarView } from "@/features/hr/time-off-calendar";
import {
  useDebouncedValue,
  useUrlParams,
  useUrlReady,
  useUrlSearch,
} from "@/lib/use-url-search";
import { formatYardDate, yardTodayYmd, yardYmd } from "@/lib/yard-time";
import { CalendarBones, ListSkeleton, Skeleton } from "@/features/loading/skeletons";

/** Short dates ("Jun 20") in yard time; the year only when it is not this year. */
function shortDay(value: string) {
  const iso = value.length === 10 ? `${value}T00:00:00.000Z` : value;
  const sameYear = yardYmd(iso).slice(0, 4) === yardTodayYmd().slice(0, 4);
  return formatYardDate(iso, { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
}

type SortKey = "startDate" | "requestedAt" | "status";

const DEFAULT_FILTERS = { status: "ANY", type: "ANY", coverage: "ANY" };
type Filters = typeof DEFAULT_FILTERS;

// List state kept in the URL; month "" is the yard's current month.
const URL_DEFAULTS = { ...DEFAULT_FILTERS, sort: "startDate", dir: "desc", page: "1", view: "list", month: "" };

const EMPTY_KPI: HrTimeOffKpi = {
  pending: 0,
  pendingMeta: "Awaiting approval",
  approved: 0,
  approvedMeta: "All approved requests",
  denied: 0,
  deniedMeta: "All denied requests",
  upcoming: 0,
  upcomingMeta: "Approved, next 14 days",
  coverageNeeded: 0,
  coverageNeededMeta: "No cover person set",
};

function SearchIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="11" cy="11" r="6.5" stroke="currentColor" strokeWidth="1.75" />
      <path
        d="M16 16l4 4"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
    </svg>
  );
}

function FilterFunnelIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M4 5h16l-6 7.5V19l-4 2v-8.5L4 5z"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function FilterCheckIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M5 12.5l4 4 10-10"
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
        d="M8 6v12M8 6l-3 3M8 6l3 3M16 18V6M16 18l-3-3M16 18l3-3"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ClipboardPlusIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M9 4h6v2H9V4z"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      <path
        d="M8 6H7a2 2 0 00-2 2v11a2 2 0 002 2h10a2 2 0 002-2V8a2 2 0 00-2-2h-1"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      <path
        d="M12 11v6M9 14h6"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
    </svg>
  );
}

function ClockIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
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

function DownloadIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M12 4v10M8 10l4 4 4-4"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M5 18h14"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
    </svg>
  );
}

function statusVariant(status: string) {
  const s = status.toUpperCase();
  if (s === "APPROVED") return "success" as const;
  if (s === "PENDING") return "warning" as const;
  if (s === "DENIED") return "error" as const;
  return "neutral" as const;
}

export function TimeOffPage() {
  const router = useRouter();
  const { user } = useSession();
  // The API refuses approve/deny to other roles and leaves out the leave type and reason; don't offer them either.
  const canDecide = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const urlReady = useUrlReady();
  const [loading, setLoading] = React.useState(true);
  const [loadedOnce, setLoadedOnce] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [kpi, setKpi] = React.useState<HrTimeOffKpi>(EMPTY_KPI);
  const [rows, setRows] = React.useState<HrTimeOffRequest[]>([]);
  const [total, setTotal] = React.useState(0);
  const pageSize = 25;
  const [search, setSearch] = useUrlSearch();
  const debouncedSearch = useDebouncedValue(search, 250);
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  const filters = React.useMemo<Filters>(
    () => ({ status: url.status, type: url.type, coverage: url.coverage }),
    [url.status, url.type, url.coverage],
  );
  const page = Math.max(1, Number(url.page) || 1);
  const setPage = (p: number) => setUrl({ page: String(p) });
  const sortKey = (["startDate", "requestedAt", "status"].includes(url.sort) ? url.sort : "startDate") as SortKey;
  const sortDir: "asc" | "desc" = url.dir === "asc" ? "asc" : "desc";
  const view = url.view === "calendar" ? "calendar" : "list";
  const [calYear, calMonth] = (/^\d{4}-\d{2}$/.test(url.month) ? url.month : yardTodayYmd().slice(0, 7))
    .split("-")
    .map(Number) as [number, number];
  const setCalMonth = (y: number, m: number) => setUrl({ month: `${y}-${String(m).padStart(2, "0")}` });
  const [draftFilters, setDraftFilters] = React.useState<Filters>(DEFAULT_FILTERS);
  const [filterOpen, setFilterOpen] = React.useState(false);
  const [sortOpen, setSortOpen] = React.useState(false);
  const [reloadKey, setReloadKey] = React.useState(0);
  const [exportOpen, setExportOpen] = React.useState(false);
  const [detailId, setDetailId] = React.useState<string | null>(null);
  const [approveId, setApproveId] = React.useState<string | null>(null);
  const [denyId, setDenyId] = React.useState<string | null>(null);
  const [calendar, setCalendar] = React.useState<HrTimeOffCalendar | null>(null);
  const [calLoading, setCalLoading] = React.useState(false);
  const sortRef = React.useRef<HTMLButtonElement>(null);
  const exportRef = React.useRef<HTMLButtonElement>(null);
  const filtersOn = Object.entries(DEFAULT_FILTERS).filter(([k, v]) => filters[k as keyof Filters] !== v).length;

  React.useEffect(() => {
    if (!urlReady) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    void (async () => {
      try {
        const [kpiRes, listRes] = await Promise.all([
          hrApi.timeOffKpi(),
          hrApi.listTimeOff({
            page,
            pageSize,
            q: debouncedSearch || undefined,
            status: filters.status,
            type: filters.type,
            coverage: filters.coverage,
            sort: sortKey,
            direction: sortDir,
          }),
        ]);
        if (cancelled) return;
        setKpi(kpiRes.data);
        setRows(listRes.data.items);
        setTotal(listRes.data.total);
        setLoadedOnce(true);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load");
          setRows([]);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [urlReady, page, debouncedSearch, filters, sortKey, sortDir, reloadKey]);

  React.useEffect(() => {
    if (view !== "calendar" || !urlReady) return;
    let cancelled = false;
    setCalLoading(true);
    void (async () => {
      try {
        const res = await hrApi.timeOffCalendar({
          year: calYear,
          month: calMonth,
          q: debouncedSearch || undefined,
          type: filters.type !== "ANY" ? filters.type : undefined,
          status: filters.status !== "ANY" ? filters.status : undefined,
          coverage: filters.coverage !== "ANY" ? filters.coverage : undefined,
        });
        if (!cancelled) setCalendar(res.data);
      } catch (err) {
        if (!cancelled) toastApiError(err);
      } finally {
        if (!cancelled) setCalLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [view, urlReady, calYear, calMonth, debouncedSearch, filters, reloadKey]);

  useSetHeaderActions(
    canDecide ? (
      <DashboardToolbarButton
        variant="primary"
        leftIcon={<ClipboardPlusIcon />}
        className="h-8 shrink-0"
        onClick={() => router.push("/hr/time-off/request")}
      >
        Request Time Off
      </DashboardToolbarButton>
    ) : null,
    [router, canDecide],
  );

  /** Pending requests open the approve dialog for managers; everything else opens the read-only detail. */
  const openRequest = (id: string, status?: string) => {
    if (status === "PENDING" && canDecide) setApproveId(id);
    else setDetailId(id);
  };

  const columns = React.useMemo<DashboardDataTableColumn<HrTimeOffRequest>[]>(
    () => [
      {
        id: "employee",
        header: "Employee",
        className: "min-w-[120px]",
        cell: (row) => (
          <span className="font-sans text-[13px] font-normal uppercase text-[#E4E4E7]">
            {row.employee.name}
          </span>
        ),
      },
      ...(canDecide ? [{
        id: "type",
        header: "Type",
        cell: (row: HrTimeOffRequest) => (
          <span className="font-sans text-[12px] uppercase text-[#A1A1AA]">
            {row.type}
          </span>
        ),
      }] : []),
      {
        id: "from",
        header: "From",
        cell: (row) => (
          <span className="font-sans text-[13px] font-[590] uppercase text-[#E4E4E7]">
            {shortDay(row.startDate)}
          </span>
        ),
      },
      {
        id: "to",
        header: "To",
        cell: (row) => (
          <div>
            <p className="font-sans text-[13px] font-[590] uppercase text-[#E4E4E7]">
              {shortDay(row.endDate)}
            </p>
            <p className="mt-0.5 font-sans text-[12px] uppercase tracking-[-0.01em] text-[#A1A1AA]">
              {row.dayCount} day{row.dayCount === 1 ? "" : "s"}
              {Number(row.hoursRequested) > 0 ? ` · ${Number(row.hoursRequested).toFixed(1)}h` : ""}
              {row.durationMode === "PARTIAL" ? " · part day" : ""}
            </p>
          </div>
        ),
      },
      ...(canDecide ? [{
        id: "balance",
        header: "Balance After",
        cell: (row: HrTimeOffRequest) => (
          <span className="font-sans text-[13px] font-[590] uppercase text-[#E4E4E7]">
            {row.balanceAfter != null ? Number(row.balanceAfter).toFixed(1) : "—"}
          </span>
        ),
      }] : []),
      {
        id: "coverage",
        header: "Coverage",
        cell: (row) => (
          <span
            className={cn(
              "font-sans text-[12px] font-normal uppercase",
              row.coverage === "COVERED"
                ? "text-[#7A9E8C]"
                : row.coverage === "NEEDED"
                  ? "text-[#E8A0A0]"
                  : "text-[#A1A1AA]",
            )}
          >
            {row.coverage ?? "—"}
          </span>
        ),
      },
      {
        id: "requested",
        header: "Requested Date",
        cell: (row) => (
          <span className="font-sans text-[12px] uppercase text-[#A1A1AA]">
            {shortDay(row.requestedAt)}
          </span>
        ),
      },
      {
        id: "status",
        header: "Status",
        cell: (row) => (
          <DashboardBadge variant={statusVariant(row.status)}>
            {timeOffStatusLabel(row.status)}
          </DashboardBadge>
        ),
      },
    ],
    [canDecide],
  );

  const sortLabel =
    sortKey === "startDate"
      ? `Start Date (${sortDir === "asc" ? "Oldest" : "Newest"})`
      : sortKey === "requestedAt"
        ? "Requested Date"
        : "Status";

  async function handleExport() {
    setBusy(true);
    try {
      const res = await hrApi.exportTimeOff({
        q: debouncedSearch || undefined,
        status: filters.status,
        type: filters.type,
        coverage: filters.coverage,
        sort: sortKey,
        direction: sortDir,
      });
      downloadCsv(res.data.csv, res.data.filename);
      toastSuccess("Export downloaded");
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
      setExportOpen(false);
    }
  }

  // Full-page loader only before the first answer; later loads keep the page (and the search box focus).
  if (!loadedOnce && !error) {
    return (
      <ListSkeleton what="time off" tiles={5} icons filterTabs={2} filters={4} cols={view === "calendar" ? undefined : columns.length}>
        {view === "calendar" ? <CalendarBones /> : null}
      </ListSkeleton>
    );
  }

  if (error && !loadedOnce) {
    return (
      <div className="space-y-5 bg-[#09090B] p-5">
        <p className="font-sans text-[13px] uppercase text-[#FF6B6B]">{error}</p>
        <DashboardToolbarButton onClick={() => setReloadKey((k) => k + 1)}>
          Retry
        </DashboardToolbarButton>
      </div>
    );
  }

  return (
    <>
      <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
        <DashboardStatGrid>
          <DashboardStatRow columns={5}>
            <DashboardStatCell
              title="Pending"
              value={String(kpi.pending)}
              meta={kpi.pendingMeta}
              icon="lightning"
            />
            <DashboardStatCell
              title="Approved"
              value={String(kpi.approved)}
              meta={kpi.approvedMeta}
              icon="document"
            />
            <DashboardStatCell
              title="Denied"
              value={String(kpi.denied)}
              meta={kpi.deniedMeta}
              icon="alert"
            />
            <DashboardStatCell
              title="Upcoming"
              value={String(kpi.upcoming)}
              meta={kpi.upcomingMeta}
              icon="folder"
            />
            <DashboardStatCell
              title="Cover Needed"
              value={String(kpi.coverageNeeded)}
              meta={kpi.coverageNeededMeta}
              icon="document"
            />
          </DashboardStatRow>
        </DashboardStatGrid>

        <div className="flex flex-col gap-3">
          <div className="inline-flex w-fit rounded-lg bg-[#18181B] p-0.5">
            {(["list", "calendar"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setUrl({ view: mode })}
                className={cn(
                  "h-8 rounded-md px-3.5 font-sans text-[12px] font-normal uppercase transition-colors",
                  view === mode
                    ? "bg-[#3A3A3A] text-[#E4E4E7]"
                    : "text-[#A1A1AA] hover:text-[#C8C8C8]",
                )}
              >
                {mode}
              </button>
            ))}
          </div>

          <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between lg:gap-3">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
              <div className="relative min-w-0 w-full max-w-[360px] flex-1">
                <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[#A1A1AA]">
                  <SearchIcon />
                </span>
                <input
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(1);
                  }}
                  placeholder={canDecide ? "Search name, code, date, reason" : "Search name, code, date"}
                  aria-label="Search time off"
                  className="h-8 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] pr-3 pl-9 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none placeholder:text-[#A1A1AA]"
                />
              </div>

              <DashboardToolbarButton
                leftIcon={<FilterFunnelIcon />}
                rightIcon={filtersOn ? <FilterCheckIcon /> : undefined}
                className={cn("h-8 shrink-0", filtersOn ? "border-[#E4E4E7] text-[#E4E4E7]" : "")}
                onClick={() => {
                  setDraftFilters(filters);
                  setFilterOpen(true);
                }}
              >
                {filtersOn ? `Filter (${filtersOn})` : "Filter"}
              </DashboardToolbarButton>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <DashboardToolbarButton
                  ref={sortRef}
                  leftIcon={<SortIcon />}
                  className="h-8 shrink-0"
                  onClick={() => setSortOpen((o) => !o)}
                >
                  Sort: {sortLabel}
                </DashboardToolbarButton>
                <DashboardMenuPopover
                  open={sortOpen}
                  onClose={() => setSortOpen(false)}
                  anchorRef={sortRef}
                  align="right"
                  className="min-w-[220px]"
                  items={[
                    {
                      id: "start-asc",
                      label: "Start Date (Oldest)",
                      onSelect: () => setUrl({ sort: "startDate", dir: "asc", page: "1" }),
                    },
                    {
                      id: "start-desc",
                      label: "Start Date (Newest)",
                      onSelect: () => setUrl({ sort: "startDate", dir: "desc", page: "1" }),
                    },
                    {
                      id: "requested",
                      label: "Requested Date",
                      onSelect: () => setUrl({ sort: "requestedAt", dir: "desc", page: "1" }),
                    },
                    {
                      id: "status",
                      label: "Status",
                      onSelect: () => setUrl({ sort: "status", dir: "asc", page: "1" }),
                    },
                  ]}
                />
              </div>

              <DashboardToolbarButton
                leftIcon={<ClockIcon />}
                className="h-8 shrink-0"
                onClick={() => setUrl({ ...DEFAULT_FILTERS, coverage: "NEEDED", page: "1", view: "list" })}
              >
                Review Exceptions
              </DashboardToolbarButton>

              <div className="relative">
                <DashboardToolbarButton
                  ref={exportRef}
                  leftIcon={<DownloadIcon />}
                  showChevron
                  disabled={busy}
                  className="h-8 shrink-0"
                  onClick={() => setExportOpen((o) => !o)}
                >
                  Export
                </DashboardToolbarButton>
                <DashboardMenuPopover
                  open={exportOpen}
                  onClose={() => setExportOpen(false)}
                  anchorRef={exportRef}
                  align="right"
                  className="min-w-[160px]"
                  items={[
                    {
                      id: "csv",
                      label: "Export CSV",
                      onSelect: () => void handleExport(),
                    },
                  ]}
                />
              </div>
            </div>
          </div>
        </div>

        {view === "calendar" ? (
          calLoading && !calendar ? (
            <Skeleton what="the calendar">
              <CalendarBones />
            </Skeleton>
          ) : (
            <TimeOffCalendarView
              year={calendar?.year ?? calYear}
              month={calendar?.month ?? calMonth}
              monthLabel={calendar?.monthLabel ?? "—"}
              events={calendar?.events ?? []}
              showTypes={canDecide}
              onPrev={() => (calMonth === 1 ? setCalMonth(calYear - 1, 12) : setCalMonth(calYear, calMonth - 1))}
              onNext={() => (calMonth === 12 ? setCalMonth(calYear + 1, 1) : setCalMonth(calYear, calMonth + 1))}
              onEventClick={(id) => openRequest(id, calendar?.events.find((e) => e.id === id)?.status)}
            />
          )
        ) : (
          <>
            <DashboardDataTable
              columns={columns}
              rows={rows}
              getRowId={(r) => r.id}
              emptyMessage={filters.status === "PENDING" ? "Nothing is waiting for a decision" : "No time off requests"}
              onRowClick={(row) => openRequest(row.id, row.status)}
            />
            <DashboardPagination
              page={page}
              pageSize={pageSize}
              total={total}
              onPageChange={setPage}
            />
          </>
        )}
      </div>

      <DashboardDrawer
        open={filterOpen}
        onClose={() => setFilterOpen(false)}
        title="Filter Time Off"
        footer={
          <>
            <DashboardToolbarButton
              onClick={() => {
                setDraftFilters(DEFAULT_FILTERS);
                setUrl({ ...DEFAULT_FILTERS, page: "1" });
                setFilterOpen(false);
              }}
            >
              Clear
            </DashboardToolbarButton>
            <DashboardToolbarButton
              variant="primary"
              onClick={() => {
                setUrl({ ...draftFilters, page: "1" });
                setFilterOpen(false);
              }}
            >
              Apply
            </DashboardToolbarButton>
          </>
        }
      >
        <div className="space-y-4">
          {(
            [
              ["status", "Status", ["ANY", "PENDING", "APPROVED", "DENIED", "NO_APPROVAL_RECORDED"]],
              [
                "type",
                "Type",
                ["ANY", "PTO", "SICK", "UNPAID", "BEREAVEMENT", "HOLIDAY"],
              ],
              ["coverage", "Coverage", ["ANY", "COVERED", "NEEDED"]],
            ] as const
          ).filter(([key]) => canDecide || key !== "type").map(([key, label, options]) => (
            <label key={key} className="block">
              <span className="mb-1.5 block font-sans text-[12px] uppercase text-[#A1A1AA]">
                {label}
              </span>
              <DashboardSelect
                value={draftFilters[key]}
                onChange={(e) =>
                  setDraftFilters((f) => ({ ...f, [key]: e.target.value }))
                }
                className="h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none"
              >
                {options.map((o) => (
                  <option key={o} value={o}>
                    {timeOffStatusLabel(o)}
                  </option>
                ))}
              </DashboardSelect>
            </label>
          ))}
        </div>
      </DashboardDrawer>

      <TimeOffDetailModal
        open={Boolean(detailId)}
        requestId={detailId}
        canDecide={canDecide}
        onClose={() => setDetailId(null)}
        onReview={(id) => {
          setDetailId(null);
          setApproveId(id);
        }}
      />

      <ApproveTimeOffModal
        open={Boolean(approveId)}
        requestId={approveId}
        busy={busy}
        onClose={() => setApproveId(null)}
        onDeny={() => {
          const id = approveId;
          setApproveId(null);
          if (id) setDenyId(id);
        }}
        onConfirm={(note) => {
          if (!approveId) return;
          void (async () => {
            setBusy(true);
            try {
              await hrApi.approveTimeOff(approveId, note || undefined);
              toastSuccess("Time off approved");
              setApproveId(null);
              setReloadKey((k) => k + 1);
            } catch (err) {
              toastApiError(err);
            } finally {
              setBusy(false);
            }
          })();
        }}
      />

      <DenyTimeOffModal
        open={Boolean(denyId)}
        requestId={denyId}
        busy={busy}
        onClose={() => setDenyId(null)}
        onConfirm={(reason) => {
          if (!denyId) return;
          void (async () => {
            setBusy(true);
            try {
              await hrApi.denyTimeOff(denyId, reason);
              toastSuccess("Time off denied");
              setDenyId(null);
              setReloadKey((k) => k + 1);
            } catch (err) {
              toastApiError(err);
            } finally {
              setBusy(false);
            }
          })();
        }}
      />
    </>
  );
}
