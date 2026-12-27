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
import { crmApi } from "@/lib/crm-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import {
  OpsLoadFailedState,
  OpsLoadingListState,
  OpsNothingReadyForNetsuiteState,
} from "@/features/operations/operations-states";
import { PoRequiredGateModal } from "@/features/operations/work-order-modals";
import { useUrlSearch } from "@/lib/use-url-search";

function exportTone(v?: string | null) {
  const s = (v ?? "").toUpperCase();
  if (s.includes("UNDER")) return "bg-[#3A3218] text-[#E8C547]";
  if (s.includes("NOT RECONCILED")) return "bg-[#18181B] text-[#71717B]";
  if (s.includes("NOT") || s.includes("OVER") || s.includes("FAIL"))
    return "bg-[#3A1C1C] text-[#E86A6A]";
  return "bg-[#1C3A2A] text-[#5ECF8E]";
}

function actionTone(v?: string | null) {
  const s = (v ?? "").toUpperCase();
  if (s.includes("CORRECT")) return "bg-[#1C3A2A] text-[#5ECF8E]";
  if (s.includes("PROGRESS") || s === "READY") return "bg-[#2A1C3A] text-[#B794F4]";
  return "bg-[#3A3218] text-[#E8C547]";
}

const EMPTY_KPI: NetsuiteKpi = {
  ready: 0,
  readyValue: 0,
  readyValueLabel: "$0.00",
  sent: 0,
  sentValueLabel: "$0.00",
  corrected: 0,
  correctedMeta: "HELD FROM EXPORT",
  failed: 0,
  failedMeta: "",
};

function compareKeys(a: string | number, b: string | number) {
  return typeof a === "number" && typeof b === "number"
    ? a - b
    : String(a).localeCompare(String(b), undefined, { numeric: true });
}

const exportLabel = (r: NetsuiteHandoffItem) => r.exportStatus ?? r.netsuiteLabel;

const SORT_OPTIONS = [
  { id: "date", label: "Date" },
  { id: "customer", label: "Customer" },
  { id: "amount", label: "Amount" },
  { id: "export", label: "Export Status" },
];

const SORT_KEYS: Record<string, (r: NetsuiteHandoffItem) => string | number> = {
  customer: (r) => r.customerName,
  amount: (r) => r.amount,
  export: (r) => exportLabel(r),
};

