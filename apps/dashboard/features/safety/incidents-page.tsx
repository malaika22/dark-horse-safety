"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DashboardBadge,
  DashboardDataTable,
  DashboardDrawer,
  DashboardExportMenu,
  DashboardSearchInput,
  DashboardSelectField,
  DashboardSortMenu,
  DashboardStatCell,
  DashboardStatGrid,
  DashboardStatRow,
  DashboardToggle,
  DashboardToolbarButton,
  type DashboardBadgeVariant,
  type DashboardDataTableColumn,
  type DashboardSortDirection,
} from "@dark-horse-safety/ui";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { safetyRecordsApi, type IncidentRecord } from "@/lib/safety-records-api";
import { LogIncidentDialog } from "./log-incident-dialog";
import { toastApiError } from "@/lib/toast";
import { useUrlSearch } from "@/lib/use-url-search";

const SORTS = [
  { id: "newest", label: "Date (newest)" },
  { id: "oldest", label: "Date (oldest)" },
  { id: "severity", label: "Severity" },
  { id: "days", label: "Days open" },
  { id: "overdue", label: "Overdue first" },
];

function tone(value: string): DashboardBadgeVariant {
  const text = value.toUpperCase();
  if (text === "CLOSED" || text === "LOW") return "success";
  if (text === "HIGH" || text === "CRITICAL" || text.includes("RECORD")) return "error";
  if (text === "OPEN" || text.includes("INVESTIGAT") || text === "MEDIUM") return "warning";
  return "operations";
}

