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
  DashboardToolbarButton,
  cn,
  type DashboardDataTableColumn,
} from "@dark-horse-safety/ui";
import {
  operationsApi,
  type SalesTicket,
  type SalesTicketQueueKpi,
} from "@/lib/operations-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import {
  OpsLoadFailedState,
} from "@/features/operations/operations-states";
import { useDebouncedValue, useRememberListUrl, useUrlParams, useUrlSearch } from "@/lib/use-url-search";
import { fetchAllPages } from "@/lib/crm-api";
import { downloadCsv } from "@/features/fleet/fleet-ui";
import { formatYardDate } from "@/lib/yard-time";
import { dayText, rangeText } from "@/features/dashboard/period-picker";
import { FilterChip } from "@/features/records/record-list";
import { CrmListSkeleton } from "@/features/crm/crm-list-skeleton";

const EMPTY_KPI: SalesTicketQueueKpi = {
  waitingReview: 0,
  returned: 0,
  adjusted: 0,
  total: 0,
  approvedValue: 0,
  approvedValueLabel: "$0",
  periodLabel: "CURRENT BILLING PERIOD",
  billedHours: 0,
  billableHours: 0,
  underbilledHours: 0,
  matched: 0,
  reconcilable: 0,
  matchedPct: 0,
  needsReview: 0,
  needsReviewMeta: "",
};

function reconTone(v?: string | null) {
  const s = (v ?? "").toUpperCase();
  if (s.includes("UNDER")) return "bg-[#3A3218] text-[#E8C547]";
  if (s.includes("OVER") || s.includes("MISSING") || s.includes("NOT BILL"))
    return "bg-[#3A1C1C] text-[#E86A6A]";
  if (s.includes("BILLED") || s.includes("MATCHED"))
    return "bg-[#1C3A2A] text-[#5ECF8E]";
  return "bg-[#18181B] text-[#71717B]";
}

function approvalTone(v?: string | null) {
  const s = (v ?? "").toUpperCase();
  if (s.includes("APPROVED")) return "border-[#3D8B6E] text-[#5ECF8E]";
  if (s.includes("CORRECTION")) return "border-[#C47A3A] text-[#E8A05C]";
  if (s.includes("PENDING")) return "border-[#C4A83A] text-[#E8C547]";
  if (s.includes("REJECTED")) return "border-[#B84A4A] text-[#E86A6A]";
  if (s.includes("DRAFT")) return "border-[#7A5CA8] text-[#B794F4]";
  return "border-[#27272A] text-[#71717B]";
}

function netsuiteTone(v?: string | null) {
  const s = (v ?? "").toUpperCase();
  // Not sent and pre-platform (invoiced outside the platform) are neutral, not "sent".
  if (!s || s.includes("NOT") || s.includes("PRE")) return "bg-[#18181B] text-[#A1A1AA]";
  if (s.includes("SENT")) return "bg-[#1C3A2A] text-[#5ECF8E]";
  if (s.includes("READY")) return "bg-[#2A3218] text-[#A8C45C]";
  if (s.includes("CORRECTED")) return "bg-[#3A1C1C] text-[#E86A6A]";
  return "bg-[#2A2520] text-[#A89070]";
}

const STATUS_LABELS: Record<string, string> = {
  SUBMITTED: "Submitted",
  UNDER_REVIEW: "Under review",
  RETURNED: "Returned",
  ADJUSTED: "Adjusted",
  APPROVED: "Approved",
  CANCELLED: "Cancelled",
};

const SORT_LABELS: Record<string, string> = { date: "Date", amount: "Amount", code: "Code" };

const LIST_DEFAULTS = { status: "", from: "", to: "", billed: "", sort: "date", page: "1", pageSize: "25" };

const BILLED_LABELS: Record<string, string> = { ticket: "billed on a sales ticket", other: "billed on another document" };

/** "2026-09-19" → "Sep 19, 2026"; other stored labels as they are. */
const jobDate = (v?: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? formatYardDate(v) : v || "—");

