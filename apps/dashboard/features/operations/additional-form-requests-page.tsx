"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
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
  type AdditionalFormItem,
  type AdditionalFormKpi,
} from "@/lib/operations-api";
import { toastApiError } from "@/lib/toast";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import {
  OpsLoadFailedState,
  OpsNoOpenRequestsState,
} from "@/features/operations/operations-states";
import {
  useRememberListUrl,
  useUrlParams,
  useUrlSearch,
} from "@/lib/use-url-search";
import { CrmListSkeleton } from "@/features/crm/crm-list-skeleton";

function statusTone(status: string) {
  const s = status.toUpperCase();
  if (s === "PENDING") return "border-[0.5px] border-[#E4E4E7] text-[#E4E4E7] bg-transparent";
  if (s === "APPROVED" || s === "FORM_ADDED")
    return "bg-[#1C3A2A] text-[#5ECF8E]";
  if (s === "DENIED") return "border-[0.5px] border-[#B84A4A] text-[#E86A6A] bg-transparent";
  if (s === "NEEDS_INFO") return "bg-[#3A3218] text-[#E8C547]";
  return "border-[0.5px] border-[#27272A] text-[#71717B]";
}

function urgencyTone(urgency: string) {
  const s = urgency.toUpperCase();
  if (s === "HIGH") return "bg-[#3A1C1C] text-[#E86A6A]";
  if (s === "MEDIUM") return "border-[0.5px] border-[#E4E4E7] text-[#E4E4E7] bg-transparent";
  if (s === "LOW") return "bg-[#18181B] text-[#71717B]";
  return "border-[0.5px] border-[#27272A] text-[#71717B]";
}

function compareKeys(a: string | number, b: string | number) {
  return typeof a === "number" && typeof b === "number"
    ? a - b
    : String(a).localeCompare(String(b), undefined, { numeric: true });
}

const SORT_OPTIONS = [
  { id: "date", label: "Date" },
  { id: "urgency", label: "Urgency" },
  { id: "code", label: "Request ID" },
  { id: "customer", label: "Customer" },
  { id: "status", label: "Status" },
];

const SORT_KEYS: Record<string, (r: AdditionalFormItem) => string | number> = {
  urgency: (r) => ({ HIGH: 3, MEDIUM: 2, LOW: 1 } as Record<string, number>)[r.urgency.toUpperCase()] ?? 0,
  code: (r) => r.code,
  customer: (r) => r.customerName,
  status: (r) => r.statusLabel,
};

const LIST_DEFAULTS = { status: "", sort: "urgency", dir: "desc" };

const EMPTY_KPI: AdditionalFormKpi = {
  pending: 0,
  pendingMeta: "",
  approved: 0,
  approvedMeta: "",
  denied: 0,
  deniedMeta: "",
  needsInfo: 0,
  needsInfoMeta: "",
  formAdded: 0,
  formAddedMeta: "",
};