export function IncidentsPage() {
  const router = useRouter();
  const [query, setQuery] = useUrlSearch();
  const [sort, setSort] = React.useState("newest");
  const [direction, setDirection] = React.useState<DashboardSortDirection>("desc");
  const [chip, setChip] = React.useState("");
  const [rows, setRows] = React.useState<IncidentRecord[]>([]);
  const [employees, setEmployees] = React.useState<string[]>([]);
  const [types, setTypes] = React.useState<string[]>([]);
  const [locations, setLocations] = React.useState<string[]>([]);
  const [summary, setSummary] = React.useState({ open: 0, investigating: 0, nearMiss: 0, recordable: 0, daysSince: null as number | null, overdue: 0, openMeta: "", nearMissMeta: "", recordableMeta: "", daysMeta: "", overdueMeta: "" });
  const [drafts, setDrafts] = React.useState(0);
  const [logOpen, setLogOpen] = React.useState(false);
  const [refresh, setRefresh] = React.useState(0);
  const [open, setOpen] = React.useState(false);
  const [draft, setDraft] = React.useState({ type: "", severity: "", osha: "", status: "", employee: "", location: "", lostTime: false, openActions: false });
  const [applied, setApplied] = React.useState(draft);

  useSetHeaderActions(
    <DashboardToolbarButton variant="primary" showChevron onClick={() => setLogOpen(true)}>
      Log incident
    </DashboardToolbarButton>,
  );

  React.useEffect(() => {
    safetyRecordsApi
      .incidents({
        q: query || undefined,
        sort,
        chip: chip || undefined,
        type: applied.type || undefined,
        severity: applied.severity || undefined,
        osha: applied.osha || undefined,
        status: applied.status || undefined,
        employee: applied.employee || undefined,
        location: applied.location || undefined,
        lostTime: applied.lostTime ? "yes" : undefined,
        openActions: applied.openActions ? "yes" : undefined,
      })
      .then((res) => {
        setRows(res.data.items);
        setSummary(res.data.summary);
        setDrafts(res.data.drafts);
        setEmployees(res.data.employees ?? []);
        setTypes(res.data.types ?? []);
        setLocations(res.data.locations ?? []);
      })
      .catch((error) => toastApiError(error));
  }, [query, sort, chip, applied, refresh]);

  const columns: DashboardDataTableColumn<IncidentRecord>[] = [
    { id: "id", className: "min-w-[100px] max-w-[120px]", header: "INCIDENT ID", cell: (row) => <span className="underline">{row.id}<br />{row.date}</span> },
    { id: "location", className: "min-w-[100px] max-w-[130px]", header: "LOCATION / WELL", cell: (row) => <>{row.location}<br />{row.well}</> },
    { id: "customer", className: "min-w-[90px] max-w-[110px]", header: "CUSTOMER", cell: (row) => row.customer },
    { id: "type", className: "min-w-[80px] max-w-[100px]", header: "TYPE", cell: (row) => row.type },
    { id: "date", header: "DATE", cell: (row) => <>{row.date}<br />{row.open ? `${row.daysOpen} DAYS` : "CLOSED"}</> },
    { id: "severity", className: "min-w-[90px] max-w-[110px]", header: "SEVERITY", cell: (row) => <span className="text-[#E4E4E7]">{row.severity}<br /><span className="text-[#71717B]">Rated</span></span> },
    { id: "investigator", className: "min-w-[90px] max-w-[110px]", header: "INVESTIGATOR", cell: (row) => <span className="underline">{row.investigator}</span> },
    { id: "cause", className: "min-w-[100px] max-w-[130px]", header: "ROOT CAUSE", cell: (row) => <DashboardBadge pill variant="operations" className="max-w-[120px] truncate">{row.rootCause}</DashboardBadge> },
    { id: "action", className: "min-w-[100px] max-w-[130px]", header: "CORRECTIVE ACTION", cell: (row) => <DashboardBadge pill variant="warning" className="max-w-[120px] truncate">{row.action}</DashboardBadge> },
    { id: "status", header: "STATUS", cell: (row) => <DashboardBadge pill variant={tone(row.status)}>{row.status}</DashboardBadge> },
  ];

  const chips = [
    { id: "open", label: `OPEN · ${summary.open}` },
    { id: "near-miss", label: `NEAR MISS · ${summary.nearMiss}` },
    { id: "recordable", label: `RECORDABLE · ${summary.recordable}` },
    { id: "drafts", label: `DRAFTS · ${drafts}` },
  ];

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <div>
        <p className="font-sans text-[13px] uppercase text-[#71717B]">Incident investigation · open {summary.open} · under investigation {summary.investigating} · recordable {summary.recordable}</p>
      </div>
      <DashboardStatGrid>
        <DashboardStatRow columns={5}>
          <DashboardStatCell icon="document" title="OPEN" value={String(summary.open)} meta={summary.openMeta} />
          <DashboardStatCell icon="time" title="NEAR MISS" value={String(summary.nearMiss)} meta={summary.nearMissMeta} />
          <DashboardStatCell icon="alert" title="RECORDABLE" value={String(summary.recordable)} meta={summary.recordableMeta} />
          <DashboardStatCell icon="folder" title="DAYS SINCE" value={String(summary.daysSince ?? "—")} meta={summary.daysMeta} />
          <DashboardStatCell icon="lightning" title="OVERDUE" value={String(summary.overdue)} meta={summary.overdueMeta} />
        </DashboardStatRow>
      </DashboardStatGrid>
      <div className="flex flex-wrap items-center gap-2">
        <DashboardSearchInput value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search INC#, employee, location, description, OSHA case number..." className="min-w-[240px] flex-1" />
        <DashboardToolbarButton onClick={() => { setDraft(applied); setOpen(true); }}>Filter</DashboardToolbarButton>
        <DashboardSortMenu options={SORTS} field={sort} direction={direction} onFieldChange={setSort} onDirectionChange={setDirection} showDirectionInTrigger={false} />
        <DashboardExportMenu items={[{ id: "csv", label: "Export current view • CSV", onSelect: () => exportCsv(rows) }]} />
      </div>
      <div className="flex flex-wrap gap-2">
        {chips.map((item) => (
          <button key={item.id} type="button" onClick={() => setChip(chip === item.id ? "" : item.id)} className={`rounded-md border-[0.5px] px-3 py-1 text-[12px] uppercase tracking-wide ${chip === item.id ? "border-white bg-white text-black" : "border-[#27272A] text-[#E4E4E7]"}`}>
            {item.label}
          </button>
        ))}
      </div>
      <DashboardDataTable columns={columns} rows={rows} getRowId={(row) => row.id} onRowClick={(row) => router.push("/safety/incidents/" + encodeURIComponent(row.id))} rowHref={(row) => "/safety/incidents/" + encodeURIComponent(row.id)} emptyMessage="No incidents match these filters." />
      <DashboardDrawer
        open={open}
        title="FILTERS"
        onClose={() => setOpen(false)}
        footer={
          <div className="flex justify-end gap-2">
            <DashboardToolbarButton onClick={() => setOpen(false)}>Close</DashboardToolbarButton>
            <DashboardToolbarButton onClick={() => setDraft({ type: "", severity: "", osha: "", status: "", employee: "", location: "", lostTime: false, openActions: false })}>Clear all</DashboardToolbarButton>
            <DashboardToolbarButton variant="primary" onClick={() => { setApplied(draft); setOpen(false); }}>Apply</DashboardToolbarButton>
          </div>
        }
      >
        <div className="space-y-3">
          <DashboardSelectField label="TYPE" value={draft.type} onChange={(event) => setDraft({ ...draft, type: event.target.value })} options={["", ...types].map((item) => ({ value: item, label: item || "ALL TYPES" }))} />
          <DashboardSelectField label="SEVERITY" value={draft.severity} onChange={(event) => setDraft({ ...draft, severity: event.target.value })} options={["", "MEDIUM", "HIGH"].map((item) => ({ value: item, label: item || "ALL SEVERITIES" }))} />
          <DashboardSelectField label="OSHA RECORDABLE" value={draft.osha} onChange={(event) => setDraft({ ...draft, osha: event.target.value })} options={[{ value: "", label: "YES OR NO" }, { value: "yes", label: "YES" }, { value: "no", label: "NO" }]} />
          <DashboardSelectField label="STATUS" value={draft.status} onChange={(event) => setDraft({ ...draft, status: event.target.value })} options={["", "RECORDED", "DRAFT", "INVESTIGATING", "CLOSED"].map((item) => ({ value: item, label: item || "ANY STATUS" }))} />
          <DashboardSelectField label="INVESTIGATOR" value={draft.employee} onChange={(event) => setDraft({ ...draft, employee: event.target.value })} options={["", ...employees].map((item) => ({ value: item, label: item || "ALL INVESTIGATORS" }))} />
          <DashboardSelectField label="LOCATION" value={draft.location} onChange={(event) => setDraft({ ...draft, location: event.target.value })} options={["", ...locations].map((item) => ({ value: item, label: item || "ALL LOCATIONS" }))} />
          <DashboardToggle label="LOST TIME?" checked={draft.lostTime} onCheckedChange={(checked) => setDraft({ ...draft, lostTime: checked })} />
          <DashboardToggle label="HAS OPEN CORRECTIVE ACTIONS?" checked={draft.openActions} onCheckedChange={(checked) => setDraft({ ...draft, openActions: checked })} />
        </div>
      </DashboardDrawer>
      <LogIncidentDialog open={logOpen} onClose={() => { setLogOpen(false); setRefresh((value) => value + 1); }} />
    </div>
  );
}

function exportCsv(rows: IncidentRecord[]) {
  const lines = ["ID,Location,Customer,Type,Date,Severity,Status", ...rows.map((row) => [row.id, row.location, row.customer, row.type, row.date, row.severity, row.status].join(","))];
  const blob = new Blob([lines.join("\n")], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "incidents.csv";
  link.click();
  URL.revokeObjectURL(url);
}
