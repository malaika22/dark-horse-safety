"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DashboardDataTable,
  DashboardMenuPopover,
  DashboardModal,
  DashboardPagination,
  DashboardStatCell,
  DashboardStatGrid,
  DashboardStatRow,
  DashboardToolbarButton,
  cn,
  type DashboardDataTableColumn,
} from "@dark-horse-safety/ui";
import { downloadCsv, hrApi, type HrPayCycleOption } from "@/lib/hr-api";
import { ApiError } from "@dark-horse-safety/api-client";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { PageLoader } from "@/features/loading/brand-loader";
import {
  useSetHeaderActions,
  useSetHeaderBreadcrumb,
} from "@/features/app-shell/header-actions-context";
import {
  ConfirmPayrollExportModal,
  ExportCreatedModal,
  ExportFailedModal,
} from "@/features/hr/payroll-export-modals";
import { useUrlParams, useUrlSearch } from "@/lib/use-url-search";

/** Cycle, status filter, sort and page live in the URL so Back keeps them. */
const URL_DEFAULTS = { cycle: "", status: "ANY", sort: "name", dir: "asc", page: "1" };

function csvCell(value: unknown) {
  const text = value == null ? "" : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

type ExportRow = {
  id: string;
  employeeId: string;
  name: string;
  code: string;
  exportCode: string;
  cycleCode: string;
  rtHours: number;
  otHours: number;
  ptoHours: number;
  otherHours: number;
  ptoDays: number;
  /** Null when masked or not known; `grossLabel` is what to show. */
  gross: number | null;
  grossLabel: string;
  adpCode: string | null;
  errorReason?: string | null;
  reviewerName: string;
  status: string;
};

type ExportKpi = {
  cycleId: string;
  cycleCode: string;
  dateRange: string;
  cycleStatus: string;
  cycleSource: "derived" | "generated" | null;
  exportedLabel: string | null;
  payRevealed: boolean;
  ready: number;
  readyMeta: string;
  exported: number;
  exportedMeta: string;
  holds: number;
  holdsMeta: string;
  errors: number;
  errorsMeta: string;
  gross: string;
  grossMeta: string;
};

const EMPTY_KPI: ExportKpi = {
  cycleId: "",
  cycleCode: "",
  dateRange: "",
  cycleStatus: "",
  cycleSource: null,
  exportedLabel: null,
  payRevealed: false,
  ready: 0,
  readyMeta: "—",
  exported: 0,
  exportedMeta: "—",
  holds: 0,
  holdsMeta: "—",
  errors: 0,
  errorsMeta: "—",
  gross: "—",
  grossMeta: "—",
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

function FilterIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M4 6h16M7 12h10M10 18h4"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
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

function SheetIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <rect x="4" y="3" width="16" height="18" rx="2" stroke="currentColor" strokeWidth="1.75" />
      <path d="M8 8h8M8 12h8M8 16h5" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
    </svg>
  );
}

function StatusPill({ status }: { status: string }) {
  const s = status.toUpperCase();
  const tone =
    s === "READY"
      ? "bg-[#2A2040] text-[#C4B5FD]"
      : s === "EXPORTED"
        ? "bg-[#1E1B4B] text-[#A5B4FC]"
        : s === "HOLD"
          ? "bg-[#203B2C] text-[#ACEBCE]"
          : s === "ERROR"
            ? "bg-[#3A1515] text-[#FF6B6B]"
            : "bg-[#18181B] text-[#71717B]";
  return (
    <span
      className={cn(
        "inline-flex rounded-full px-2.5 py-1 font-sans text-[12px] font-normal uppercase tracking-[-0.01em]",
        tone,
      )}
    >
      {s}
    </span>
  );
}

