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
  type BillingKpi,
  type BillingVarianceItem,
  type OpsCycleOption,
} from "@/lib/operations-api";
import { toastApiError } from "@/lib/toast";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import {
  OpsLoadFailedState,
  OpsLoadingListState,
  OpsNoVariancesState,
} from "@/features/operations/operations-states";
import { downloadCsv } from "@/features/fleet/fleet-ui";
import { useDebouncedValue, useRememberListUrl, useUrlParams, useUrlReady, useUrlSearch } from "@/lib/use-url-search";
import { formatYardDate } from "@/lib/yard-time";

function statusTone(v?: string | null) {
  const s = (v ?? "").toUpperCase();
  if (s.includes("MATCHED") || s === "BILLED") return "border-[#3D8B6E] text-[#5ECF8E]";
  if (s.includes("UNDER") || s.includes("OVER")) return "border-[#B84A4A] text-[#E86A6A]";
  if (s.includes("MISSING") || s.includes("NOT BILL")) return "border-[#C47A3A] text-[#E8A05C]";
  return "border-[#27272A] text-[#71717B]";
}

function nsTone(v?: string | null) {
  const s = (v ?? "").toUpperCase();
  if (s.includes("SENT") || s.includes("CORRECTED")) return "border-[#3D8B6E] text-[#5ECF8E]";
  if (s.includes("READY")) return "bg-[#3A3218] text-[#E8C547]";
  return "border-[#27272A] text-[#71717B]";
}

const EMPTY_KPI: BillingKpi = {
  ticketsThisCycle: 0,
  cycleLabel: "",
  matched: 0,
  matchedPct: 0,
  needsCorrection: 0,
  needsCorrectionMeta: "",
  unbilledValue: 0,
  unbilledValueLabel: "$0.00",
  unbilledMeta: "",
  readyForNetsuite: 0,
  readyForNetsuiteValueLabel: "$0.00",
  variances: 0,
  underbilled: 0,
  overbilled: 0,
  missing: 0,
  underValue: 0,
  underValueLabel: "$0",
  periodLabel: "",
};

const SORT_OPTIONS = [
  { id: "date", label: "Job Date" },
  { id: "customer", label: "Customer" },
  { id: "difference", label: "Difference" },
  { id: "amount", label: "Amount" },
];

/** Status filter: "" = every exception, "ALL" = every ticket. */
const STATUS_OPTIONS = [
  { id: "", label: "All exceptions" },
  { id: "UNDER_BILLED", label: "Under billed" },
  { id: "OVER_BILLED", label: "Over billed" },
  { id: "MISSING_TIME", label: "Missing time" },
  { id: "NOT_BILL", label: "Not bill" },
  { id: "MATCHED", label: "Matched" },
  { id: "NOT_RECONCILED", label: "Not reconciled" },
  { id: "ALL", label: "All tickets" },
];

/** List state in the URL; cycle "" = the current pay cycle, "all" = every ticket. */
const URL_DEFAULTS = { status: "", sort: "date", dir: "desc", page: "1", pageSize: "25", cycle: "" };

