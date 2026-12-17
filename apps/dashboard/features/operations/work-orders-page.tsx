"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  DashboardBadge,
  DashboardDataTable,
  DashboardExportMenu,
  DashboardListToolbar,
  DashboardPagination,
  DashboardRowActionMenu,
  DashboardSearchInput,
  DashboardSortMenu,
  DashboardStatCell,
  DashboardStatGrid,
  DashboardStatRow,
  DashboardToolbarButton,
  Popover,
  PopoverContent,
  PopoverTrigger,
  cn,
  type DashboardBadgeVariant,
  type DashboardDataTableColumn,
  type DashboardSortDirection,
} from "@dark-horse-safety/ui";
import {
  crmApi,
  type CrmHoursByPayCycle,
  type CrmOpsWorkOrderRow,
  type CrmWorkOrderOpsKpi,
} from "@/lib/crm-api";
import { toastApiError } from "@/lib/toast";
import {
  useSetHeaderActions,
} from "@/features/app-shell/header-actions-context";
import { CrmListLoadGate } from "@/features/crm/crm-list-skeleton";
import { OpsWorkOrdersEmptyState } from "@/features/operations/operations-states";
import { CloseRuleModal, CancelWorkOrderModal } from "@/features/operations/work-order-modals";
import { useUrlSearch } from "@/lib/use-url-search";

const STATUS_API: Record<string, string> = {
  SCHEDULED: "OPEN",
  "IN PROGRESS": "IN_PROGRESS",
  "ON HOLD": "ON_HOLD",
  CLOSED: "COMPLETE",
};
const DATE_CHIPS = ["TODAY", "THIS WEEK", "FUTURE", "MULTI-DAY", "ROLLED OVER"];
const EXCEPTION_CHIPS = ["MISSING ST", "MISSING FORMS", "UNDERBILLED", "OVERBILLED", "UNASSIGNED", "TIME PENDING", "WO MISMATCH"];
const STATUS_CHIPS = ["SCHEDULED", "IN PROGRESS", "ON HOLD", "CLOSED"];

const SORT_OPTIONS = [
  { id: "createdAt", label: "Created" },
  { id: "code", label: "WO Number" },
  { id: "serviceDate", label: "Job Date" },
  { id: "status", label: "Status" },
  { id: "title", label: "Customer" },
];

function statusBadge(status?: string | null): {
  label: string;
  variant: DashboardBadgeVariant;
} {
  const s = (status ?? "DRAFT").toUpperCase();
  if (s === "COMPLETE") return { label: "Complete", variant: "success" };
  if (s === "IN_PROGRESS") return { label: "In Progress", variant: "offline" };
  if (s === "ON_HOLD") return { label: "On Hold", variant: "review" };
  if (s === "PENDING" || s === "NEEDS_REVIEW")
    return { label: s.replace(/_/g, " "), variant: "warning" };
  if (s === "ARCHIVED") return { label: "Cancelled", variant: "error" };
  return { label: s.replace(/_/g, " "), variant: "operations" };
}

function docsVariant(tone: string): DashboardBadgeVariant {
  if (tone === "muted") return "neutral";
  return tone === "pos" ? "success" : "error";
}

function billVariant(tone: string): DashboardBadgeVariant {
  if (tone === "pos") return "success";
  if (tone === "warn") return "warning";
  return "error";
}

function PlusIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function WarnTriangle() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M12 3l10 18H2L12 3z"
        stroke="#CAC897"
        strokeWidth="1.75"
        fill="none"
      />
      <path d="M12 10v4M12 16.5h.01" stroke="#CAC897" strokeWidth="1.75" strokeLinecap="round" />
    </svg>
  );
}