function money(n: number) {
  return `$${n.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function hoursOrDash(h: number) {
  return h ? h.toFixed(1) : "–";
}

export function PayrollExportPage() {
  const router = useRouter();
  const [kpi, setKpi] = React.useState<ExportKpi>(EMPTY_KPI);
  const [rows, setRows] = React.useState<ExportRow[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [loadedOnce, setLoadedOnce] = React.useState(false);
  const [adminOnly, setAdminOnly] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [reloadKey, setReloadKey] = React.useState(0);
  const [search, setSearch] = useUrlSearch();
  const [debouncedQ, setDebouncedQ] = React.useState("");
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  const page = Math.max(1, Number(url.page) || 1);
  const setPage = (p: number) => setUrl({ page: String(p) });
  const [total, setTotal] = React.useState(0);
  const statusFilter = url.status;
  const setStatusFilter = (status: string) => setUrl({ status, page: "1" });
  const sortKey = url.sort;
  const sortDir = url.dir === "desc" ? "desc" : "asc";
  const pickSort = (key: string, natural: "asc" | "desc") =>
    setUrl({ sort: key, dir: key === sortKey ? (sortDir === "asc" ? "desc" : "asc") : natural, page: "1" });
  const [draftStatus, setDraftStatus] = React.useState("ANY");
  const [cycles, setCycles] = React.useState<HrPayCycleOption[]>([]);
  const [reveal, setReveal] = React.useState(false);
  const [filterOpen, setFilterOpen] = React.useState(false);
  const [sortOpen, setSortOpen] = React.useState(false);
  const [exportMenuOpen, setExportMenuOpen] = React.useState(false);
  const [reviewOpen, setReviewOpen] = React.useState(false);
  const [rowMenu, setRowMenu] = React.useState<ExportRow | null>(null);
  const sortRef = React.useRef<HTMLButtonElement>(null);
  const exportRef = React.useRef<HTMLButtonElement>(null);
  const reviewRef = React.useRef<HTMLButtonElement>(null);
  const rowMenuRef = React.useRef<HTMLButtonElement>(null);

  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [confirm, setConfirm] = React.useState<{
    payCycle: string;
    employeeCount: string;
    exportableCount: number;
    totalHours: string;
    grossTotal: string;
    fileFormat: string;
    destination: string;
    warning: string | null;
    cycleId: string;
  } | null>(null);
  const [createdOpen, setCreatedOpen] = React.useState(false);
  const [created, setCreated] = React.useState<{
    csv: string;
    filename: string;
    file: string;
    payCycle: string;
    employees: number;
    grossTotal: string;
    timestamp: string;
    warning: string | null;
    cycleId: string;
    cycleLocked: boolean;
  } | null>(null);
  const [failedOpen, setFailedOpen] = React.useState(false);
  const [failedReason, setFailedReason] = React.useState("");
  const [failedLog, setFailedLog] = React.useState("");

  useSetHeaderBreadcrumb("Employees & HR / Payroll Export");

  React.useEffect(() => {
    const t = window.setTimeout(() => setDebouncedQ(search.trim()), 250);
    return () => window.clearTimeout(t);
  }, [search]);

  React.useEffect(() => {
    let cancelled = false;
    void hrApi
      .payrollCycles()
      .then((res) => {
        if (!cancelled) setCycles(res.data);
      })
      .catch(() => {
        /* the page itself shows the admin-only message or the error */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  React.useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const cycleId = url.cycle || undefined;
        const [kpiRes, listRes] = await Promise.all([
          hrApi.adpExportKpi(cycleId, reveal),
          hrApi.listAdpExport({
            cycleId,
            reveal: reveal ? 1 : undefined,
            q: debouncedQ || undefined,
            page,
            pageSize: 25,
            sort: sortKey,
            direction: sortDir,
            status: statusFilter !== "ANY" ? statusFilter : undefined,
          }),
        ]);
        if (cancelled) return;
        setKpi(kpiRes.data);
        setRows(listRes.data.items);
        setTotal(listRes.data.total);
      } catch (err) {
        // Payroll is admin-only on the API; show that instead of an error toast.
        if (err instanceof ApiError && err.status === 403) setAdminOnly(true);
        else toastApiError(err);
      } finally {
        if (!cancelled) {
          setLoading(false);
          setLoadedOnce(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [debouncedQ, page, statusFilter, sortKey, sortDir, reloadKey, url.cycle, reveal]);

  /** Every row matching the search and filter (all pages), as the table shows them. */
  const downloadTable = React.useCallback(() => {
    void (async () => {
      setBusy(true);
      try {
        const all: ExportRow[] = [];
        for (let p = 1; ; p += 1) {
          const res = await hrApi.listAdpExport({
            cycleId: kpi.cycleId || undefined,
            reveal: reveal ? 1 : undefined,
            q: debouncedQ || undefined,
            page: p,
            pageSize: 200,
            sort: sortKey,
            direction: sortDir,
            status: statusFilter !== "ANY" ? statusFilter : undefined,
          });
          all.push(...res.data.items);
          if (all.length >= res.data.total || !res.data.items.length) break;
        }
        const header = ["Employee", "Code", "Cycle", "RT", "OT", "PTO", "Other", "Gross", "ADP", "Reviewer", "Status"];
        const lines = [
          header.join(","),
          ...all.map((r) =>
            [r.name, r.code, r.cycleCode, r.rtHours, r.otHours, r.ptoHours, r.otherHours, r.gross ?? r.grossLabel, r.adpCode, r.reviewerName, r.status]
              .map(csvCell)
              .join(","),
          ),
        ];
        downloadCsv(lines.join("\n"), `payroll-export-table-${kpi.cycleCode || "cycle"}.csv`);
        toastSuccess(`Downloaded ${all.length} rows`);
      } catch (err) {
        toastApiError(err);
      } finally {
        setBusy(false);
      }
    })();
  }, [debouncedQ, kpi.cycleCode, kpi.cycleId, reveal, sortDir, sortKey, statusFilter]);

  const openConfirm = React.useCallback(() => {
    void (async () => {
      setBusy(true);
      try {
        const res = await hrApi.adpExportConfirm(kpi.cycleId || undefined, reveal);
        setConfirm({
          payCycle: res.data.payCycle,
          employeeCount: res.data.employeeCount,
          exportableCount: res.data.exportableCount,
          totalHours: res.data.totalHours,
          grossTotal: res.data.grossTotal,
          fileFormat: res.data.fileFormat,
          destination: res.data.destination,
          warning: res.data.warning,
          cycleId: res.data.cycleId ?? kpi.cycleId,
        });
        setConfirmOpen(true);
      } catch (err) {
        toastApiError(err);
      } finally {
        setBusy(false);
      }
    })();
  }, [kpi.cycleId, reveal]);

  useSetHeaderActions(
    adminOnly ? null : (
      <div className="order-2 flex items-center gap-2">
        <DashboardToolbarButton onClick={() => router.push("/hr/payroll-export/off-cycle")}>
          Off-cycle run
        </DashboardToolbarButton>
        <DashboardToolbarButton
          variant="primary"
          leftIcon={<SheetIcon />}
          disabled={busy || !kpi.cycleId}
          onClick={openConfirm}
        >
          Export to ADP
        </DashboardToolbarButton>
      </div>
    ),
    [adminOnly, busy, kpi.cycleId, openConfirm, router],
  );

  async function runExport() {
    setBusy(true);
    try {
      const res = await hrApi.adpExportNow(
        confirm?.cycleId || kpi.cycleId || undefined,
      );
      setConfirmOpen(false);
      if (!res.data.ok) {
        setFailedReason(res.data.errorReason || "Export failed");
        setFailedLog(res.data.log || "");
        setFailedOpen(true);
        return;
      }
      setCreated({
        csv: res.data.csv || "",
        filename: res.data.filename || res.data.file || "payroll-export.csv",
        file: res.data.file || res.data.filename || "",
        payCycle: res.data.payCycle || "",
        employees: res.data.employees || 0,
        grossTotal: res.data.grossTotal || "",
        timestamp: res.data.timestamp || "",
        warning: res.data.warning,
        cycleId: res.data.cycleId || kpi.cycleId,
        cycleLocked: Boolean(res.data.cycleLocked),
      });
      setCreatedOpen(true);
      setReloadKey((k) => k + 1);
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  const columns = React.useMemo<DashboardDataTableColumn<ExportRow>[]>(
    () => [
      {
        id: "employee",
        header: "Employee",
        className: "min-w-[130px]",
        cell: (row) => (
          <div className="min-w-0">
            <p className="truncate font-sans text-[12px] font-normal uppercase text-[#E4E4E7]">
              {row.name}
            </p>
            <p className="mt-0.5 font-sans text-[12px] uppercase text-[#71717B]">
              {row.exportCode}
            </p>
          </div>
        ),
      },
      {
        id: "cycle",
        header: "Cycle",
        cell: (row) => row.cycleCode,
      },
      {
        id: "rt",
        header: "RT",
        align: "right",
        cell: (row) => hoursOrDash(row.rtHours),
      },
      {
        id: "ot",
        header: "OT",
        align: "right",
        cell: (row) => hoursOrDash(row.otHours),
      },
      {
        id: "pto",
        header: "PTO",
        align: "right",
        cell: (row) => (
          <div className="text-right">
            <p>{hoursOrDash(row.ptoHours)}</p>
            {row.ptoDays ? (
              <p className="mt-0.5 text-[12px] text-[#71717B]">
                {row.ptoDays} Days
              </p>
            ) : null}
          </div>
        ),
      },
      {
        id: "other",
        header: "Other",
        align: "right",
        cell: (row) => hoursOrDash(row.otherHours),
      },
      {
        id: "gross",
        header: "Gross",
        align: "right",
        cell: (row) => (row.gross == null ? row.grossLabel : money(row.gross)),
      },
      {
        id: "adp",
        header: "ADP Code",
        cell: (row) => (
          row.adpCode ? (
            <span className="uppercase text-[#E4E4E7]">{row.adpCode}</span>
          ) : (
            <span className="text-[#71717B]">—</span>
          )
        ),
      },
      {
        id: "reviewer",
        header: "Reviewer",
        cell: (row) => row.reviewerName,
      },
      {
        id: "status",
        header: "Status",
        cell: (row) => (
          <div>
            <StatusPill status={row.status} />
            {row.errorReason ? (
              <p className="mt-0.5 text-[12px] text-[#E86A6A]">{row.errorReason}</p>
            ) : null}
          </div>
        ),
      },
      {
        id: "actions",
        header: "",
        className: "w-10",
        cell: (row) => (
          <button
            type="button"
            ref={row.id === rowMenu?.id ? rowMenuRef : undefined}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#71717B] hover:bg-[#27272A] hover:text-[#E4E4E7]"
            onClick={(e) => {
              e.stopPropagation();
              setRowMenu((cur) => (cur?.id === row.id ? null : row));
            }}
            aria-label="Row actions"
          >
            ⋮
          </button>
        ),
      },
    ],
    [rowMenu?.id],
  );

  if (loading && !loadedOnce) {
    return (
      <PageLoader />
    );
  }

  if (adminOnly)
    return (
      <div className="p-5">
        <div className="rounded-lg border-[0.5px] border-divider bg-panel px-4 py-6 text-center">
          <p className="font-sans text-[12px] uppercase text-[#E4E4E7]">Only admins can see payroll.</p>
        </div>
      </div>
    );

  return (
    <>
      <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
        <div className="flex flex-col gap-3 rounded-lg border-[0.5px] border-divider bg-panel px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <div className="min-w-0 space-y-1">
            <p className="font-sans text-[12px] uppercase text-[#E4E4E7]">
              {kpi.cycleCode ? `Cycle ${kpi.cycleCode} · ${kpi.dateRange} · ${kpi.cycleStatus}` : "—"}
            </p>
            <p className="font-sans text-[12px] uppercase text-[#71717B]">
              {kpi.exportedLabel ? `Exported ${kpi.exportedLabel}` : "Not exported from the app"}
              {kpi.cycleSource === "generated"
                ? " · Cycle generated by the app (biweekly calendar), not sent by the client"
                : kpi.cycleSource === "derived"
                  ? " · Cycle dates derived from the pay check dates, not sent by the client"
                  : ""}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="sr-only" htmlFor="export-cycle">
              Pay cycle
            </label>
            <select
              id="export-cycle"
              value={url.cycle || kpi.cycleId}
              onChange={(e) => setUrl({ cycle: e.target.value, page: "1" })}
              className="h-8 max-w-[280px] rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-2 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none"
            >
              {!cycles.some((c) => c.id === kpi.cycleId) && kpi.cycleId ? (
                <option value={kpi.cycleId}>{kpi.cycleCode}</option>
              ) : null}
              {cycles.map((c) => (
                <option key={c.id} value={c.id}>
                  {`${c.code} · ${c.dateRange} · ${c.status}`}
                </option>
              ))}
            </select>
            <DashboardToolbarButton onClick={() => setReveal((r) => !r)}>
              {reveal ? "Hide Pay" : "Show Pay"}
            </DashboardToolbarButton>
          </div>
        </div>

        <DashboardStatGrid>
          <DashboardStatRow columns={5}>
            <DashboardStatCell
              title="Ready"
              value={String(kpi.ready)}
              meta={kpi.readyMeta}
              icon="lightning"
            />
            <DashboardStatCell
              title="Exported"
              value={String(kpi.exported)}
              meta={kpi.exportedMeta}
              icon="folder"
            />
            <DashboardStatCell
              title="Holds"
              value={String(kpi.holds)}
              meta={kpi.holdsMeta}
              icon="time"
            />
            <DashboardStatCell
              title="Errors"
              value={String(kpi.errors)}
              meta={kpi.errorsMeta}
              icon="document"
            />
            <DashboardStatCell
              title="Gross"
              value={kpi.gross}
              meta={kpi.grossMeta}
              icon="document"
            />
          </DashboardStatRow>
        </DashboardStatGrid>

        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <div className="relative min-w-0 flex-1 sm:max-w-[380px]">
            <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[#71717B]">
              <SearchIcon />
            </span>
            <input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                if (page !== 1) setPage(1);
              }}
              placeholder="Search employee, pay cycle,…"
              className="h-8 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] pr-3 pl-9 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none placeholder:text-[#3F3F46]"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <DashboardToolbarButton
              leftIcon={<FilterIcon />}
              onClick={() => {
                setDraftStatus(statusFilter);
                setFilterOpen(true);
              }}
            >
              {statusFilter !== "ANY" ? `Filter: ${statusFilter}` : "Filter"}
            </DashboardToolbarButton>
            <div className="relative">
              <DashboardToolbarButton
                ref={sortRef}
                leftIcon={<SortIcon />}
                showChevron
                onClick={() => setSortOpen((o) => !o)}
              >
                Sort: {sortKey === "gross" ? "Gross" : sortKey === "status" ? "Status" : "Employee"} {sortDir === "asc" ? "↑" : "↓"}
              </DashboardToolbarButton>
              <DashboardMenuPopover
                open={sortOpen}
                onClose={() => setSortOpen(false)}
                anchorRef={sortRef}
                align="right"
                items={[
                  { id: "name", label: "Employee", onSelect: () => pickSort("name", "asc") },
                  { id: "gross", label: "Gross", onSelect: () => pickSort("gross", "desc") },
                  { id: "status", label: "Status", onSelect: () => pickSort("status", "asc") },
                ]}
              />
            </div>
            <div className="relative">
              <DashboardToolbarButton
                ref={reviewRef}
                leftIcon={<SearchIcon />}
                showChevron
                onClick={() => setReviewOpen((o) => !o)}
              >
                Review Exceptions
              </DashboardToolbarButton>
              <DashboardMenuPopover
                open={reviewOpen}
                onClose={() => setReviewOpen(false)}
                anchorRef={reviewRef}
                align="right"
                items={[
                  {
                    id: "holds",
                    label: "View Holds",
                    onSelect: () => setStatusFilter("HOLD"),
                  },
                  {
                    id: "errors",
                    label: "View Errors",
                    onSelect: () => setStatusFilter("ERROR"),
                  },
                  {
                    id: "review-page",
                    label: "Open Payroll Review",
                    onSelect: () => router.push(`/hr/payroll-review${kpi.cycleId ? `?cycle=${kpi.cycleId}` : ""}`),
                  },
                ]}
              />
            </div>
            <div className="relative">
              <DashboardToolbarButton
                ref={exportRef}
                leftIcon={<ExportGlyph />}
                showChevron
                disabled={busy}
                onClick={() => setExportMenuOpen((o) => !o)}
              >
                Table CSV
              </DashboardToolbarButton>
              <DashboardMenuPopover
                open={exportMenuOpen}
                onClose={() => setExportMenuOpen(false)}
                anchorRef={exportRef}
                align="right"
                items={[
                  {
                    id: "csv",
                    label: "Download Table CSV",
                    onSelect: downloadTable,
                  },
                ]}
              />
            </div>
          </div>
        </div>

        <div className="relative">
          <DashboardDataTable
            columns={columns}
            rows={rows}
            getRowId={(r) => r.id}
            emptyMessage={
              statusFilter !== "ANY" || debouncedQ
                ? "No export rows match the search or filter"
                : "No payroll export rows for this cycle"
            }
            onRowClick={(row) => router.push(`/hr/employees/${row.employeeId}`)} rowHref={(row) => `/hr/employees/${row.employeeId}`}
          />
          <DashboardMenuPopover
            open={Boolean(rowMenu)}
            onClose={() => setRowMenu(null)}
            anchorRef={rowMenuRef}
            align="right"
            items={
              rowMenu
                ? [
                    {
                      id: "employee",
                      label: "Open Employee",
                      onSelect: () =>
                        router.push(`/hr/employees/${rowMenu.employeeId}`),
                    },
                    {
                      id: "review",
                      label: "Payroll Review",
                      onSelect: () =>
                        router.push(`/hr/payroll-review${kpi.cycleId ? `?cycle=${kpi.cycleId}` : ""}`),
                    },
                  ]
                : []
            }
          />
        </div>

        <DashboardPagination
          page={page}
          pageSize={25}
          total={total}
          onPageChange={setPage}
        />
      </div>

      <DashboardModal
        open={filterOpen}
        onClose={() => setFilterOpen(false)}
        title="Filter Export"
        footer={
          <div className="flex justify-end gap-2">
            <DashboardToolbarButton
              onClick={() => {
                setStatusFilter("ANY");
                setFilterOpen(false);
              }}
            >
              Clear
            </DashboardToolbarButton>
            <DashboardToolbarButton
              variant="primary"
              onClick={() => {
                setStatusFilter(draftStatus);
                setFilterOpen(false);
              }}
            >
              Apply
            </DashboardToolbarButton>
          </div>
        }
      >
        <label className="block">
          <span className="mb-1.5 block font-sans text-[12px] uppercase text-[#71717B]">
            Status
          </span>
          <select
            value={draftStatus}
            onChange={(e) => setDraftStatus(e.target.value)}
            className="h-10 w-full appearance-none rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none"
          >
            <option value="ANY">Any</option>
            <option value="READY">Ready</option>
            <option value="EXPORTED">Exported</option>
            <option value="HOLD">Hold</option>
            <option value="ERROR">Error</option>
          </select>
        </label>
      </DashboardModal>

      <ConfirmPayrollExportModal
        open={confirmOpen}
        busy={busy}
        payCycle={confirm?.payCycle ?? ""}
        employeeCount={confirm?.employeeCount ?? ""}
        exportableCount={confirm?.exportableCount ?? 0}
        totalHours={confirm?.totalHours ?? ""}
        grossTotal={confirm?.grossTotal ?? ""}
        fileFormat={confirm?.fileFormat ?? ""}
        destination={confirm?.destination ?? ""}
        warning={confirm?.warning}
        onClose={() => setConfirmOpen(false)}
        onReviewExceptions={() => {
          setConfirmOpen(false);
          router.push(`/hr/payroll-review${kpi.cycleId ? `?cycle=${kpi.cycleId}` : ""}`);
        }}
        onExportNow={() => void runExport()}
      />

      <ExportCreatedModal
        open={createdOpen}
        busy={busy}
        file={created?.file ?? ""}
        payCycle={created?.payCycle ?? ""}
        employees={created?.employees ?? "—"}
        grossTotal={created?.grossTotal ?? ""}
        timestamp={created?.timestamp ?? ""}
        warning={created?.warning}
        cycleLocked={created?.cycleLocked}
        onClose={() => setCreatedOpen(false)}
        onViewHistory={() => {
          setCreatedOpen(false);
          setStatusFilter("EXPORTED");
        }}
        onLockCycle={() => {
          setCreatedOpen(false);
          void (async () => {
            setBusy(true);
            try {
              const res = await hrApi.payrollLockCycle(
                created?.cycleId || undefined,
              );
              toastSuccess(res.data.message);
              setReloadKey((k) => k + 1);
            } catch (err) {
              toastApiError(err);
            } finally {
              setBusy(false);
            }
          })();
        }}
        onDownload={() => {
          if (!created?.csv) return;
          downloadCsv(created.csv, created.filename);
          toastSuccess("Download started");
        }}
      />

      <ExportFailedModal
        open={failedOpen}
        busy={busy}
        errorReason={failedReason}
        log={failedLog}
        onClose={() => setFailedOpen(false)}
        onRetry={() => {
          setFailedOpen(false);
          openConfirm();
        }}
      />
    </>
  );
}