export function AdditionalFormRequestsPage() {
  const router = useRouter();
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [items, setItems] = React.useState<AdditionalFormItem[]>([]);
  const [kpi, setKpi] = React.useState<AdditionalFormKpi>(EMPTY_KPI);
  const [alert, setAlert] = React.useState<string | null>(null);
  const [q, setQ] = useUrlSearch();
  const [params, setParams] = useUrlParams(LIST_DEFAULTS);
  const status = params.status;
  const sortField = params.sort;
  const sortDir = params.dir as DashboardSortDirection;
  const [filterOpen, setFilterOpen] = React.useState(false);
  const filterRef = React.useRef<HTMLButtonElement>(null);
  useRememberListUrl();

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await operationsApi.listAdditionalFormRequests();
      setItems(res.data.items);
      setKpi(res.data.kpis);
      setAlert(res.data.alert);
    } catch (err) {
      setError("Couldn't load additional form requests.");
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
      disabled={items.length === 0}
      onClick={() => {
        const blob = new Blob([JSON.stringify(items, null, 2)], {
          type: "application/json",
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "additional-form-requests.json";
        a.click();
        URL.revokeObjectURL(url);
      }}
    >
      Export
    </DashboardToolbarButton>,
    [items],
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
          r.customerName.toLowerCase().includes(needle) ||
          (r.workOrderCode ?? "").toLowerCase().includes(needle) ||
          r.formRequested.toLowerCase().includes(needle) ||
          r.technicianName.toLowerCase().includes(needle)),
    );
    const key = SORT_KEYS[sortField];
    // API returns newest first, so "Date" ascending is the reverse.
    const asc = key
      ? matched.sort((a, b) => compareKeys(key(a), key(b)))
      : matched.reverse();
    return sortDir === "asc" ? asc : asc.reverse();
  }, [items, q, status, sortField, sortDir]);

  const columns = React.useMemo<
    DashboardDataTableColumn<AdditionalFormItem>[]
  >(
    () => [
      {
        id: "code",
        header: "Request ID",
        cell: (row) => (
          <Link
            href={`/operations/additional-form-requests/${row.id}`}
            className="font-sans text-[13px] uppercase text-[#A1A1AA] underline"
            onClick={(e) => e.stopPropagation()}
          >
            {row.code}
          </Link>
        ),
      },
      {
        id: "wo",
        header: "Work Order",
        cell: (row) =>
          row.workOrderId && row.workOrderCode ? (
            <Link
              href={`/operations/work-orders/${row.workOrderId}`}
              className="font-sans text-[13px] uppercase text-[#A1A1AA] underline"
              onClick={(e) => e.stopPropagation()}
            >
              {row.workOrderCode}
            </Link>
          ) : (
            <span className="font-sans text-[13px] uppercase text-[#C8C8C8]">
              {row.workOrderCode ?? "—"}
            </span>
          ),
      },
      {
        id: "cust",
        header: "Customer",
        className: "min-w-[110px] max-w-[150px]",
        cell: (row) => (
          <span className="font-sans text-[13px] uppercase text-[#E4E4E7]">
            {row.customerName}
          </span>
        ),
      },
      {
        id: "tech",
        header: "Tech",
        cell: (row) => (
          <span className="font-sans text-[13px] uppercase text-[#E4E4E7]">
            {row.technicianName}
          </span>
        ),
      },
      {
        id: "form",
        header: "Form Requested",
        className: "min-w-[100px] max-w-[130px]",
        cell: (row) => (
          <span className="font-sans text-[13px] uppercase text-[#E4E4E7]">
            {row.formRequested}
          </span>
        ),
      },
      {
        id: "reason",
        header: "Reason",
        className: "min-w-[100px] max-w-[130px]",
        cell: (row) => (
          <span className="font-sans text-[13px] uppercase text-[#C8C8C8]">
            {row.reasonShort}
          </span>
        ),
      },
      {
        id: "urgency",
        header: "Urgency",
        cell: (row) => (
          <span
            className={cn(
              "inline-flex rounded-md px-2 py-1 font-sans text-[12px] uppercase",
              urgencyTone(row.urgency),
            )}
          >
            {row.workStopped ? `${row.urgency} - WORK STOPPED` : row.urgency}
          </span>
        ),
      },
      {
        id: "status",
        header: "Status",
        cell: (row) => (
          <span
            className={cn(
              "inline-flex rounded-md px-2 py-1 font-sans text-[12px] uppercase",
              statusTone(row.status),
            )}
          >
            {row.statusLabel}
          </span>
        ),
      },
      {
        id: "age",
        header: "Age",
        cell: (row) => (
          <span className="font-sans text-[13px] uppercase text-[#C8C8C8]">
            {row.ageLabel}
          </span>
        ),
      },
      {
        id: "review",
        header: "Review",
        cell: (row) => (
          <span className="font-sans text-[13px] uppercase text-[#C8C8C8]">
            {row.reviewer === "UNASSIGNED" ? "—" : row.reviewer}
          </span>
        ),
      },
    ],
    [],
  );

  if (loading) return <CrmListSkeleton kpiCount={4} />;
  if (error)
    return <OpsLoadFailedState className="m-5" description={error} onRetry={load} />;
  if (items.length === 0) {
    return (
      <div className="bg-[#09090B] p-5">
        <OpsNoOpenRequestsState
          title="No Additional Form Requests Yet"
          description="Technicians send them from the mobile app when the job scope changes."
        />
      </div>
    );
  }

  return (
    <div className="space-y-5 bg-[#09090B] p-5">
      <DashboardStatGrid>
        <DashboardStatRow>
          <DashboardStatCell
            title="Pending"
            value={String(kpi.pending)}
            meta={kpi.pendingMeta}
            icon="document"
          />
          <DashboardStatCell
            title="Approved"
            value={String(kpi.approved)}
            meta={kpi.approvedMeta}
            icon="time"
          />
          <DashboardStatCell
            title="Denied"
            value={String(kpi.denied)}
            meta={kpi.deniedMeta}
            icon="alert"
          />
          <DashboardStatCell
            title="Needs Info"
            value={String(kpi.needsInfo)}
            meta={kpi.needsInfoMeta}
            icon="edit"
          />
        </DashboardStatRow>
      </DashboardStatGrid>

      {alert ? (
        <div
          className="rounded-lg border-[0.5px] border-[#B84A4A]/60 bg-[#3A1C1C]/40 px-4 py-3 font-sans text-[13px] uppercase leading-relaxed text-[#E86A6A]"
          role="alert"
        >
          {alert}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <DashboardSearchInput
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search additional form requests"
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
            onSelect: () => setParams({ status: s }),
          }))}
        />
        <DashboardSortMenu
          options={SORT_OPTIONS}
          field={sortField}
          direction={sortDir}
          onFieldChange={(sort) => setParams({ sort })}
          onDirectionChange={(dir) => setParams({ dir })}
          showDirectionInTrigger={false}
        />
      </div>

      <DashboardDataTable
        columns={columns}
        rows={filtered}
        getRowId={(r) => r.id}
        emptyMessage="No requests match this search or filter"
        rowHref={(row) => `/operations/additional-form-requests/${row.id}`}
        onRowClick={(row) => {
          router.push(`/operations/additional-form-requests/${row.id}`);
        }}
      />
    </div>
  );
}
