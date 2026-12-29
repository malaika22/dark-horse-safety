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
  type FormCorrectionItem,
  type FormCorrectionKpi,
} from "@/lib/operations-api";
import { toastApiError } from "@/lib/toast";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { useCanManage } from "@/features/app-shell/managers-only";
import {
  OpsLoadFailedState,
  OpsNoOpenRequestsState,
} from "@/features/operations/operations-states";
import {
  useRememberListUrl,
  useUrlParams,
  useUrlSearch,
} from "@/lib/use-url-search";
import { CreateFormCorrectionModal } from "@/features/operations/form-correction-action-modals";
import { CrmListSkeleton } from "@/features/crm/crm-list-skeleton";

function statusTone(status: string) {
  const s = status.toUpperCase();
  if (s === "OPEN") return "border-[0.5px] border-[#E4E4E7] text-[#E4E4E7] bg-transparent";
  if (s === "RESUBMITTED") return "bg-[#3A1C1C] text-[#E86A6A]";
  if (s === "APPROVED") return "bg-[#1C3A2A] text-[#5ECF8E]";
  if (s === "REJECTED") return "border-[0.5px] border-[#B84A4A] text-[#E86A6A] bg-transparent";
  if (s === "NEEDS_INFO") return "bg-[#3A3218] text-[#E8C547]";
  return "border-[0.5px] border-[#27272A] text-[#71717B]";
}

const LIST_DEFAULTS = { status: "", sort: "date", dir: "desc" };

const EMPTY_KPI: FormCorrectionKpi = {
  open: 0,
  openMeta: "",
  resubmitted: 0,
  resubmittedMeta: "",
  approved: 0,
  approvedMeta: "",
  rejected: 0,
  rejectedMeta: "",
  needsInfo: 0,
  needsInfoMeta: "",
};

function compareKeys(a: string | number, b: string | number) {
  return typeof a === "number" && typeof b === "number"
    ? a - b
    : String(a).localeCompare(String(b), undefined, { numeric: true });
}

const SORT_OPTIONS = [
  { id: "date", label: "Date" },
  { id: "code", label: "Request ID" },
  { id: "customer", label: "Customer" },
  { id: "status", label: "Status" },
];

const SORT_KEYS: Record<string, (r: FormCorrectionItem) => string | number> = {
  code: (r) => r.code,
  customer: (r) => r.customerName,
  status: (r) => r.statusLabel,
};

