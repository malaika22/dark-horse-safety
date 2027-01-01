"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Bone, DashboardBadge, DashboardDataTable, DashboardDrawer, DashboardSearchInput, DashboardSelectField, DashboardSortMenu, DashboardStatCell, DashboardStatGrid, DashboardStatRow, DashboardTextField, DashboardToolbarButton, type DashboardBadgeVariant, type DashboardDataTableColumn, type DashboardSortDirection, DashboardDateRange, DashboardField } from "@dark-horse-safety/ui";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { useSession } from "@/features/app-shell/session-context";
import { safetyRecordsApi, type AuditRecord, type AuditSummary } from "@/lib/safety-records-api";
import { toastApiError } from "@/lib/toast";
import { SafetyFormModal, type SafetyFormField } from "@/features/safety/safety-form-modal";
import { useDebouncedValue, useRememberListUrl, useUrlParams, useUrlSearch } from "@/lib/use-url-search";
import { formatYardDate } from "@/lib/yard-time";
import { TileBones, ToolbarBones } from "@/features/loading/skeletons";

const SORTS = [
  { id: "date", label: "Audit date" },
  { id: "type", label: "Type" },
  { id: "findings", label: "Open findings" },
];

// List state kept in the URL (module constant, as useUrlParams needs).
const DEFAULTS = { chip: "", sort: "date", dir: "desc", type: "", status: "", auditor: "", from: "", to: "" };
type Filters = Pick<typeof DEFAULTS, "type" | "status" | "auditor" | "from" | "to">;
const NO_FILTERS: Filters = { type: "", status: "", auditor: "", from: "", to: "" };

function tone(value: string): DashboardBadgeVariant {
  if (value === "OPEN") return "warning";
  if (value === "CUSTOMER") return "operations";
  if (value === "REGULATORY") return "error";
  return "success";
}

const AUDIT_FIELDS: SafetyFormField[] = [
  { name: "name", label: "Audit name", required: true },
  { name: "type", label: "Type", type: "select", initial: "INTERNAL", options: ["INTERNAL", "CUSTOMER", "REGULATORY", "THIRD PARTY"].map((value) => ({ value, label: value })) },
  { name: "scope", label: "Scope / location" },
];

