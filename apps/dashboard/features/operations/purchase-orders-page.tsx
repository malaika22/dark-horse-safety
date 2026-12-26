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
  type OpsPurchaseOrderItem,
  type PurchaseOrderKpi,
} from "@/lib/operations-api";
import { toastApiError } from "@/lib/toast";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import {
  OpsLoadFailedState,
  OpsLoadingListState,
  OpsNoPurchaseOrdersState,
} from "@/features/operations/operations-states";
import { downloadCsv } from "@/features/fleet/fleet-ui";
import { useUrlSearch } from "@/lib/use-url-search";

function statusTone(v?: string | null) {
  const s = (v ?? "").toUpperCase();
  if (s.includes("APPROVED") || s.includes("MATCHED") || s.includes("BILLED"))
    return "bg-[#1C3A2A] text-[#5ECF8E]";
  if (s.includes("NEEDS") || s.includes("REVIEW"))
    return "bg-[#3A3218] text-[#E8C547]";
  if (s.includes("NOT")) return "bg-[#3A1C1C] text-[#E86A6A]";
  return "bg-[#18181B] text-[#71717B]";
}

const EMPTY_KPI: PurchaseOrderKpi = {
  total: 0,
  totalAmount: 0,
  totalAmountLabel: "$0.00",
  received: 0,
  awaiting: 0,
  billedBack: 0,
  billedBackAmountLabel: "$0.00",
  missingBeforeInvoice: 0,
  missingMeta: "",
  overThreshold: 0,
  overThresholdMeta: "NEED APPROVAL",
  notOnTicket: 0,
};

function compareKeys(a: string | number, b: string | number) {
  return typeof a === "number" && typeof b === "number"
    ? a - b
    : String(a).localeCompare(String(b), undefined, { numeric: true });
}

const SORT_OPTIONS = [
  { id: "date", label: "Date" },
  { id: "code", label: "PO #" },
  { id: "vendor", label: "Vendor" },
  { id: "amount", label: "Total" },
];

const SORT_KEYS: Record<string, (r: OpsPurchaseOrderItem) => string | number> = {
  date: (r) => r.dateLabel ?? "",
  code: (r) => r.code,
  vendor: (r) => r.vendor,
  amount: (r) => r.amount,
};