export function FormCorrectionsPage() {
  const canManage = useCanManage();
  const router = useRouter();
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [items, setItems] = React.useState<FormCorrectionItem[]>([]);
  const [kpi, setKpi] = React.useState<FormCorrectionKpi>(EMPTY_KPI);
  const [q, setQ] = useUrlSearch();
  const [params, setParams] = useUrlParams(LIST_DEFAULTS);
  const status = params.status;
  const sortField = params.sort;
  const sortDir = params.dir as DashboardSortDirection;
  const [filterOpen, setFilterOpen] = React.useState(false);
  const filterRef = React.useRef<HTMLButtonElement>(null);
  // ?submission=<id> (e.g. a link from a work order's forms) opens the request dialog on that form.
  const [submissionId, setSubmissionId] = useUrlSearch("submission");
  const [createOpen, setCreateOpen] = React.useState(false);
  useRememberListUrl();

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await operationsApi.listFormCorrections();
      setItems(res.data.items);
      setKpi(res.data.kpis);
    } catch (err) {
      setError("Couldn't load form corrections.");
      toastApiError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  const closeCreate = React.useCallback(() => {
    setCreateOpen(false);
    setSubmissionId("");
  }, [setSubmissionId]);

  useSetHeaderActions(
    <div className="flex flex-wrap gap-2">
      {canManage ? (
        <DashboardToolbarButton onClick={() => setCreateOpen(true)}>
          Request Correction
        </DashboardToolbarButton>
      ) : null}
      <DashboardToolbarButton
        disabled={items.length === 0}
        onClick={() => {
          const blob = new Blob([JSON.stringify(items, null, 2)], {
            type: "application/json",
          });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = "form-corrections.json";
          a.click();
          URL.revokeObjectURL(url);
        }}
      >
        Export
      </DashboardToolbarButton>
    </div>,
    [items, canManage],
  );

  const createModal =
    canManage && (createOpen || submissionId) ? (
      <CreateFormCorrectionModal
        open
        initialSubmissionId={submissionId || undefined}
        onClose={closeCreate}
      />
    ) : null;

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
          r.formLabel.toLowerCase().includes(needle) ||
          r.requestedBy.toLowerCase().includes(needle) ||
          r.reasonShort.toLowerCase().includes(needle)),
    );
    const key = SORT_KEYS[sortField];
    // API returns newest first, so "Date" ascending is the reverse.
    const asc = key
      ? matched.sort((a, b) => compareKeys(key(a), key(b)))
      : matched.reverse();
    return sortDir === "asc" ? asc : asc.reverse();
  }, [items, q, status, sortField, sortDir]);

  const columns = React.useMemo<
    DashboardDataTableColumn<FormCorrectionItem>[]
  >(
    () => [
      {
        id: "code",
        header: "Request ID",
        cell: (row) => (
          <Link
            href={`/operations/form-corrections/${row.id}`}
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
        cell: (row) => (
          <span className="font-sans text-[13px] uppercase text-[#E4E4E7]">
            {row.customerName}
          </span>
        ),
      },
      {
        id: "form",
        header: "Form",
        cell: (row) => (
          <span className="font-sans text-[13px] uppercase text-[#E4E4E7]">
            {row.formLabel}
          </span>
        ),
      },
      {
        id: "reason",
        header: "Reason",
        cell: (row) => (
          <div className="space-y-0.5">
            <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">
              {row.reasonShort}
            </p>
            <p className="font-sans text-[12px] uppercase text-[#71717B]">
              {row.reasonAge}
            </p>
          </div>
        ),
      },
      {
        id: "by",
        header: "Requested By",
        cell: (row) => (
          <div className="space-y-0.5">
            <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">
              {row.requestedBy}
            </p>
            {row.requestedByStatus ? (
              <p className="font-sans text-[12px] uppercase text-[#71717B]">
                {row.requestedByStatus}
              </p>
            ) : null}
          </div>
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
        id: "requested",
        header: "Requested",
        cell: (row) => (
          <span className="inline-flex rounded-full border-[0.5px] border-[#27272A] px-2 py-0.5 font-sans text-[12px] uppercase text-[#C8C8C8]">
            {row.requestedLabel}
          </span>
        ),
      },
      {
        id: "original",
        header: "Original",
        cell: (row) => (
          <span className="inline-flex rounded-full px-2 py-0.5 font-sans text-[12px] uppercase bg-[#461901] text-[#FFB900]">
            {row.originalStatus}
          </span>
        ),
      },
      {
        id: "version",
        header: "Version",
        cell: (row) => (
          <span className="inline-flex rounded-full px-2 py-0.5 font-sans text-[12px] uppercase bg-[#2E1065] text-[#A684FF]">
            {row.version}
          </span>
        ),
      },
    ],
    [],
  );

  if (loading) return <CrmListSkeleton kpiCount={5} />;
  if (error)
    return <OpsLoadFailedState className="m-5" description={error} onRetry={load} />;
  if (items.length === 0) {
    return (
      <div className="bg-[#09090B] p-5">
        {createModal}
        <OpsNoOpenRequestsState
          title="No Form Corrections Yet"
          description={canManage ? "Use Request Correction to send a submitted form back to the technician who filed it." : "An admin or supervisor sends a submitted form back to the technician who filed it."}
        />
      </div>
    );
  }

  return (
    <div className="space-y-5 bg-[#09090B] p-5">
      {createModal}
      <DashboardStatGrid>
        <DashboardStatRow>
          <DashboardStatCell
            title="Open"
            value={String(kpi.open)}
            meta={kpi.openMeta}
            icon="document"
          />
          <DashboardStatCell
            title="Resubmitted"
            value={String(kpi.resubmitted)}
            meta={kpi.resubmittedMeta}
            icon="alert"
          />
          <DashboardStatCell
            title="Approved"
            value={String(kpi.approved)}
            meta={kpi.approvedMeta}
            icon="time"
          />
          <DashboardStatCell
            title="Rejected"
            value={String(kpi.rejected)}
            meta={kpi.rejectedMeta}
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

      <div className="flex flex-wrap items-center gap-2">
        <DashboardSearchInput
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search form corrections"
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
        emptyMessage="No corrections match this search or filter"
        rowHref={(row) => `/operations/form-corrections/${row.id}`}
        onRowClick={(row) => {
          router.push(`/operations/form-corrections/${row.id}`);
        }}
      />
    </div>
  );
}
