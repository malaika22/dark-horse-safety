"use client";

import * as React from "react";
import {
  DashboardDataTable,
  DashboardPagination,
  DashboardSearchInput,
  DashboardStatCell,
  DashboardStatGrid,
  DashboardStatRow,
  DashboardToolbarButton,
  cn,
  type DashboardDataTableColumn,
} from "@dark-horse-safety/ui";
import { ApiError } from "@dark-horse-safety/api-client";
import { downloadCsv, hrApi } from "@/lib/hr-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { formatYardDate } from "@/lib/yard-time";
import { PageLoader } from "@/features/loading/brand-loader";
import {
  useSetHeaderActions,
  useSetHeaderBreadcrumb,
} from "@/features/app-shell/header-actions-context";

type Kpi = Awaited<ReturnType<typeof hrApi.offCycleKpi>>["data"];
type Row = Awaited<ReturnType<typeof hrApi.listOffCycle>>["data"]["items"][number];

function StatusPill({ status }: { status: string }) {
  const done = /process|closed|nothing/i.test(status);
  return (
    <span
      className={cn(
        "inline-flex h-5 items-center rounded-full border-[0.5px] px-2 font-sans text-[11px] uppercase",
        done ? "border-[#1F5135] bg-[#0F2A1C] text-[#7FD3A0]" : "border-[#6B5520] bg-[#3A3018] text-[#E6D7A2]",
      )}
    >
      {status}
    </span>
  );
}