export function NetsuiteHandoffPage() {
  const router = useRouter();
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [items, setItems] = React.useState<NetsuiteHandoffItem[]>([]);
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(50);
  const [kpi, setKpi] = React.useState<NetsuiteKpi>(EMPTY_KPI);
  const [q, setQ] = useUrlSearch();
  const [status, setStatus] = React.useState("");
  const [filterOpen, setFilterOpen] = React.useState(false);
  const filterRef = React.useRef<HTMLButtonElement>(null);
  const [sortField, setSortField] = React.useState("date");
  const [sortDir, setSortDir] = React.useState<DashboardSortDirection>("desc");
  const [busy, setBusy] = React.useState(false);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [poGateOpen, setPoGateOpen] = React.useState(false);
  const [poWorkOrderId, setPoWorkOrderId] = React.useState<string | null>(null);
  const pendingActionRef = React.useRef<null | (() => Promise<void>)>(null);

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await operationsApi.netsuiteOverview();
      setItems(res.data.items);
      setKpi(res.data.kpis);
    } catch (err) {
      setError("Couldn't load NetSuite queue.");
      toastApiError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  const ensurePoThen = React.useCallback(
    async (workOrderId: string | null | undefined, action: () => Promise<void>) => {
      if (!workOrderId) {
        await action();
        return;
      }
      try {
        const res = await crmApi.getWorkOrderPoStatus(workOrderId);
        if (res.data.missing) {
          pendingActionRef.current = action;
          setPoWorkOrderId(workOrderId);
          setPoGateOpen(true);
          return;
        }
        await action();
      } catch (err) {
        toastApiError(err);
      }
    },
    [],
  );

  useSetHeaderActions(
    <DashboardToolbarButton
      variant="primary"
      disabled={busy || kpi.ready === 0}
      onClick={() => {
        void (async () => {
          setBusy(true);
          try {
            const firstReady = items.find((i) => i.ready && i.workOrderId);
            await ensurePoThen(firstReady?.workOrderId, async () => {
              const res = await operationsApi.exportReadyToNetsuite();
              toastSuccess(res.data.message);
              await load();
            });
          } catch (err) {
            toastApiError(err);
          } finally {
            setBusy(false);
          }
        })();
      }}
    >
      Export To NetSuite
    </DashboardToolbarButton>,
    [busy, kpi.ready, load, items, ensurePoThen],
  );

  const statuses = React.useMemo(
    () => [...new Set(items.map((r) => exportLabel(r)))].sort(),
    [items],
  );

  const filtered = React.useMemo(() => {
    const needle = q.trim().toLowerCase();
    const matched = items.filter(
      (r) =>
        (!status || exportLabel(r) === status) &&
        (!needle ||
          r.code.toLowerCase().includes(needle) ||
          r.customerName.toLowerCase().includes(needle) ||
          (r.workOrderCode ?? "").toLowerCase().includes(needle) ||
          (r.locationLabel ?? "").toLowerCase().includes(needle)),
    );
    const key = SORT_KEYS[sortField];
    // API returns newest first, so "Date" ascending is the reverse.
    const asc = key
      ? matched.sort((a, b) => compareKeys(key(a), key(b)))
      : matched.reverse();
    return sortDir === "asc" ? asc : asc.reverse();
  }, [items, q, status, sortField, sortDir]);

  // The queue holds thousands of tickets; drawing them all froze the page.
  const safePage = Math.min(page, Math.max(1, Math.ceil(filtered.length / pageSize)));

  const columns = React.useMemo<
    DashboardDataTableColumn<NetsuiteHandoffItem>[]
  >(
    () => [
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
                href={`/operations/work-orders/${row.workOrderId}`}
                className="font-sans text-[13px] uppercase text-[#A1A1AA] underline"
              >
                {row.workOrderCode}
              </Link>
            ) : (
              <span className="font-sans text-[13px] uppercase text-[#71717B]">
                —
              </span>
            )}
          </div>
        ),
      },
      {
        id: "cust",
        header: "Customer",
        className: "min-w-[110px] max-w-[160px]",
        cell: (row) => (
          <span className="font-sans text-[13px] uppercase text-[#E4E4E7]">
            {row.customerName}
          </span>
        ),
      },
      {
        id: "loc",
        header: "Location / Well",
        className: "min-w-[100px] max-w-[120px]",
        cell: (row) => (
          <div className="space-y-0.5">
            <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">
              {row.locationWell ?? row.locationLabel ?? "—"}
            </p>
            {row.locationField ? (
              <p className="font-sans text-[12px] uppercase text-[#71717B]">
                {row.locationField}
              </p>
            ) : null}
          </div>
        ),
      },
      {
        id: "date",
        header: "Service Date",
        cell: (row) => (
          <span className="font-sans text-[13px] uppercase text-[#C8C8C8]">
            {row.serviceDate ?? "—"}
          </span>
        ),
      },
      {
        id: "hrs",
        header: "Amount",
        cell: (row) => (
          <span className="font-sans text-[13px] uppercase text-[#C8C8C8]">
            {row.amountLabel}
          </span>
        ),
      },
      {
        id: "nsid",
        header: "NetSuite ID",
        cell: (row) => (
          <span className="font-sans text-[13px] uppercase text-[#E4E4E7]">
            {row.netsuiteIdLabel ?? "—"}
          </span>
        ),
      },
      {
        id: "export",
        header: "Export Status",
        cell: (row) =>
          row.failed ? (
            <Link
              href={`/operations/netsuite/${row.id}/error`}
              className={cn(
                "inline-flex rounded-md px-2 py-1 font-sans text-[12px] uppercase underline",
                exportTone(row.exportStatus),
              )}
            >
              {row.exportStatus ?? "FAILED"}
            </Link>
          ) : (
            <span
              className={cn(
                "inline-flex rounded-md px-2 py-1 font-sans text-[12px] uppercase",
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
          row.failed ? (
            <Link
              href={`/operations/netsuite/${row.id}/error`}
              className={cn(
                "inline-flex rounded-md px-2 py-1 font-sans text-[12px] uppercase",
                actionTone("PENDING"),
              )}
            >
              Review
            </Link>
          ) : (
            <button
              type="button"
              disabled={busyId === row.id || !row.ready}
              onClick={() => {
                if (!row.ready) return;
                void (async () => {
                  setBusyId(row.id);
                  try {
                    await ensurePoThen(row.workOrderId, async () => {
                      await operationsApi.sendToNetsuite(row.id);
                      toastSuccess(`${row.code} marked sent`);
                      await load();
                    });
                  } catch (err) {
                    toastApiError(err);
                  } finally {
                    setBusyId(null);
                  }
                })();
              }}
              className={cn(
                "inline-flex rounded-md px-2 py-1 font-sans text-[12px] uppercase",
                actionTone(row.actionStatus),
                !row.ready && "opacity-70",
              )}
            >
              {row.actionStatus ?? "PENDING"}
            </button>
          ),
      },
    ],
    [busyId, load, ensurePoThen],
  );

  if (loading) return <OpsLoadingListState />;
  if (error)
    return <OpsLoadFailedState description={error} onRetry={load} />;
  if (items.length === 0) {
    return (
      <div className="bg-[#09090B] p-5">
        <OpsNothingReadyForNetsuiteState />
      </div>
    );
  }

  return (
    <div className="space-y-5 bg-[#09090B] p-5">
      <DashboardStatGrid>
        <DashboardStatRow>
          <DashboardStatCell
            title="Ready To Export"
            value={String(kpi.ready)}
            meta={kpi.readyValueLabel}
            icon="document"
          />
          <DashboardStatCell
            title="Exported This Cycle"
            value={String(kpi.sent)}
            meta={kpi.sentValueLabel}
            icon="time"
          />
          <DashboardStatCell
            title="Corrections Pending"
            value={String(kpi.corrected)}
            meta={kpi.correctedMeta}
            icon="alert"
          />
          <DashboardStatCell
            title="Needs Review"
            value={String(kpi.failed)}
            meta={kpi.failedMeta}
            icon="alert"
          />
        </DashboardStatRow>
      </DashboardStatGrid>

      <div className="flex flex-wrap items-center gap-2">
        <DashboardSearchInput
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search ticket, WO, customer or location"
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
        <Link href="/operations/billing">
          <DashboardToolbarButton>Billed Reconciliation</DashboardToolbarButton>
        </Link>
      </div>

      <DashboardDataTable
        columns={columns}
        rows={filtered.slice((safePage - 1) * pageSize, safePage * pageSize)}
        getRowId={(r) => r.id}
        onRowClick={(r) => router.push((r.stMissing ? `/operations/work-orders/${r.workOrderId}` : `/operations/sales-tickets/${r.id}`))}
        rowHref={(r) => (r.stMissing ? `/operations/work-orders/${r.workOrderId}` : `/operations/sales-tickets/${r.id}`)}
      />
      <DashboardPagination
        page={safePage}
        pageSize={pageSize}
        total={filtered.length}
        onPageChange={setPage}
        onPageSizeChange={(size) => {
          setPageSize(size);
          setPage(1);
        }}
      />

      <PoRequiredGateModal
        open={poGateOpen}
        workOrderId={poWorkOrderId}
        onClose={() => {
          setPoGateOpen(false);
          setPoWorkOrderId(null);
          pendingActionRef.current = null;
        }}
        onCleared={() => {
          const action = pendingActionRef.current;
          pendingActionRef.current = null;
          setPoGateOpen(false);
          setPoWorkOrderId(null);
          if (action) void action();
        }}
      />
    </div>
  );
}
