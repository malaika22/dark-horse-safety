"use client";

import * as React from "react";
import {
  DashboardDataTable,
  DashboardSearchInput,
  DashboardStatCell,
  DashboardStatGrid,
  DashboardStatRow,
  DashboardToolbarButton,
  cn,
  type DashboardDataTableColumn,
} from "@dark-horse-safety/ui";
import { downloadCsv, hrApi } from "@/lib/hr-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { PageLoader } from "@/features/loading/brand-loader";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";

type Kpi = Awaited<ReturnType<typeof hrApi.offCycleKpi>>["data"];
type Row = Awaited<ReturnType<typeof hrApi.listOffCycle>>["data"]["items"][number];

function StatusPill({ status }: { status: string }) {
  const done = /process|closed/i.test(status);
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
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [query, setQuery] = React.useState("");

  const load = React.useCallback(async () => {
    try {
      const [k, list] = await Promise.all([hrApi.offCycleKpi(), hrApi.listOffCycle({ pageSize: 200 })]);
      setKpi(k.data);
      setRows(list.data.items);
    } catch (err) {
      toastApiError(err);
    } finally {
      setLoading(false);
    }
  }, []);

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
    <DashboardToolbarButton variant="primary" disabled={busy || !kpi?.pendingCount} onClick={() => void process()}>
      Process run
    </DashboardToolbarButton>,
    [busy, kpi?.pendingCount, process],
  );

  const shown = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) => [r.name, r.code, r.originalCycle, r.reason].some((v) => v.toLowerCase().includes(q)));
  }, [rows, query]);

  const columns: DashboardDataTableColumn<Row>[] = [
    {
      id: "employee",
      header: "Employee",
      width: "22%",
      cell: (r) => (
        <div className="min-w-0">
          <p className="truncate font-sans text-[13px] uppercase text-[#E4E4E7]">{r.name}</p>
          <p className="font-sans text-[11px] uppercase text-[#71717B]">{r.code}</p>
        </div>
      ),
    },
    { id: "cycle", header: "Original cycle", width: "13%", cell: (r) => r.originalCycle },
    { id: "reason", header: "Reason for reopen", width: "25%", cell: (r) => <span className="text-[#A1A1AA]">{r.reason}</span> },
    { id: "original", header: "Original", width: "8%", cell: (r) => r.original },
    { id: "updated", header: "Updated", width: "8%", cell: (r) => <span className="text-[#E4E4E7]">{r.updated}</span> },
    { id: "delta", header: "Delta", width: "8%", cell: (r) => <span className="text-[#E4E4E7]">{r.delta}</span> },
    { id: "impact", header: "$ Impact", width: "8%", cell: (r) => <span className="text-[#E4E4E7]">{r.dollarImpact}</span> },
    { id: "status", header: "Status", width: "8%", cell: (r) => <StatusPill status={r.status} /> },
  ];

  if (loading) return <PageLoader label="Loading off-cycle run" />;

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <DashboardStatGrid>
        <DashboardStatRow columns={5}>
          <DashboardStatCell icon="lightning" title="Entries reopened" value={String(kpi?.entriesReopened ?? 0)} meta="Ready for off-cycle processing" />
          <DashboardStatCell icon="document" title="Total delta hours" value={kpi?.totalDeltaHours ?? "0H"} meta="Since reopened" />
          <DashboardStatCell icon="time" title="Total delta $" value={kpi?.totalDeltaDollars ?? "$0"} meta="Net payroll impact" />
          <DashboardStatCell icon="folder" title="Approved by" value={kpi?.approvedBy || "—"} meta="CEO override" />
          <DashboardStatCell icon="alert" title="Run status" value={kpi?.runStatus ?? "—"} meta={kpi?.pendingCount ? "Awaiting processing" : "Nothing pending"} />
        </DashboardStatRow>
      </DashboardStatGrid>
      <div className="flex flex-wrap items-center gap-2">
        <DashboardSearchInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search employee, pay cycle..." className="max-w-xs" />
        <DashboardToolbarButton
          className="ml-auto"
          onClick={() =>
            downloadCsv([["Employee", "Code", "Original cycle", "Reason", "Original", "Updated", "Delta", "Impact", "Status"], ...shown.map((r) => [r.name, r.code, r.originalCycle, r.reason, r.original, r.updated, r.delta, r.dollarImpact, r.status])].map((line) => line.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n"), "off-cycle-run.csv")
          }
        >
          Export
        </DashboardToolbarButton>
      </div>
      <DashboardDataTable fixedLayout columns={columns} rows={shown} getRowId={(r) => r.id} emptyMessage="No entries reopened for off-cycle processing" />
      {kpi?.pastRuns?.length ? (
        <div className="space-y-2">
          <p className="font-sans text-[12px] uppercase text-[#71717B]">Past off-cycle runs (ADP payroll import)</p>
          <DashboardDataTable
            fixedLayout
            rows={kpi.pastRuns}
            getRowId={(r) => r.code}
            columns={[
              { id: "check", header: "Check date", cell: (r) => <span className="text-[#E4E4E7]">{r.checkDate}</span> },
              { id: "period", header: "Pay period", cell: (r) => <span className="text-[#C8C8C8]">{r.periodStart} – {r.periodEnd}</span> },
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
