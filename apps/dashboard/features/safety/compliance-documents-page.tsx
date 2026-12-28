"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DashboardBadge,
  DashboardDataTable,
  DashboardDrawer,
  DashboardExportMenu,
  DashboardPagination,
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
import { safetyRecordsApi, type ComplianceDoc, type ComplianceSummary } from "@/lib/safety-records-api";
import { toastApiError } from "@/lib/toast";
import { formatYardDate } from "@/lib/yard-time";
import { useRememberListUrl, useUrlParams, useUrlReady, useUrlSearch } from "@/lib/use-url-search";

const SORTS = [
  { id: "submitted", label: "Date" },
  { id: "expiry", label: "Expiry / due date" },
  { id: "status", label: "Status" },
  { id: "customer", label: "Customer" },
];

// Filters, chip, sort and page live in the URL, so refresh, Back from a document and shared links keep them.
const URL_DEFAULTS = { sort: "submitted", direction: "desc", chip: "", type: "", status: "", customer: "", wo: "", blocksPayroll: "", expiringWithin: "", page: "1", pageSize: "50" };
const NO_FILTERS = { type: "", status: "", customer: "", wo: "", blocksPayroll: "", expiringWithin: "" };
const EMPTY_SUMMARY: ComplianceSummary = { required: 0, blocksPayroll: 0, missing: 0, expired: 0, mismatch: 0, actionNeeded: 0, requiredMeta: "", blocksMeta: "", missingMeta: "", expiredMeta: "", mismatchMeta: "" };

const label = (value: string) => value.replace(/_/g, " ");

function tone(status: string): DashboardBadgeVariant {
  const value = status.toUpperCase();
  if (value.includes("ACTION") || value.includes("MISMATCH") || value.includes("EXPIRED") || value.includes("MISSING")) return "error";
  if (value.includes("EXPIR")) return "warning";
  return "operations";
}

