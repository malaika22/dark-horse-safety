"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { DashboardBadge, DashboardDataTable, DashboardDrawer, DashboardRowActionMenu, DashboardSearchInput, DashboardSelectField, DashboardToolbarButton, type DashboardBadgeVariant, type DashboardDataTableColumn } from "@dark-horse-safety/ui";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { useSession } from "@/features/app-shell/session-context";
import { safetyRecordsApi, type HubReport, type HubSummary } from "@/lib/safety-records-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { openListTab, pushUrl, useUrlReady, useUrlSearch, useUrlValue } from "@/lib/use-url-search";
import { useRecordData } from "@/features/records/record-list";
import { RecordTabs } from "@/features/records/record-tabs";
import { FigureRow, onlyFilter } from "@/features/records/figures";
import { ListSkeleton, TileBones } from "@/features/loading/skeletons";
import { ReportRuns } from "./report-runs-page";

const CADENCES = ["DAILY", "WEEKLY", "BI-WEEKLY", "MONTHLY", "QUARTERLY", "ANNUAL", "PER PAY CYCLE", "ON DEMAND"];

function tone(status: string): DashboardBadgeVariant {
  if (status === "FAILED" || status === "NEEDS MODULE") return "error";
  if (status === "DUE THIS CYCLE" || status === "DRAFT") return "warning";
  if (status === "STATUTORY") return "operations";
  return "success";
}

/** Reports: the reports themselves, and every time one was run. */
export function ReportsHubPage() {
  // The first render may still read the previous page's URL: wait for this page's filters.
  return useUrlReady() ? <ReportTabs /> : <ListSkeleton what="reports" tabs={2} tiles={4} filters={2} cols={8} />;
}

function ReportTabs() {
  const tab = useUrlValue("tab");
  const reports = useRecordData("reports", () => safetyRecordsApi.reportsHub());
  const runs = useRecordData("runs", () => safetyRecordsApi.reportRuns());
  return (
    <div className="overflow-x-hidden bg-[#09090B] p-5">
      <RecordTabs
        label="Reports"
        value={tab}
        onChange={openListTab}
        tabs={[
          { id: "reports", label: "Reports", count: reports.data?.summary.catalogue, render: () => <ReportList onRun={runs.reload} /> },
          { id: "runs", label: "Run history", count: runs.data?.summary.total, render: () => <ReportRuns /> },
        ]}
      />
    </div>
  );
}

