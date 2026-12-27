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
import { safetyRecordsApi, type ComplianceDoc } from "@/lib/safety-records-api";
import { toastApiError } from "@/lib/toast";
import { useUrlSearch } from "@/lib/use-url-search";

const SORTS = [
  { id: "expiry", label: "Expiry (soonest)" },
  { id: "submitted", label: "Submitted (newest)" },
  { id: "status", label: "Status" },
  { id: "customer", label: "Customer" },
];

function tone(status: string): DashboardBadgeVariant {
  const value = status.toUpperCase();
  if (value.includes("COMPLETE")) return "success";
  if (value.includes("MISMATCH") || value.includes("EXPIRED") || value.includes("MISSING")) return "error";
  if (value.includes("EXPIR")) return "warning";
  return "operations";
}

function sourceTone(source: string): DashboardBadgeVariant {
  return source === "INTERNAL" ? "operations" : "success";
}

export function ComplianceDocumentsPage() {
  const router = useRouter();
  const [query, setQuery] = useUrlSearch();
  const [sort, setSort] = React.useState("expiry");
  const [direction, setDirection] = React.useState<DashboardSortDirection>("asc");
  const [chip, setChip] = React.useState("");
  const [rows, setRows] = React.useState<ComplianceDoc[]>([]);
  const [total, setTotal] = React.useState(0);
  const [summary, setSummary] = React.useState({ required: 0, blocksPayroll: 0, missing: 0, expired: 0, mismatch: 0, submittedPct: 0, requiredMeta: "", blocksMeta: "", missingMeta: "", expiredMeta: "", mismatchMeta: "" });
  const [filters, setFilters] = React.useState({ types: [] as string[], statuses: [] as string[], customers: [] as string[], workOrders: [] as string[] });
  const [open, setOpen] = React.useState(false);
  const [draft, setDraft] = React.useState({ type: "", status: "", customer: "", wo: "", blocksPayroll: false, expiringWithin: "" });
  const [applied, setApplied] = React.useState(draft);
  const [loading, setLoading] = React.useState(true);

  useSetHeaderActions(
    <DashboardToolbarButton variant="primary" onClick={() => window.print()}>
      Generate Payroll Report
    </DashboardToolbarButton>,
  );

  React.useEffect(() => {
    let live = true;
    setLoading(true);
    safetyRecordsApi
      .documents({
        q: query || undefined,
        sort,
        chip: chip || undefined,
        type: applied.type || undefined,
        status: applied.status || undefined,
        customer: applied.customer || undefined,
        wo: applied.wo || undefined,
        blocksPayroll: applied.blocksPayroll ? "yes" : undefined,
        expiringWithin: applied.expiringWithin || undefined,
      })
      .then((res) => {
        if (!live) return;
        setRows(res.data.items);
        setTotal(res.data.total);
        setSummary(res.data.summary);
        setFilters(res.data.filters);
      })
      .catch((error) => toastApiError(error))
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [query, sort, chip, applied]);

  const columns: DashboardDataTableColumn<ComplianceDoc>[] = [
    { id: "wo", header: "WO NUMBER", cell: (row) => <button className="text-left underline" onClick={() => router.push(`/safety/compliance-documents/${row.id}`)}>{row.woNumber}</button> },
    { id: "type", className: "min-w-[110px] max-w-[150px]", header: "DOCUMENT TYPE", cell: (row) => row.documentType.replace(/_/g, " ") },
    { id: "customer", className: "min-w-[120px] max-w-[200px]", header: "CUSTOMER", cell: (row) => row.customer },
    { id: "form", header: "FORM #", cell: (row) => row.formNumber ?? "—" },
    { id: "gps", header: "GPS / TIMESTAMP", cell: (row) => row.gps ?? "—" },
    { id: "source", header: "SOURCE", cell: (row) => row.source ? <span className={"inline-flex rounded-full px-2 py-0.5 text-[12px] uppercase " + (/MOBILE/i.test(row.source) ? "bg-[#032E15] text-[#05DF72]" : /INTERNAL/i.test(row.source) ? "bg-[#2E1065] text-[#A684FF]" : "bg-[#27272A] text-[#A1A1AA]")}>{row.source}</span> : "—" },
    { id: "status", header: "STATUS", cell: (row) => <DashboardBadge pill variant={tone(row.status)}>{row.status}</DashboardBadge> },
  ];

  const chips = [
    { id: "missing", label: `MISSING · ${summary.missing}` },
    { id: "expiring", label: `EXPIRING · ${summary.expired}` },
    { id: "payroll", label: `BLOCKS PAYROLL · ${summary.blocksPayroll}` },
    { id: "mismatch", label: `WO MISMATCH · ${summary.mismatch}` },
  ];

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <div>
        <p className="font-sans text-[13px] uppercase text-[#71717B]">
          Compliance documents · {summary.required} on file · all time · missing {summary.missing} · blocks payroll {summary.blocksPayroll} · wo mismatch {summary.mismatch}
        </p>
      </div>
      <DashboardStatGrid>
        <DashboardStatRow columns={5}>
          <DashboardStatCell icon="document" title="ON FILE · ALL TIME" value={String(summary.required)} meta={summary.requiredMeta} />
          <DashboardStatCell icon="time" title="BLOCKS PAYROLL" value={String(summary.blocksPayroll)} meta={summary.blocksMeta} />
          <DashboardStatCell icon="alert" title="MISSING" value={String(summary.missing)} meta={summary.missingMeta} />
          <DashboardStatCell icon="folder" title="EXPIRED / EXPIRING" value={String(summary.expired)} meta={summary.expiredMeta} />
          <DashboardStatCell icon="lightning" title="WO MISMATCH" value={String(summary.mismatch)} meta={summary.mismatchMeta} />
        </DashboardStatRow>
      </DashboardStatGrid>
      <div className="flex flex-wrap items-center gap-2">
        <DashboardSearchInput value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search document, WO, customer, type..." className="min-w-[240px] flex-1" />
        <DashboardToolbarButton onClick={() => { setDraft(applied); setOpen(true); }}>Filter</DashboardToolbarButton>
        <DashboardSortMenu options={SORTS} field={sort} direction={direction} onFieldChange={setSort} onDirectionChange={setDirection} showDirectionInTrigger={false} />
        <DashboardToolbarButton onClick={() => setChip("mismatch")}>Resolve WO mismatches · {summary.mismatch}</DashboardToolbarButton>
        <DashboardExportMenu items={[{ id: "csv", label: "Export current view • CSV", onSelect: () => exportCsv(rows) }]} />
      </div>
      <div className="flex flex-wrap gap-2">
        {chips.map((item) => (
          <button key={item.id} type="button" onClick={() => setChip(chip === item.id ? "" : item.id)} className={`rounded-md border-[0.5px] px-3 py-1 text-[12px] uppercase tracking-wide ${chip === item.id ? "border-white bg-white text-black" : "border-[#27272A] text-[#E4E4E7]"}`}>
            {item.label}
          </button>
        ))}
      </div>
      <DashboardDataTable columns={columns} rows={rows} getRowId={(row) => row.id} onRowClick={(row) => router.push(`/safety/compliance-documents/${row.id}`)} rowHref={(row) => `/safety/compliance-documents/${row.id}`} emptyMessage={loading ? "Loading documents..." : "No documents match these filters."} />
      {total > rows.length ? (
        <p className="text-[12px] uppercase text-[#71717B]">Showing the first {rows.length} of {total} · search or filter to narrow the list</p>
      ) : null}
      <DashboardDrawer
        open={open}
        onClose={() => setOpen(false)}
        title="FILTERS"
        footer={
          <div className="flex justify-end gap-2">
            <DashboardToolbarButton onClick={() => setOpen(false)}>Close</DashboardToolbarButton>
            <DashboardToolbarButton onClick={() => setDraft({ type: "", status: "", customer: "", wo: "", blocksPayroll: false, expiringWithin: "" })}>Clear all</DashboardToolbarButton>
            <DashboardToolbarButton variant="primary" onClick={() => { setApplied(draft); setOpen(false); }}>Apply</DashboardToolbarButton>
          </div>
        }
      >
        <div className="space-y-3">
          <DashboardSelectField label="TYPE" placeholder="ALL DOCUMENT TYPES" value={draft.type} onChange={(event) => setDraft({ ...draft, type: event.target.value })} options={filters.types.filter((item) => !item.startsWith("ALL")).map((item) => ({ value: item, label: item.replace(/_/g, " ") }))} />
          <DashboardSelectField label="STATUS" placeholder="ANY STATUS" value={draft.status} onChange={(event) => setDraft({ ...draft, status: event.target.value })} options={filters.statuses.filter((item) => !item.startsWith("ANY")).map((item) => ({ value: item, label: item }))} hint="Complete · missing · expired · mismatched." />
          <DashboardSelectField label="CUSTOMER" placeholder="ALL CUSTOMERS" value={draft.customer} onChange={(event) => setDraft({ ...draft, customer: event.target.value })} options={filters.customers.filter((item) => !item.startsWith("ALL")).map((item) => ({ value: item, label: item }))} />
          <DashboardSelectField label="WO" placeholder="ALL WORK ORDERS" value={draft.wo} onChange={(event) => setDraft({ ...draft, wo: event.target.value })} options={filters.workOrders.filter((item) => !item.startsWith("ALL")).map((item) => ({ value: item, label: item }))} />
          <DashboardToggle label="BLOCKS PAYROLL?" checked={draft.blocksPayroll} onCheckedChange={(checked) => setDraft({ ...draft, blocksPayroll: checked })} />
          <DashboardSelectField label="EXPIRING WITHIN" value={draft.expiringWithin} onChange={(event) => setDraft({ ...draft, expiringWithin: event.target.value })} options={[{ value: "", label: "ANY" }, { value: "today", label: "TODAY" }]} />
        </div>
      </DashboardDrawer>
    </div>
  );
}

function exportCsv(rows: ComplianceDoc[]) {
  const header = ["WO", "Type", "Customer", "Form", "Status"];
  const body = rows.map((row) => [row.woNumber, row.documentType, row.customer, row.formNumber ?? "", row.status].join(","));
  const blob = new Blob([[header.join(","), ...body].join("\n")], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "compliance-documents.csv";
  link.click();
  URL.revokeObjectURL(url);
}