export function WorkOrdersPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const customerFilter =
    searchParams.get("customer")?.trim() ||
    searchParams.get("customerId")?.trim() ||
    "";
  const statusFilter = searchParams.get("status")?.trim() || "";

  const [query, setQuery] = useUrlSearch();
  const [sortField, setSortField] = React.useState("createdAt");
  const [sortDirection, setSortDirection] =
    React.useState<DashboardSortDirection>("desc");
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(25);
  const [rows, setRows] = React.useState<CrmOpsWorkOrderRow[]>([]);
  const [total, setTotal] = React.useState(0);
  const [loading, setLoading] = React.useState(true);
  const [reloadKey, setReloadKey] = React.useState(0);
  const [kpi, setKpi] = React.useState<CrmWorkOrderOpsKpi | null>(null);
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [hours, setHours] = React.useState<CrmHoursByPayCycle | null>(null);
  const [closeOpen, setCloseOpen] = React.useState(false);
  const [closeId, setCloseId] = React.useState<string | null>(null);
  const [cancelOpen, setCancelOpen] = React.useState(false);
  const [cancelId, setCancelId] = React.useState<string | null>(null);
  const [filterOpen, setFilterOpen] = React.useState(false);
  const [opsStatus, setOpsStatus] = React.useState<string[]>([]);
  const [dates, setDates] = React.useState<string[]>([]);
  const [exceptions, setExceptions] = React.useState<string[]>([]);
  const [draftStatus, setDraftStatus] = React.useState<string[]>([]);
  const [draftDates, setDraftDates] = React.useState<string[]>([]);
  const [draftExceptions, setDraftExceptions] = React.useState<string[]>([]);

  useSetHeaderActions(
    <div className="flex flex-wrap gap-2">
      <DashboardToolbarButton
        onClick={() => router.push("/operations/netsuite")}
      >
        Import Sync
      </DashboardToolbarButton>
      <DashboardToolbarButton
        variant="primary"
        leftIcon={<PlusIcon />}
        showChevron
        onClick={() => router.push("/operations/work-orders/new")}
      >
        Create Work Order
      </DashboardToolbarButton>
    </div>,
    [router],
  );

  const refresh = React.useCallback(() => setReloadKey((k) => k + 1), []);

  React.useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const [listRes, kpiRes] = await Promise.all([
          crmApi.listWorkOrders({
            q: query || undefined,
            page,
            pageSize,
            sort: sortField,
            direction: sortDirection,
            customerId: customerFilter || undefined,
            status: opsStatus.length
              ? opsStatus.map((item) => STATUS_API[item]).filter(Boolean).join(",")
              : statusFilter || undefined,
            dates: dates.length ? dates.join(",") : undefined,
            exceptions: exceptions.length ? exceptions.join(",") : undefined,
          }),
          crmApi.workOrdersOpsKpi(),
        ]);
        if (cancelled) return;
        const items = listRes.data?.items ?? [];
        setRows(items);
        setTotal(listRes.data?.total ?? items.length);
        setKpi(kpiRes.data);
        setSelectedId((prev) => prev ?? items[0]?.id ?? null);
      } catch (err) {
        if (!cancelled) {
          setRows([]);
          setTotal(0);
          toastApiError(err);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    query,
    page,
    pageSize,
    sortField,
    sortDirection,
    customerFilter,
    statusFilter,
    opsStatus,
    dates,
    exceptions,
    reloadKey,
  ]);

  React.useEffect(() => {
    if (!selectedId) {
      setHours(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const res = await crmApi.getWorkOrderHoursByPayCycle(selectedId);
        if (!cancelled) setHours(res.data);
      } catch {
        if (!cancelled) setHours(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedId]);

  const columns = React.useMemo<DashboardDataTableColumn<CrmOpsWorkOrderRow>[]>(
    () => [
      {
        id: "code",
        header: "WO Number",
        cell: (row) => (
          <span className="inline-flex items-center gap-1.5">
            {row.warning ? <WarnTriangle /> : null}
            <button
              type="button"
              className="font-sans text-[12px] uppercase text-[#A1A1AA] underline underline-offset-2"
              onClick={(e) => {
                e.stopPropagation();
                router.push(`/operations/work-orders/${row.id}`);
              }}
            >
              {row.code}
            </button>
          </span>
        ),
      },
      {
        id: "customer",
        header: "Customer",
        cell: (row) => (
          <span className="font-sans text-[12px] uppercase text-[#E4E4E7]">
            {row.customerName}
          </span>
        ),
      },
      {
        id: "location",
        header: "Location",
        cell: (row) => (
          <span className="max-w-[110px] truncate font-sans text-[12px] uppercase text-[#C8C8C8]">
            {row.locationShort}
          </span>
        ),
      },
      {
        id: "jobType",
        header: "Job Type",
        cell: (row) => (
          <span className="max-w-[90px] truncate font-sans text-[12px] uppercase text-[#C8C8C8]">
            {row.jobType}
          </span>
        ),
      },
      {
        id: "jobDate",
        header: "Job Date",
        cell: (row) => (
          <div>
            <p className="font-sans text-[12px] uppercase text-[#E4E4E7]">
              {row.jobDateLabel}
            </p>
            {row.jobDateMeta ? (
              <p className="mt-0.5 font-sans text-[12px] uppercase text-[#71717B]">
                {row.jobDateMeta}
              </p>
            ) : null}
          </div>
        ),
      },
      {
        id: "tech",
        header: "Assigned Tech",
        cell: (row) => (
          <div>
            <p className="font-sans text-[12px] uppercase text-[#E4E4E7]">
              {row.assignedTech}
            </p>
            <p className="mt-0.5 font-sans text-[12px] uppercase text-[#71717B]">
              {row.techStatus}
            </p>
          </div>
        ),
      },
      {
        id: "salesTicket",
        header: "Sales Ticket",
        cell: (row) =>
          row.salesTicketCode ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                router.push(`/operations/sales-tickets/${row.salesTicketId}`);
              }}
              className="font-sans text-[12px] uppercase text-[#E4E4E7] underline underline-offset-2 hover:text-white"
            >
              {row.salesTicketCode}
            </button>
          ) : (
            <DashboardBadge variant="error" pill>
              Missing
            </DashboardBadge>
          ),
      },
      {
        id: "docs",
        header: "Docs",
        cell: (row) => (
          <DashboardBadge variant={docsVariant(row.docsTone)} pill>
            {row.docsLabel}
          </DashboardBadge>
        ),
      },
      {
        id: "bill",
        header: "Bill",
        cell: (row) => (
          <DashboardBadge variant={billVariant(row.billTone)} pill>
            {row.billLabel}
          </DashboardBadge>
        ),
      },
      {
        id: "status",
        header: "Status",
        cell: (row) => {
          const b = statusBadge(row.status);
          return (
            <DashboardBadge variant={b.variant} pill>
              {b.label}
            </DashboardBadge>
          );
        },
      },
      {
        id: "actions",
        header: "",
        cell: (row) => (
          <DashboardRowActionMenu
            items={[
              {
                id: "open",
                label: "Open Job Packet",
                onSelect: () =>
                  router.push(`/operations/work-orders/${row.id}`),
              },
              {
                id: "hold",
                label: "Hold / Cancel",
                onSelect: () => {
                  setCloseId(row.id);
                  setCloseOpen(true);
                },
              },
              {
                id: "cancel",
                label: "Cancel Work Order",
                onSelect: () => {
                  setCancelId(row.id);
                  setCancelOpen(true);
                },
              },
            ]}
          />
        ),
      },
    ],
    [router],
  );

  const crossesCount = rows.filter((r) => r.crossesCycle).length;

  return (
    <CrmListLoadGate loading={loading} hasData={rows.length > 0 || !loading} error={null} onRetry={refresh} kpiCount={5}>
      <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
        {kpi ? (
          <DashboardStatGrid>
            <DashboardStatRow columns={5}>
              <DashboardStatCell
                title="Active"
                value={String(kpi.active)}
                meta={kpi.activeMeta}
                icon="lightning"
              />
              <DashboardStatCell
                title="Multi-Day Jobs"
                value={String(kpi.multiDayJobs)}
                meta={kpi.multiDayMeta}
                icon="document"
              />
              <DashboardStatCell
                title="Missing ST Link"
                value={String(kpi.missingStLink ?? 0)}
                meta={kpi.missingStLinkMeta ?? "ST link not found"}
                icon="alert"
              />
              <DashboardStatCell
                title="Missing Required Docs"
                value={String(kpi.missingReqDocs)}
                meta={kpi.missingDocsMeta}
                icon="folder"
              />
              <DashboardStatCell
                title="Payroll-Ready WOs"
                value={String(kpi.payrollReadyWos)}
                meta={kpi.payrollReadyMeta}
                icon="time"
              />
            </DashboardStatRow>
          </DashboardStatGrid>
        ) : null}

        <DashboardListToolbar
          search={
            <DashboardSearchInput
              placeholder="Search WO, customer, location…"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
            />
          }
          filters={
            <div className="flex flex-wrap items-center gap-2">
              <Popover open={filterOpen} onOpenChange={setFilterOpen}>
                <PopoverTrigger asChild>
                  <DashboardToolbarButton onClick={() => { setDraftStatus(opsStatus); setDraftDates(dates); setDraftExceptions(exceptions); }}>
                    Filter
                  </DashboardToolbarButton>
                </PopoverTrigger>
                <PopoverContent align="start" className="w-[340px] max-w-[calc(100vw-1rem)] bg-[#27272A] p-4">
                  <WorkOrderFilter
                    status={draftStatus}
                    dates={draftDates}
                    exceptions={draftExceptions}
                    onStatus={setDraftStatus}
                    onDates={setDraftDates}
                    onExceptions={setDraftExceptions}
                    onClose={() => setFilterOpen(false)}
                    onClear={() => { setDraftStatus([]); setDraftDates([]); setDraftExceptions([]); }}
                    onApply={() => { setOpsStatus(draftStatus); setDates(draftDates); setExceptions(draftExceptions); setPage(1); setFilterOpen(false); }}
                  />
                </PopoverContent>
              </Popover>
              {crossesCount > 0 ? (
                <span className="inline-flex items-center gap-1 rounded-md border-[0.5px] border-[#534A1E] bg-[#352E1B] px-2 py-1 font-sans text-[12px] uppercase text-[#CAC897]">
                  <WarnTriangle /> Crosses Cycle
                </span>
              ) : null}
            </div>
          }
          actions={
            <>
              <DashboardSortMenu
                options={SORT_OPTIONS}
                field={sortField}
                direction={sortDirection}
                onFieldChange={setSortField}
                onDirectionChange={setSortDirection}
                showDirectionInTrigger={false}
              />
              <DashboardToolbarButton
                onClick={() => router.push("/operations/sales-tickets")}
              >
                Review Exceptions
              </DashboardToolbarButton>
              <DashboardExportMenu
                items={[
                  {
                    id: "csv",
                    label: "Export current view · CSV",
                    onSelect: () => {
                      const header = [
                        "WO",
                        "Customer",
                        "Location",
                        "Job Type",
                        "Job Date",
                        "Tech",
                        "Status",
                      ];
                      const lines = rows.map((r) =>
                        [
                          r.code,
                          r.customerName,
                          r.locationName,
                          r.jobType,
                          r.jobDateLabel,
                          r.assignedTech,
                          r.status,
                        ]
                          .map((v) => `"${String(v).replace(/"/g, '""')}"`)
                          .join(","),
                      );
                      const blob = new Blob(
                        [[header.join(","), ...lines].join("\n")],
                        { type: "text/csv" },
                      );
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement("a");
                      a.href = url;
                      a.download = "work-orders.csv";
                      a.click();
                      URL.revokeObjectURL(url);
                    },
                  },
                ]}
              />
            </>
          }
        />

        {rows.length === 0 && !loading ? (
          <OpsWorkOrdersEmptyState />
        ) : (
          <>
            <DashboardDataTable
              columns={columns}
              rows={rows}
              getRowId={(row) => row.id}
              onRowClick={(row) => setSelectedId(row.id)}
            />
            <DashboardPagination
              page={page}
              pageSize={pageSize}
              total={total}
              onPageChange={setPage}
              onPageSizeChange={(size) => {
                setPageSize(size);
                setPage(1);
              }}
            />
          </>
        )}

        {hours && selectedId ? (
          <section className="rounded-lg border-[0.5px] border-[#27272A] bg-panel p-4 sm:p-5">
            <p className="font-sans text-[13px] font-normal uppercase text-[#E4E4E7]">
              Work Order Detail · Hours by Pay Cycle
            </p>
            <p className="mt-1 font-sans text-[12px] uppercase text-[#71717B]">
              {rows.find((r) => r.id === selectedId)?.code ?? selectedId}
            </p>
            <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-[1fr_auto_1fr]">
              {hours.cycles[0] ? (
                <CycleBlock cycle={hours.cycles[0]} />
              ) : (
                <p className="font-sans text-[12px] uppercase text-[#71717B]">
                  No cycle data
                </p>
              )}
              <div className="flex items-center justify-center">
                <div className="rounded-md border-[0.5px] border-dashed border-[#27272A] px-2 py-8 font-sans text-[12px] uppercase text-[#71717B]">
                  {hours.boundaryLabel}
                </div>
              </div>
              {hours.cycles[1] ? (
                <CycleBlock cycle={hours.cycles[1]} />
              ) : (
                <div />
              )}
            </div>
          </section>
        ) : null}

        <CloseRuleModal
          open={closeOpen}
          workOrderId={closeId}
          onClose={() => setCloseOpen(false)}
          onDone={refresh}
        />
        <CancelWorkOrderModal
          open={cancelOpen}
          workOrderId={cancelId}
          onClose={() => setCancelOpen(false)}
          onDone={refresh}
        />
      </div>
    </CrmListLoadGate>
  );
}

