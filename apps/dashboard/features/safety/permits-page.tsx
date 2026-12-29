"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { DashboardBadge, DashboardDataTable, DashboardDrawer, DashboardPagination, DashboardRowActionMenu, DashboardSearchInput, DashboardSelectField, DashboardSortMenu, DashboardStatCell, DashboardStatGrid, DashboardStatRow, DashboardToolbarButton, type DashboardBadgeVariant, type DashboardDataTableColumn, type DashboardSortDirection } from "@dark-horse-safety/ui";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { useSession } from "@/features/app-shell/session-context";
import { safetyRecordsApi, type PermitRecord, type PermitSummary } from "@/lib/safety-records-api";
import { toastApiError } from "@/lib/toast";
import { useUrlParams, useUrlReady, useUrlSearch } from "@/lib/use-url-search";
import { CrmListSkeleton } from "@/features/crm/crm-list-skeleton";

function permitStatusVariant(status: string): DashboardBadgeVariant {
  if (["APPROVED", "EXTEND", "COMPLETED"].includes(status)) return "success";
  if (status === "REJECTED") return "error";
  if (["SUBMITTED", "NOT APPLICABLE", "LOCKED"].includes(status)) return "review";
  return "warning";
}

// Filters, sort and page live in the URL, so refresh, Back and shared links keep them.
const URL_DEFAULTS = { chip: "", type: "", status: "", customer: "", reviewer: "", sort: "date", dir: "desc", page: "1", pageSize: "25" };
const SORTS = [
  { id: "date", label: "Date" },
  { id: "customer", label: "Customer" },
  { id: "status", label: "Status" },
  { id: "type", label: "Type" },
  { id: "id", label: "Doc ID" },
];
const PENDING = ["IN QUEUE", "PENDING"];

