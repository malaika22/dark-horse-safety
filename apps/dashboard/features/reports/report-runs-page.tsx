"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { DashboardBadge, DashboardDataTable, DashboardDrawer, DashboardSearchInput, DashboardSelectField, DashboardStatCell, DashboardStatGrid, DashboardStatRow, DashboardToolbarButton, type DashboardBadgeVariant, type DashboardDataTableColumn } from "@dark-horse-safety/ui";
import { safetyRecordsApi, type HubRun } from "@/lib/safety-records-api";
import { toastApiError } from "@/lib/toast";
import { pushUrl, useUrlSearch, useUrlValue } from "@/lib/use-url-search";
import { TileBones } from "@/features/loading/skeletons";

function tone(status: string): DashboardBadgeVariant {
  if (status === "FAILED") return "error";
  if (status === "GENERATING" || status === "EXPIRED") return "warning";
  if (status === "STATUTORY") return "operations";
  return "success";
}

/** The Run history tab of Reports. ?report= shows the runs of one report. */
export function ReportRuns() {
  const router = useRouter();
  const report = useUrlValue("report");
  const [items, setItems] = React.useState<HubRun[]>([]);
  const [summary, setSummary] = React.useState({ total: 0, delivered: 0, failed: 0, generating: 0 });
  const [loaded, setLoaded] = React.useState(false);
  const [query, setQuery] = useUrlSearch();
  const [status, setStatus] = React.useState("");
  const [triggered, setTriggered] = React.useState("");
  const [sort, setSort] = React.useState("newest");
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  const [sortOpen, setSortOpen] = React.useState(false);

  React.useEffect(() => {
    safetyRecordsApi.reportRuns({ q: query || undefined, report: report || undefined, status: status || undefined, triggered: triggered || undefined, sort }).then((res) => {
      setItems(res.data.items);
      setSummary(res.data.summary);
    }).catch((error) => toastApiError(error)).finally(() => setLoaded(true));
  }, [query, report, status, triggered, sort]);

  const columns: DashboardDataTableColumn<HubRun>[] = [
    { id: "date", header: "Date", cell: (row) => <div><p>{row.date}</p><p className="text-[12px] text-[#A1A1AA]">{row.time}</p></div> },
    { id: "report", header: "Report", cell: (row) => <div><p className="text-white">{row.report}</p><p className="text-[12px] text-[#A1A1AA]">{row.reportId}</p></div> },
    { id: "period", header: "Period", cell: (row) => row.period },
    { id: "by", header: "Triggered by", cell: (row) => row.triggeredBy },
    { id: "format", header: "Format", cell: (row) => row.format },
    { id: "rows", header: "Rows", cell: (row) => row.rows },
    { id: "status", header: "Status", cell: (row) => <DashboardBadge variant={tone(row.status)}>{row.status}</DashboardBadge> },
    { id: "delivery", header: "Delivery", cell: (row) => row.delivery },
  ];

  return (
    <div className="space-y-5">
      {loaded ? (
        <DashboardStatGrid>
          <DashboardStatRow columns={4}>
            <DashboardStatCell icon="lightning" title="Total runs" value={String(summary.total)} meta="All runs" />
            <DashboardStatCell icon="document" title="Ready" value={String(summary.delivered)} meta="Built and available" />
            <DashboardStatCell icon="alert" className={summary.failed > 0 ? "!bg-[#460809]" : undefined} title="Failed" value={String(summary.failed)} meta="Open a failed run to retry it" />
            <DashboardStatCell icon="time" title="Generating" value={String(summary.generating)} meta="Still building" />
          </DashboardStatRow>
        </DashboardStatGrid>
      ) : (
        <TileBones kind="list" count={4} icons />
      )}
      <div className="flex flex-wrap gap-2">
        <DashboardSearchInput value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search runs..." className="min-w-[220px] flex-1" />
        <DashboardToolbarButton onClick={() => setFiltersOpen(true)}>Filter</DashboardToolbarButton>
        <div className="relative">
          <DashboardToolbarButton onClick={() => setSortOpen((open) => !open)}>Sort: date ({sort})</DashboardToolbarButton>
          {sortOpen ? (
            <div className="absolute right-0 z-30 mt-2 w-44 rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] p-1">
              <button type="button" className="block w-full rounded px-3 py-2 text-left text-xs uppercase text-white" onClick={() => { setSort("newest"); setSortOpen(false); }}>Date (newest)</button>
              <button type="button" className="block w-full rounded px-3 py-2 text-left text-xs uppercase text-white" onClick={() => { setSort("oldest"); setSortOpen(false); }}>Date (oldest)</button>
            </div>
          ) : null}
        </div>
      </div>
      {report ? (
        <div className="flex items-center gap-2 text-[12px] uppercase text-[#A1A1AA]">
          <span>Showing runs of {report}</span>
          <DashboardToolbarButton onClick={() => pushUrl({ report: "", q: "" })}>Show all runs</DashboardToolbarButton>
        </div>
      ) : null}
      <DashboardDataTable columns={columns} rows={items} getRowId={(row) => row.id} onRowClick={(row) => { if (row.status === "FAILED") router.push("/reports/runs/" + row.id); }} rowHref={(row) => (row.status === "FAILED" ? "/reports/runs/" + row.id : undefined)} loading={!loaded && "report runs"} emptyMessage={summary.total === 0 ? "No report has been run yet. Each run shows here with its period, who started it, its format, rows and status." : "No runs match these filters."} />
      <DashboardDrawer open={filtersOpen} onClose={() => setFiltersOpen(false)} title="Filters" footer={<div className="flex justify-end gap-2"><DashboardToolbarButton onClick={() => { setStatus(""); setTriggered(""); }}>Clear all</DashboardToolbarButton><DashboardToolbarButton variant="primary" onClick={() => setFiltersOpen(false)}>Apply</DashboardToolbarButton></div>}>
        <div className="space-y-3">
          <DashboardSelectField label="Status" value={status} onChange={(event) => setStatus(event.target.value)} options={["READY"].map((value) => ({ value, label: value }))} />
          <DashboardSelectField label="Triggered by" value={triggered} onChange={(event) => setTriggered(event.target.value)} options={[{ value: "MANUAL", label: "Manual" }]} />
        </div>
      </DashboardDrawer>
    </div>
  );
}