export function AuditFindingsPage() {
  const router = useRouter();
  const { user } = useSession();
  // Writing audits is for admins and supervisors (the API refuses everyone else).
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  useRememberListUrl();
  const [q, setQ] = useUrlSearch();
  const query = useDebouncedValue(q);
  const [state, setState] = useUrlParams(DEFAULTS);
  const [open, setOpen] = React.useState(false);
  const [draft, setDraft] = React.useState<Filters>(NO_FILTERS);

  const { chip, sort, dir, type, status, auditor, from, to } = state;
  const key = JSON.stringify({ q: query, sort, direction: dir, chip, type, status, auditor, from, to });
  const [data, setData] = React.useState<{ key: string; items: AuditRecord[]; summary: AuditSummary | null; auditors: string[] } | null>(null);
  React.useEffect(() => {
    // Only the latest request's answer is shown, so a slow earlier search can't overwrite it.
    let latest = true;
    safetyRecordsApi.audits(JSON.parse(key))
      .then((res) => { if (latest) setData({ key, items: res.data.items, summary: res.data.summary, auditors: res.data.auditors ?? [] }); })
      .catch((error) => {
        if (!latest) return;
        toastApiError(error);
        setData((prev) => ({ key, items: [], summary: prev?.summary ?? null, auditors: prev?.auditors ?? [] }));
      });
    return () => { latest = false; };
  }, [key]);
  const loading = data?.key !== key;
  const items = data?.items ?? [];
  const summary = data?.summary ?? null;
  const auditors = data?.auditors ?? [];
  const [newOpen, setNewOpen] = React.useState(false);
  useSetHeaderActions(
    canManage ? (
      <div className="flex gap-2">
        <DashboardToolbarButton variant="primary" onClick={() => setNewOpen(true)}>New audit</DashboardToolbarButton>
        <SafetyFormModal
          open={newOpen}
          onClose={() => setNewOpen(false)}
          title="New audit · you are the auditor, dated today"
          submitLabel="Create audit"
          fields={AUDIT_FIELDS}
          onSubmit={(v) => safetyRecordsApi.createAudit({ name: v.name, type: v.type, scope: v.scope }).then((res) => router.push(`/safety/audits/${encodeURIComponent(res.data.id)}`))}
        />
      </div>
    ) : null,
    [newOpen, canManage],
  );

  const filtered = Boolean(q || chip || type || status || auditor || from || to);
  const columns: DashboardDataTableColumn<AuditRecord>[] = [
    { id: "name", header: "Audit", className: "min-w-[220px]", cell: (row) => <div><p>{row.id}</p><p className="text-[12px] text-[#A1A1AA]">{row.name} · {row.findings} finding{row.findings === 1 ? "" : "s"}{row.open ? ` · ${row.open} open` : ""}</p></div> },
    { id: "type", header: "Type", cell: (row) => <span className={"inline-flex rounded-md px-2 py-0.5 text-[12px] uppercase " + typeChip(row.type)}>{row.type}</span> },
    { id: "auditor", header: "Auditor", cell: (row) => row.auditor },
    { id: "date", header: "Date", cell: (row) => <span className="whitespace-nowrap">{formatYardDate(row.dateOn)}</span> },
    { id: "scope", header: "Scope", cell: (row) => row.scope },
    { id: "open", header: "Open", cell: (row) => row.open },
    { id: "status", header: "Status", cell: (row) => <DashboardBadge variant={tone(row.status)}>{row.status}</DashboardBadge> },
  ];

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      {summary ? (
        <p className="font-sans text-[13px] uppercase text-[#A1A1AA]">Open findings {summary.openFindings} · closed audits {summary.closed}</p>
      ) : (
        <Bone className="h-3 w-72 max-w-full" />
      )}
      {summary ? (
        <DashboardStatGrid>
          <DashboardStatRow columns={4}>
            <DashboardStatCell icon="document" title="Open findings" value={String(summary.openFindings)} meta={`Across ${summary.openAudits} audits`} />
            <DashboardStatCell icon="folder" title="Closed" value={String(summary.closed)} meta="Audits" />
            <DashboardStatCell icon="lightning" title="Audits" value={String(summary.audits)} meta={`${summary.internal} internal · ${summary.audits - summary.internal} external`} />
            <DashboardStatCell icon="document" title="Linked CAs" value={String(summary.linked)} />
          </DashboardStatRow>
        </DashboardStatGrid>
      ) : (
        <TileBones kind="list" count={4} icons />
      )}
      <div className="flex flex-wrap items-center gap-2">
        <DashboardSearchInput value={q} onChange={(event) => setQ(event.target.value)} placeholder="Search audit ID, form, auditor, scope..." />
        <DashboardToolbarButton onClick={() => { setDraft({ type, status, auditor, from, to }); setOpen(true); }}>Filter</DashboardToolbarButton>
        <div className="ml-auto flex gap-2">
          <DashboardSortMenu options={SORTS} field={sort} direction={dir as DashboardSortDirection} directionFormat="long" onFieldChange={(next) => setState({ sort: next })} onDirectionChange={(next) => setState({ dir: next })} showDirectionInTrigger={false} />
        </div>
      </div>
      {summary ? (
        <div className="flex flex-wrap gap-2">
          {[["", "All"], ["open", `Open · ${summary.openAudits}`], ["INTERNAL", `Internal · ${summary.internal}`], ["CUSTOMER", `Customer · ${summary.customer}`], ["REGULATORY", `Regulatory · ${summary.regulatory}`]].map(([id, label]) => (
            <button key={label} type="button" onClick={() => setState({ chip: id })} className={`rounded-full px-3 py-1 text-[12px] uppercase ${chip === id ? "bg-white text-black" : "bg-[#18181B] text-[#E4E4E7]"}`}>{label}</button>
          ))}
        </div>
      ) : (
        <ToolbarBones search={false} filters={5} />
      )}
      <DashboardDataTable
        columns={columns}
        rows={items}
        getRowId={(row) => row.id}
        loading={loading && "audits"}
        emptyMessage={filtered ? "No audits match this search or filter" : "No audits yet"}
        onRowClick={(row) => router.push("/safety/audits/" + encodeURIComponent(row.id))}
        rowHref={(row) => "/safety/audits/" + encodeURIComponent(row.id)}
      />
      <p className="text-[12px] uppercase text-[#A1A1AA]">Failed answers · {items.reduce((sum, row) => sum + row.findings, 0)} in this list · {summary?.openFindings ?? 0} open · {summary?.closed ?? 0} closed audits</p>
      <DashboardDrawer open={open} onClose={() => setOpen(false)} title="FILTERS" footer={<div className="flex justify-end gap-2"><DashboardToolbarButton onClick={() => setOpen(false)}>Close</DashboardToolbarButton><DashboardToolbarButton onClick={() => setDraft(NO_FILTERS)}>Clear all</DashboardToolbarButton><DashboardToolbarButton variant="primary" onClick={() => { setState(draft); setOpen(false); }}>Apply</DashboardToolbarButton></div>}>
        <div className="space-y-3">
          <DashboardSelectField label="Type" value={draft.type} onChange={(event) => setDraft({ ...draft, type: event.target.value })} placeholder="ALL" hint="Internal · customer · regulatory · third party." options={["INTERNAL", "CUSTOMER", "REGULATORY", "THIRD PARTY"].map((value) => ({ value, label: value }))} />
          <DashboardSelectField label="Status" value={draft.status} onChange={(event) => setDraft({ ...draft, status: event.target.value })} placeholder="ALL" hint="Open · closed." options={["OPEN", "CLOSED"].map((value) => ({ value, label: value }))} />
          <DashboardSelectField label="Auditor" value={draft.auditor} onChange={(event) => setDraft({ ...draft, auditor: event.target.value })} placeholder="ALL" options={auditors.map((value) => ({ value, label: value }))} />
          <DashboardField label="Audit date">
            <DashboardDateRange label="Audit date" from={draft.from} to={draft.to} onChange={(range) => setDraft({ ...draft, ...range })} className="h-10 w-full" />
          </DashboardField>
        </div>
      </DashboardDrawer>
    </div>
  );
}

function typeChip(t: string) {
  const v = t.toUpperCase();
  if (v.includes("REGULAT")) return "bg-[#460809] text-[#FF6467]";
  if (v.includes("CUSTOMER")) return "bg-[#441306] text-[#FF8904]";
  if (v.includes("INTERNAL")) return "bg-[#2E1065] text-[#A684FF]";
  return "bg-[#2A2A2F] text-[#C4C4CC]";
}