function CycleBlock({
  cycle,
}: {
  cycle: CrmHoursByPayCycle["cycles"][number];
}) {
  return (
    <div className="rounded-lg border-[0.5px] border-[#18181B] bg-[#161616] p-4">
      <div className="flex items-center justify-between gap-2">
        <p className="font-sans text-[12px] uppercase text-[#C8C8C8]">
          {cycle.label}
        </p>
        <p className="font-sans text-[16px] font-[590] uppercase text-[#E4E4E7]">
          {cycle.totalHours.toFixed(1)} HRS
        </p>
      </div>
      <div className="mt-3 h-2 overflow-hidden rounded-full bg-[#18181B]">
        <div
          className="h-full rounded-full bg-[#3D8B6E]"
          style={{ width: `${Math.min(100, cycle.totalHours * 2)}%` }}
        />
      </div>
      <ul className="mt-3 space-y-1">
        {cycle.days.map((d, i) => (
          <li
            key={`${d.date}-${i}`}
            className="font-sans text-[12px] uppercase text-[#71717B]"
          >
            {d.date} — {d.hours.toFixed(1)} HRS
          </li>
        ))}
      </ul>
    </div>
  );
}

function toggleChip(values: string[], value: string) {
  return values.includes(value) ? values.filter((item) => item !== value) : [...values, value];
}

