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
import { useSession } from "@/features/app-shell/session-context";
import { safetyRecordsApi, type IncidentListRow, type IncidentSummary } from "@/lib/safety-records-api";
import { LogIncidentDialog } from "./log-incident-dialog";
import { toastApiError } from "@/lib/toast";
import { useDebouncedValue, useUrlParams, useUrlSearch } from "@/lib/use-url-search";
import { ListSkeleton } from "@/features/loading/skeletons";

const SORTS = [
  { id: "date", label: "Date" },
  { id: "severity", label: "Severity" },
  { id: "days", label: "Days open" },
  { id: "overdue", label: "Overdue first" },
];

const FILTERS = { type: "", severity: "", osha: "", status: "", employee: "", location: "", lostTime: "", openActions: "" };
const URL_DEFAULTS = { ...FILTERS, sort: "date", dir: "desc", chip: "" };

const EMPTY_SUMMARY: IncidentSummary = { open: 0, investigating: 0, nearMiss: 0, recordable: 0, daysSince: null, overdue: 0, openMeta: "", nearMissMeta: "", recordableMeta: "", daysMeta: "", overdueMeta: "" };

/** Colour by status: closed green, open work amber; the client's recorded history stays neutral. */
export function incidentTone(value: string): DashboardBadgeVariant {
  const text = value.toUpperCase();
  if (text === "CLOSED" || text === "LOW") return "success";
  if (text === "HIGH" || text === "CRITICAL") return "error";
  if (text === "OPEN" || text.includes("INVESTIGAT") || text === "MEDIUM") return "warning";
  return "operations";
}

