"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  DashboardDataTable,
  DashboardPagination,
  DashboardSearchInput,
  DashboardStatCell,
  DashboardStatGrid,
  DashboardStatRow,
  DashboardMenuPopover,
  DashboardSortMenu,
  DashboardToolbarButton,
  cn,
  type DashboardDataTableColumn,
  type DashboardSortDirection,
} from "@dark-horse-safety/ui";
import {
  operationsApi,
  type NetsuiteHandoffItem,
  type NetsuiteKpi,
} from "@/lib/operations-api";
import { toastApiError } from "@/lib/toast";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import {
  OpsLoadFailedState,
  OpsNothingReadyForNetsuiteState,
} from "@/features/operations/operations-states";
import { useDebouncedValue, useRememberListUrl, useUrlParams, useUrlReady, useUrlSearch } from "@/lib/use-url-search";
import { formatYardDate } from "@/lib/yard-time";
import { CrmListSkeleton } from "@/features/crm/crm-list-skeleton";
import { ticketHref } from "./billing-list";

function exportTone(v?: string | null) {
  const s = (v ?? "").toUpperCase();
  if (s.includes("UNDER")) return "bg-[#3A3218] text-[#E8C547]";
  if (s.includes("NOT RECONCILED")) return "bg-[#18181B] text-[#71717B]";
  if (s.includes("MISSING")) return "bg-[#3A2818] text-[#E8A05C]";
  if (s.includes("NOT") || s.includes("OVER") || s.includes("FAIL")) return "bg-[#3A1C1C] text-[#E86A6A]";
  return "bg-[#1C3A2A] text-[#5ECF8E]";
}

function actionTone(v?: string | null) {
  const s = (v ?? "").toUpperCase();
  if (s.includes("CORRECT") || s === "SENT") return "bg-[#1C3A2A] text-[#5ECF8E]";
  if (s === "READY") return "bg-[#2A1C3A] text-[#B794F4]";
  if (s.includes("PRE")) return "bg-[#27272A] text-[#A1A1AA]";
  return "bg-[#3A3218] text-[#E8C547]";
}

const SORT_OPTIONS = [
  { id: "date", label: "Service Date" },
  { id: "customer", label: "Customer" },
  { id: "amount", label: "Amount" },
  { id: "export", label: "Export Status" },
];

const STATUSES = ["BILLED", "UNDER BILLED", "OVER BILLED", "MISSING TIME", "NOT BILL", "NOT RECONCILED"];

/** Filter, sort and page in the URL, so refresh and Back keep them. */
const URL_DEFAULTS = { status: "", sort: "date", dir: "desc", page: "1", pageSize: "50" };

/** Where a row's review goes: a recorded send failure to its error page, an hours gap to the billing detail. */
const reviewHref = (r: NetsuiteHandoffItem) =>
  r.failed ? `/operations/netsuite/${r.id}/error` : ticketHref(r.id);

