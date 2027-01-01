"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  Bone,
  DashboardBadge,
  DashboardDataTable,
  DashboardDrawer,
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
import { useSession } from "@/features/app-shell/session-context";
import { safetyRecordsApi, type ActionSummary, type CorrectiveAction } from "@/lib/safety-records-api";
import { settingsApi } from "@/lib/settings-api";
import { toastApiError } from "@/lib/toast";
import { SafetyFormModal, type SafetyFormField } from "@/features/safety/safety-form-modal";
import { useDebouncedValue, useRememberListUrl, useUrlParams, useUrlSearch } from "@/lib/use-url-search";
import { formatYardDate } from "@/lib/yard-time";
import { TileBones, ToolbarBones } from "@/features/loading/skeletons";

const SORTS = [
  { id: "overdue", label: "Overdue first, then due date" },
  { id: "due", label: "Due date" },
  { id: "assigned", label: "Source date" },
  { id: "owner", label: "Owner" },
  { id: "source", label: "Source" },
];

const SOURCES = ["INCIDENT", "BBS", "INSPECTION", "AUDIT", "CUSTOMER", "INTERNAL"];

// List state kept in the URL (module constant, as useUrlParams needs).
const DEFAULTS = { view: "", sort: "overdue", dir: "asc", source: "", status: "", owner: "", due: "", verify: "" };
type Filters = Pick<typeof DEFAULTS, "source" | "status" | "owner" | "due" | "verify">;
const NO_FILTERS: Filters = { source: "", status: "", owner: "", due: "", verify: "" };

const VIEWS: Array<{ id: string; label: string; count: (s: ActionSummary) => number; empty: string }> = [
  { id: "", label: "Open", count: (s) => s.open, empty: "No open corrective actions" },
  { id: "recorded", label: "Recorded on form", count: (s) => s.recorded, empty: "No actions recorded on incident forms" },
  { id: "closed", label: "Closed", count: (s) => s.closed, empty: "No verified (closed) corrective actions" },
  { id: "all", label: "All", count: (s) => s.all, empty: "No corrective actions yet" },
];

