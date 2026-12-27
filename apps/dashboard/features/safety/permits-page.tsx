"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { DashboardBadge, DashboardDataTable, DashboardDrawer, DashboardExportMenu, DashboardRowActionMenu, DashboardSearchInput, DashboardSelectField, DashboardStatCell, DashboardStatGrid, DashboardStatRow, DashboardToolbarButton, type DashboardBadgeVariant, type DashboardDataTableColumn } from "@dark-horse-safety/ui";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { safetyRecordsApi, type PermitRecord, type PermitSummary } from "@/lib/safety-records-api";
import { toastApiError } from "@/lib/toast";
import { useUrlSearch } from "@/lib/use-url-search";
import { OpsLoadingListState } from "@/features/operations/operations-states";

function statusVariant(status: string): DashboardBadgeVariant {
  if (status === "APPROVED" || status === "EXTEND") return "success";
  if (status === "HARD-GATE" || status === "REJECTED") return "error";
  return "warning";
}

export function PermitsPage() {
  const router = useRouter();
  const [items, setItems] = React.useState<PermitRecord[]>([]);
  const [total, setTotal] = React.useState(0);
  const [summary, setSummary] = React.useState<PermitSummary | null>(null);
  const [query, setQuery] = useUrlSearch();
  const [chip, setChip] = React.useState("");
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  const [type, setType] = React.useState("");
  const [status, setStatus] = React.useState("");
  const [customer, setCustomer] = React.useState("");
  const [reviewer, setReviewer] = React.useState("");
  const [choices, setChoices] = React.useState<{ customers: string[]; reviewers: string[] }>({ customers: [], reviewers: [] });
  const [menu, setMenu] = React.useState(false);
  const [loading, setLoading] = React.useState(true);

  const load = React.useCallback(() => {
    safetyRecordsApi.permits({ q: query || undefined, chip: chip || undefined, type: type || undefined, status: status || undefined, customer: customer || undefined, reviewer: reviewer || undefined })
      .then((res) => { setItems(res.data.items); setSummary(res.data.summary); setTotal(res.data.total); setChoices({ customers: res.data.customers ?? [], reviewers: res.data.reviewers ?? [] }); })
      .catch((error) => toastApiError(error))
      .finally(() => setLoading(false));
  }, [query, chip, type, status, customer, reviewer]);

  React.useEffect(() => { load(); }, [load]);

  const create = (kind: "JSA" | "PTW") => {
    setMenu(false);
    safetyRecordsApi.createPermit(kind).then((res) => router.push(`/safety/permits/${encodeURIComponent(res.data.id)}`)).catch((error) => toastApiError(error));
  };

  useSetHeaderActions(
    <div className="relative">
      <DashboardToolbarButton variant="primary" showChevron onClick={() => setMenu((open) => !open)}>New review</DashboardToolbarButton>
      {menu ? (
        <div className="absolute right-0 z-30 mt-2 w-40 rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] p-1">
          <button type="button" className="block w-full rounded px-3 py-2 text-left text-xs uppercase text-white hover:bg-[#27272A]" onClick={() => create("JSA")}>New JSA</button>
          <button type="button" className="block w-full rounded px-3 py-2 text-left text-xs uppercase text-white hover:bg-[#27272A]" onClick={() => create("PTW")}>New PTW</button>
        </div>
      ) : null}
    </div>,
    [menu],
  );

  const columns: DashboardDataTableColumn<PermitRecord>[] = [
    { id: "id", className: "min-w-[110px] max-w-[150px]", header: "Doc ID", cell: (row) => <div><p className="text-white">{row.id}</p><p className="text-[12px] text-[#71717B]">{row.date}</p></div> },
    { id: "type", header: "Type", cell: (row) => row.type },
    { id: "wo", header: "WO / job", cell: (row) => row.wo },
    { id: "customer", className: "min-w-[110px] max-w-[160px]", header: "Customer", cell: (row) => row.customer },
    { id: "by", className: "min-w-[100px] max-w-[120px]", header: "Submitted by", cell: (row) => <div><p>{row.submittedBy}</p><p className="text-[12px] text-[#71717B]">{row.submittedMeta}</p></div> },
    { id: "reviewer", header: "Reviewer", cell: (row) => <div><p>{row.reviewer}</p><p className="text-[12px] text-[#71717B]">{row.reviewerMeta}</p></div> },
    { id: "date", header: "Date", cell: (row) => row.expiring ? <DashboardBadge pill variant="error">{row.expiry}</DashboardBadge> : <span className="underline">{row.date}</span> },
    { id: "hazards", header: "Hazards", cell: (row) => row.hazards ? <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#3A1C1C] text-xs text-[#F3C7C7]">{row.hazards}</span> : <span className="text-[#71717B]">—</span> },
    { id: "version", header: "Version", cell: (row) => row.version ? <DashboardBadge pill variant={row.version === "V1" ? "success" : "operations"}>{row.version}</DashboardBadge> : <span className="text-[#71717B]">—</span> },
    { id: "status", header: "Status", cell: (row) => row.status === "IN QUEUE" ? (
      <span className="flex gap-2">
        <button type="button" className="rounded-md bg-white px-2 py-1 text-[12px] uppercase text-black" onClick={(event) => { event.stopPropagation(); safetyRecordsApi.approvePermit(row.id).then(() => load()).catch((error) => toastApiError(error)); }}>Approve</button>
        <button type="button" className="rounded-md border-[0.5px] border-[#6B3030] px-2 py-1 text-[12px] uppercase text-[#F3C7C7]" onClick={(event) => { event.stopPropagation(); router.push("/safety/permits/" + encodeURIComponent(row.id) + "?reject=1"); }}>Reject</button>
      </span>
    ) : <DashboardBadge pill variant={statusVariant(row.status)}>{row.status}</DashboardBadge> },
    { id: "more", header: "", cell: (row) => (
      <DashboardRowActionMenu items={[
        { id: "open", label: "Open", onSelect: () => router.push(`/safety/permits/${encodeURIComponent(row.id)}`) },
        { id: "approve", label: "Approve", onSelect: () => safetyRecordsApi.approvePermit(row.id).then(() => load()).catch((error) => toastApiError(error)) },
        { id: "reject", label: "Reject", onSelect: () => router.push(`/safety/permits/${encodeURIComponent(row.id)}?reject=1`) },
        { id: "override", label: "Override hard gate", onSelect: () => router.push(`/safety/permits/${encodeURIComponent(row.id)}?override=1`) },
        { id: "extend", label: "Extend permit", onSelect: () => router.push(`/safety/permits/${encodeURIComponent(row.id)}?extend=1`) },
        { id: "wo", label: "View work order", onSelect: () => router.push(`/operations/work-orders?q=${row.wo}`) },
      ]} />
    ) },
  ];

  const chips = [
    ["pending", `Pending · ${summary?.pending ?? 0}`],
    ["hard-gate", `Hard-gate blocking · ${summary?.hardGate ?? 0}`],
    ["rejected", `Rejected · ${summary?.rejected ?? 0}`],
  ];

  // Until the first response: zero KPIs and "0 of 0" read as real figures.
  if (loading) return <OpsLoadingListState />;

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <p className="font-sans text-[13px] uppercase text-[#71717B]">Pending {summary?.pending ?? 0} · hard-gate blocking {summary?.hardGate ?? 0} · expiring within 24h {summary?.expiring ?? 0} · showing {items.length} of {total}</p>
      <DashboardStatGrid>
        <DashboardStatRow columns={5}>
          <DashboardStatCell icon="document" title="Pending" value={String(summary?.pending ?? 0)} meta={`${summary?.hardGate ?? 0} hard-gate · all time`} />
          <DashboardStatCell icon="time" title="Approved" value={String(summary?.approved ?? 0)} meta="All time" />
          <DashboardStatCell icon="alert" title="Rejected" value={String(summary?.rejected ?? 0)} meta="All time" />
          <DashboardStatCell icon="folder" title="Expiring" value={String(summary?.expiring ?? 0)} meta="PTW · within 24 hours" />
          <DashboardStatCell icon="lightning" title="Hard-gate" value={String(summary?.hardGate ?? 0)} meta="Not completed or awaiting review · all time" />
        </DashboardStatRow>
      </DashboardStatGrid>
      <div className="flex flex-wrap items-center gap-2">
        <DashboardSearchInput value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search form #, WO, customer, technician, location..." className="min-w-[280px] flex-1" />
        <DashboardToolbarButton onClick={() => setFiltersOpen(true)}>Filter</DashboardToolbarButton>
        <span className="ml-auto text-[12px] uppercase text-[#71717B]">Sort: oldest pending first</span>
        <DashboardExportMenu />
      </div>
      <div className="flex flex-wrap gap-2">
        {chips.map(([id, label]) => (
          <button key={id} type="button" onClick={() => setChip(chip === id ? "" : id)} className={`rounded-full px-3 py-1 text-[12px] uppercase ${chip === id ? "bg-white text-black" : "bg-[#18181B] text-[#E4E4E7]"}`}>{label}</button>
        ))}
      </div>
      <DashboardDataTable columns={columns} rows={items} getRowId={(row) => row.id} onRowClick={(row) => router.push("/safety/permits/" + encodeURIComponent(row.id))} rowHref={(row) => "/safety/permits/" + encodeURIComponent(row.id)} emptyMessage="No JSA or PTW records match these filters." />
      <DashboardDrawer
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        title="Filters"
        footer={<div className="flex justify-end gap-2"><DashboardToolbarButton onClick={() => { setType(""); setStatus(""); setCustomer(""); setReviewer(""); }}>Reset</DashboardToolbarButton><DashboardToolbarButton variant="primary" onClick={() => setFiltersOpen(false)}>Apply</DashboardToolbarButton></div>}
      >
        <div className="space-y-3">
          <DashboardSelectField label="Type" value={type} onChange={(event) => setType(event.target.value)} options={[{ value: "JSA", label: "JSA" }, { value: "PTW", label: "PTW" }]} />
          <DashboardSelectField label="Status" value={status} onChange={(event) => setStatus(event.target.value)} options={["IN QUEUE", "PENDING", "APPROVED", "NOT APPLICABLE", "REJECTED"].map((value) => ({ value, label: value }))} />
          <DashboardSelectField label="Customer" value={customer} onChange={(event) => setCustomer(event.target.value)} options={choices.customers.map((value) => ({ value, label: value }))} />
          <DashboardSelectField label="Reviewer" value={reviewer} onChange={(event) => setReviewer(event.target.value)} options={choices.reviewers.map((value) => ({ value, label: value }))} />
        </div>
      </DashboardDrawer>
    </div>
  );
}