export function ComplianceDocumentsPage() {
  const router = useRouter();
  useRememberListUrl();
  const ready = useUrlReady();
  const [query, setQuery] = useUrlSearch();
  const [url, update] = useUrlParams(URL_DEFAULTS);
  const page = Number(url.page) || 1;
  const pageSize = Number(url.pageSize) || 50;
  const [rows, setRows] = React.useState<ComplianceDoc[]>([]);
  const [total, setTotal] = React.useState(0);
  const [summary, setSummary] = React.useState<ComplianceSummary>(EMPTY_SUMMARY);
  const [filters, setFilters] = React.useState({ types: [] as string[], statuses: [] as string[], customers: [] as string[], workOrders: [] as string[] });
  const [open, setOpen] = React.useState(false);
  const [draft, setDraft] = React.useState(NO_FILTERS);
  const [loaded, setLoaded] = React.useState(false);
  const latest = React.useRef(0);

  const params = {
    q: query || undefined,
    sort: url.sort,
    direction: url.direction,
    chip: url.chip || undefined,
    type: url.type || undefined,
    status: url.status || undefined,
    customer: url.customer || undefined,
    wo: url.wo || undefined,
    blocksPayroll: url.blocksPayroll || undefined,
    expiringWithin: url.expiringWithin || undefined,
  };
  const paramsKey = JSON.stringify(params);

  React.useEffect(() => {
    if (!ready) return;
    const request = ++latest.current;
    safetyRecordsApi
      .documents({ ...JSON.parse(paramsKey), page: String(page), pageSize: String(pageSize) })
      .then((res) => {
        if (request !== latest.current) return; // a newer search is on its way
        setRows(res.data.items);
        setTotal(res.data.total);
        setSummary(res.data.summary);
        setFilters(res.data.filters);
        setLoaded(true);
      })
      .catch((error) => {
        if (request === latest.current) toastApiError(error);
      });
  }, [ready, paramsKey, page, pageSize]);

  function exportCsv() {
    safetyRecordsApi
      .exportDocuments(params)
      .then((res) => {
        const link = document.createElement("a");
        link.href = URL.createObjectURL(new Blob([res.data.csv], { type: "text/csv;charset=utf-8" }));
        link.download = res.data.filename;
        link.click();
        URL.revokeObjectURL(link.href);
      })
      .catch((error) => toastApiError(error));
  }

  const href = (row: ComplianceDoc) => `/safety/compliance-documents/${encodeURIComponent(row.id)}`;
  const columns: DashboardDataTableColumn<ComplianceDoc>[] = [
    { id: "date", header: "DATE", className: "whitespace-nowrap", cell: (row) => formatYardDate(row.submittedAt) },
    { id: "wo", header: "WO NUMBER", className: "whitespace-nowrap", cell: (row) => <button className="text-left underline" onClick={() => router.push(href(row))}>{row.woNumber}</button> },
    { id: "type", header: "DOCUMENT TYPE", className: "min-w-[140px] whitespace-normal", cell: (row) => label(row.documentType) },
    { id: "customer", header: "CUSTOMER", className: "min-w-[120px] whitespace-normal", cell: (row) => row.customer },
    { id: "form", header: "FORM #", className: "whitespace-nowrap", cell: (row) => row.formNumber ?? "—" },
    { id: "source", header: "SOURCE", className: "whitespace-nowrap", cell: (row) => row.source ?? "—" },
    { id: "status", header: "STATUS", cell: (row) => (
      <div className="flex flex-wrap gap-1">
        <DashboardBadge pill variant={tone(row.status)}>{row.status}</DashboardBadge>
        {row.mismatch ? <DashboardBadge pill variant="error">WO MISMATCH</DashboardBadge> : null}
      </div>
    ) },
  ];

  const chips = [
    { id: "action", label: `ACTION NEEDED · ${summary.actionNeeded}` },
    { id: "expiring", label: `EXPIRED / DUE IN 30 DAYS · ${summary.expired}` },
    { id: "mismatch", label: `WO MISMATCH · ${summary.mismatch}` },
    { id: "missing", label: `MISSING · ${summary.missing}` },
    { id: "payroll", label: `BLOCKS PAYROLL · ${summary.blocksPayroll}` },
  ];
  const filtered = Boolean(query || url.chip || url.type || url.status || url.customer || url.wo || url.blocksPayroll || url.expiringWithin);
  const setFilter = (patch: Partial<typeof URL_DEFAULTS>) => update({ ...patch, page: "1" });

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <div>
        <p className="font-sans text-[13px] uppercase text-[#71717B]">
          Compliance documents · {summary.required} client forms · action needed {summary.actionNeeded} · wo mismatch {summary.mismatch}
        </p>
      </div>
      <DashboardStatGrid>
        <DashboardStatRow columns={5}>
          <DashboardStatCell icon="document" title="FORMS · ALL TIME" value={String(summary.required)} meta={summary.requiredMeta} />
          <DashboardStatCell icon="alert" title="ACTION NEEDED" value={String(summary.actionNeeded)} meta="ITEMS OUT OF SERVICE / REPAIR / FAIL" />
          <DashboardStatCell icon="folder" title="EXPIRED / DUE" value={String(summary.expired)} meta={summary.expiredMeta} />
          <DashboardStatCell icon="lightning" title="WO MISMATCH" value={String(summary.mismatch)} meta={summary.mismatchMeta} />
          <DashboardStatCell icon="time" title="BLOCKS PAYROLL" value={String(summary.blocksPayroll)} meta={summary.blocksMeta} />
        </DashboardStatRow>
      </DashboardStatGrid>
      <div className="flex flex-wrap items-center gap-2">
        <DashboardSearchInput value={query} onChange={(event) => { setQuery(event.target.value); update({ page: "1" }); }} placeholder="Search form #, WO, customer, type, technician..." className="min-w-0 flex-1 sm:min-w-[240px]" />
        <DashboardToolbarButton onClick={() => { setDraft({ type: url.type, status: url.status, customer: url.customer, wo: url.wo, blocksPayroll: url.blocksPayroll, expiringWithin: url.expiringWithin }); setOpen(true); }}>Filter</DashboardToolbarButton>
        <DashboardSortMenu options={SORTS} field={url.sort} direction={url.direction as DashboardSortDirection} onFieldChange={(sort) => setFilter({ sort })} onDirectionChange={(direction) => setFilter({ direction })} showDirectionInTrigger={false} />
        <DashboardToolbarButton onClick={() => setFilter({ chip: "mismatch" })}>Show WO mismatches · {summary.mismatch}</DashboardToolbarButton>
        <DashboardExportMenu items={[{ id: "csv", label: `Export current view • CSV (${total})`, onSelect: exportCsv }]} />
      </div>
      <div className="flex flex-wrap gap-2">
        {chips.map((item) => (
          <button key={item.id} type="button" onClick={() => setFilter({ chip: url.chip === item.id ? "" : item.id })} className={`rounded-md border-[0.5px] px-3 py-1 text-[12px] uppercase tracking-wide ${url.chip === item.id ? "border-white bg-white text-black" : "border-[#27272A] text-[#E4E4E7]"}`}>
            {item.label}
          </button>
        ))}
      </div>
      <DashboardDataTable columns={columns} rows={rows} getRowId={(row) => row.id} onRowClick={(row) => router.push(href(row))} rowHref={href} emptyMessage={!loaded ? "Loading documents..." : filtered ? "No documents match this search or filter." : "No compliance documents yet."} />
      {total > 0 ? (
        <DashboardPagination
          page={page}
          pageSize={pageSize}
          total={total}
          pageSizeOptions={[25, 50, 100]}
          onPageChange={(next) => update({ page: String(next) })}
          onPageSizeChange={(size) => update({ pageSize: String(size), page: "1" })}
        />
      ) : null}
      <DashboardDrawer
        open={open}
        onClose={() => setOpen(false)}
        title="FILTERS"
        footer={
          <div className="flex justify-end gap-2">
            <DashboardToolbarButton onClick={() => setOpen(false)}>Close</DashboardToolbarButton>
            <DashboardToolbarButton onClick={() => setDraft(NO_FILTERS)}>Clear all</DashboardToolbarButton>
            <DashboardToolbarButton variant="primary" onClick={() => { setFilter(draft); setOpen(false); }}>Apply</DashboardToolbarButton>
          </div>
        }
      >
        <div className="space-y-3">
          <DashboardSelectField label="TYPE" placeholder="ALL DOCUMENT TYPES" value={draft.type} onChange={(event) => setDraft({ ...draft, type: event.target.value })} options={filters.types.filter((item) => !item.startsWith("ALL")).map((item) => ({ value: item, label: label(item) }))} />
          <DashboardSelectField label="STATUS" placeholder="ANY STATUS" value={draft.status} onChange={(event) => setDraft({ ...draft, status: event.target.value })} options={filters.statuses.filter((item) => !item.startsWith("ANY")).map((item) => ({ value: item, label: item }))} hint="Action needed: an item is out of service, needs repair or service, or failed." />
          <DashboardSelectField label="CUSTOMER" placeholder="ALL CUSTOMERS" value={draft.customer} onChange={(event) => setDraft({ ...draft, customer: event.target.value })} options={filters.customers.filter((item) => !item.startsWith("ALL")).map((item) => ({ value: item, label: item }))} />
          <DashboardSelectField label="WO" placeholder="ALL WORK ORDERS" value={draft.wo} onChange={(event) => setDraft({ ...draft, wo: event.target.value })} options={filters.workOrders.filter((item) => !item.startsWith("ALL")).map((item) => ({ value: item, label: item }))} />
          <DashboardToggle label="BLOCKS PAYROLL?" checked={draft.blocksPayroll === "yes"} onCheckedChange={(checked) => setDraft({ ...draft, blocksPayroll: checked ? "yes" : "" })} />
          <DashboardSelectField
            label="EXPIRY / DUE DATE"
            value={draft.expiringWithin}
            onChange={(event) => setDraft({ ...draft, expiringWithin: event.target.value })}
            options={[{ value: "", label: "ANY" }, { value: "expired", label: "EXPIRED" }, { value: "30", label: "DUE WITHIN 30 DAYS" }, { value: "60", label: "DUE WITHIN 60 DAYS" }, { value: "90", label: "DUE WITHIN 90 DAYS" }]}
            hint="Only dates the form gives as a day or a month and year."
          />
        </div>
      </DashboardDrawer>
    </div>
  );
}