export function PurchaseOrdersPage() {
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [items, setItems] = React.useState<OpsPurchaseOrderItem[]>([]);
  const [kpi, setKpi] = React.useState<PurchaseOrderKpi>(EMPTY_KPI);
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
      const res = await operationsApi.purchaseOrdersOverview();
      setItems(res.data.items);
      setKpi(res.data.kpis);
    } catch (err) {
      setError("Couldn't load purchase orders.");
      toastApiError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  useSetHeaderActions(
    <Link href="/operations/purchase-orders/new">
      <DashboardToolbarButton variant="primary">
        + New Purchase Order
      </DashboardToolbarButton>
    </Link>,
    [],
  );

  const statuses = React.useMemo(
    () => [...new Set(items.map((r) => r.statusLabel))].sort(),
    [items],
  );

  const filtered = React.useMemo(() => {
    const needle = q.trim().toLowerCase();
    const matched = items.filter(
      (r) =>
        (!status || r.statusLabel === status) &&
        (!needle ||
          r.code.toLowerCase().includes(needle) ||
          r.vendor.toLowerCase().includes(needle) ||
          r.customerName.toLowerCase().includes(needle) ||
          r.type.toLowerCase().includes(needle)),
    );
    const key = SORT_KEYS[sortField];
    // API returns newest first, so "Date" ascending is the reverse.
    const asc = key
      ? matched.sort((a, b) => compareKeys(key(a), key(b)))
      : matched.reverse();
    return sortDir === "asc" ? asc : asc.reverse();
  }, [items, q, status, sortField, sortDir]);

  const columns = React.useMemo<
    DashboardDataTableColumn<OpsPurchaseOrderItem>[]
  >(
    () => [
      {
        id: "code",
        header: "PO #",
        cell: (row) =>
          row.ticketId ? (
            <Link
              href={`/operations/sales-tickets/${row.ticketId}`}
              className="font-sans text-[13px] uppercase text-[#E4E4E7] underline"
            >
              {row.code}
            </Link>
          ) : (
            // Client PO forms with no sales ticket have nowhere to link to.
            <span className="font-sans text-[13px] uppercase text-[#E4E4E7]">{row.code}</span>
          ),
      },
      {
        id: "vendor",
        header: "Vendor",
        cell: (row) => (
          <span className="font-sans text-[13px] uppercase text-[#E4E4E7]">
            {row.vendor}
          </span>
        ),
      },
      {
        id: "date",
        header: "Date",
        cell: (row) => (
          <span className="font-sans text-[13px] uppercase text-[#C8C8C8]">
            {row.dateLabel ?? "—"}
          </span>
        ),
      },
      {
        id: "type",
        header: "Type",
        cell: (row) => (
          <div className="space-y-0.5">
            <p className="font-sans text-[13px] uppercase text-[#C8C8C8]">{row.type}</p>
            {row.itemsLabel ? (
              <p className="max-w-[280px] truncate font-sans text-[12px] uppercase text-[#71717B]" title={row.itemsLabel}>
                {row.itemsLabel}
              </p>
            ) : null}
          </div>
        ),
      },
      {
        id: "emp",
        header: "Employee",
        cell: (row) => (
          <div className="space-y-0.5">
            <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">
              {row.employsName}
            </p>
            <p className="font-sans text-[12px] uppercase text-[#71717B]">
              {row.employsCompany}
            </p>
          </div>
        ),
      },
      {
        id: "total",
        header: "Total",
        cell: (row) => (
          <span className="font-sans text-[13px] uppercase text-[#E4E4E7]">
            {row.amountLabel}
          </span>
        ),
      },
      {
        id: "approved",
        header: "Approved By",
        cell: (row) => (
          <span className="font-sans text-[13px] uppercase text-[#C8C8C8]">
            {row.approvedBy}
          </span>
        ),
      },
      {
        id: "status",
        header: "Status",
        cell: (row) => (
          <span
            className={cn(
              "inline-flex rounded-full px-2 py-0.5 font-sans text-[12px] uppercase",
              statusTone(row.statusLabel),
            )}
          >
            {row.statusLabel}
          </span>
        ),
      },
    ],
    [],
  );

  if (loading) return <OpsLoadingListState />;
  if (error)
    return <OpsLoadFailedState description={error} onRetry={load} />;

  return (
    <div className="space-y-5 bg-[#09090B] p-5">
      <DashboardStatGrid>
        <DashboardStatRow>
          <DashboardStatCell
            title="POs On Record"
            value={String(kpi.total)}
            meta={kpi.totalAmountLabel}
            icon="document"
          />
          <DashboardStatCell
            title="Received"
            value={kpi.received + kpi.awaiting ? String(kpi.received) : "—"}
            meta={kpi.received + kpi.awaiting ? `AWAITING ${kpi.awaiting}` : "NO RECEIPT STATUS ON IMPORTED POS"}
            icon="time"
          />
          <DashboardStatCell
            title="Billed Back To Customer"
            value={String(kpi.billedBack)}
            meta={kpi.billedBackAmountLabel}
            icon="folder"
          />
          <DashboardStatCell
            title="Missing Before Invoice"
            value={String(kpi.missingBeforeInvoice)}
            meta={kpi.missingMeta}
            icon="alert"
          />
          <DashboardStatCell
            title="Over Threshold"
            value={String(kpi.overThreshold)}
            meta={kpi.overThresholdMeta}
            icon="alert"
          />
        </DashboardStatRow>
      </DashboardStatGrid>

      <div className="flex flex-wrap items-center gap-2">
        <DashboardSearchInput
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search PO #, vendor, customer or type"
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
              "purchase-orders.csv",
              ["PO #", "Vendor", "Type", "Employee", "Customer", "Total", "Approved By", "Status"],
              filtered.map((r) => [r.code, r.vendor, r.type, r.employsName, r.customerName, r.amount, r.approvedBy, r.statusLabel]),
            )
          }
        >
          Export
        </DashboardToolbarButton>
      </div>

      {items.length === 0 ? (
        <OpsNoPurchaseOrdersState />
      ) : (
        <DashboardDataTable
          columns={columns}
          rows={filtered}
          getRowId={(r) => r.id}
        />
      )}
    </div>
  );
}