export function NetsuiteHandoffPage() {
  const router = useRouter();
  const urlReady = useUrlReady();
  useRememberListUrl();
  const [initialLoading, setInitialLoading] = React.useState(true);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [items, setItems] = React.useState<NetsuiteHandoffItem[]>([]);
  const [total, setTotal] = React.useState(0);
  const [statusCounts, setStatusCounts] = React.useState<Record<string, number>>({});
  const [kpi, setKpi] = React.useState<NetsuiteKpi | null>(null);
  const [notConnected, setNotConnected] = React.useState("NetSuite isn't connected yet.");
  const [q, setQ] = useUrlSearch();
  const debouncedQ = useDebouncedValue(q.trim());
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  const page = Math.max(1, Number(url.page) || 1);
  const pageSize = Number(url.pageSize) || 50;
  const sortDir: DashboardSortDirection = url.dir === "asc" ? "asc" : "desc";
  const [filterOpen, setFilterOpen] = React.useState(false);
  const filterRef = React.useRef<HTMLButtonElement>(null);

  const requestId = React.useRef(0);
  const load = React.useCallback(async () => {
    const id = ++requestId.current;
    setLoading(true);
    setError(null);
    try {
      const res = await operationsApi.netsuiteOverview({
        q: debouncedQ || undefined,
        status: url.status || undefined,
        sort: url.sort,
        direction: sortDir,
        page,
        pageSize,
      });
      // A slower, older request must not overwrite a newer one.
      if (id !== requestId.current) return;
      setItems(res.data.items);
      setTotal(res.data.total);
      setStatusCounts(res.data.statusCounts);
      setKpi(res.data.kpis);
      setNotConnected(res.data.notConnected);
    } catch (err) {
      if (id !== requestId.current) return;
      setError("Couldn't load NetSuite queue.");
      toastApiError(err);
    } finally {
      if (id === requestId.current) {
        setLoading(false);
        setInitialLoading(false);
      }
    }
  }, [debouncedQ, url.status, url.sort, sortDir, page, pageSize]);

  React.useEffect(() => {
    if (urlReady) void load();
  }, [load, urlReady]);

  // There is no NetSuite connection: the export is shown disabled with the reason (the API refuses it too).
  useSetHeaderActions(
    <DashboardToolbarButton variant="primary" disabled title={notConnected}>
      Export To NetSuite
    </DashboardToolbarButton>,
    [notConnected],
  );

  const columns = React.useMemo<DashboardDataTableColumn<NetsuiteHandoffItem>[]>(
    () => [
      {
        id: "st",
        header: "Sales Ticket",
        className: "min-w-[110px]",
        cell: (row) => (
          <div className="space-y-0.5">
            <Link
              href={`/operations/sales-tickets/${row.id}`}
              onClick={(e) => e.stopPropagation()}
              className="font-sans text-[13px] uppercase text-[#A1A1AA] underline"
            >
              {row.code}
            </Link>
            {row.stNumbers ? (
              <p className="font-sans text-[12px] uppercase text-[#71717B]">ST {row.stNumbers}</p>
            ) : null}
          </div>
        ),
      },
      {
        id: "wo",
        header: "WO Number",
        className: "min-w-[100px]",
        cell: (row) => (
          <div className="space-y-0.5">
            <p className="font-sans text-[12px] uppercase text-[#71717B]">{row.workOrderYear ?? "—"}</p>
            {row.workOrderId ? (
              <Link
                href={`/operations/work-orders/${row.workOrderId}`}
                onClick={(e) => e.stopPropagation()}
                className="font-sans text-[13px] uppercase text-[#A1A1AA] underline"
              >
                {row.workOrderCode}
              </Link>
            ) : (
              <span className="font-sans text-[13px] uppercase text-[#71717B]">—</span>
            )}
          </div>
        ),
      },
      {
        id: "cust",
        header: "Customer",
        className: "min-w-[110px] max-w-[180px]",
        cell: (row) => (
          <p className="truncate font-sans text-[13px] uppercase text-[#E4E4E7]" title={row.customerName}>
            {row.customerName}
          </p>
        ),
      },
      {
        id: "loc",
        header: "Location / Well",
        className: "min-w-[100px] max-w-[180px]",
        cell: (row) => (
          <p className="truncate font-sans text-[13px] uppercase text-[#E4E4E7]" title={row.location ?? undefined}>
            {row.location ?? "—"}
          </p>
        ),
      },
      {
        id: "date",
        header: "Service Date",
        cell: (row) => (
          <span className="whitespace-nowrap font-sans text-[13px] uppercase text-[#C8C8C8]">
            {row.serviceDate && row.serviceDate !== "—" ? formatYardDate(`${row.serviceDate}T00:00:00.000Z`) : "—"}
          </span>
        ),
      },
      {
        id: "amt",
        header: "Amount",
        cell: (row) => <span className="font-sans text-[13px] uppercase text-[#C8C8C8]">{row.amountLabel}</span>,
      },
      {
        id: "nsid",
        header: "NetSuite",
        cell: (row) => (
          <div className="space-y-0.5">
            <p className="whitespace-nowrap font-sans text-[12px] uppercase text-[#A1A1AA]">{row.netsuiteLabel}</p>
            <p className="font-sans text-[12px] uppercase text-[#71717B]">{row.netsuiteIdLabel ?? "—"}</p>
          </div>
        ),
      },
      {
        id: "export",
        header: "Export Status",
        cell: (row) =>
          row.needsReview ? (
            <Link
              href={reviewHref(row)}
              onClick={(e) => e.stopPropagation()}
              className={cn(
                "inline-flex whitespace-nowrap rounded-md px-2 py-1 font-sans text-[12px] uppercase underline",
                exportTone(row.exportStatus),
              )}
            >
              {row.exportStatus}
            </Link>
          ) : (
            <span
              className={cn(
                "inline-flex whitespace-nowrap rounded-md px-2 py-1 font-sans text-[12px] uppercase",
                exportTone(row.exportStatus),
              )}
            >
              {row.exportStatus ?? row.netsuiteLabel}
            </span>
          ),
      },
      {
        id: "act",
        header: "Action",
        cell: (row) =>
          row.needsReview ? (
            <Link
              href={reviewHref(row)}
              onClick={(e) => e.stopPropagation()}
              className={cn("inline-flex rounded-md px-2 py-1 font-sans text-[12px] uppercase", actionTone("PENDING"))}
            >
              Review
            </Link>
          ) : (
            // Nothing is sent from here: no NetSuite connection (or the ticket is pre-platform / not ready).
            <span
              title={row.notReady ?? notConnected}
              className={cn(
                "inline-flex whitespace-nowrap rounded-md px-2 py-1 font-sans text-[12px] uppercase",
                actionTone(row.actionStatus),
              )}
            >
              {row.actionStatus ?? "PENDING"}
            </span>
          ),
      },
    ],
    [notConnected],
  );

  // No KPI numbers until a load succeeds, so a failed load never shows made-up zeros.
  if (initialLoading || !kpi)
    return error ? <OpsLoadFailedState className="m-5" description={error} onRetry={load} /> : <CrmListSkeleton kpiCount={4} />;
  if (error && items.length === 0) return <OpsLoadFailedState className="m-5" description={error} onRetry={load} />;

  const filtered = Boolean(debouncedQ || url.status);

  return (
    <div className="space-y-5 bg-[#09090B] p-5">
      <DashboardStatGrid>
        <DashboardStatRow>
          <DashboardStatCell
            title="Ready To Export"
            value={String(kpi.ready)}
            meta={kpi.readyMeta ?? kpi.readyValueLabel}
            icon="document"
          />
          <DashboardStatCell
            title="Sent This Cycle"
            value={String(kpi.sent)}
            meta={kpi.sentMeta ?? kpi.sentValueLabel}
            icon="time"
          />
          <DashboardStatCell title="Corrected" value={String(kpi.corrected)} meta={kpi.correctedMeta} icon="alert" />
          <DashboardStatCell title="Needs Review" value={String(kpi.failed)} meta={kpi.failedMeta} icon="alert" />
        </DashboardStatRow>
      </DashboardStatGrid>

      <p className="font-sans text-[12px] uppercase text-[#71717B]">{notConnected}</p>

      <div className="flex flex-wrap items-center gap-2">
        <DashboardSearchInput
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setUrl({ page: "1" });
          }}
          placeholder="Search ticket, ST #, WO, customer or location"
          containerClassName="min-w-[220px] flex-1"
        />
        <DashboardToolbarButton ref={filterRef} aria-expanded={filterOpen} onClick={() => setFilterOpen((o) => !o)}>
          {url.status ? `Filter: ${url.status}` : "Filter"}
        </DashboardToolbarButton>
        <DashboardMenuPopover
          open={filterOpen}
          onClose={() => setFilterOpen(false)}
          anchorRef={filterRef}
          items={["", ...STATUSES].map((s) => ({
            id: s || "all",
            label: s ? `${s} (${statusCounts[s] ?? 0})` : "All statuses",
            onSelect: () => setUrl({ status: s, page: "1" }),
          }))}
        />
        <DashboardSortMenu
          options={SORT_OPTIONS}
          field={url.sort}
          direction={sortDir}
          onFieldChange={(sort) => setUrl({ sort, page: "1" })}
          onDirectionChange={(dir) => setUrl({ dir, page: "1" })}
          showDirectionInTrigger={false}
        />
        <DashboardToolbarButton onClick={() => router.push("/operations/billing")}>Billing Reconciliation</DashboardToolbarButton>
      </div>

      {total === 0 && !loading && !filtered ? (
        <OpsNothingReadyForNetsuiteState />
      ) : (
        <>
          <div className={cn(loading && "opacity-60 transition-opacity")}>
            <DashboardDataTable
              columns={columns}
              rows={items}
              getRowId={(r) => r.id}
              emptyMessage="No tickets match this search or filter."
              onRowClick={(r) => router.push(`/operations/sales-tickets/${r.id}`)}
              rowHref={(r) => `/operations/sales-tickets/${r.id}`}
            />
          </div>
          <DashboardPagination
            page={page}
            pageSize={pageSize}
            total={total}
            onPageChange={(p) => setUrl({ page: String(p) })}
            onPageSizeChange={(size) => setUrl({ pageSize: String(size), page: "1" })}
          />
        </>
      )}
    </div>
  );
}
