"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  Bone,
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
  useConfirm,
  type DashboardBadgeVariant,
  type DashboardDataTableColumn,
  type DashboardSortDirection,
} from "@dark-horse-safety/ui";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { useSession } from "@/features/app-shell/session-context";
import { safetyRecordsApi, type PolicySummary, type SafetyPolicy } from "@/lib/safety-records-api";
import { toastApiError } from "@/lib/toast";
import { SafetyFormModal, type SafetyFormField } from "@/features/safety/safety-form-modal";
import { useRememberListUrl, useUrlParams, useUrlReady, useUrlSearch } from "@/lib/use-url-search";
import { TileBones, ToolbarBones } from "@/features/loading/skeletons";

const SORTS = [
  { id: "ack", label: "Ack rate" },
  { id: "name", label: "Name" },
  { id: "category", label: "Category" },
  { id: "revised", label: "Last revised" },
  { id: "effective", label: "Effective date" },
];

// Filters, chip and sort live in the URL, so refresh, Back and shared links keep them.
const URL_DEFAULTS = { sort: "ack", direction: "asc", chip: "", category: "", status: "", ack: "", owner: "" };
const NO_FILTERS = { category: "", status: "", ack: "", owner: "" };

function categoryTone(category: string): DashboardBadgeVariant {
  if (category === "H2S SAFETY" || category === "EMERGENCY RESPONSE") return "error";
  if (category === "CONFINED SPACE" || category === "VEHICLE SAFETY") return "operations";
  return "success";
}

/** "3 / 11": green only when everyone required has signed; "—" when no audience is tracked. */
export function AckBadge({ policy, suffix = "" }: { policy: SafetyPolicy; suffix?: string }) {
  if (!policy.required) return <DashboardBadge variant="operations">NO ACKNOWLEDGEMENTS TRACKED</DashboardBadge>;
  return <DashboardBadge variant={policy.acknowledged < policy.required ? "warning" : "success"}>{policy.acknowledged} / {policy.required}{suffix}</DashboardBadge>;
}

const POLICY_FIELDS: SafetyFormField[] = [
  { name: "name", label: "Policy name", required: true },
  { name: "category", label: "Category" },
  { name: "owner", label: "Owner" },
];