const hours1 = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export function SalesTicketsPage() {
  const router = useRouter();
  useRememberListUrl();
  const [q, setQ] = useUrlSearch();
  // One request per pause in typing, not per key.
  const search = useDebouncedValue(q.trim());
  const [params, setParams] = useUrlParams(LIST_DEFAULTS);
  const status = STATUS_LABELS[params.status] ? params.status : "";
  const sort = SORT_LABELS[params.sort] ? params.sort : "date";
  const page = Math.max(1, Number(params.page) || 1);
  const pageSize = Number(params.pageSize) || 25;
  const { from, to } = params;
  const billed = BILLED_LABELS[params.billed] ? params.billed : "";
  // From a dashboard link: the days, and which documents.
  const linked = [billed ? BILLED_LABELS[billed] : "", from && to ? rangeText({ from, to }) : from ? `from ${dayText(from)}` : to ? `until ${dayText(to)}` : ""].filter(Boolean).join(", ");
  const filters = { q: search || undefined, status: status || undefined, from: from || undefined, to: to || undefined, billed: billed || undefined };
  const [filterOpen, setFilterOpen] = React.useState(false);
  const filterRef = React.useRef<HTMLButtonElement>(null);
  const [rows, setRows] = React.useState<SalesTicket[]>([]);
  const [total, setTotal] = React.useState(0);
  const [loading, setLoading] = React.useState(true);
  const [loaded, setLoaded] = React.useState(false);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [reloadKey, setReloadKey] = React.useState(0);
  const [kpi, setKpi] = React.useState<SalesTicketQueueKpi | null>(null);
  const [exporting, setExporting] = React.useState(false);
  const hasKpi = kpi != null;

  const refresh = React.useCallback(() => setReloadKey((k) => k + 1), []);

  React.useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    void (async () => {
      try {
        const listRes = await operationsApi.listSalesTickets({
          ...filters,
          page,
          pageSize,
          sort,
          // The KPIs cover every ticket whatever the filters: ask for them once.
          kpi: hasKpi ? "0" : undefined,
        });
        if (cancelled) return;
        setRows(listRes.data.items);
        setTotal(listRes.data.total);
        if (listRes.kpi) setKpi(listRes.kpi);
        setLoaded(true);
      } catch (err) {
        if (!cancelled) {
          setLoadError("Couldn't load sales tickets.");
          toastApiError(err);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // hasKpi only decides whether to ask for the KPIs; it must not refetch by itself. filters: its values are listed
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, page, pageSize, sort, status, from, to, billed, reloadKey]);

  async function exportCsv() {
    setExporting(true);
    try {
      const all = await fetchAllPages((p, size) =>
        operationsApi.listSalesTickets({ ...filters, sort, page: p, pageSize: size, kpi: "0" }),
      );
      downloadCsv(
        "sales-tickets.csv",
        ["Ticket", "Work Order", "Customer", "Location", "Technician", "Job Date", "Worked Hrs", "Billed Hrs", "Reconciliation", "Amount", "Status", "NetSuite"],
        all.map((r) => [
          r.code,
          r.workOrderCode,
          r.customerName,
          r.locationLabel,
          [r.techName, r.techExtraCount ? `+${r.techExtraCount}` : ""].filter(Boolean).join(" "),
          r.jobDateLabel,
          r.hours,
          r.billedHours,
          r.reconciliationLabel,
          r.amount,
          r.approvalLabel,
          r.netsuiteLabel,
        ]),
      );
      toastSuccess(`Exported ${all.length} tickets`);
    } catch (err) {
      toastApiError(err);
    } finally {
      setExporting(false);
    }
  }

  const columns = React.useMemo<DashboardDataTableColumn<SalesTicket>[]>(
    () => [
      {
        id: "wo",
        header: "Ticket / WO",
        className: "min-w-[120px]",
        cell: (row) => (
          <div className="space-y-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <Link
                href={`/operations/sales-tickets/${row.id}`}
                className="font-sans text-[13px] uppercase text-[#A1A1AA] underline underline-offset-2 hover:text-[#E4E4E7]"
                onClick={(e) => e.stopPropagation()}
              >
                {row.code}
              </Link>
              {row.stMissing ? (
                <span className="rounded bg-[#3A1C1C] px-1.5 py-0.5 font-sans text-[12px] uppercase text-[#E86A6A]">
                  Missing
                </span>
              ) : null}
            </div>
            {row.workOrderCode ? (
              <Link
                href={
                  row.workOrderId
                    ? `/operations/work-orders/${row.workOrderId}`
                    : `/operations/sales-tickets/${row.id}`
                }
                className="font-sans text-[12px] uppercase text-[#71717B] underline underline-offset-2 hover:text-[#E4E4E7]"
                onClick={(e) => e.stopPropagation()}
              >
                {row.workOrderCode}
              </Link>
            ) : null}
          </div>
        ),
      },
      {
        id: "cust",
        header: "Customer / Location",
        className: "min-w-[180px]",
        wrap: true,
        cell: (row) => (
          <div className="flex flex-col">
            <span className="font-sans text-[13px] uppercase text-[#E4E4E7]">{row.customerName ?? "—"}</span>
            {row.locationLabel ? <span className="font-sans text-[12px] uppercase text-[#71717B]">{row.locationLabel}</span> : null}
          </div>
        ),
      },
      {
        id: "tech",
        header: "Assigned Tech",
        className: "min-w-[130px]",
        cell: (row) => (
          <div>
            <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">
              {row.techName ?? row.employeeName ?? "—"}
              {(row.techExtraCount ?? 0) > 0 ? (
                <span className="text-[#71717B]"> +{row.techExtraCount}</span>
              ) : null}
            </p>
            {row.techStatus ? (
              <p className="font-sans text-[12px] uppercase text-[#71717B]">{row.techStatus}</p>
            ) : null}
          </div>
        ),
      },
      {
        id: "date",
        header: "Job Date",
        className: "min-w-[110px]",
        cell: (row) => (
          <span className="font-sans text-[13px] uppercase text-[#C8C8C8]">
            {jobDate(row.jobDateLabel)}
          </span>
        ),
      },
      {
        id: "hours",
        header: "Hours",
        className: "min-w-[70px]",
        cell: (row) => (
          <span className="font-sans text-[13px] uppercase text-[#E4E4E7]">
            {row.hours == null ? "—" : row.hours.toFixed(1)}
          </span>
        ),
      },
      {
        id: "billed",
        header: "Billed / Δ Hrs",
        className: "min-w-[100px]",
        cell: (row) => (
          <span className="font-sans text-[13px] uppercase text-[#C8C8C8]">
            {row.billedDeltaLabel ?? "—"}
          </span>
        ),
      },
      {
        id: "recon",
        header: "Reconciliation",
        className: "min-w-[140px]",
        cell: (row) => (
          <span
            className={cn(
              "inline-flex rounded-md px-2 py-1 font-sans text-[12px] uppercase",
              reconTone(row.reconciliation),
            )}
          >
            {row.reconciliationLabel ?? "—"}
          </span>
        ),
      },
      {
        id: "amt",
        header: "Amount",
        className: "min-w-[90px]",
        cell: (row) => (
          <span className="font-sans text-[13px] uppercase text-[#E4E4E7]">
            {row.amountLabel ?? row.submittedValueLabel}
          </span>
        ),
      },
      {
        id: "issue",
        header: "Issue",
        className: "min-w-[70px]",
        cell: (row) => (
          <span className="font-sans text-[12px] uppercase text-[#71717B]">
            {row.issueLabel ?? "—"}
          </span>
        ),
      },
      {
        id: "approval",
        header: "Approval",
        className: "min-w-[110px]",
        cell: (row) => (
          <span
            className={cn(
              "inline-flex rounded-full border-[0.5px] px-2.5 py-1 font-sans text-[12px] uppercase",
              approvalTone(row.approvalStatus ?? row.status),
            )}
          >
            {row.approvalLabel ?? row.status}
          </span>
        ),
      },
      {
        id: "ns",
        header: "NetSuite",
        className: "min-w-[120px]",
        cell: (row) => (
          <span
            className={cn(
              "inline-flex rounded-md px-2 py-1 font-sans text-[12px] uppercase",
              netsuiteTone(row.netsuiteStatus),
            )}
          >
            {row.netsuiteLabel ?? "NOT SENT"}
          </span>
        ),
      },
    ],
    [],
  );

  // The full-page states are for the first load only: a refetch keeps the search box mounted and focused.
  if (!loaded && loading) {
    return <CrmListSkeleton kpiCount={4} />;
  }
  if (!loaded && loadError) {
    return (
      <OpsLoadFailedState description={loadError} onRetry={refresh} />
    );
  }
  const k = kpi ?? EMPTY_KPI;
  const filtered = Boolean(search || status || linked);
  const emptyMessage = filtered
    ? `No sales tickets match ${search ? `“${search}”` : ""}${search && status ? " with " : ""}${status ? `status ${STATUS_LABELS[status]}` : ""}${linked ? `${search || status ? ", " : ""}${linked}` : ""}.`
    : "No sales tickets yet.";

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <DashboardStatGrid>
        <DashboardStatRow columns={4}>
          <DashboardStatCell
            title="Approved Value"
            value={k.approvedValueLabel}
            meta={k.periodLabel}
            icon="document"
          />
          <DashboardStatCell
            title="Hours Billed"
            value={hours1(k.billedHours)}
            meta={`${hours1(k.billableHours)} worked · ${hours1(k.underbilledHours)} under`}
            icon="time"
          />
          <DashboardStatCell
            title="Matched"
            value={k.matched.toLocaleString("en-US")}
            meta={`${k.matchedPct}% of ${(k.reconcilable ?? 0).toLocaleString("en-US")} with time`}
            icon="folder"
          />
          <DashboardStatCell
            title="Needs Review"
            value={k.needsReview.toLocaleString("en-US")}
            meta={k.needsReviewMeta}
            icon="alert"
          />
        </DashboardStatRow>
      </DashboardStatGrid>

      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-[220px] flex-1">
          <DashboardSearchInput
            value={q}
            onChange={(e) => {
              setParams({ page: "1" });
              setQ(e.target.value);
            }}
            placeholder="Search ST, WO, customer, location, tech…"
          />
        </div>
        <DashboardToolbarButton
          ref={filterRef}
          aria-expanded={filterOpen}
          onClick={() => setFilterOpen((o) => !o)}
        >
          {status ? `Filter: ${STATUS_LABELS[status]}` : "Filter"}
        </DashboardToolbarButton>
        <DashboardMenuPopover
          open={filterOpen}
          onClose={() => setFilterOpen(false)}
          anchorRef={filterRef}
          items={[
            { id: "all", label: "All statuses", onSelect: () => setParams({ status: "", page: "1" }) },
            ...Object.keys(STATUS_LABELS).map((s) => ({
              id: s,
              label: STATUS_LABELS[s],
              onSelect: () => setParams({ status: s, page: "1" }),
            })),
          ]}
        />
        <DashboardToolbarButton
          onClick={() =>
            setParams({ sort: sort === "date" ? "amount" : sort === "amount" ? "code" : "date", page: "1" })
          }
        >
          Sort: {SORT_LABELS[sort]}
        </DashboardToolbarButton>
        <DashboardToolbarButton
          onClick={() => router.push("/operations/billing")}
        >
          Review Billing Exceptions
        </DashboardToolbarButton>
        <DashboardToolbarButton disabled={exporting || total === 0} onClick={() => void exportCsv()}>
          {exporting ? "Exporting…" : "Export CSV"}
        </DashboardToolbarButton>
      </div>

      {linked ? (
        <div>
          <FilterChip on onClick={() => setParams({ from: "", to: "", billed: "", page: "1" })}>
            Only: {linked} ×
          </FilterChip>
        </div>
      ) : null}

      {loadError ? (
        <OpsLoadFailedState description={loadError} onRetry={refresh} />
      ) : rows.length === 0 ? (
        // Its own block, not a table row: a wide table would push the text off a narrow screen.
        <p className="rounded-lg border-[0.5px] border-[#27272A] py-10 text-center font-sans text-[13px] uppercase text-[#71717B]">
          {loading ? "Loading…" : emptyMessage}
        </p>
      ) : (
        <DashboardDataTable
          columns={columns}
          rows={rows}
          getRowId={(r) => r.id}
          rowHref={(row) => `/operations/sales-tickets/${row.id}`}
          onRowClick={(row) =>
            router.push(`/operations/sales-tickets/${row.id}`)
          }
          emptyMessage={emptyMessage}
        />
      )}

      <DashboardPagination
        page={page}
        pageSize={pageSize}
        total={total}
        onPageChange={(p) => setParams({ page: String(p) })}
        onPageSizeChange={(n) => setParams({ pageSize: String(n), page: "1" })}
      />
    </div>
  );
}
