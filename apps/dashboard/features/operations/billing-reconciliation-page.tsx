"use client";

import * as React from "react";
import Link from "next/link";
import {
  DashboardDataTable,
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
} from "@/lib/operations-api";
import { toastApiError } from "@/lib/toast";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import {
  OpsLoadFailedState,
  OpsLoadingListState,
  OpsNoVariancesState,
} from "@/features/operations/operations-states";
import { downloadCsv } from "@/features/fleet/fleet-ui";
import { useUrlSearch } from "@/lib/use-url-search";

function statusTone(v?: string | null) {
  const s = (v ?? "").toUpperCase();
  if (s.includes("MATCHED") || (s.includes("BILLED") && !s.includes("UNDER") && !s.includes("OVER")))
    return "border-[#3D8B6E] text-[#5ECF8E]";
  if (s.includes("UNDER") || s.includes("OVER"))
    return "border-[#B84A4A] text-[#E86A6A]";
  if (s.includes("MISSING")) return "border-[#C47A3A] text-[#E8A05C]";
  return "border-[#27272A] text-[#71717B]";
}

function nsTone(v?: string | null) {
  const s = (v ?? "").toUpperCase();
  if (s.includes("MATCHED")) return "border-[#3D8B6E] text-[#5ECF8E]";
  if (s.includes("NEEDED")) return "bg-[#3A3218] text-[#E8C547]";
  return "text-[#71717B]";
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

function compareKeys(a: string | number, b: string | number) {
  return typeof a === "number" && typeof b === "number"
    ? a - b
    : String(a).localeCompare(String(b), undefined, { numeric: true });
}

const SORT_OPTIONS = [
  { id: "date", label: "Date" },
  { id: "customer", label: "Customer" },
  { id: "difference", label: "Difference" },
  { id: "amount", label: "Amount" },
];

const SORT_KEYS: Record<string, (r: BillingVarianceItem) => string | number> = {
  customer: (r) => r.customerName,
  difference: (r) => Math.abs(r.deltaHours),
  amount: (r) => r.amount,
};

export function BillingReconciliationPage() {
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [items, setItems] = React.useState<BillingVarianceItem[]>([]);
  const [kpi, setKpi] = React.useState<BillingKpi>(EMPTY_KPI);
  const [q, setQ] = useUrlSearch();
  const [status, setStatus] = React.useState("");
  const [filterOpen, setFilterOpen] = React.useState(false);
  const filterRef = React.useRef<HTMLButtonElement>(null);
  const [sortField, setSortField] = React.useState("date");
  const [sortDir, setSortDir] = React.useState<DashboardSortDirection>("desc");

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await operationsApi.billingOverview();
      setItems(res.data.items);
      setKpi(res.data.kpis);
    } catch (err) {
      setError("Couldn't load billing variances.");
      toastApiError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  useSetHeaderActions(
    <DashboardToolbarButton
      onClick={() => {
        const blob = new Blob([JSON.stringify(items, null, 2)], {
          type: "application/json",
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "billing-reconciliation.json";
        a.click();
        URL.revokeObjectURL(url);
      }}
    >
      Export
    </DashboardToolbarButton>,
    [items],
  );

  const statuses = React.useMemo(
    () => [...new Set(items.map((r) => r.reconciliationLabel))].sort(),
    [items],
  );

  const filtered = React.useMemo(() => {
    const needle = q.trim().toLowerCase();
    const matched = items.filter(
      (r) =>
        (!status || r.reconciliationLabel === status) &&
        (!needle ||
          r.code.toLowerCase().includes(needle) ||
          r.customerName.toLowerCase().includes(needle) ||
          (r.workOrderCode ?? "").toLowerCase().includes(needle)),
    );
    const key = SORT_KEYS[sortField];
    // API returns newest first, so "Date" ascending is the reverse.
    const asc = key
      ? matched.sort((a, b) => compareKeys(key(a), key(b)))
      : matched.reverse();
    return sortDir === "asc" ? asc : asc.reverse();
  }, [items, q, status, sortField, sortDir]);

  const columns = React.useMemo<
    DashboardDataTableColumn<BillingVarianceItem>[]
  >(
    () => [
      {
        id: "wo",
        header: "WO Number",
        className: "min-w-[110px] max-w-[140px]",
        cell: (row) => (
          <div className="space-y-0.5">
            <p className="font-sans text-[12px] uppercase text-[#71717B]">
              {row.workOrderYear ?? "—"}
            </p>
            {row.workOrderId ? (
              <Link
                href={`/operations/billing/${row.id}`}
                className="font-sans text-[13px] uppercase text-[#A1A1AA] underline"
              >
                {row.workOrderCode}
              </Link>
            ) : (
              <Link
                href={`/operations/billing/${row.id}`}
                className="font-sans text-[13px] uppercase text-[#A1A1AA] underline"
              >
                {row.code}
              </Link>
            )}
          </div>
        ),
      },
      {
        id: "st",
        header: "Sales Ticket",
        className: "min-w-[110px] max-w-[150px]",
        cell: (row) =>
          row.stMissing ? (
            <span className="rounded-full bg-[#3A1C1C] px-2 py-0.5 font-sans text-[12px] uppercase text-[#E86A6A]">
              Missing
            </span>
          ) : (
            <Link
              href={`/operations/sales-tickets/${row.id}`}
              className="font-sans text-[13px] uppercase text-[#A1A1AA] underline"
            >
              {row.code}
            </Link>
          ),
      },
      {
        id: "sub",
        header: "Submitted By",
        className: "min-w-[110px] max-w-[170px]",
        cell: (row) => (
          <span className="font-sans text-[13px] uppercase text-[#E4E4E7]">
            {row.submittedBy ?? "—"}
          </span>
        ),
      },
      {
        id: "emp",
        header: "Employee",
        className: "min-w-[110px] max-w-[150px]",
        cell: (row) => (
          <div className="space-y-0.5">
            <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">
              {row.employsName ?? row.employs}
            </p>
            <p className="font-sans text-[12px] uppercase text-[#71717B]">
              {row.employsCompany}
            </p>
          </div>
        ),
      },
      {
        id: "worked",
        header: "Worked",
        cell: (row) => (
          <span className="font-sans text-[13px] uppercase text-[#C8C8C8]">
            {row.workedLabel ?? (row.workedHours == null ? "—" : `${row.workedHours.toFixed(1)}H`)}
          </span>
        ),
      },
      {
        id: "billed",
        header: "Billed",
        cell: (row) => (
          <span className="font-sans text-[13px] uppercase text-[#C8C8C8]">
            {row.billedLabel ?? `${row.billedHours.toFixed(1)}H`}
          </span>
        ),
      },
      {
        id: "diff",
        header: "Difference",
        cell: (row) => (
          <span
            className={cn(
              "font-sans text-[13px] uppercase",
              row.deltaHours < 0 ? "text-[#E86A6A]" : "text-[#C8C8C8]",
            )}
          >
            {row.differenceLabel ??
              `${row.deltaHours >= 0 ? "+" : ""}${row.deltaHours.toFixed(1)}H`}
          </span>
        ),
      },
      {
        id: "ns",
        header: "NetSuite",
        cell: (row) =>
          row.netsuiteStatus === "—" ? (
            <span className="font-sans text-[13px] text-[#71717B]">—</span>
          ) : (
            <span
              className={cn(
                "inline-flex rounded-md border-[0.5px] px-2 py-1 font-sans text-[12px] uppercase",
                nsTone(row.netsuiteStatus),
              )}
            >
              {row.netsuiteStatus}
            </span>
          ),
      },
      {
        id: "status",
        header: "Status",
        cell: (row) => (
          <span
            className={cn(
              "inline-flex rounded-md border-[0.5px] px-2 py-1 font-sans text-[12px] uppercase",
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

  if (loading) return <OpsLoadingListState />;
  if (error)
    return <OpsLoadFailedState description={error} onRetry={load} />;
  if (items.length === 0) {
    return (
      <div className="bg-[#09090B] p-5">
        <OpsNoVariancesState />
      </div>
    );
  }

  return (
    <div className="space-y-5 bg-[#09090B] p-5">
      <DashboardStatGrid>
        <DashboardStatRow>
          <DashboardStatCell
            title="Tickets This Cycle"
            value={String(kpi.ticketsThisCycle)}
            meta={kpi.cycleLabel}
            icon="document"
          />
          <DashboardStatCell
            title="Matched"
            value={String(kpi.matched)}
            meta={`${kpi.matchedPct}%`}
            icon="time"
          />
          <DashboardStatCell
            title="Needs Correction"
            value={String(kpi.needsCorrection)}
            meta={kpi.needsCorrectionMeta}
            icon="alert"
          />
          <DashboardStatCell
            title="Unbilled Value"
            value={kpi.unbilledValueLabel}
            meta={kpi.unbilledMeta}
            icon="lightning"
            className="bg-[#2A2418]"
          />
          <DashboardStatCell
            title="Ready For NetSuite"
            value={String(kpi.readyForNetsuite)}
            meta={kpi.readyForNetsuiteValueLabel}
            icon="folder"
          />
        </DashboardStatRow>
      </DashboardStatGrid>

      <div className="flex flex-wrap items-center gap-2">
        <DashboardSearchInput
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search ticket, WO or customer"
          className="min-w-[220px] flex-1"
        />
        <DashboardToolbarButton
          ref={filterRef}
          aria-expanded={filterOpen}
          onClick={() => setFilterOpen((o) => !o)}
        >
          {status ? `Filter: ${status}` : "Filter"}
        </DashboardToolbarButton>
        <DashboardMenuPopover
          open={filterOpen}
          onClose={() => setFilterOpen(false)}
          anchorRef={filterRef}
          items={["", ...statuses].map((s) => ({
            id: s || "all",
            label: s || "All statuses",
            onSelect: () => setStatus(s),
          }))}
        />
        <DashboardSortMenu
          options={SORT_OPTIONS}
          field={sortField}
          direction={sortDir}
          onFieldChange={setSortField}
          onDirectionChange={setSortDir}
          showDirectionInTrigger={false}
        />
        <DashboardToolbarButton
          onClick={() =>
            downloadCsv(
              "billing-reconciliation.csv",
              ["Sales Ticket", "WO Number", "Customer", "Worked Hrs", "Billed Hrs", "Difference Hrs", "Amount", "NetSuite", "Status"],
              filtered.map((r) => [r.code, r.workOrderCode, r.customerName, r.workedHours, r.billedHours, r.deltaHours, r.amount, r.netsuiteStatus, r.reconciliationLabel]),
            )
          }
        >
          Export
        </DashboardToolbarButton>
      </div>

      <DashboardDataTable
        columns={columns}
        rows={filtered}
        getRowId={(r) => r.id}
        onRowClick={(row) => {
          window.location.href = `/operations/billing/${row.id}`;
        }}
      />
      {kpi.needsCorrection === 0 && items.length < kpi.ticketsThisCycle ? (
        <p className="font-sans text-[12px] uppercase text-[#71717B]">
          No variances. Showing the {items.length} most recently updated of {kpi.ticketsThisCycle} tickets.
        </p>
      ) : null}
    </div>
  );
}