export function PermitsPage() {
  const router = useRouter();
  const { user } = useSession();
  // Reviewing and creating are for admins and supervisors (the API refuses everyone else).
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const [items, setItems] = React.useState<PermitRecord[]>([]);
  const [total, setTotal] = React.useState(0);
  const [summary, setSummary] = React.useState<PermitSummary | null>(null);
  const [query, setQuery] = useUrlSearch();
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  const urlReady = useUrlReady();
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  const [choices, setChoices] = React.useState<{ customers: string[]; reviewers: string[]; statuses: string[] }>({ customers: [], reviewers: [], statuses: [] });
  const [menu, setMenu] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const latest = React.useRef(0);
  const page = Math.max(1, Number(url.page) || 1);
  const pageSize = Number(url.pageSize) || 25;
  const dir: DashboardSortDirection = url.dir === "asc" ? "asc" : "desc";

  const load = React.useCallback(() => {
    if (!urlReady) return;
    // Only the latest request may fill the list (fast typing sends several).
    const ask = ++latest.current;
    const blank = (value: string) => value || undefined;
    safetyRecordsApi.permits({ q: blank(query), chip: blank(url.chip), type: blank(url.type), status: blank(url.status), customer: blank(url.customer), reviewer: blank(url.reviewer), sort: url.sort, direction: dir, page: String(page), pageSize: String(pageSize) })
      .then((res) => {
        if (ask !== latest.current) return;
        setItems(res.data.items);
        setSummary(res.data.summary);
        setTotal(res.data.total);
        setChoices({ customers: res.data.customers ?? [], reviewers: res.data.reviewers ?? [], statuses: res.data.statuses ?? [] });
        setLoading(false);
      })
      .catch((error) => { if (ask === latest.current) { toastApiError(error); setLoading(false); } });
  }, [urlReady, query, url.chip, url.type, url.status, url.customer, url.reviewer, url.sort, dir, page, pageSize]);

  React.useEffect(() => { load(); }, [load]);

  const create = (kind: "JSA" | "PTW") => {
    setMenu(false);
    safetyRecordsApi.createPermit(kind).then((res) => router.push(`/safety/permits/${encodeURIComponent(res.data.id)}`)).catch((error) => toastApiError(error));
  };
  const approve = (row: PermitRecord) => safetyRecordsApi.approvePermit(row.id).catch((error) => toastApiError(error)).then(() => load());

  useSetHeaderActions(
    canManage ? (
      <div className="relative">
        <DashboardToolbarButton variant="primary" showChevron onClick={() => setMenu((open) => !open)}>New review</DashboardToolbarButton>
        {menu ? (
          <div className="absolute right-0 z-30 mt-2 w-40 rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] p-1">
            <button type="button" className="block w-full rounded px-3 py-2 text-left text-xs uppercase text-white hover:bg-[#27272A]" onClick={() => create("JSA")}>New JSA</button>
            <button type="button" className="block w-full rounded px-3 py-2 text-left text-xs uppercase text-white hover:bg-[#27272A]" onClick={() => create("PTW")}>New PTW</button>
          </div>
        ) : null}
      </div>
    ) : null,
    [menu, canManage],
  );

  // A form filed in the app is read, approved and returned in the form viewer.
  const open = (row: PermitRecord) => (row.submissionId ? `/forms/${row.submissionId}` : "/safety/permits/" + encodeURIComponent(row.id));
  const columns: DashboardDataTableColumn<PermitRecord>[] = [
    { id: "id", className: "min-w-[150px]", wrap: true, header: "Doc ID", cell: (row) => <span className="text-white">{row.id}</span> },
    { id: "type", header: "Type", cell: (row) => row.type },
    { id: "wo", header: "WO / job", cell: (row) => row.wo },
    { id: "customer", className: "min-w-[140px]", wrap: true, header: "Customer", cell: (row) => row.customer },
    { id: "by", className: "min-w-[110px]", header: "Submitted by", cell: (row) => <div><p>{row.submittedBy}</p>{row.submittedMeta ? <p className="text-[12px] text-[#71717B]">{row.submittedMeta}</p> : null}</div> },
    { id: "reviewer", header: "Reviewer", cell: (row) => <div><p>{row.reviewer}</p>{row.reviewerMeta ? <p className="text-[12px] text-[#71717B]">{row.reviewerMeta}</p> : null}</div> },
    { id: "date", className: "min-w-[120px]", header: "Date", cell: (row) => (
      <div>
        <p>{row.date || "—"}</p>
        {row.expiring ? <DashboardBadge pill variant="error">{row.expiresIn}</DashboardBadge> : row.expiry ? <p className="text-[12px] text-[#71717B]">Until {row.expiry}</p> : null}
      </div>
    ) },
    { id: "hazards", header: "Hazards", cell: (row) => row.hazards ? <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#3A1C1C] text-xs text-[#F3C7C7]">{row.hazards}</span> : <span className="text-[#71717B]">—</span> },
    { id: "status", header: "Status", cell: (row) => canManage && PENDING.includes(row.status) ? (
      <span className="flex gap-2">
        {/* Approving a form filed in the app is final, so it is done where its answers are. */}
        {row.submissionId ? (
          <button type="button" className="rounded-md bg-white px-2 py-1 text-[12px] uppercase text-black" onClick={(event) => { event.stopPropagation(); router.push(open(row)); }}>Review</button>
        ) : (
          <>
            <button type="button" className="rounded-md bg-white px-2 py-1 text-[12px] uppercase text-black" onClick={(event) => { event.stopPropagation(); void approve(row); }}>Approve</button>
            <button type="button" className="rounded-md border-[0.5px] border-[#6B3030] px-2 py-1 text-[12px] uppercase text-[#F3C7C7]" onClick={(event) => { event.stopPropagation(); router.push(open(row) + "?reject=1"); }}>Reject</button>
          </>
        )}
      </span>
    ) : <DashboardBadge pill variant={permitStatusVariant(row.status)}>{row.status}</DashboardBadge> },
    { id: "more", header: "", cell: (row) => (
      <DashboardRowActionMenu items={[
        { id: "open", label: "Open", onSelect: () => router.push(open(row)) },
        ...(canManage && PENDING.includes(row.status) && !row.submissionId ? [
          { id: "approve", label: "Approve", onSelect: () => void approve(row) },
          { id: "reject", label: "Reject", onSelect: () => router.push(open(row) + "?reject=1") },
        ] : []),
        ...(row.wo && row.wo !== "—" ? [{ id: "wo", label: "View work order", onSelect: () => router.push(`/operations/work-orders?q=${encodeURIComponent(row.wo)}`) }] : []),
      ]} />
    ) },
  ];

  const chips = [
    ["pending", `Waiting for review · ${summary?.pending ?? 0}`],
    ["not-completed", `Not completed · ${summary?.notCompleted ?? 0}`],
    ["active", `Active · ${summary?.active ?? 0}`],
    ["expiring", `Expiring · ${summary?.expiring ?? 0}`],
    ["rejected", `Rejected · ${summary?.rejected ?? 0}`],
  ];
  const filtered = Boolean(query || url.chip || url.type || url.status || url.customer || url.reviewer);

  // Until the first response: zero KPIs and "0 of 0" read as real figures.
  if (loading) return <CrmListSkeleton kpiCount={5} />;

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <DashboardStatGrid>
        <DashboardStatRow columns={5}>
          <DashboardStatCell icon="document" title="Waiting for review" value={String(summary?.pending ?? 0)} meta={`${summary?.approved ?? 0} approved · ${summary?.rejected ?? 0} rejected here`} />
          <DashboardStatCell icon="alert" title="Not completed" value={String(summary?.notCompleted ?? 0)} meta="JSA · client's GoCanvas status" />
          <DashboardStatCell icon="time" title="Completed" value={String(summary?.completed ?? 0)} meta={`JSA · ${summary?.notApplicable ?? 0} not applicable`} />
          <DashboardStatCell icon="folder" title="PTW submitted" value={String(summary?.submitted ?? 0)} meta="No approval recorded in the data" />
          <DashboardStatCell icon="lightning" title="Expiring" value={String(summary?.expiring ?? 0)} meta={`PTW · within 24 hours · ${summary?.active ?? 0} active`} />
        </DashboardStatRow>
      </DashboardStatGrid>
      <div className="flex flex-wrap items-center gap-2">
        <DashboardSearchInput value={query} onChange={(event) => { setQuery(event.target.value); setUrl({ page: "1" }); }} placeholder="Search form #, WO, customer, technician, location, job..." className="w-full min-w-0 sm:w-auto sm:min-w-[280px] sm:flex-1" />
        <DashboardToolbarButton onClick={() => setFiltersOpen(true)}>Filter</DashboardToolbarButton>
        <DashboardSortMenu options={SORTS} field={url.sort} direction={dir} directionFormat="long" onFieldChange={(sort) => setUrl({ sort, page: "1" })} onDirectionChange={(next) => setUrl({ dir: next, page: "1" })} />
      </div>
      <div className="flex flex-wrap gap-2">
        {chips.map(([id, label]) => (
          <button key={id} type="button" onClick={() => setUrl({ chip: url.chip === id ? "" : id, page: "1" })} className={`rounded-full px-3 py-1 text-[12px] uppercase ${url.chip === id ? "bg-white text-black" : "bg-[#18181B] text-[#E4E4E7]"}`}>{label}</button>
        ))}
      </div>
      <DashboardDataTable columns={columns} rows={items} getRowId={(row) => row.id} onRowClick={(row) => router.push(open(row))} rowHref={open} emptyMessage={filtered ? "No JSA or PTW records match these filters." : "No JSA or PTW records yet."} />
      {total > 0 ? <DashboardPagination page={page} pageSize={pageSize} total={total} onPageChange={(next) => setUrl({ page: String(next) })} onPageSizeChange={(size) => setUrl({ pageSize: String(size), page: "1" })} /> : null}
      <DashboardDrawer
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        title="Filters"
        footer={<div className="flex justify-end gap-2"><DashboardToolbarButton onClick={() => setUrl({ type: "", status: "", customer: "", reviewer: "", page: "1" })}>Reset</DashboardToolbarButton><DashboardToolbarButton variant="primary" onClick={() => setFiltersOpen(false)}>Apply</DashboardToolbarButton></div>}
      >
        <div className="space-y-3">
          <DashboardSelectField label="Type" value={url.type} onChange={(event) => setUrl({ type: event.target.value, page: "1" })} options={[{ value: "JSA", label: "JSA" }, { value: "PTW", label: "PTW" }]} />
          <DashboardSelectField label="Status" value={url.status} onChange={(event) => setUrl({ status: event.target.value, page: "1" })} options={choices.statuses.map((value) => ({ value, label: value }))} />
          <DashboardSelectField label="Customer" value={url.customer} onChange={(event) => setUrl({ customer: event.target.value, page: "1" })} options={choices.customers.map((value) => ({ value, label: value }))} />
          <DashboardSelectField label="Reviewer" value={url.reviewer} onChange={(event) => setUrl({ reviewer: event.target.value, page: "1" })} options={choices.reviewers.map((value) => ({ value, label: value }))} />
        </div>
      </DashboardDrawer>
    </div>
  );
}