function ReportList({ onRun }: { onRun: () => void }) {
  const router = useRouter();
  const { user } = useSession();
  // Schedules and custom reports are for admins and supervisors; the API refuses everyone else.
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const [items, setItems] = React.useState<HubReport[]>([]);
  const [summary, setSummary] = React.useState<HubSummary | null>(null);
  const [loaded, setLoaded] = React.useState(false);
  const [query, setQuery] = useUrlSearch();
  const [sort, setSort] = React.useState("next");
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  const [sortOpen, setSortOpen] = React.useState(false);
  const [newOpen, setNewOpen] = React.useState(false);
  const [category, setCategory] = React.useState("");
  const [cadence, setCadence] = React.useState("");
  const [status, setStatus] = React.useState("");
  const [recipients, setRecipients] = React.useState("");
  const [schedule, setSchedule] = React.useState<HubReport | null>(null);
  const [generate, setGenerate] = React.useState<HubReport | null>(null);
  const [generating, setGenerating] = React.useState(false);
  const [people, setPeople] = React.useState("");
  const [schedCadence, setSchedCadence] = React.useState("");
  const [schedFormat, setSchedFormat] = React.useState("PDF");
  const sortLabel: Record<string, string> = { next: "Next run", last: "Last run", name: "Name", category: "Category", status: "Status" };

  const load = React.useCallback(() => {
    safetyRecordsApi.reportsHub({
      q: query || undefined,
      sort,
      category: category || undefined,
      cadence: cadence || undefined,
      status: status || undefined,
      recipients: recipients || undefined,
    }).then((res) => { setItems(res.data.items); setSummary(res.data.summary); }).catch((error) => toastApiError(error)).finally(() => setLoaded(true));
  }, [query, sort, category, cadence, status, recipients]);

  React.useEffect(() => { load(); }, [load]);

  useSetHeaderActions(
    <div className="relative flex gap-2">
      <DashboardToolbarButton variant="primary" showChevron onClick={() => setNewOpen((open) => !open)}>New report</DashboardToolbarButton>
      {newOpen ? (
        <div className="absolute right-0 top-11 z-30 w-64 rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] p-1">
          <button type="button" className="block w-full rounded px-3 py-2 text-left text-xs uppercase text-white hover:bg-[#27272A]" onClick={() => { setNewOpen(false); setGenerate(items[0] ?? null); }}>Generate a report · one-off</button>
          {canManage ? <button type="button" className="block w-full rounded px-3 py-2 text-left text-xs uppercase text-white hover:bg-[#27272A]" onClick={() => router.push("/reports/build")}>Build custom report</button> : null}
        </div>
      ) : null}
    </div>,
    [newOpen, items, canManage],
  );

  const only = onlyFilter({ category: "", cadence: "", status: "", recipients: "" }, { category, cadence, status, recipients }, query, (next) => {
    setCategory(next.category);
    setCadence(next.cadence);
    setStatus(next.status);
    setRecipients(next.recipients);
    setQuery("");
  });

  const columns: DashboardDataTableColumn<HubReport>[] = [
    { id: "name", header: "Report", cell: (row) => <div><p className="text-white">{row.name}</p><p className="text-[12px] text-[#A1A1AA]">{row.id}</p></div> },
    { id: "category", header: "Category", cell: (row) => row.category },
    { id: "cadence", header: "Cadence", cell: (row) => <div><p>{row.cadence}</p>{!row.live ? <p className="text-[12px] text-[#A1A1AA]">Not sent by itself yet</p> : row.paused ? <p className="text-[12px] text-[#E6D7A2]">Paused</p> : row.recipients.length === 0 ? <p className="text-[12px] text-[#E6D7A2]">No recipients</p> : null}</div> },
    { id: "last", header: "Last run", cell: (row) => row.lastRun },
    { id: "next", header: "Next run", cell: (row) => row.nextRun },
    { id: "goes", header: "Goes to", cell: (row) => row.goesTo },
    { id: "format", header: "Format", cell: (row) => row.format },
    { id: "status", header: "Status", cell: (row) => <DashboardBadge variant={tone(row.status)}>{row.status}</DashboardBadge> },
    { id: "more", header: "", cell: (row) => (
      <DashboardRowActionMenu items={[
        { id: "run", label: "Run now", onSelect: () => safetyRecordsApi.generateHubReport(row.id).then(() => { toastSuccess(`${row.name} generated`); load(); onRun(); }).catch((error) => toastApiError(error)) },
        { id: "options", label: "Generate with options", onSelect: () => setGenerate(row) },
        ...(canManage && row.live ? [{ id: "schedule", label: "Edit schedule", onSelect: () => { setSchedule(row); setPeople(row.recipients.join(", ")); setSchedCadence(row.cadence.toUpperCase()); setSchedFormat(/csv/i.test(row.format) ? "CSV" : /xls|excel/i.test(row.format) ? "EXCEL" : "PDF"); } }] : []),
        { id: "preview", label: "Preview last run", onSelect: () => router.push("/reports/r/" + row.id) },
        { id: "history", label: "View run history", onSelect: () => pushUrl({ q: "", tab: "runs", report: row.id }) },
        ...(canManage && row.live ? [{ id: "pause", label: row.paused ? "Resume auto-run" : "Pause auto-run", onSelect: () => safetyRecordsApi.scheduleHubReport(row.id, { paused: !row.paused }).then(() => load()).catch((error) => toastApiError(error)) }] : []),
      ]} />
    ) },
  ];

  return (
    <div className="space-y-5">
      {loaded ? (
        <FigureRow
          figures={[
            { label: "All in catalogue", value: String(summary?.catalogue ?? 0), note: `${summary?.operational ?? 0} operational · ${summary?.compliance ?? 0} compliance`, ...only({}) },
            { kind: "waiting", label: "Due this cycle", value: String(summary?.due ?? 0), note: summary?.dueMeta, tone: "act", ...only({ status: "DUE THIS CYCLE" }) },
            { kind: "problem", label: "Failed", value: String(summary?.failed ?? 0), note: summary?.failedMeta, tone: "bad" },
            { kind: "date", label: "Last run", value: summary?.lastRun ?? "—", note: summary?.lastRunMeta },
          ]}
        />
      ) : (
        <TileBones kind="list" count={4} />
      )}
      <div className="flex flex-wrap items-center gap-2">
        <DashboardSearchInput value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search reports..." className="min-w-[240px] flex-1" />
        <DashboardToolbarButton onClick={() => setFiltersOpen(true)}>Filter</DashboardToolbarButton>
        <div className="relative">
          <DashboardToolbarButton onClick={() => setSortOpen((open) => !open)}>Sort: {sortLabel[sort] ?? sort}</DashboardToolbarButton>
          {sortOpen ? (
            <div className="absolute right-0 z-30 mt-2 w-44 rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] p-1">
              {[["next", "Next run"], ["last", "Last run"], ["name", "Name"], ["category", "Category"], ["status", "Status"]].map(([id, label]) => (
                <button key={id} type="button" className="block w-full rounded px-3 py-2 text-left text-xs uppercase text-white hover:bg-[#27272A]" onClick={() => { setSort(id); setSortOpen(false); }}>{label}</button>
              ))}
            </div>
          ) : null}
        </div>
      </div>
      <DashboardDataTable columns={columns} rows={items} getRowId={(row) => row.id} onRowClick={(row) => router.push("/reports/r/" + row.id)} rowHref={(row) => "/reports/r/" + row.id} loading={!loaded && "reports"} emptyMessage="No reports match these filters." />
      <p className="text-[12px] uppercase text-[#A1A1AA]">{items.length} reports · only reports worked out from the app's own records can be emailed on a schedule; the others still show the client's file</p>

      <DashboardDrawer open={filtersOpen} onClose={() => setFiltersOpen(false)} title="Filters" footer={<div className="flex justify-end gap-2"><DashboardToolbarButton onClick={() => { setCategory(""); setCadence(""); setStatus(""); setRecipients(""); }}>Clear all</DashboardToolbarButton><DashboardToolbarButton variant="primary" onClick={() => setFiltersOpen(false)}>Apply</DashboardToolbarButton></div>}>
        <div className="space-y-3">
          <DashboardSelectField label="Category" value={category} onChange={(event) => setCategory(event.target.value)} options={["PAYROLL", "BILLING", "SAFETY", "OPERATIONS", "CRM", "HR", "FLEET", "FINANCE"].map((value) => ({ value, label: value }))} />
          <DashboardSelectField label="Cadence" value={cadence} onChange={(event) => setCadence(event.target.value)} options={CADENCES.map((value) => ({ value, label: value }))} />
          <DashboardSelectField label="Status" value={status} onChange={(event) => setStatus(event.target.value)} options={["ACTIVE", "DRAFT"].map((value) => ({ value, label: value }))} />
          <DashboardSelectField label="Has recipients" value={recipients} onChange={(event) => setRecipients(event.target.value)} options={[{ value: "SET", label: "Has recipients" }, { value: "NONE", label: "No recipients" }]} />
        </div>
      </DashboardDrawer>

      <DashboardDrawer open={Boolean(schedule)} onClose={() => setSchedule(null)} title={schedule ? `Schedule · ${schedule.name}` : "Schedule"} footer={<div className="flex justify-between"><DashboardToolbarButton onClick={() => schedule && safetyRecordsApi.scheduleHubReport(schedule.id, { paused: true }).then(() => { setSchedule(null); load(); toastSuccess("Schedule paused"); }).catch((error) => toastApiError(error))}>Pause schedule</DashboardToolbarButton><DashboardToolbarButton variant="primary" onClick={() => schedule && safetyRecordsApi.scheduleHubReport(schedule.id, { cadence: schedCadence, format: schedFormat, recipients: people.split(",").map((item) => item.trim()).filter(Boolean) }).then(() => { setSchedule(null); load(); toastSuccess("Schedule saved"); }).catch((error) => toastApiError(error))}>Save schedule</DashboardToolbarButton></div>}>
        {schedule ? (
          <div className="space-y-5">
            <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">{schedule.id} · {schedule.category}</p>
            <p className="font-sans text-[13px] leading-5 text-[#A1A1AA]">Emailed after 7 AM yard time with the days that just ended, from the live {schedule.id === "RPT-15" ? "Ticket adjustments" : "Quote variance"} report. Run history shows whether it was sent.</p>
            <div>
              <DashboardSelectField label="Cadence" value={schedCadence} onChange={(event) => setSchedCadence(event.target.value)} options={CADENCES.map((value) => ({ value, label: value }))} />
            </div>
            <div>
              <span className="mb-1.5 block font-sans text-[12px] uppercase text-[#E4E4E7]">Recipients</span>
              <div className="flex flex-wrap gap-1.5">
                {people.split(",").map((p) => p.trim()).filter(Boolean).map((p) => (
                  <span key={p} className="inline-flex h-7 items-center gap-1.5 rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] px-2 font-sans text-[11px] uppercase text-[#E4E4E7]">{p}<button type="button" aria-label={`Remove ${p}`} className="text-[#A1A1AA] hover:text-white" onClick={() => setPeople(people.split(",").map((x) => x.trim()).filter((x) => x && x !== p).join(", "))}>×</button></span>
                ))}
              </div>
              <input placeholder="+ Add external email, press enter" className="mt-2 h-9 w-full rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[13px] text-white placeholder:uppercase placeholder:text-[#A1A1AA]" onBlur={(event) => { const v = event.currentTarget.value.trim(); if (v) { setPeople([people, v].filter(Boolean).join(", ")); event.currentTarget.value = ""; } }} onKeyDown={(event) => { const v = event.currentTarget.value.trim(); if (event.key === "Enter" && v) { setPeople([people, v].filter(Boolean).join(", ")); event.currentTarget.value = ""; } }} />
              {people.trim() === "" ? <p className="mt-2 rounded-md border-[0.5px] border-[#6B5520] bg-[#3A3018] px-3 py-2 font-sans text-[12px] uppercase text-[#E6D7A2]">No recipients · nothing is sent until you add one</p> : null}
            </div>
            <div>
              <span className="mb-1.5 block font-sans text-[12px] uppercase text-[#E4E4E7]">Format</span>
              <div className="flex gap-5">
                {["PDF", "EXCEL", "CSV"].map((f) => (
                  <label key={f} className="flex cursor-pointer items-center gap-2 font-sans text-[12px] uppercase text-[#E4E4E7]"><input type="radio" name="sched-format" checked={schedFormat === f} onChange={() => setSchedFormat(f)} className="accent-[#E4E4E7]" />{f}</label>
                ))}
              </div>
            </div>
          </div>
        ) : null}
      </DashboardDrawer>

      <DashboardDrawer open={Boolean(generate)} onClose={() => { setGenerate(null); setGenerating(false); }} title="Generate report" footer={<div className="flex justify-end gap-2"><DashboardToolbarButton onClick={() => setGenerate(null)}>Cancel</DashboardToolbarButton><DashboardToolbarButton variant="primary" disabled={generating} onClick={() => { if (!generate) return; setGenerating(true); const report = generate; safetyRecordsApi.generateHubReport(report.id).then(() => { toastSuccess(`${report.name} generated`); setGenerating(false); setGenerate(null); router.push("/reports/r/" + report.id); }).catch((error) => { setGenerating(false); toastApiError(error); }); }}>{generating ? "Generating" : "Generate"}</DashboardToolbarButton></div>}>
        {generate ? (
          <div className="space-y-3 text-sm text-white">
            <DashboardSelectField label="Report" value={generate.id} onChange={(event) => setGenerate(items.find((item) => item.id === event.target.value) ?? generate)} options={items.map((item) => ({ value: item.id, label: `${item.name} · ${item.id}` }))} />
            <p className="text-[12px] uppercase text-[#A1A1AA]">Format · {generate.format} · delivery · download now</p>
            {generating ? <p className="rounded-md border-[0.5px] border-[#2F4A6B] bg-[#17304A] px-3 py-2 text-[12px] uppercase text-[#D5E6F7]">Generating · opens the report preview when ready</p> : null}
          </div>
        ) : null}
      </DashboardDrawer>
    </div>
  );
}
