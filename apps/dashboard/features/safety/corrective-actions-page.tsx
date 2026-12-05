"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DashboardBadge,
  DashboardDataTable,
  DashboardDrawer,
  DashboardExportMenu,
  DashboardRowActionMenu,
  DashboardSearchInput,
  DashboardSelectField,
  DashboardSortMenu,
  DashboardStatGrid,
  DashboardStatRow,
  DashboardToolbarButton,
  type DashboardBadgeVariant,
  type DashboardDataTableColumn,
} from "@dark-horse-safety/ui";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { safetyRecordsApi, type ActionSummary, type CorrectiveAction } from "@/lib/safety-records-api";
import { toastApiError } from "@/lib/toast";

const SORTS = [
  { id: "overdue", label: "Overdue first, then due date" },
  { id: "due", label: "Due date" },
  { id: "assigned", label: "Assigned date" },
  { id: "owner", label: "Owner" },
  { id: "source", label: "Source" },
];

function tone(value: string): DashboardBadgeVariant {
  const text = value.toUpperCase();
  if (text.includes("OVERDUE")) return "error";
  if (text.includes("PENDING")) return "warning";
  if (text.includes("CLOSED")) return "success";
  return "operations";
}

export function CorrectiveActionsPage() {
  const router = useRouter();
  const [items, setItems] = React.useState<CorrectiveAction[]>([]);
  const [summary, setSummary] = React.useState<ActionSummary | null>(null);
  const [q, setQ] = React.useState("");
  const [sort, setSort] = React.useState("overdue");
  const [direction, setDirection] = React.useState<"asc" | "desc">("asc");
  const [chip, setChip] = React.useState("");
  const [view, setView] = React.useState("");
  const [open, setOpen] = React.useState(false);
  const [draft, setDraft] = React.useState({ source: "", status: "", owner: "", verify: "" });
  const [applied, setApplied] = React.useState(draft);

  const load = React.useCallback(() => {
    safetyRecordsApi.actions({ q, sort, chip, view, source: applied.source, status: applied.status, owner: applied.owner, verify: applied.verify })
      .then((res) => { setItems(res.data.items); setSummary(res.data.summary); })
      .catch((error) => toastApiError(error));
  }, [q, sort, chip, view, applied]);

  React.useEffect(() => { load(); }, [load]);
  useSetHeaderActions(
    <div className="flex gap-2">
      <DashboardExportMenu items={[{ id: "pdf", label: "Export as PDF", onSelect: () => window.print() }]} />
      <DashboardToolbarButton variant="primary" onClick={() => safetyRecordsApi.createAction({ description: "NEW CORRECTIVE ACTION", source: "INCIDENT", sourceRef: "INC-4403" }).then(() => load()).catch((error) => toastApiError(error))}>New corrective action</DashboardToolbarButton>
    </div>,
    [load],
  );

  const columns: DashboardDataTableColumn<CorrectiveAction>[] = [
    { id: "id", header: "CA #", cell: (row) => row.id },
    { id: "source", header: "Source", cell: (row) => <div><DashboardBadge variant="operations">{row.source}</DashboardBadge><p className="text-[11px] text-[#959597]">{row.sourceRef}</p></div> },
    { id: "description", header: "Description", cell: (row) => row.description },
    { id: "owner", header: "Owner", cell: (row) => row.owner },
    { id: "assigned", header: "Assigned", cell: (row) => row.assigned },
    { id: "due", header: "Due", cell: (row) => row.due },
    { id: "overdue", header: "Days overdue", cell: (row) => row.overdueDays ? `${row.overdueDays}D` : "—" },
    { id: "verification", header: "Verification", cell: (row) => row.verification === "PENDING" ? <DashboardBadge variant="warning">Awaiting</DashboardBadge> : row.verification },
    { id: "status", header: "Status", cell: (row) => <DashboardBadge variant={tone(row.status)}>{row.status}</DashboardBadge> },
    { id: "actions", header: "", cell: (row) => (
      <DashboardRowActionMenu items={[
        { id: "open", label: "Open", onSelect: () => router.push(`/safety/corrective-actions/${row.id}`) },
        { id: "reassign", label: "Reassign", onSelect: () => safetyRecordsApi.reassignAction(row.id, "S. NGUYEN").then(() => load()).catch((error) => toastApiError(error)) },
        { id: "extend", label: "Extend due date", onSelect: () => safetyRecordsApi.extendAction(row.id).then(() => load()).catch((error) => toastApiError(error)) },
        { id: "complete", label: "Mark complete", onSelect: () => safetyRecordsApi.completeAction(row.id).then(() => load()).catch((error) => toastApiError(error)) },
        { id: "verify", label: "Verify closure", onSelect: () => router.push(`/safety/corrective-actions/${row.id}?verify=1`) },
        { id: "source", label: "View source record", onSelect: () => router.push(row.source === "INCIDENT" ? "/safety/incidents/INC-4403" : row.source === "AUDIT" ? "/safety/audits/Q2-INTERNAL" : "/safety/bbs") },
      ]} />
    ) },
  ];

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-white">Corrective actions</h1>
        <p className="text-xs uppercase text-[#959597]">Open {summary?.open ?? 0} · due this week {summary?.week ?? 0} · overdue {summary?.overdue ?? 0} · pending closure {summary?.pending ?? 0}</p>
      </div>
      {summary ? (
        <DashboardStatGrid>
          <DashboardStatRow columns={4}>
            <div><p className="text-[11px] uppercase text-[#959597]">Open</p><p className="text-2xl text-white">{summary.open}</p><p className="text-[11px] text-[#959597]">{summary.pending} pending closure</p></div>
            <div><p className="text-[11px] uppercase text-[#959597]">Due this week</p><p className="text-2xl text-white">{summary.week}</p><p className="text-[11px] text-[#959597]">{summary.weekMeta}</p></div>
            <div><p className="text-[11px] uppercase text-[#959597]">Overdue</p><p className="text-2xl text-[#D45B5B]">{summary.overdue}</p><p className="text-[11px] text-[#D45B5B]">{summary.overdueMeta} · 2 days past due</p></div>
            <div><p className="text-[11px] uppercase text-[#959597]">Closed · Q2</p><p className="text-2xl text-white">{summary.closed}</p><p className="text-[11px] text-[#959597]">{summary.closedMeta}</p></div>
          </DashboardStatRow>
        </DashboardStatGrid>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <DashboardSearchInput value={q} onChange={(event) => setQ(event.target.value)} placeholder="Search CA #, description, owner, source..." />
        <DashboardToolbarButton onClick={() => setOpen(true)}>Filter</DashboardToolbarButton>
        <div className="ml-auto flex gap-2">
          <DashboardSortMenu options={SORTS} field={sort} direction={direction} onFieldChange={setSort} onDirectionChange={setDirection} showDirectionInTrigger={false} />
          <DashboardExportMenu items={[{ id: "pdf", label: "Export as PDF", onSelect: () => window.print() }]} />
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {[
          ["", `Open · ${summary?.open ?? 0}`],
          ["closed", `Closed · ${summary?.closed ?? 0}`],
          ["all", `All · ${(summary?.open ?? 0) + (summary?.closed ?? 0)}`],
        ].map(([id, label]) => (
          <button key={id} type="button" onClick={() => { setChip(""); setView(id === "closed" ? "closed" : id === "all" ? "all" : ""); }} className={`rounded-full px-3 py-1 text-[11px] uppercase ${(id === "closed" ? view === "closed" : id === "all" ? view === "all" : view === "") ? "bg-white text-black" : "bg-[#2A2A2A] text-[#FDFDFF]"}`}>{label}</button>
        ))}
      </div>
      {summary && summary.overdue > 0 && !view ? (
        <div className="flex items-center justify-between rounded-lg border border-[#6B3030] bg-[#3A1C1C] px-4 py-3 text-xs uppercase text-[#F3C7C7]">
          <span>{summary.overdue} corrective action is overdue — {summary.overdueMeta} · 2 days past due</span>
          <button type="button" onClick={() => router.push(`/safety/corrective-actions/${summary.overdueMeta}`)}>Open {summary.overdueMeta}</button>
        </div>
      ) : null}
      {items.length === 0 ? (
        <div className="rounded-lg border border-[#2A2A2A] px-6 py-16 text-center">
          <p className="text-sm uppercase text-white">No open corrective actions</p>
          <p className="mt-2 text-[11px] uppercase text-[#959597]">New ones appear here from incidents, at-risk BBS cards, failed inspections, audits and customers</p>
          <DashboardToolbarButton className="mt-4" onClick={() => setView("closed")}>View closed · {summary?.closed ?? 9}</DashboardToolbarButton>
        </div>
      ) : (
        <DashboardDataTable columns={columns} rows={items} getRowId={(row) => row.id} onRowClick={(row) => router.push(`/safety/corrective-actions/${row.id}`)} />
      )}
      <p className="text-[11px] uppercase text-[#959597]">Showing {items.length} open · {summary?.closed ?? 9} closed this quarter hidden by the open view</p>
      <DashboardDrawer open={open} onClose={() => setOpen(false)} title="FILTERS" footer={<div className="flex justify-end gap-2"><DashboardToolbarButton onClick={() => setOpen(false)}>Close</DashboardToolbarButton><DashboardToolbarButton onClick={() => setDraft({ source: "", status: "", owner: "", verify: "" })}>Clear all</DashboardToolbarButton><DashboardToolbarButton variant="primary" onClick={() => { setApplied(draft); setOpen(false); }}>Apply</DashboardToolbarButton></div>}>
        <div className="space-y-3">
          <DashboardSelectField label="Source" value={draft.source} onChange={(event) => setDraft({ ...draft, source: event.target.value })} placeholder="ALL" hint="Incident · BBS · inspection · audit · customer." options={["INCIDENT", "BBS", "INSPECTION", "AUDIT", "CUSTOMER"].map((value) => ({ value, label: value }))} />
          <DashboardSelectField label="Status" value={draft.status} onChange={(event) => setDraft({ ...draft, status: event.target.value })} placeholder="ALL" hint="Open · overdue · pending closure · closed." options={["OPEN", "OVERDUE", "PENDING CLOSURE", "CLOSED"].map((value) => ({ value, label: value }))} />
          <DashboardSelectField label="Owner" value={draft.owner} onChange={(event) => setDraft({ ...draft, owner: event.target.value })} placeholder="ALL" options={["C. HOLLIS", "D. REED", "S. NGUYEN"].map((value) => ({ value, label: value }))} />
          <DashboardSelectField label="Due date" value="" onChange={() => undefined} placeholder="ALL" options={[{ value: "week", label: "THIS WEEK" }]} />
          <DashboardSelectField label="Needs verification" value={draft.verify} onChange={(event) => setDraft({ ...draft, verify: event.target.value })} placeholder="ALL" hint="Completed but not verified by a second person." options={[{ value: "yes", label: "NEEDS VERIFICATION" }]} />
        </div>
      </DashboardDrawer>
    </div>
  );
}