export function SafetyPoliciesPage() {
  const router = useRouter();
  useRememberListUrl();
  const ready = useUrlReady();
  const { user } = useSession();
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const [confirm, confirmDialog] = useConfirm();
  const [query, setQuery] = useUrlSearch();
  const [url, update] = useUrlParams(URL_DEFAULTS);
  const [rows, setRows] = React.useState<SafetyPolicy[]>([]);
  const [loaded, setLoaded] = React.useState(false);
  const [summary, setSummary] = React.useState<PolicySummary>({ active: 0, pending: 0, updated: 0, activeMeta: "", pendingMeta: "", updatedMeta: "", draft: 0 });
  const [filters, setFilters] = React.useState({ categories: [] as string[], statuses: [] as string[], owners: [] as string[] });
  const [open, setOpen] = React.useState(false);
  const [draft, setDraft] = React.useState(NO_FILTERS);
  const latest = React.useRef(0);

  const paramsKey = JSON.stringify({
    q: query || undefined,
    sort: url.sort,
    direction: url.direction,
    chip: url.chip || undefined,
    category: url.category || undefined,
    status: url.status || undefined,
    ack: url.ack || undefined,
    owner: url.owner || undefined,
  });

  const load = React.useCallback(() => {
    const request = ++latest.current;
    safetyRecordsApi.policies(JSON.parse(paramsKey)).then((res) => {
      if (request !== latest.current) return; // a newer search is on its way
      setRows(res.data.items);
      setSummary(res.data.summary);
      setFilters(res.data.filters);
      setLoaded(true);
    }).catch((error) => {
      if (request === latest.current) toastApiError(error);
    });
  }, [paramsKey]);

  React.useEffect(() => { if (ready) load(); }, [ready, load]);

  async function publish(row: SafetyPolicy) {
    if (!(await confirm(`Publish ${row.name} as a new version? It becomes the active version from today.`, { confirmLabel: "Publish" }))) return;
    safetyRecordsApi.publishPolicy(row.id).then(() => load()).catch((error) => toastApiError(error));
  }

  async function archive(row: SafetyPolicy) {
    if (!(await confirm(`Archive ${row.name}? An archived policy can't be published or changed.`, { confirmLabel: "Archive", destructive: true }))) return;
    safetyRecordsApi.archivePolicy(row.id).then(() => load()).catch((error) => toastApiError(error));
  }

  const [newOpen, setNewOpen] = React.useState(false);
  useSetHeaderActions(
    <div className="flex gap-2">
      <DashboardToolbarButton onClick={() => exportCsv(rows)}>Export</DashboardToolbarButton>
      {canManage ? <DashboardToolbarButton variant="primary" onClick={() => setNewOpen(true)}>New policy</DashboardToolbarButton> : null}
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
    [rows, newOpen, canManage],
  );

  const columns: DashboardDataTableColumn<SafetyPolicy>[] = [
    { id: "name", header: "POLICY", cell: (row) => <div><p className="text-white">{row.name}</p><p className="text-[12px] text-[#A1A1AA]">{row.code}{row.note ? ` · ${row.note}` : ""}</p></div> },
    { id: "version", header: "VERSION", cell: (row) => row.version },
    { id: "effective", header: "EFFECTIVE DATE", className: "whitespace-nowrap", cell: (row) => row.effectiveDate },
    { id: "category", header: "CATEGORY", cell: (row) => <DashboardBadge variant={categoryTone(row.category)}>{row.category}</DashboardBadge> },
    { id: "ack", header: "ACK RATE", cell: (row) => <AckBadge policy={row} /> },
    { id: "revised", header: "LAST REVISED", className: "whitespace-nowrap", cell: (row) => row.lastRevised },
    { id: "status", header: "STATUS", cell: (row) => <DashboardBadge variant={row.status === "ACTIVE" ? "success" : "operations"}>{row.status}</DashboardBadge> },
    { id: "menu", header: "", cell: (row) => (
      <DashboardRowActionMenu items={[
        { id: "view", label: "View", onSelect: () => router.push(`/safety/policies/${encodeURIComponent(row.id)}`) },
        { id: "ack", label: "View acknowledgements", onSelect: () => router.push(`/safety/policies/${encodeURIComponent(row.id)}/acknowledgements`) },
        ...(canManage && row.status !== "ARCHIVED" ? [
          { id: "publish", label: "Publish new version", onSelect: () => void publish(row) },
          { id: "archive", label: "Archive", destructive: true, onSelect: () => void archive(row) },
        ] : []),
      ]} />
    ) },
  ];

  const chips = [
    { id: "pending", label: `PENDING ACKNOWLEDGEMENT · ${summary.pending}` },
    { id: "updated", label: `UPDATED THIS MONTH · ${summary.updated}` },
    { id: "draft", label: `REVISION IN DRAFT · ${summary.draft ?? 0}` },
    { id: "", label: "ALL POLICIES" },
  ];
  const filtered = Boolean(query || url.chip || url.category || url.status || url.ack || url.owner);

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <div>
        {loaded ? (
          <p className="font-sans text-[13px] uppercase text-[#A1A1AA]">Safety policies · {summary.active} active · {summary.pending} pending acknowledgement · {summary.updated} updated this month</p>
        ) : (
          <Bone className="h-3 w-72 max-w-full" />
        )}
      </div>
      {loaded ? (
        <DashboardStatGrid>
          <DashboardStatRow columns={3}>
            <DashboardStatCell icon="document" title="ACTIVE POLICIES" value={String(summary.active)} meta={summary.activeMeta} />
            <DashboardStatCell icon="time" title="PENDING ACKNOWLEDGEMENT" value={String(summary.pending)} meta={summary.pendingMeta} />
            <DashboardStatCell icon="alert" title="UPDATED THIS MONTH" value={String(summary.updated)} meta={summary.updatedMeta} />
          </DashboardStatRow>
        </DashboardStatGrid>
      ) : (
        <TileBones kind="list" count={3} icons />
      )}
      <div className="flex flex-wrap items-center gap-2">
        <DashboardSearchInput value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search policy, code, category, owner..." className="min-w-0 flex-1 sm:min-w-[240px]" />
        <DashboardToolbarButton onClick={() => { setDraft({ category: url.category, status: url.status, ack: url.ack, owner: url.owner }); setOpen(true); }}>Filter</DashboardToolbarButton>
        <DashboardSortMenu options={SORTS} field={url.sort} direction={url.direction as DashboardSortDirection} onFieldChange={(sort) => update({ sort })} onDirectionChange={(direction) => update({ direction })} showDirectionInTrigger={false} />
        <DashboardExportMenu items={[{ id: "csv", label: "Export current view • CSV", onSelect: () => exportCsv(rows) }]} />
      </div>
      {loaded ? (
        <div className="flex flex-wrap gap-2">
          {chips.map((item) => (
            <button key={item.label} type="button" onClick={() => update({ chip: item.id })} className={`rounded-md border-[0.5px] px-3 py-1 text-[12px] uppercase tracking-wide ${url.chip === item.id ? "border-white bg-white text-black" : "border-[#27272A] text-[#E4E4E7]"}`}>{item.label}</button>
          ))}
        </div>
      ) : (
        <ToolbarBones search={false} filters={4} />
      )}
      <DashboardDataTable columns={columns} rows={rows} getRowId={(row) => row.id} onRowClick={(row) => router.push(`/safety/policies/${encodeURIComponent(row.id)}`)} rowHref={(row) => `/safety/policies/${encodeURIComponent(row.id)}`} loading={!loaded && "policies"} emptyMessage={filtered ? "No policies match this search or filter." : "No policies yet."} />
      <p className="text-[12px] uppercase tracking-wide text-[#A1A1AA]">Acknowledgements aren&apos;t collected in the app yet, so no policy counts as signed off</p>
      <DashboardDrawer open={open} onClose={() => setOpen(false)} title="FILTERS" footer={<div className="flex justify-end gap-2"><DashboardToolbarButton onClick={() => setOpen(false)}>Close</DashboardToolbarButton><DashboardToolbarButton onClick={() => setDraft(NO_FILTERS)}>Clear all</DashboardToolbarButton><DashboardToolbarButton variant="primary" onClick={() => { update(draft); setOpen(false); }}>Apply</DashboardToolbarButton></div>}>
        <div className="space-y-3">
          <DashboardSelectField label="CATEGORY" placeholder="ALL" value={draft.category} onChange={(event) => setDraft({ ...draft, category: event.target.value })} options={filters.categories.filter((item) => item !== "ALL").map((item) => ({ value: item, label: item }))} />
          <DashboardSelectField label="STATUS" placeholder="ALL" value={draft.status} onChange={(event) => setDraft({ ...draft, status: event.target.value })} hint="Active · revision draft · archived." options={filters.statuses.filter((item) => item !== "ALL").map((item) => ({ value: item, label: item }))} />
          <DashboardSelectField label="ACK RATE" placeholder="ALL" value={draft.ack} onChange={(event) => setDraft({ ...draft, ack: event.target.value })} options={[{ value: "partial", label: "OUTSTANDING" }, { value: "complete", label: "COMPLETE" }]} />
          <DashboardSelectField label="OWNER" placeholder="ALL" value={draft.owner} onChange={(event) => setDraft({ ...draft, owner: event.target.value })} options={filters.owners.filter((item) => item !== "ALL").map((item) => ({ value: item, label: item }))} />
        </div>
      </DashboardDrawer>
      {confirmDialog}
    </div>
  );
}

function exportCsv(rows: SafetyPolicy[]) {
  const cell = (value: string) => (/[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
  const lines = ["Policy,Version,Category,Ack,Status", ...rows.map((row) => [row.name, row.version, row.category, row.required ? `${row.acknowledged}/${row.required}` : "not tracked", row.status].map(cell).join(","))];
  const blob = new Blob([lines.join("\n")], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "safety-policies.csv";
  link.click();
  URL.revokeObjectURL(url);
}