function WorkOrderFilter({
  status,
  dates,
  exceptions,
  onStatus,
  onDates,
  onExceptions,
  onClose,
  onClear,
  onApply,
}: {
  status: string[];
  dates: string[];
  exceptions: string[];
  onStatus: (values: string[]) => void;
  onDates: (values: string[]) => void;
  onExceptions: (values: string[]) => void;
  onClose: () => void;
  onClear: () => void;
  onApply: () => void;
}) {
  return (
    <div>
      <p className="font-sans text-[13px] font-[590] uppercase text-[#E4E4E7]">Filter</p>
      <ChipGroup label="Operational status" options={STATUS_CHIPS} selected={status} onToggle={(value) => onStatus(toggleChip(status, value))} />
      <ChipGroup label="Date" options={DATE_CHIPS} selected={dates} onToggle={(value) => onDates(toggleChip(dates, value))} />
      <ChipGroup label="Exceptions" options={EXCEPTION_CHIPS} selected={exceptions} onToggle={(value) => onExceptions(toggleChip(exceptions, value))} />
      <div className="mt-4 flex items-center justify-between border-t-[0.5px] border-[#27272A] pt-3">
        <button type="button" onClick={onClear} className="font-sans text-[12px] uppercase text-[#E4E4E7]">Clear</button>
        <div className="flex gap-2">
          <button type="button" onClick={onClose} className="font-sans text-[12px] uppercase text-[#71717B]">Close</button>
          <button type="button" onClick={onApply} className="rounded-lg bg-[#3A3A3C] px-3 py-2 font-sans text-[12px] uppercase text-[#E4E4E7]">Apply filter</button>
        </div>
      </div>
    </div>
  );
}

function ChipGroup({ label, options, selected, onToggle }: { label: string; options: string[]; selected: string[]; onToggle: (value: string) => void }) {
  return (
    <div className="mt-4">
      <p className="font-sans text-[12px] uppercase text-[#71717B]">{label}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {options.map((option) => {
          const on = selected.includes(option);
          return (
            <button key={option} type="button" onClick={() => onToggle(option)} className={cn("rounded-full px-3 py-1 font-sans text-[12px] uppercase", on ? "bg-white text-black" : "bg-[#18181B] text-[#E4E4E7]")}>
              {option}
            </button>
          );
        })}
      </div>
    </div>
  );
}
