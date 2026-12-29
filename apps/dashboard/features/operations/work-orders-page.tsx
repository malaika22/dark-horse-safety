"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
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
  DashboardTableTruncatedText,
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
  type CrmOpsWorkOrderRow,
  type CrmWorkOrderOpsKpi,
} from "@/lib/crm-api";
import { jobLabelBadge } from "@/lib/job-label";
import { toastApiError } from "@/lib/toast";
import {
  useSetHeaderActions,
} from "@/features/app-shell/header-actions-context";
import { dayText, rangeText } from "@/features/dashboard/period-picker";
import { CrmListLoadGate } from "@/features/crm/crm-list-skeleton";
import { OpsWorkOrdersEmptyState } from "@/features/operations/operations-states";
import { CloseRuleModal, CancelWorkOrderModal } from "@/features/operations/work-order-modals";
import {
  useDebouncedValue,
  useRememberListUrl,
  useUrlParams,
  useUrlReady,
  useUrlSearch,
} from "@/lib/use-url-search";
import { useSession } from "@/features/app-shell/session-context";
import type { CrmHoursByPayCycle } from "@/lib/crm-api";

// Chip labels use the Status badge's wording (statusBadge below).
const STATUS_API: Record<string, string> = {
  DRAFT: "DRAFT",
  OPEN: "OPEN",
  "IN PROGRESS": "IN_PROGRESS",
  "ON HOLD": "ON_HOLD",
  COMPLETE: "COMPLETE",
  "NO PAPERWORK ON FILE": "NO_PAPERWORK",
  SCHEDULED: "SCHEDULED",
  CANCELLED: "ARCHIVED",
};
const DATE_CHIPS = ["TODAY", "THIS WEEK", "FUTURE", "MULTI-DAY", "ROLLED OVER"];
const EXCEPTION_CHIPS = ["MISSING ST", "MISSING FORMS", "UNDERBILLED", "UNASSIGNED", "TIME PENDING", "WO MISMATCH"];
const STATUS_CHIPS = Object.keys(STATUS_API);
const API_STATUS_CHIP = Object.fromEntries(Object.entries(STATUS_API).map(([chip, api]) => [api, chip]));

// Filters, sort and page live in the URL (refresh, Back and shared links keep them). `status` holds API statuses,
// `dates` / `exceptions` the chip names, comma-separated (e.g. ?exceptions=MISSING ST,MISSING FORMS).
// Job date by default: imported jobs were all created on the import day.
const URL_DEFAULTS = {
  status: "", dates: "", exceptions: "", customerId: "", locationId: "", from: "", to: "", rep: "",
  sort: "serviceDate", dir: "desc", page: "1", pageSize: "25",
};
const csv = (v: string) => v.split(",").map((s) => s.trim()).filter(Boolean);

const SORT_OPTIONS = [
  { id: "createdAt", label: "Created" },
  { id: "code", label: "WO Number" },
  { id: "serviceDate", label: "Job Date" },
  { id: "status", label: "Status" },
  { id: "customer", label: "Customer" },
];

