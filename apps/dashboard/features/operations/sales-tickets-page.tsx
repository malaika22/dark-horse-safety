"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  DashboardBadge,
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
import { ListSkeleton } from "@/features/loading/skeletons";

function approvalTone(v?: string | null) {
  const s = (v ?? "").toUpperCase();
  if (s.includes("APPROVED")) return "bg-[#173404] text-[#C0DD97]";
  if (s.includes("CORRECTION")) return "bg-[#412402] text-[#FAC775]";
  if (s.includes("PENDING")) return "bg-[#412402] text-[#FAC775]";
  if (s.includes("REJECTED")) return "bg-[#460809] text-[#FF8589]";
  if (s.includes("DRAFT")) return "bg-[#2F0D68] text-[#C4B1FF]";
  return "bg-[#2A2A2F] text-[#C4C4CC]";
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
        ["Ticket", "Work Order", "Customer", "Location", "Technician", "Job Date", "Worked Hrs", "Billed Hrs", "Amount", "Status", "Billing", "To check"],
        all.map((r) => [
          r.code,
          r.workOrderCode,
          r.customerName,
          r.locationLabel,
          [r.techName, r.techExtraCount ? `+${r.techExtraCount}` : ""].filter(Boolean).join(" "),
          r.jobDateLabel,
          r.hours,
          r.billedHours,
          r.amount,
          r.approvalLabel,
          r.billing.label,
          r.billing.checks.join("; "),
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
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <Link
                href={`/operations/sales-tickets/${row.id}`}
                className="font-sans text-[13px] uppercase text-[#E4E4E7] underline decoration-[#52525B] underline-offset-2 hover:decoration-current"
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
                className="font-sans text-[12px] uppercase text-[#A1A1AA] underline underline-offset-2 hover:text-[#E4E4E7]"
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
          <div className="flex flex-col gap-0.5">
            <span className="font-sans text-[13px] uppercase text-[#E4E4E7]">{row.customerName ?? "—"}</span>
            {row.locationLabel ? <span className="font-sans text-[12px] uppercase text-[#A1A1AA]">{row.locationLabel}</span> : null}
          </div>
        ),
      },
      {
        id: "tech",
        header: "Assigned Tech",
        className: "min-w-[110px]",
        cell: (row) => (
          <div>
            <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">
              {row.techName ?? row.employeeName ?? "—"}
              {(row.techExtraCount ?? 0) > 0 ? (
                <span className="text-[#A1A1AA]"> +{row.techExtraCount}</span>
              ) : null}
            </p>
            {row.techStatus ? (
              <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">{row.techStatus}</p>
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
        className: "min-w-[110px]",
        cell: (row) => (
          <div className="font-sans text-[13px] uppercase text-[#C8C8C8]">
            {row.billedHours == null ? null : <p>{hours1(row.billedHours)} billed</p>}
            {row.hours == null ? null : <p className="text-[#A1A1AA]">{hours1(row.hours)} worked</p>}
          </div>
        ),
      },
      {
        id: "amt",
        header: "Amount",
        align: "right",
        strong: true,
        className: "min-w-[90px]",
        cell: (row) => (
          <span className="font-sans text-[13px] uppercase text-[#E4E4E7]">
            {row.amountLabel ?? row.submittedValueLabel}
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
              "inline-flex rounded-md px-2 py-0.5 font-sans text-[12px] uppercase",
              approvalTone(row.approvalStatus ?? row.status),
            )}
          >
            {row.approvalLabel ?? row.status}
          </span>
        ),
      },
      {
        id: "billing",
        header: "Billing",
        className: "min-w-[180px]",
        wrap: true,
        cell: (row) => (
          <div className="font-sans text-[13px] normal-case">
            <DashboardBadge className="normal-case" variant={["approval", "po", "ready", "prepared"].includes(row.billing.state) ? "warning" : row.billing.state === "sent" ? "success" : "neutral"}>{row.billing.label}</DashboardBadge>
            {row.billing.checks.map((check) => (
              <p key={check} className="mt-1 text-[12px] text-[#A1A1AA]">{check}</p>
            ))}
          </div>
        ),
      },
    ],
    [],
  );

  // The full-page states are for the first load only: a refetch keeps the search box mounted and focused.
  if (!loaded && loading) {
    return <ListSkeleton what="sales tickets" tiles={4} icons filters={4} cols={9} />;
  }
  if (!loaded && loadError) {
    return (
      <OpsLoadFailedState description={loadError} onRetry={refresh} />
    );
  }
  const filtered = Boolean(search || status || linked);
  const emptyMessage = filtered
    ? `No sales tickets match ${search ? `“${search}”` : ""}${search && status ? " with " : ""}${status ? `status ${STATUS_LABELS[status]}` : ""}${linked ? `${search || status ? ", " : ""}${linked}` : ""}.`
    : "No sales tickets yet.";

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      {kpi ? (
        <DashboardStatGrid>
          <DashboardStatRow columns={4}>
            <DashboardStatCell title="Approved Value" value={`$${Math.round(kpi.approvedValue).toLocaleString("en-US")}`} meta="All tickets" icon="document" />
            <DashboardStatCell title="Hours Billed" value={hours1(kpi.billedHours)} meta={`${hours1(kpi.workedHours)} worked · ${hours1(kpi.underbilledHours)} worked, not billed`} icon="time" />
            <DashboardStatCell title="Hours Match" value={kpi.matched.toLocaleString("en-US")} meta={`of ${kpi.compared.toLocaleString("en-US")} billed by the hour, with time`} icon="folder" />
            <DashboardStatCell title="Not Approved Yet" value={kpi.notApproved.toLocaleString("en-US")} meta={kpi.returned ? `${kpi.returned.toLocaleString("en-US")} with the technician` : "Nobody has to correct one"} icon="alert" />
          </DashboardStatRow>
        </DashboardStatGrid>
      ) : null}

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
          Billing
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
      ) : rows.length === 0 && !loading ? (
        // Its own block, not a table row: a wide table would push the text off a narrow screen.
        <p className="rounded-lg border-[0.5px] border-[#27272A] py-10 text-center font-sans text-[13px] uppercase text-[#A1A1AA]">
          {emptyMessage}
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
          loading="sales tickets"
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
