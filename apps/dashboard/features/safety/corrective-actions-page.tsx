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
  DashboardStatCell,
  DashboardStatGrid,
  DashboardStatRow,
  DashboardToolbarButton,
  type DashboardBadgeVariant,
  type DashboardDataTableColumn,
} from "@dark-horse-safety/ui";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { safetyRecordsApi, type ActionSummary, type CorrectiveAction } from "@/lib/safety-records-api";
import { toastApiError } from "@/lib/toast";
import { SafetyFormModal, type SafetyFormField } from "@/features/safety/safety-form-modal";
import { useUrlSearch } from "@/lib/use-url-search";

const SORTS = [
  { id: "overdue", label: "Overdue first, then due date" },
  { id: "due", label: "Due date" },
  { id: "assigned", label: "Assigned date" },
  { id: "owner", label: "Owner" },
  { id: "source", label: "Source" },
];

const SOURCES = ["INCIDENT", "BBS", "INSPECTION", "AUDIT", "CUSTOMER", "INTERNAL"];

const ACTION_FIELDS: SafetyFormField[] = [
  { name: "description", label: "Description", type: "textarea", required: true },
  { name: "owner", label: "Owner" },
  { name: "due", label: "Due date", type: "date" },
  { name: "source", label: "Source", type: "select", initial: "INTERNAL", options: SOURCES.map((value) => ({ value, label: value })) },
  { name: "sourceRef", label: "Source record (e.g. incident or BBS number)" },
];