export function BillingReconciliationPage() {
  const router = useRouter();
  const urlReady = useUrlReady();
  useRememberListUrl();
  const [initialLoading, setInitialLoading] = React.useState(true);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [items, setItems] = React.useState<BillingVarianceItem[]>([]);
  const [total, setTotal] = React.useState(0);
  const [statusCounts, setStatusCounts] = React.useState<Record<string, number>>({});
  const [kpi, setKpi] = React.useState<BillingKpi>(EMPTY_KPI);
  const [cycles, setCycles] = React.useState<OpsCycleOption[]>([]);
  const [cycleId, setCycleId] = React.useState<string | null>(null);
  const [exporting, setExporting] = React.useState(false);
  const [q, setQ] = useUrlSearch();
  const debouncedQ = useDebouncedValue(q.trim());
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  const page = Math.max(1, Number(url.page) || 1);
  const pageSize = Number(url.pageSize) || 25;
  const sortDir: DashboardSortDirection = url.dir === "asc" ? "asc" : "desc";
  const [filterOpen, setFilterOpen] = React.useState(false);
  const filterRef = React.useRef<HTMLButtonElement>(null);

  const params = React.useMemo(
    () => ({
      q: debouncedQ || undefined,
      status: url.status || undefined,
      sort: url.sort,
      direction: sortDir,
      cycleId: url.cycle || undefined,
    }),
    [debouncedQ, url.status, url.sort, sortDir, url.cycle],
  );

  const requestId = React.useRef(0);
  const load = React.useCallback(async () => {
    const id = ++requestId.current;
    setLoading(true);
    setError(null);
    try {
      const res = await operationsApi.billingOverview({ ...params, page, pageSize });
      // A slower, older request must not overwrite a newer one.
      if (id !== requestId.current) return;
      setItems(res.data.items);
      setTotal(res.data.total);
      setStatusCounts(res.data.statusCounts);
      setKpi(res.data.kpis);
      setCycleId(res.data.cycle?.id ?? null);
    } catch (err) {
      if (id !== requestId.current) return;
      setError("Couldn't load billing reconciliation.");
      toastApiError(err);
    } finally {
      if (id === requestId.current) {
        setLoading(false);
        setInitialLoading(false);
      }
    }
  }, [params, page, pageSize]);

  React.useEffect(() => {
    if (urlReady) void load();
  }, [load, urlReady]);

  React.useEffect(() => {
    operationsApi
      .dashboardCycles()
      .then((res) => setCycles(res.data))
      .catch(() => setCycles([]));
  }, []);

  // One export: every row of the current filters, not only this page.
  const exportCsv = React.useCallback(async () => {
    setExporting(true);
    try {
      const rows: BillingVarianceItem[] = [];
      for (let p = 1; ; p += 1) {
        const res = await operationsApi.billingOverview({ ...params, page: p, pageSize: 200 });
        rows.push(...res.data.items);
        if (rows.length >= res.data.total || res.data.items.length === 0) break;
      }
      downloadCsv(
        "billing-reconciliation.csv",
        ["Sales Ticket", "Client ST #", "WO Number", "Job Date", "Customer", "Worked Hrs", "Billed Hrs", "Difference Hrs", "Amount", "NetSuite", "Status"],
        rows.map((r) => [r.code, r.stNumbers, r.workOrderCode, r.jobDateLabel, r.customerName, r.workedHours, r.billedHours, r.deltaHours, r.amount, r.netsuiteStatus, r.reconciliationLabel]),
      );
    } catch (err) {
      toastApiError(err);
    } finally {
      setExporting(false);
    }
  }, [params]);

  useSetHeaderActions(
    <DashboardToolbarButton disabled={exporting || total === 0} onClick={() => void exportCsv()}>
      {exporting ? "Exporting…" : "Export"}
    </DashboardToolbarButton>,
    [exporting, total, exportCsv],
  );

  const columns = React.useMemo<DashboardDataTableColumn<BillingVarianceItem>[]>(
    () => [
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
        id: "date",
        header: "Job Date",
        cell: (row) => (
          <span className="whitespace-nowrap font-sans text-[13px] uppercase text-[#C8C8C8]">
            {row.jobDateLabel ? formatYardDate(`${row.jobDateLabel}T00:00:00.000Z`) : "—"}
          </span>
        ),
      },
      {
        id: "emp",
        header: "Submitted By / Customer",
        className: "min-w-[130px] max-w-[200px]",
        cell: (row) => (
          <div className="min-w-0 space-y-0.5">
            <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">{row.submittedBy ?? "—"}</p>
            <p className="truncate font-sans text-[12px] uppercase text-[#71717B]" title={row.employsCompany}>
              {row.employsCompany}
            </p>
          </div>
        ),
      },
      {
        id: "worked",
        header: "Worked",
        cell: (row) => <span className="font-sans text-[13px] uppercase text-[#C8C8C8]">{row.workedLabel ?? "—"}</span>,
      },
      {
        id: "billed",
        header: "Billed",
        cell: (row) => <span className="font-sans text-[13px] uppercase text-[#C8C8C8]">{row.billedLabel ?? "—"}</span>,
      },
      {
        id: "diff",
        header: "Difference",
        cell: (row) => (
          <span
            className={cn(
              "font-sans text-[13px] uppercase",
              (row.deltaHours ?? 0) < 0 ? "text-[#E86A6A]" : "text-[#C8C8C8]",
            )}
          >
            {row.differenceLabel ?? "—"}
          </span>
        ),
      },
      {
        id: "amount",
        header: "Amount",
        cell: (row) => <span className="font-sans text-[13px] uppercase text-[#C8C8C8]">{row.amountLabel}</span>,
      },
      {
        id: "ns",
        header: "NetSuite",
        cell: (row) => (
          <span
            className={cn(
              "inline-flex whitespace-nowrap rounded-md border-[0.5px] px-2 py-1 font-sans text-[12px] uppercase",
              nsTone(row.netsuiteStatus),
            )}
          >
            {row.netsuiteStatus ?? "—"}
          </span>
        ),
      },
      {
        id: "status",
        header: "Status",
        cell: (row) => (
          <span
            className={cn(
              "inline-flex whitespace-nowrap rounded-md border-[0.5px] px-2 py-1 font-sans text-[12px] uppercase",
              statusTone(row.reconciliationLabel),
            )}
          >
            {row.reconciliationLabel}
          </span>
        ),
      },
    ],
    [],
  );

  if (initialLoading) return <OpsLoadingListState />;
  if (error && items.length === 0) return <OpsLoadFailedState description={error} onRetry={load} />;

  const statusLabel = STATUS_OPTIONS.find((o) => o.id === url.status)?.label ?? url.status;
  const filtered = Boolean(debouncedQ || url.status);

  return (
    <div className="space-y-5 bg-[#09090B] p-5">
      <DashboardStatGrid>
        <DashboardStatRow>
          <DashboardStatCell title="Tickets" value={String(kpi.ticketsThisCycle)} meta={kpi.cycleLabel} icon="document" />
          <DashboardStatCell
            title="Matched"
            value={String(kpi.matched)}
            meta={`${kpi.matchedPct}% of ${kpi.reconcilable ?? 0}`}
            icon="time"
          />
          <DashboardStatCell
            title="Exceptions"
            value={String(kpi.needsCorrection)}
            meta={`${kpi.underbilled} under · ${kpi.overbilled} over`}
            icon="alert"
          />
          <DashboardStatCell
            title="Missing Data"
            value={String(kpi.missing)}
            meta={`${statusCounts.MISSING_TIME ?? 0} no time · ${statusCounts.NOT_BILL ?? 0} not bill`}
            icon="alert"
          />
          <DashboardStatCell
            title="Unbilled"
            value={kpi.unbilledValueLabel}
            meta={kpi.unbilledMeta}
            icon="lightning"
            className="bg-[#2A2418]"
          />
        </DashboardStatRow>
      </DashboardStatGrid>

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
        <label className="sr-only" htmlFor="billing-cycle">
          Pay cycle
        </label>
        <select
          id="billing-cycle"
          value={url.cycle || cycleId || ""}
          onChange={(e) => setUrl({ cycle: e.target.value, page: "1" })}
          className="h-8 max-w-[280px] rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-2 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none"
        >
          {!url.cycle && !cycleId ? <option value="">Current cycle</option> : null}
          <option value="all">All time</option>
          {cycles.map((c) => (
            <option key={c.id} value={c.id}>
              {`${c.code} · ${formatYardDate(c.startDate)} – ${formatYardDate(c.endDate)}`}
            </option>
          ))}
        </select>
        <DashboardToolbarButton ref={filterRef} aria-expanded={filterOpen} onClick={() => setFilterOpen((o) => !o)}>
          {url.status ? `Filter: ${statusLabel}` : "Filter"}
        </DashboardToolbarButton>
        <DashboardMenuPopover
          open={filterOpen}
          onClose={() => setFilterOpen(false)}
          anchorRef={filterRef}
          items={STATUS_OPTIONS.map((o) => ({
            id: o.id || "exceptions",
            label:
              o.id === ""
                ? `${o.label} (${kpi.needsCorrection})`
                : o.id === "ALL"
                  ? `${o.label} (${kpi.ticketsThisCycle})`
                  : `${o.label} (${statusCounts[o.id] ?? 0})`,
            onSelect: () => setUrl({ status: o.id, page: "1" }),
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
      </div>

      {total === 0 && !loading && !filtered ? (
        <OpsNoVariancesState noTickets={kpi.ticketsThisCycle === 0} />
      ) : (
        <>
          <div className={cn(loading && "opacity-60 transition-opacity")}>
            <DashboardDataTable
              columns={columns}
              rows={items}
              getRowId={(r) => r.id}
              emptyMessage="No tickets match this search or filter."
              onRowClick={(row) => router.push(`/operations/billing/${row.id}`)}
              rowHref={(row) => `/operations/billing/${row.id}`}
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