/** Active app users with their ids, for owner pickers (the API checks owners and verifiers by id). */
export function useStaffUsers() {
  const [users, setUsers] = React.useState<Array<{ id: string; name: string }>>([]);
  React.useEffect(() => {
    let cancelled = false;
    settingsApi
      .staffNames()
      .then((res) => { if (!cancelled) setUsers(res.data.items); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, []);
  return users;
}

/** Detail page for the record an action came from, when that kind has one. */
export function sourceHref(row: Pick<CorrectiveAction, "source" | "sourceRef">) {
  // Audit actions point at "<audit id> · <finding>".
  const ref = encodeURIComponent(row.sourceRef.split(" · ")[0]);
  if (!ref || ref === "%E2%80%94") return null;
  if (row.source === "INCIDENT") return `/safety/incidents/${ref}`;
  if (row.source === "AUDIT") return `/safety/audits/${ref}`;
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
  const { user } = useSession();
  // Creating actions is for admins and supervisors (the API refuses everyone else).
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  useRememberListUrl();
  const staff = useStaffUsers();
  const [q, setQ] = useUrlSearch();
  const query = useDebouncedValue(q);
  const [state, setState] = useUrlParams(DEFAULTS);
  const [open, setOpen] = React.useState(false);
  const [newOpen, setNewOpen] = React.useState(false);
  const [draft, setDraft] = React.useState<Filters>(NO_FILTERS);

  const { view, sort, dir, source, status, owner, due, verify } = state;
  const key = JSON.stringify({ q: query, sort, direction: dir, view, source, status, owner, due, verify });
  const [data, setData] = React.useState<{ key: string; items: CorrectiveAction[]; summary: ActionSummary | null; owners: string[] } | null>(null);
  React.useEffect(() => {
    // Only the latest request's answer is shown, so a slow earlier search can't overwrite it.
    let latest = true;
    safetyRecordsApi.actions(JSON.parse(key))
      .then((res) => { if (latest) setData({ key, items: res.data.items, summary: res.data.summary, owners: res.data.owners ?? [] }); })
      .catch((error) => {
        if (!latest) return;
        toastApiError(error);
        setData((prev) => ({ key, items: [], summary: prev?.summary ?? null, owners: prev?.owners ?? [] }));
      });
    return () => { latest = false; };
  }, [key]);
  const loading = data?.key !== key;
  const items = data?.items ?? [];
  const summary = data?.summary ?? null;
  const owners = data?.owners ?? [];
  const actionFields: SafetyFormField[] = [
    { name: "description", label: "Description", type: "textarea", required: true },
    { name: "ownerId", label: "Owner", type: "select", options: staff.map((person) => ({ value: person.id, label: person.name })) },
    { name: "due", label: "Due date", type: "date" },
    { name: "source", label: "Source", type: "select", initial: "INTERNAL", options: SOURCES.map((value) => ({ value, label: value })) },
    { name: "sourceRef", label: "Source record (e.g. incident or BBS number)" },
  ];
  useSetHeaderActions(
    canManage ? (
      <div className="flex gap-2">
        <DashboardToolbarButton variant="primary" onClick={() => setNewOpen(true)}>New corrective action</DashboardToolbarButton>
        <SafetyFormModal
          open={newOpen}
          onClose={() => setNewOpen(false)}
          title="New corrective action"
          submitLabel="Create action"
          fields={actionFields}
          onSubmit={(v) => safetyRecordsApi.createAction({ description: v.description, ownerId: v.ownerId || undefined, due: v.due || undefined, source: v.source, sourceRef: v.sourceRef }).then((res) => router.push(`/safety/corrective-actions/${encodeURIComponent(res.data.id)}`))}
        />
      </div>
    ) : null,
    [newOpen, router, canManage, staff],
  );

  const href = (row: CorrectiveAction) => `/safety/corrective-actions/${encodeURIComponent(row.id)}`;
  const columns: DashboardDataTableColumn<CorrectiveAction>[] = [
    { id: "id", className: "min-w-[110px] max-w-[130px]", header: "CA #", cell: (row) => <span className="block whitespace-normal break-all">{row.id}</span> },
    { id: "source", className: "min-w-[80px] max-w-[100px]", header: "Source", cell: (row) => <span>{row.source}</span> },
    { id: "description", className: "min-w-[180px] max-w-[300px]", header: "Description", cell: (row) => <span className="line-clamp-2 whitespace-normal" title={row.description}>{row.description}</span> },
    { id: "owner", className: "min-w-[80px] max-w-[110px]", header: "Owner", cell: (row) => row.owner },
    { id: "assigned", className: "min-w-[100px]", header: "Source date", cell: (row) => <span className="whitespace-nowrap">{formatYardDate(row.assignedOn)}</span> },
    { id: "due", header: "Due", cell: (row) => <span className="whitespace-nowrap">{formatYardDate(row.dueOn)}</span> },
    { id: "overdue", header: "Days overdue", cell: (row) => row.overdueDays ? `${row.overdueDays}D` : "—" },
    { id: "verification", header: "Verification", cell: (row) => row.verification === "PENDING" ? <DashboardBadge variant="warning">Awaiting</DashboardBadge> : row.verification === "NOT RECORDED" ? "Not recorded" : row.verification },
    { id: "status", header: "Status", cell: (row) => <DashboardBadge variant={tone(row.status)}>{row.status}</DashboardBadge> },
    { id: "actions", header: "", cell: (row) => (
      <DashboardRowActionMenu items={[
        { id: "open", label: "Open", onSelect: () => router.push(href(row)) },
        ...(sourceHref(row) ? [{ id: "source", label: "View source record", onSelect: () => router.push(sourceHref(row)!) }] : []),
      ]} />
    ) },
  ];

  const current = VIEWS.find((item) => item.id === view) ?? VIEWS[0];
  const filtered = Boolean(q || source || status || owner || due || verify);
  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      {summary ? (
        <p className="font-sans text-[13px] uppercase text-[#A1A1AA]">Open {summary.open} · due this week {summary.week} · overdue {summary.overdue} · pending closure {summary.pending}</p>
      ) : (
        <Bone className="h-3 w-72 max-w-full" />
      )}
      {summary ? (
        <DashboardStatGrid>
          <DashboardStatRow columns={4}>
            <DashboardStatCell icon="lightning" title="Open" value={String(summary.open)} meta={`${summary.pending} pending closure`} />
            <DashboardStatCell icon="time" title="Due this week" value={String(summary.week)} meta={summary.weekMeta === "—" ? "—" : summary.weekMeta.split(" · ").map((day) => formatYardDate(day)).join(" · ")} />
            <DashboardStatCell icon="alert" title="Overdue" value={String(summary.overdue)} meta={summary.overdueMeta} valueClassName="text-[#D45B5B]" />
            <DashboardStatCell icon="document" title="Closed" value={String(summary.closed)} meta={`Verified · ${summary.recorded} recorded on incident forms, not verified`} />
          </DashboardStatRow>
        </DashboardStatGrid>
      ) : (
        <TileBones kind="list" count={4} icons />
      )}
      <div className="flex flex-wrap items-center gap-2">
        <DashboardSearchInput containerClassName="min-w-[220px]" value={q} onChange={(event) => setQ(event.target.value)} placeholder="Search CA #, description, owner, source..." />
        <DashboardToolbarButton onClick={() => { setDraft({ source, status, owner, due, verify }); setOpen(true); }}>Filter</DashboardToolbarButton>
        <div className="ml-auto flex gap-2">
          <DashboardSortMenu options={SORTS} field={sort} direction={dir as DashboardSortDirection} directionFormat="long" onFieldChange={(next) => setState({ sort: next })} onDirectionChange={(next) => setState({ dir: next })} showDirectionInTrigger={false} />
        </div>
      </div>
      {summary ? (
        <div className="flex flex-wrap gap-2">
          {VIEWS.map((item) => (
            <button key={item.id || "open"} type="button" onClick={() => setState({ view: item.id })} className={`rounded-full px-3 py-1 text-[12px] uppercase ${view === item.id ? "bg-white text-black" : "bg-[#18181B] text-[#E4E4E7]"}`}>{item.label} · {item.count(summary)}</button>
          ))}
        </div>
      ) : (
        <ToolbarBones search={false} filters={5} />
      )}
      {summary && summary.overdue > 0 && !view ? (
        <div className="flex items-center justify-between rounded-lg border-[0.5px] border-[#6B3030] bg-[#3A1C1C] px-4 py-3 text-xs uppercase text-[#F3C7C7]">
          <span>{summary.overdue} corrective action{summary.overdue === 1 ? " is" : "s are"} overdue — most overdue {summary.overdueMeta}</span>
          <button type="button" onClick={() => router.push(`/safety/corrective-actions/${encodeURIComponent(summary.overdueMeta)}`)}>Open {summary.overdueMeta}</button>
        </div>
      ) : null}
      {items.length === 0 && !loading ? (
        <div className="rounded-lg border-[0.5px] border-[#18181B] px-6 py-16 text-center">
          <p className="text-sm uppercase text-white">{filtered ? "No corrective actions match this search or filter" : current.empty}</p>
          {!filtered && !view ? (
            <>
              <p className="mt-2 text-[12px] uppercase text-[#A1A1AA]">New ones appear here from incidents, at-risk BBS cards, failed inspections, audits and customers</p>
              <DashboardToolbarButton className="mt-4" onClick={() => setState({ view: "all" })}>View all · {summary?.all ?? 0}</DashboardToolbarButton>
            </>
          ) : null}
        </div>
      ) : (
        <DashboardDataTable loading={loading && "corrective actions"} columns={columns} rows={items} getRowId={(row) => row.id} onRowClick={(row) => router.push(href(row))} rowHref={href} />
      )}
      {summary ? (
        <p className="text-[12px] uppercase text-[#A1A1AA]">Showing {items.length} of {current.count(summary)} · {current.label}</p>
      ) : null}
      <DashboardDrawer open={open} onClose={() => setOpen(false)} title="FILTERS" footer={<div className="flex justify-end gap-2"><DashboardToolbarButton onClick={() => setOpen(false)}>Close</DashboardToolbarButton><DashboardToolbarButton onClick={() => setDraft(NO_FILTERS)}>Clear all</DashboardToolbarButton><DashboardToolbarButton variant="primary" onClick={() => { setState(draft); setOpen(false); }}>Apply</DashboardToolbarButton></div>}>
        <div className="space-y-3">
          <DashboardSelectField label="Source" value={draft.source} onChange={(event) => setDraft({ ...draft, source: event.target.value })} placeholder="ALL" hint="Incident · BBS · inspection · audit · customer · internal." options={SOURCES.map((value) => ({ value, label: value }))} />
          <DashboardSelectField label="Status" value={draft.status} onChange={(event) => setDraft({ ...draft, status: event.target.value })} placeholder="ALL" hint="Narrows the chosen view (open · recorded · closed · all)." options={["OPEN", "OVERDUE", "PENDING CLOSURE", "CLOSED", "RECORDED"].map((value) => ({ value, label: value }))} />
          <DashboardSelectField label="Owner" value={draft.owner} onChange={(event) => setDraft({ ...draft, owner: event.target.value })} placeholder="ALL" options={owners.map((value) => ({ value, label: value }))} />
          <DashboardSelectField label="Due date" value={draft.due} onChange={(event) => setDraft({ ...draft, due: event.target.value })} placeholder="ALL" hint="Due in the next 7 days, not yet overdue." options={[{ value: "week", label: "THIS WEEK" }]} />
          <DashboardSelectField label="Needs verification" value={draft.verify} onChange={(event) => setDraft({ ...draft, verify: event.target.value })} placeholder="ALL" hint="Completed but not verified by a second person." options={[{ value: "yes", label: "NEEDS VERIFICATION" }]} />
        </div>
      </DashboardDrawer>
    </div>
  );
}