export function IncidentsPage() {
  const router = useRouter();
  const { user } = useSession();
  const isAdmin = user?.role?.toUpperCase() === "ADMIN";
  const [query, setQuery] = useUrlSearch();
  const debouncedQuery = useDebouncedValue(query);
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  const applied = React.useMemo(() => Object.fromEntries(Object.keys(FILTERS).map((key) => [key, url[key as keyof typeof FILTERS]])) as typeof FILTERS, [url]);
  const [rows, setRows] = React.useState<IncidentListRow[] | null>(null);
  const [employees, setEmployees] = React.useState<string[]>([]);
  const [types, setTypes] = React.useState<string[]>([]);
  const [locations, setLocations] = React.useState<string[]>([]);
  const [summary, setSummary] = React.useState<IncidentSummary>(EMPTY_SUMMARY);
  const [drafts, setDrafts] = React.useState(0);
  const [logOpen, setLogOpen] = React.useState(false);
  const [refresh, setRefresh] = React.useState(0);
  const [open, setOpen] = React.useState(false);
  const [draft, setDraft] = React.useState(applied);
  const request = React.useRef(0);

  useSetHeaderActions(
    <DashboardToolbarButton variant="primary" showChevron onClick={() => setLogOpen(true)}>
      Log incident
    </DashboardToolbarButton>,
  );

  React.useEffect(() => {
    const mine = ++request.current;
    safetyRecordsApi
      .incidents({
        q: debouncedQuery || undefined,
        sort: url.sort,
        direction: url.dir,
        chip: url.chip || undefined,
        type: applied.type || undefined,
        severity: applied.severity || undefined,
        osha: applied.osha || undefined,
        status: applied.status || undefined,
        employee: applied.employee || undefined,
        location: applied.location || undefined,
        lostTime: applied.lostTime || undefined,
        openActions: applied.openActions || undefined,
      })
      .then((res) => {
        // An older search answering late must not replace the latest one.
        if (mine !== request.current) return;
        setRows(res.data.items);
        setSummary(res.data.summary);
        setDrafts(res.data.drafts);
        setEmployees(res.data.employees ?? []);
        setTypes(res.data.types ?? []);
        setLocations(res.data.locations ?? []);
      })
      .catch((error) => {
        if (mine !== request.current) return;
        setRows((current) => current ?? []);
        toastApiError(error);
      });
  }, [debouncedQuery, url.sort, url.dir, url.chip, applied, refresh]);

  const columns: DashboardDataTableColumn<IncidentListRow>[] = [
    { id: "id", className: "min-w-[150px] whitespace-nowrap", header: "INCIDENT ID", cell: (row) => <span className="underline">{row.id}</span> },
    { id: "location", className: "min-w-[100px] max-w-[130px]", header: "LOCATION / WELL", cell: (row) => <>{row.location}<br />{row.well}</> },
    { id: "customer", className: "min-w-[90px] max-w-[110px]", header: "CUSTOMER", cell: (row) => row.customer },
    { id: "type", className: "min-w-[80px] max-w-[100px]", header: "TYPE", cell: (row) => row.type },
    { id: "date", className: "whitespace-nowrap", header: "DATE", cell: (row) => <>{row.date}{row.open ? <><br />{`${row.daysOpen} DAYS OPEN`}</> : null}</> },
    { id: "severity", className: "min-w-[80px]", header: "SEVERITY", cell: (row) => <span className="text-[#E4E4E7]">{row.severity}</span> },
    { id: "investigator", className: "min-w-[90px] max-w-[110px]", header: "INVESTIGATOR", cell: (row) => row.investigator },
    { id: "cause", className: "min-w-[100px] max-w-[130px]", header: "ROOT CAUSE", cell: (row) => <span className="block truncate">{row.rootCause}</span> },
    { id: "action", className: "min-w-[100px] max-w-[130px]", header: "CORRECTIVE ACTION", cell: (row) => <span className="block truncate">{row.action}</span> },
    { id: "status", header: "STATUS", cell: (row) => <DashboardBadge variant={incidentTone(row.status)}>{row.status}</DashboardBadge> },
  ];

  const chips = [
    { id: "open", label: `OPEN · ${summary.open}` },
    { id: "near-miss", label: `NEAR MISS · ${summary.nearMiss}` },
    { id: "recordable", label: `RECORDABLE · ${summary.recordable}` },
    { id: "drafts", label: `DRAFTS · ${drafts}` },
  ];
  const filterCount = Object.values(applied).filter(Boolean).length;
  const searching = Boolean(query || url.chip || filterCount);

  if (!rows) return <ListSkeleton what="incidents" tiles={5} icons filters={3} cols={columns.length} />;

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <div>
        <p className="font-sans text-[13px] uppercase text-[#A1A1AA]">Incident investigation · open {summary.open} · under investigation {summary.investigating} · recordable {summary.recordable}</p>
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
        <DashboardSearchInput value={query} onChange={(event) => setQuery(event.target.value)} placeholder={isAdmin ? "Search INC#, employee, location, customer, description..." : "Search INC#, employee, location, customer, investigator..."} className="min-w-[240px] flex-1" />
        <DashboardToolbarButton onClick={() => { setDraft(applied); setOpen(true); }}>{filterCount ? `Filter · ${filterCount}` : "Filter"}</DashboardToolbarButton>
        <DashboardSortMenu options={SORTS} field={url.sort} direction={url.dir === "asc" ? "asc" : "desc"} onFieldChange={(sort) => setUrl({ sort })} onDirectionChange={(dir: DashboardSortDirection) => setUrl({ dir })} showDirectionInTrigger={false} />
        <DashboardExportMenu items={[{ id: "csv", label: "Export current view • CSV", onSelect: () => exportCsv(rows) }]} />
      </div>
      <div className="flex flex-wrap gap-2">
        {chips.map((item) => (
          <button key={item.id} type="button" onClick={() => setUrl({ chip: url.chip === item.id ? "" : item.id })} className={`rounded-md border-[0.5px] px-3 py-1 text-[12px] uppercase tracking-wide ${url.chip === item.id ? "border-white bg-white text-black" : "border-[#27272A] text-[#E4E4E7]"}`}>
            {item.label}
          </button>
        ))}
      </div>
      <DashboardDataTable
        columns={columns}
        rows={rows}
        getRowId={(row) => row.id}
        onRowClick={(row) => router.push("/safety/incidents/" + encodeURIComponent(row.id))}
        rowHref={(row) => "/safety/incidents/" + encodeURIComponent(row.id)}
        emptyMessage={searching ? "No incidents match these filters." : "No incidents yet."}
      />
      <DashboardDrawer
        open={open}
        title="FILTERS"
        onClose={() => setOpen(false)}
        footer={
          <div className="flex justify-end gap-2">
            <DashboardToolbarButton onClick={() => setOpen(false)}>Close</DashboardToolbarButton>
            <DashboardToolbarButton onClick={() => setDraft(FILTERS)}>Clear all</DashboardToolbarButton>
            <DashboardToolbarButton variant="primary" onClick={() => { setUrl(draft); setOpen(false); }}>Apply</DashboardToolbarButton>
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
          <DashboardToggle label="LOST TIME?" checked={draft.lostTime === "yes"} onCheckedChange={(checked) => setDraft({ ...draft, lostTime: checked ? "yes" : "" })} />
          <DashboardToggle label="HAS OPEN CORRECTIVE ACTIONS?" checked={draft.openActions === "yes"} onCheckedChange={(checked) => setDraft({ ...draft, openActions: checked ? "yes" : "" })} />
        </div>
      </DashboardDrawer>
      <LogIncidentDialog open={logOpen} onClose={() => { setLogOpen(false); setRefresh((value) => value + 1); }} />
    </div>
  );
}

/** A CSV cell: quoted, with quotes doubled, so commas and line breaks stay in their column. */
function csvCell(value: unknown) {
  return `"${String(value ?? "").replace(/"/g, '""')}"`;
}

function exportCsv(rows: IncidentListRow[]) {
  const lines = [["ID", "Location", "Customer", "Type", "Date", "Severity", "Status"].join(","), ...rows.map((row) => [row.id, row.location, row.customer, row.type, row.date, row.severity, row.status].map(csvCell).join(","))];
  const blob = new Blob([lines.join("\n")], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "incidents.csv";
  link.click();
  URL.revokeObjectURL(url);
}