export function OffCycleRunPage() {
  const [kpi, setKpi] = React.useState<Kpi | null>(null);
  const [rows, setRows] = React.useState<Row[]>([]);
  const [total, setTotal] = React.useState(0);
  const [page, setPage] = React.useState(1);
  const [loading, setLoading] = React.useState(true);
  const [adminOnly, setAdminOnly] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [debouncedQ, setDebouncedQ] = React.useState("");
  const [reveal, setReveal] = React.useState(false);

  useSetHeaderBreadcrumb("Employees & HR / Payroll Export / Off-cycle Run");

  React.useEffect(() => {
    const t = window.setTimeout(() => setDebouncedQ(query.trim()), 250);
    return () => window.clearTimeout(t);
  }, [query]);

  const load = React.useCallback(async () => {
    try {
      const [k, list] = await Promise.all([
        hrApi.offCycleKpi(reveal),
        hrApi.listOffCycle({ q: debouncedQ || undefined, page, pageSize: 25, reveal: reveal ? 1 : undefined }),
      ]);
      setKpi(k.data);
      setRows(list.data.items);
      setTotal(list.data.total);
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) setAdminOnly(true);
      else toastApiError(err);
    } finally {
      setLoading(false);
    }
  }, [debouncedQ, page, reveal]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const process = React.useCallback(async () => {
    setBusy(true);
    try {
      const res = await hrApi.processOffCycleRun();
      toastSuccess(res.data.message || `${res.data.processed} entries processed`);
      await load();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }, [load]);

  useSetHeaderActions(
    adminOnly ? null : (
      <DashboardToolbarButton variant="primary" disabled={busy || !kpi?.pendingCount} onClick={() => void process()}>
        Process run
      </DashboardToolbarButton>
    ),
    [adminOnly, busy, kpi?.pendingCount, process],
  );

  const columns: DashboardDataTableColumn<Row>[] = [
    {
      id: "employee",
      header: "Employee",
      className: "min-w-[140px]",
      cell: (r) => (
        <div className="min-w-0">
          <p className="truncate font-sans text-[13px] uppercase text-[#E4E4E7]">{r.name}</p>
          <p className="font-sans text-[11px] uppercase text-[#71717B]">{r.code}</p>
        </div>
      ),
    },
    { id: "cycle", header: "Original cycle", className: "min-w-[120px]", cell: (r) => r.originalCycle },
    { id: "reason", header: "Reason for reopen", className: "min-w-[180px]", cell: (r) => <span className="text-[#A1A1AA]">{r.reason}</span> },
    { id: "original", header: "Original", className: "min-w-[120px]", cell: (r) => r.original },
    { id: "updated", header: "Updated", className: "min-w-[120px]", cell: (r) => <span className="text-[#E4E4E7]">{r.updated}</span> },
    { id: "delta", header: "Delta", cell: (r) => <span className="text-[#E4E4E7]">{r.delta}</span> },
    { id: "impact", header: "$ Impact", className: "min-w-[90px]", cell: (r) => <span className="text-[#E4E4E7]">{r.dollarImpact}</span> },
    { id: "status", header: "Status", cell: (r) => <StatusPill status={r.status} /> },
  ];

  if (loading) return <PageLoader label="Loading off-cycle run" />;

  if (adminOnly)
    return (
      <div className="p-5">
        <div className="rounded-lg border-[0.5px] border-divider bg-panel px-4 py-6 text-center">
          <p className="font-sans text-[12px] uppercase text-[#E4E4E7]">Only admins can see payroll.</p>
        </div>
      </div>
    );

  const day = (ymd: string) => (ymd ? formatYardDate(`${ymd.slice(0, 10)}T00:00:00.000Z`) : "—");

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <DashboardStatGrid>
        <DashboardStatRow columns={5}>
          <DashboardStatCell icon="lightning" title="Entries reopened" value={String(kpi?.entriesReopened ?? 0)} meta="For off-cycle processing" />
          <DashboardStatCell icon="document" title="Total delta hours" value={kpi?.totalDeltaHours ?? "—"} meta="Since reopened" />
          <DashboardStatCell icon="time" title="Total delta $" value={kpi?.totalDeltaDollars ?? "—"} meta="Net payroll impact" />
          <DashboardStatCell icon="folder" title="Approved by" value={kpi?.approvedBy || "—"} meta="Admin who processed the last run" />
          <DashboardStatCell icon="alert" title="Run status" value={kpi?.runStatus ?? "—"} meta={kpi?.pendingCount ? "Awaiting processing" : "Nothing pending"} />
        </DashboardStatRow>
      </DashboardStatGrid>
      <div className="flex flex-wrap items-center gap-2">
        <DashboardSearchInput
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setPage(1);
          }}
          placeholder="Search employee, pay cycle..."
          className="max-w-xs"
        />
        <DashboardToolbarButton className="ml-auto" onClick={() => setReveal((r) => !r)}>
          {reveal ? "Hide Pay" : "Show Pay"}
        </DashboardToolbarButton>
        <DashboardToolbarButton
          disabled={!rows.length}
          onClick={() =>
            downloadCsv([["Employee", "Code", "Original cycle", "Reason", "Original", "Updated", "Delta", "Impact", "Status"], ...rows.map((r) => [r.name, r.code, r.originalCycle, r.reason, r.original, r.updated, r.delta, r.dollarImpact, r.status])].map((line) => line.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n"), "off-cycle-run.csv")
          }
        >
          Export entries
        </DashboardToolbarButton>
      </div>
      <DashboardDataTable columns={columns} rows={rows} getRowId={(r) => r.id} emptyMessage="No entries reopened for off-cycle processing" />
      <DashboardPagination page={page} pageSize={25} total={total} onPageChange={setPage} />
      {kpi?.pastRuns?.length ? (
        <div className="space-y-2">
          <p className="font-sans text-[12px] uppercase text-[#71717B]">Past off-cycle runs (ADP payroll import)</p>
          <DashboardDataTable
            rows={kpi.pastRuns}
            getRowId={(r) => r.code}
            columns={[
              { id: "check", header: "Check date", className: "min-w-[110px]", cell: (r) => <span className="text-[#E4E4E7]">{day(r.checkDate)}</span> },
              { id: "period", header: "Pay period", className: "min-w-[200px]", cell: (r) => <span className="text-[#C8C8C8]">{day(r.periodStart)} – {day(r.periodEnd)}</span> },
              { id: "checks", header: "Checks", cell: (r) => <span className="text-[#E4E4E7]">{r.checks}</span> },
              { id: "hours", header: "Hours", cell: (r) => <span className="text-[#E4E4E7]">{r.hours.toFixed(1)}H</span> },
              { id: "status", header: "Status", cell: (r) => <StatusPill status={r.status} /> },
            ]}
          />
        </div>
      ) : null}
    </div>
  );
}