function statusBadge(row: Pick<CrmOpsWorkOrderRow, "status" | "jobLabel">): {
  label: string;
  variant: DashboardBadgeVariant;
} {
  const label = jobLabelBadge(row);
  if (label) return label;
  const s = (row.status ?? "DRAFT").toUpperCase();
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

/** Why a row has the warning triangle (the API sets `warning` from these three). */
function warningReason(row: { crossesCycle: boolean; docsTone: string; closeoutTone: string }) {
  return [
    row.crossesCycle && "Crosses pay cycles",
    row.docsTone === "neg" && "Required forms missing",
    row.closeoutTone === "warn" && "Closeout not reviewed",
  ]
    .filter(Boolean)
    .join(" · ");
}

export function WorkOrdersPage() {
  const router = useRouter();
  const { user } = useSession();
  // Writes are for admins and supervisors (the API refuses others).
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  useRememberListUrl();
  const urlReady = useUrlReady();
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  // The API filters by customer id; a `customer` name param would be rejected (400).
  const customerFilter = url.customerId.trim();
  const locationFilter = url.locationId.trim();

  const [query, setQuery] = useUrlSearch();
  const debouncedQuery = useDebouncedValue(query.trim());
  const sortField = url.sort;
  const sortDirection: DashboardSortDirection = url.dir === "asc" ? "asc" : "desc";
  const setSortField = (sort: string) => setUrl({ sort, page: "1" });
  const setSortDirection = (dir: DashboardSortDirection) => setUrl({ dir, page: "1" });
  const page = Math.max(1, Number(url.page) || 1);
  const pageSize = Number(url.pageSize) || 25;
  const setPage = (p: number) => setUrl({ page: String(p) });
  const opsStatus = React.useMemo(() => csv(url.status).map((s) => API_STATUS_CHIP[s] ?? s), [url.status]);
  const dates = React.useMemo(() => csv(url.dates), [url.dates]);
  const exceptions = React.useMemo(() => csv(url.exceptions), [url.exceptions]);
  const activeFilterCount =
    opsStatus.length + dates.length + exceptions.length + (customerFilter ? 1 : 0) + (locationFilter ? 1 : 0) +
    (url.from || url.to ? 1 : 0) + (url.rep ? 1 : 0);
  const clearFilters = () => {
    setUrl({ status: "", dates: "", exceptions: "", customerId: "", locationId: "", from: "", to: "", rep: "", page: "1" });
    setQuery("");
  };
  const [rows, setRows] = React.useState<CrmOpsWorkOrderRow[]>([]);
  const [total, setTotal] = React.useState(0);
  const [loading, setLoading] = React.useState(true);
  const [reloadKey, setReloadKey] = React.useState(0);
  const [kpi, setKpi] = React.useState<CrmWorkOrderOpsKpi | null>(null);
  const [closeOpen, setCloseOpen] = React.useState(false);
  const [closeId, setCloseId] = React.useState<string | null>(null);
  const [cancelOpen, setCancelOpen] = React.useState(false);
  const [cancelId, setCancelId] = React.useState<string | null>(null);
  const [filterOpen, setFilterOpen] = React.useState(false);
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
      {canManage ? (
        <DashboardToolbarButton
          variant="primary"
          leftIcon={<PlusIcon />}
          onClick={() => router.push("/operations/work-orders/new")}
        >
          Create Work Order
        </DashboardToolbarButton>
      ) : null}
    </div>,
    [router, canManage],
  );

  const refresh = React.useCallback(() => setReloadKey((k) => k + 1), []);

  React.useEffect(() => {
    // The first render may still read the previous page's URL: wait for this page's filters.
    if (!urlReady) return;
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const [listRes, kpiRes] = await Promise.all([
          crmApi.listWorkOrders({
            q: debouncedQuery || undefined,
            page,
            pageSize,
            sort: sortField,
            direction: sortDirection,
            customerId: customerFilter || undefined,
            locationId: locationFilter || undefined,
            from: url.from || undefined,
            to: url.to || undefined,
            rep: url.rep || undefined,
            status: url.status || undefined,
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
    urlReady,
    debouncedQuery,
    page,
    pageSize,
    sortField,
    sortDirection,
    customerFilter,
    locationFilter,
    url.from,
    url.to,
    url.rep,
    url.status,
    dates,
    exceptions,
    reloadKey,
  ]);


  const columns = React.useMemo<DashboardDataTableColumn<CrmOpsWorkOrderRow>[]>(
    () => [
      {
        id: "code",
        header: "WO Number",
        className: "min-w-[110px] max-w-[120px]",
        cell: (row) => (
          <span className="inline-flex items-center gap-1.5">
            {row.warning ? (
              <span role="img" title={warningReason(row)} aria-label={`Warning: ${warningReason(row)}`} className="inline-flex">
                <WarnTriangle />
              </span>
            ) : null}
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
        className: "min-w-[90px] max-w-[110px]",
        cell: (row) => (
          <DashboardTableTruncatedText className="font-sans text-[12px] uppercase text-[#E4E4E7]">
            {row.customerName}
          </DashboardTableTruncatedText>
        ),
      },
      {
        id: "location",
        header: "Location",
        className: "min-w-[80px] max-w-[120px]",
        cell: (row) =>
          row.locationLinked === false && row.locationName !== "—" ? (
            // The client's own site text: not in the location list.
            <span title="Client's location name · not in the location list" className="block">
              <DashboardTableTruncatedText className="font-sans text-[12px] uppercase italic text-[#A1A1AA]">
                {row.locationName}
              </DashboardTableTruncatedText>
            </span>
          ) : (
            <DashboardTableTruncatedText className="font-sans text-[12px] uppercase text-[#C8C8C8]">
              {row.locationName}
            </DashboardTableTruncatedText>
          ),
      },
      {
        id: "jobType",
        header: "Job Type",
        className: "min-w-[70px] max-w-[100px]",
        cell: (row) => (
          <DashboardTableTruncatedText className="font-sans text-[12px] uppercase text-[#C8C8C8]">
            {row.jobType}
          </DashboardTableTruncatedText>
        ),
      },
      {
        id: "jobDate",
        header: "Job Date",
        className: "min-w-[80px] max-w-[90px]",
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
        className: "min-w-[90px] max-w-[100px]",
        cell: (row) => (
          <div title={row.techUnconfirmed ? "Client's technician name · not matched to an employee" : undefined}>
            <DashboardTableTruncatedText
              className={cn(
                "font-sans text-[12px] uppercase",
                row.techUnconfirmed ? "italic text-[#A1A1AA]" : "text-[#E4E4E7]",
              )}
            >
              {row.assignedTech}
            </DashboardTableTruncatedText>
            <p className="mt-0.5 font-sans text-[12px] uppercase text-[#71717B]">
              {row.techStatus}
            </p>
          </div>
        ),
      },
      {
        id: "salesTicket",
        header: "Sales Ticket",
        className: "min-w-[90px] max-w-[100px]",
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
              {row.salesTicketNumber ? (
                <span className="block text-[11px] text-[#71717B] no-underline">#{row.salesTicketNumber}</span>
              ) : null}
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
        className: "min-w-[110px] max-w-[120px]",
        cell: (row) => (
          <DashboardBadge variant={docsVariant(row.docsTone)} pill>
            {row.docsLabel}
          </DashboardBadge>
        ),
      },
      {
        id: "bill",
        header: "Bill",
        className: "min-w-[100px] max-w-[120px]",
        cell: (row) => (
          <DashboardBadge variant={billVariant(row.billTone)} pill>
            {row.billLabel}
          </DashboardBadge>
        ),
      },
      {
        id: "status",
        header: "Status",
        className: "min-w-[100px] max-w-[190px]",
        cell: (row) => {
          const b = statusBadge(row);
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
        cell: (row) => {
          // Completed / cancelled jobs (all client history) are read-only; writes are for managers.
          const writable = canManage && row.status !== "COMPLETE" && row.status !== "ARCHIVED";
          return (
            <DashboardRowActionMenu
              items={[
                {
                  id: "open",
                  label: "Open Job Packet",
                  onSelect: () =>
                    router.push(`/operations/work-orders/${row.id}`),
                },
                ...(writable
                  ? [
                      {
                        id: "hold",
                        label: "Hold…",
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
                    ]
                  : []),
              ]}
            />
          );
        },
      },
    ],
    [router, canManage],
  );

  const warningCount = rows.filter((r) => r.warning).length;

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
                title="Missing Docs"
                value={String(kpi.missingReqDocs)}
                meta={kpi.missingDocsMeta}
                icon="folder"
              />
              <DashboardStatCell
                title="Payroll-Ready"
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
                if (page !== 1) setPage(1);
              }}
            />
          }
          filters={
            <div className="flex flex-wrap items-center gap-2">
              <Popover open={filterOpen} onOpenChange={setFilterOpen}>
                <PopoverTrigger asChild>
                  <DashboardToolbarButton onClick={() => { setDraftStatus(opsStatus); setDraftDates(dates); setDraftExceptions(exceptions); }}>
                    {activeFilterCount ? `Filter · ${activeFilterCount}` : "Filter"}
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
                    onApply={() => {
                      setUrl({
                        status: draftStatus.map((item) => STATUS_API[item] ?? item).join(","),
                        dates: draftDates.join(","),
                        exceptions: draftExceptions.join(","),
                        page: "1",
                      });
                      setFilterOpen(false);
                    }}
                  />
                </PopoverContent>
              </Popover>
              {customerFilter ? (
                <FilterChip label="Customer filter" onClear={() => setUrl({ customerId: "", page: "1" })} />
              ) : null}
              {locationFilter ? (
                <FilterChip label="Location filter" onClear={() => setUrl({ locationId: "", page: "1" })} />
              ) : null}
              {url.from || url.to ? (
                <FilterChip
                  label={`Job date: ${url.from && url.to ? rangeText({ from: url.from, to: url.to }) : url.from ? `from ${dayText(url.from)}` : `up to ${dayText(url.to)}`}`}
                  onClear={() => setUrl({ from: "", to: "", page: "1" })}
                />
              ) : null}
              {url.rep ? <FilterChip label={`Rep's customers: ${/^[0-9a-f-]{36}$/.test(url.rep) ? "one rep" : url.rep}`} onClear={() => setUrl({ rep: "", page: "1" })} /> : null}
              {warningCount > 0 ? (
                // A key, not a filter: plain text, no chip.
                <span className="inline-flex items-center gap-1 font-sans text-[12px] uppercase text-[#71717B]">
                  <WarnTriangle /> = crosses pay cycles, forms missing or closeout not reviewed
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
                    label: "Export this page · CSV",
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
                          statusBadge(r).label,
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
          <OpsWorkOrdersEmptyState
            query={query}
            filtersActive={activeFilterCount > 0}
            onClearFilters={clearFilters}
            onCreate={canManage ? () => router.push("/operations/work-orders/new") : undefined}
          />
        ) : (
          <>
            {/* Old rows stay readable but dimmed while the next page loads. */}
            <div aria-busy={loading} className={cn("transition-opacity", loading && "pointer-events-none opacity-50")}>
              <DashboardDataTable
                columns={columns}
                rows={rows}
                getRowId={(row) => row.id}
                onRowClick={(row) => router.push(`/operations/work-orders/${row.id}`)}
                rowHref={(row) => `/operations/work-orders/${row.id}`}
              />
            </div>
            <DashboardPagination
              page={page}
              pageSize={pageSize}
              total={total}
              onPageChange={setPage}
              onPageSizeChange={(size) => setUrl({ pageSize: String(size), page: "1" })}
            />
            {/* The hours-by-cycle panel is only for a job that really crosses a pay-cycle boundary. */}
            <PayCyclePanel row={rows.find((r) => r.crossesCycle)} />
          </>
        )}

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


function FilterChip({ label, onClear }: { label: string; onClear: () => void }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border-[0.5px] border-[#27272A] bg-[#18181B] px-2.5 py-1 font-sans text-[12px] uppercase text-[#E4E4E7]">
      {label}
      <button type="button" aria-label={`Clear ${label.toLowerCase()}`} onClick={onClear} className="text-[#71717B] hover:text-[#E4E4E7]">
        ×
      </button>
    </span>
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

/** Figma "Work order detail · hours by pay cycle" panel under the table. */
function PayCyclePanel({ row }: { row?: CrmOpsWorkOrderRow }) {
  const [data, setData] = React.useState<CrmHoursByPayCycle | null>(null);
  const id = row?.id;
  React.useEffect(() => {
    if (!id) return;
    let cancelled = false;
    crmApi
      .getWorkOrderHoursByPayCycle(id)
      .then((res) => !cancelled && setData(res.data))
      .catch(() => !cancelled && setData(null));
    return () => {
      cancelled = true;
    };
  }, [id]);
  if (!row || !data?.cycles?.length) return null;
  const tones = ["#05DF72", "#51A2FF", "#FFB900"];
  return (
    <section className="rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] p-4">
      <p className="font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]">Work order detail · hours by pay cycle</p>
      <p className="mt-1 font-sans text-[12px] uppercase leading-4 text-[#71717B]">
        {row.code} · Rule: hours land in the cycle containing the day worked
      </p>
      <div className="mt-4 flex flex-wrap items-stretch gap-3">
        {data.cycles.map((c, i) => (
          <React.Fragment key={c.id}>
            {i > 0 ? (
              <div className="flex flex-col items-center justify-center gap-1 px-1">
                <span className="h-full w-px border-l border-dashed border-[#FFB900]" />
                <span className="font-sans text-[10px] uppercase text-[#FFB900]">Boundary</span>
              </div>
            ) : null}
            <div className="min-w-[240px] flex-1 rounded-lg border-[0.5px] border-[#27272A] bg-[#09090B] p-3">
              <div className="flex items-center justify-between gap-2 font-sans text-[13px] uppercase">
                <span className="text-[#E4E4E7]">{c.label}</span>
                <span style={{ color: tones[i % tones.length] }}>{c.totalHours.toFixed(1)} hrs</span>
              </div>
              <p className="mt-1 font-sans text-[12px] uppercase leading-4 text-[#71717B]">
                {c.days.map((d) => `${d.date} · ${d.hours.toFixed(1)} hrs`).join("   ")}
              </p>
            </div>
          </React.Fragment>
        ))}
      </div>
    </section>
  );
}
