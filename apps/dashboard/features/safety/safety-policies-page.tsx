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
  type DashboardSortDirection,
} from "@dark-horse-safety/ui";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { safetyRecordsApi, type PolicySummary, type SafetyPolicy } from "@/lib/safety-records-api";
import { toastApiError } from "@/lib/toast";
import { SafetyFormModal, type SafetyFormField } from "@/features/safety/safety-form-modal";
import { useUrlSearch } from "@/lib/use-url-search";

const SORTS = [
  { id: "ack", label: "Ack rate (lowest first)" },
  { id: "name", label: "Name" },
  { id: "category", label: "Category" },
  { id: "revised", label: "Last revised" },
  { id: "effective", label: "Effective date" },
];

function categoryTone(category: string): DashboardBadgeVariant {
  if (category === "H2S SAFETY" || category === "EMERGENCY RESPONSE") return "error";
  if (category === "CONFINED SPACE" || category === "VEHICLE SAFETY") return "operations";
  return "success";
}

const POLICY_FIELDS: SafetyFormField[] = [
  { name: "name", label: "Policy name", required: true },
  { name: "category", label: "Category" },
  { name: "owner", label: "Owner" },
];

export function SafetyPoliciesPage() {
  const router = useRouter();
  const [query, setQuery] = useUrlSearch();
  const [sort, setSort] = React.useState("ack");
  const [direction, setDirection] = React.useState<DashboardSortDirection>("asc");
  const [chip, setChip] = React.useState("");
  const [rows, setRows] = React.useState<SafetyPolicy[]>([]);
  const [summary, setSummary] = React.useState<PolicySummary>({ active: 0, pending: 0, updated: 0, activeMeta: "", pendingMeta: "", updatedMeta: "", draft: 0 });
  const [filters, setFilters] = React.useState({ categories: [] as string[], statuses: [] as string[], owners: [] as string[] });
  const [open, setOpen] = React.useState(false);
  const [draft, setDraft] = React.useState({ category: "", status: "", ack: "", owner: "" });
  const [applied, setApplied] = React.useState(draft);

  const load = React.useCallback(() => {
    safetyRecordsApi.policies({
      q: query || undefined,
      sort,
      chip: chip || undefined,
      category: applied.category || undefined,
      status: applied.status || undefined,
      ack: applied.ack || undefined,
      owner: applied.owner || undefined,
    }).then((res) => {
      setRows(res.data.items);
      setSummary(res.data.summary);
      setFilters(res.data.filters);
    }).catch((error) => toastApiError(error));
  }, [query, sort, chip, applied]);

  React.useEffect(() => { load(); }, [load]);

  const [newOpen, setNewOpen] = React.useState(false);
  useSetHeaderActions(
    <div className="flex gap-2">
      <DashboardToolbarButton onClick={() => exportCsv(rows)}>Export</DashboardToolbarButton>
      <DashboardToolbarButton variant="primary" onClick={() => setNewOpen(true)}>New policy</DashboardToolbarButton>
      <SafetyFormModal
        open={newOpen}
        onClose={() => setNewOpen(false)}
        title="New policy"
        submitLabel="Create draft"
        fields={POLICY_FIELDS}
        onSubmit={(v) => safetyRecordsApi.createPolicy({ name: v.name, category: v.category, owner: v.owner }).then((res) => router.push(`/safety/policies/${encodeURIComponent(res.data.id)}`))}
      />
    </div>,
    // rows: Export used to capture the empty first-render list.
    [rows, newOpen],
  );

  const columns: DashboardDataTableColumn<SafetyPolicy>[] = [
    { id: "name", header: "POLICY", cell: (row) => <div><p className="text-white">{row.name}</p><p className="text-[12px] text-[#71717B]">{row.code}{row.note ? ` · ${row.note}` : ""}</p></div> },
    { id: "version", header: "VERSION", cell: (row) => row.version },
    { id: "effective", header: "EFFECTIVE DATE", cell: (row) => row.effectiveDate },
    { id: "category", header: "CATEGORY", cell: (row) => <DashboardBadge pill variant={categoryTone(row.category)}>{row.category}</DashboardBadge> },
    { id: "ack", header: "ACK RATE", cell: (row) => <DashboardBadge pill variant={row.acknowledged < row.required ? "warning" : "success"}>{row.acknowledged} / {row.required}</DashboardBadge> },
    { id: "revised", header: "LAST REVISED", cell: (row) => row.lastRevised },
    { id: "status", header: "STATUS", cell: (row) => <DashboardBadge pill variant={row.status === "ARCHIVED" ? "operations" : "success"}>{row.status}</DashboardBadge> },
    { id: "menu", header: "", cell: (row) => (
      <DashboardRowActionMenu items={[
        { id: "view", label: "View", onSelect: () => router.push(`/safety/policies/${row.id}`) },
        { id: "publish", label: "Publish new version", onSelect: () => safetyRecordsApi.publishPolicy(row.id).then(() => load()).catch((error) => toastApiError(error)) },
        { id: "ack", label: "View acknowledgements", onSelect: () => router.push(`/safety/policies/${row.id}`) },
        { id: "archive", label: "Archive", destructive: true, onSelect: () => safetyRecordsApi.archivePolicy(row.id).then(() => load()).catch((error) => toastApiError(error)) },
      ]} />
    ) },
  ];

  const chips = [
    { id: "pending", label: `PENDING ACKNOWLEDGEMENT · ${summary.pending}` },
    { id: "updated", label: `UPDATED THIS MONTH · ${summary.updated}` },
    { id: "draft", label: `REVISION IN DRAFT · ${summary.draft ?? 0}` },
    { id: "", label: "ALL CATEGORIES" },
  ];

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <div>
        <p className="font-sans text-[13px] uppercase text-[#71717B]">Safety policies · {summary.active} active · {summary.pending} pending acknowledgement · {summary.updated} updated this month</p>
      </div>
      <DashboardStatGrid>
        <DashboardStatRow columns={3}>
          <DashboardStatCell icon="document" title="ACTIVE POLICIES" value={String(summary.active)} meta={summary.activeMeta} />
          <DashboardStatCell icon="time" title="PENDING ACKNOWLEDGEMENT" value={String(summary.pending)} meta={summary.pendingMeta} />
          <DashboardStatCell icon="alert" title="UPDATED THIS MONTH" value={String(summary.updated)} meta={summary.updatedMeta} />
        </DashboardStatRow>
      </DashboardStatGrid>
      <div className="flex flex-wrap items-center gap-2">
        <DashboardSearchInput value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search policy, category, owner..." className="min-w-[240px] flex-1" />
        <DashboardToolbarButton onClick={() => { setDraft(applied); setOpen(true); }}>Filter</DashboardToolbarButton>
        <DashboardSortMenu options={SORTS} field={sort} direction={direction} onFieldChange={setSort} onDirectionChange={setDirection} showDirectionInTrigger={false} />
        <DashboardExportMenu items={[{ id: "csv", label: "Export current view • CSV", onSelect: () => exportCsv(rows) }]} />
      </div>
      <div className="flex flex-wrap gap-2">
        {chips.map((item) => (
          <button key={item.label} type="button" onClick={() => setChip(item.id)} className={`rounded-md border-[0.5px] px-3 py-1 text-[12px] uppercase tracking-wide ${chip === item.id ? "border-white bg-white text-black" : "border-[#27272A] text-[#E4E4E7]"}`}>{item.label}</button>
        ))}
      </div>
      <DashboardDataTable columns={columns} rows={rows} getRowId={(row) => row.id} onRowClick={(row) => router.push(`/safety/policies/${row.id}`)} rowHref={(row) => `/safety/policies/${row.id}`} emptyMessage="No policies match these filters." />
      <p className="text-[12px] uppercase tracking-wide text-[#71717B]">Sorted by acknowledgement rate · re-acknowledgement is requested automatically when a new version is published</p>
      <DashboardDrawer open={open} onClose={() => setOpen(false)} title="FILTERS" footer={<div className="flex justify-end gap-2"><DashboardToolbarButton onClick={() => setOpen(false)}>Close</DashboardToolbarButton><DashboardToolbarButton onClick={() => setDraft({ category: "", status: "", ack: "", owner: "" })}>Clear all</DashboardToolbarButton><DashboardToolbarButton variant="primary" onClick={() => { setApplied(draft); setOpen(false); }}>Apply</DashboardToolbarButton></div>}>
        <div className="space-y-3">
          <DashboardSelectField label="CATEGORY" placeholder="ALL" value={draft.category} onChange={(event) => setDraft({ ...draft, category: event.target.value })} hint="H2S safety · PPE · emergency response · confined space · vehicle safety · general." options={filters.categories.filter((item) => item !== "ALL").map((item) => ({ value: item, label: item }))} />
          <DashboardSelectField label="STATUS" placeholder="ALL" value={draft.status} onChange={(event) => setDraft({ ...draft, status: event.target.value })} hint="Active · revision draft · archived." options={filters.statuses.filter((item) => item !== "ALL").map((item) => ({ value: item, label: item }))} />
          <DashboardSelectField label="ACK RATE" placeholder="ALL" value={draft.ack} onChange={(event) => setDraft({ ...draft, ack: event.target.value })} options={[{ value: "partial", label: "OUTSTANDING" }, { value: "complete", label: "COMPLETE" }]} />
          <DashboardSelectField label="OWNER" placeholder="ALL" value={draft.owner} onChange={(event) => setDraft({ ...draft, owner: event.target.value })} options={filters.owners.filter((item) => item !== "ALL").map((item) => ({ value: item, label: item }))} />
        </div>
      </DashboardDrawer>
    </div>
  );
}

function exportCsv(rows: SafetyPolicy[]) {
  const lines = ["Policy,Version,Category,Ack,Status", ...rows.map((row) => [row.name, row.version, row.category, `${row.acknowledged}/${row.required}`, row.status].join(","))];
  const blob = new Blob([lines.join("\n")], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "safety-policies.csv";
  link.click();
  URL.revokeObjectURL(url);
}