/** Detail page for the record an action came from, when that kind has one. */
function sourceHref(row: CorrectiveAction) {
  const ref = encodeURIComponent(row.sourceRef);
  if (row.source === "INCIDENT") return `/safety/incidents/${ref}`;
  if (row.source === "BBS") return `/safety/bbs/${ref}`;
  return null;
}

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
  const [q, setQ] = useUrlSearch();
  const [sort, setSort] = React.useState("overdue");
  const [direction, setDirection] = React.useState<"asc" | "desc">("asc");
  const [chip, setChip] = React.useState("");
  const [view, setView] = React.useState("");
  const [open, setOpen] = React.useState(false);
  const [newOpen, setNewOpen] = React.useState(false);
  const [draft, setDraft] = React.useState({ source: "", status: "", owner: "", due: "", verify: "" });
  const [applied, setApplied] = React.useState(draft);
  const [owners, setOwners] = React.useState<string[]>([]);

  const load = React.useCallback(() => {
    safetyRecordsApi.actions({ q, sort, chip, view, source: applied.source, status: applied.status, owner: applied.owner, due: applied.due, verify: applied.verify })
      .then((res) => { setItems(res.data.items); setSummary(res.data.summary); setOwners(res.data.owners ?? []); })
      .catch((error) => toastApiError(error));
  }, [q, sort, chip, view, applied]);

  React.useEffect(() => { load(); }, [load]);
  useSetHeaderActions(
    <div className="flex gap-2">
      <DashboardExportMenu items={[{ id: "pdf", label: "Export as PDF", onSelect: () => window.print() }]} />
      <DashboardToolbarButton variant="primary" onClick={() => setNewOpen(true)}>New corrective action</DashboardToolbarButton>
      <SafetyFormModal
        open={newOpen}
        onClose={() => setNewOpen(false)}
        title="New corrective action"
        submitLabel="Create action"
        fields={ACTION_FIELDS}
        onSubmit={(v) => safetyRecordsApi.createAction({ description: v.description, owner: v.owner, due: v.due || undefined, source: v.source, sourceRef: v.sourceRef }).then((res) => router.push(`/safety/corrective-actions/${encodeURIComponent(res.data.id)}`))}
      />
    </div>,
    [newOpen, router],
  );

  const columns: DashboardDataTableColumn<CorrectiveAction>[] = [
    { id: "id", className: "min-w-[110px] max-w-[130px]", header: "CA #", cell: (row) => <span className="block whitespace-normal break-all">{row.id}</span> },
    { id: "source", className: "min-w-[80px] max-w-[100px]", header: "Source", cell: (row) => <span>{row.source}</span> },
    { id: "description", className: "min-w-[180px] max-w-[300px]", header: "Description", cell: (row) => <span className="line-clamp-2 whitespace-normal" title={row.description}>{row.description}</span> },
    { id: "owner", className: "min-w-[80px] max-w-[110px]", header: "Owner", cell: (row) => row.owner },
    { id: "assigned", className: "min-w-[80px] max-w-[110px]", header: "Assigned", cell: (row) => row.assigned },
    { id: "due", header: "Due", cell: (row) => row.due },
    { id: "overdue", header: "Days overdue", cell: (row) => row.overdueDays ? `${row.overdueDays}D` : "—" },
    { id: "verification", header: "Verification", cell: (row) => row.verification === "PENDING" ? <DashboardBadge pill variant="warning">Awaiting</DashboardBadge> : row.verification },
    { id: "status", header: "Status", cell: (row) => <DashboardBadge pill variant={tone(row.status)}>{row.status}</DashboardBadge> },
    { id: "actions", header: "", cell: (row) => (
      <DashboardRowActionMenu items={[
        { id: "open", label: "Open", onSelect: () => router.push(`/safety/corrective-actions/${row.id}`) },
        { id: "reassign", label: "Reassign", onSelect: () => router.push(`/safety/corrective-actions/${row.id}?reassign=1`) },
        { id: "extend", label: "Extend due date", onSelect: () => safetyRecordsApi.extendAction(row.id).then(() => load()).catch((error) => toastApiError(error)) },
        { id: "complete", label: "Mark complete", onSelect: () => safetyRecordsApi.completeAction(row.id).then(() => load()).catch((error) => toastApiError(error)) },
        { id: "verify", label: "Verify closure", onSelect: () => router.push(`/safety/corrective-actions/${row.id}?verify=1`) },
        ...(sourceHref(row) ? [{ id: "source", label: "View source record", onSelect: () => router.push(sourceHref(row)!) }] : []),
      ]} />
    ) },
  ];

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <p className="font-sans text-[13px] uppercase text-[#71717B]">Open {summary?.open ?? 0} · due this week {summary?.week ?? 0} · overdue {summary?.overdue ?? 0} · pending closure {summary?.pending ?? 0}</p>
      {summary ? (
        <DashboardStatGrid>
          <DashboardStatRow columns={4}>
            <DashboardStatCell icon="lightning" title="Open" value={String(summary.open)} meta={`${summary.pending} pending closure`} />
            <DashboardStatCell icon="time" title="Due this week" value={String(summary.week)} meta={summary.weekMeta} />
            <DashboardStatCell icon="alert" title="Overdue" value={String(summary.overdue)} meta={summary.overdueMeta} valueClassName="text-[#D45B5B]" />
            <DashboardStatCell icon="document" title="Closed" value={String(summary.closed)} meta={summary.closedMeta} />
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
          <button key={id} type="button" onClick={() => { setChip(""); setView(id === "closed" ? "closed" : id === "all" ? "all" : ""); }} className={`rounded-full px-3 py-1 text-[12px] uppercase ${(id === "closed" ? view === "closed" : id === "all" ? view === "all" : view === "") ? "bg-white text-black" : "bg-[#18181B] text-[#E4E4E7]"}`}>{label}</button>
        ))}
      </div>
      {summary && summary.overdue > 0 && !view ? (
        <div className="flex items-center justify-between rounded-lg border-[0.5px] border-[#6B3030] bg-[#3A1C1C] px-4 py-3 text-xs uppercase text-[#F3C7C7]">
          <span>{summary.overdue} corrective action is overdue — {summary.overdueMeta}</span>
          <button type="button" onClick={() => router.push(`/safety/corrective-actions/${summary.overdueMeta}`)}>Open {summary.overdueMeta}</button>
        </div>
      ) : null}
      {items.length === 0 ? (
        <div className="rounded-lg border-[0.5px] border-[#18181B] px-6 py-16 text-center">
          <p className="text-sm uppercase text-white">No open corrective actions</p>
          <p className="mt-2 text-[12px] uppercase text-[#71717B]">New ones appear here from incidents, at-risk BBS cards, failed inspections, audits and customers</p>
          <DashboardToolbarButton className="mt-4" onClick={() => setView("closed")}>View closed · {summary?.closed ?? 0}</DashboardToolbarButton>
        </div>
      ) : (
        <DashboardDataTable columns={columns} rows={items} getRowId={(row) => row.id} onRowClick={(row) => router.push(`/safety/corrective-actions/${row.id}`)} rowHref={(row) => `/safety/corrective-actions/${row.id}`} />
      )}
      <p className="text-[12px] uppercase text-[#71717B]">Showing {items.length} open · {summary?.closed ?? 0} closed hidden by the open view</p>
      <DashboardDrawer open={open} onClose={() => setOpen(false)} title="FILTERS" footer={<div className="flex justify-end gap-2"><DashboardToolbarButton onClick={() => setOpen(false)}>Close</DashboardToolbarButton><DashboardToolbarButton onClick={() => setDraft({ source: "", status: "", owner: "", due: "", verify: "" })}>Clear all</DashboardToolbarButton><DashboardToolbarButton variant="primary" onClick={() => { setApplied(draft); setOpen(false); }}>Apply</DashboardToolbarButton></div>}>
        <div className="space-y-3">
          <DashboardSelectField label="Source" value={draft.source} onChange={(event) => setDraft({ ...draft, source: event.target.value })} placeholder="ALL" hint="Incident · BBS · inspection · audit · customer · internal." options={SOURCES.map((value) => ({ value, label: value }))} />
          <DashboardSelectField label="Status" value={draft.status} onChange={(event) => setDraft({ ...draft, status: event.target.value })} placeholder="ALL" hint="Open · overdue · pending closure · closed · recorded." options={["OPEN", "OVERDUE", "PENDING CLOSURE", "CLOSED", "RECORDED"].map((value) => ({ value, label: value }))} />
          <DashboardSelectField label="Owner" value={draft.owner} onChange={(event) => setDraft({ ...draft, owner: event.target.value })} placeholder="ALL" options={owners.map((value) => ({ value, label: value }))} />
          <DashboardSelectField label="Due date" value={draft.due} onChange={(event) => setDraft({ ...draft, due: event.target.value })} placeholder="ALL" options={[{ value: "week", label: "THIS WEEK" }]} />
          <DashboardSelectField label="Needs verification" value={draft.verify} onChange={(event) => setDraft({ ...draft, verify: event.target.value })} placeholder="ALL" hint="Completed but not verified by a second person." options={[{ value: "yes", label: "NEEDS VERIFICATION" }]} />
        </div>
      </DashboardDrawer>
    </div>
  );
}
