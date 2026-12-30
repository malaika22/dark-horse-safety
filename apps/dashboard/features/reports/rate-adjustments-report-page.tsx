"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DashboardSelect,
  DashboardDataTable,
  DashboardDrawer,
  DashboardExportMenu,
  DashboardListToolbar,
  DashboardSearchInput,
  DashboardSortMenu,
  DashboardStatCell,
  DashboardStatGrid,
  DashboardStatRow,
  DashboardToolbarButton,
  DashboardToolbarIcons,
  cn,
  type DashboardDataTableColumn,
  type DashboardSortDirection,
  DashboardDateRange,
} from "@dark-horse-safety/ui";
import {
  reportsApi,
  type RateAdjustmentsOptions,
  type RateAdjustmentsReport,
  type RateAdjustmentsRow,
} from "@/lib/reports-api";
import { downloadCsv } from "@/lib/crm-api";
import { toastApiError } from "@/lib/toast";
import {
  useSetHeaderActions,
  useSetHeaderBreadcrumb,
} from "@/features/app-shell/header-actions-context";
import { PayrollPrimaryButton } from "@/features/hr/payroll-resolve-modals";
import {
  OpsLoadFailedState,
  OpsLoadingListState,
} from "@/features/operations/operations-states";
import { RecordEmpty, RecordLink } from "@/features/records/record-parts";
import { useUrlSearch } from "@/lib/use-url-search";
import { formatYardDate } from "@/lib/yard-time";

type Filters = {
  customerId: string;
  adjustedById: string;
  from: string;
  to: string;
  deltaThreshold: string;
};

const EMPTY_FILTERS: Filters = {
  customerId: "",
  adjustedById: "",
  from: "",
  to: "",
  deltaThreshold: "",
};

const SORT_OPTIONS = [
  { id: "date", label: "Date" },
  { id: "delta", label: "Amount" },
  { id: "customer", label: "Customer" },
  { id: "ticket", label: "Ticket" },
];

const fieldClass =
  "h-9 w-full min-w-[140px] appearance-none rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[13px] uppercase text-[#E4E4E7] outline-none";

function FilterCheckIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M5.5 12.5l4 4L18.5 7.5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function PlusTicketIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M12 5v14M5 12h14"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

function deltaToneClass(tone: string) {
  if (tone === "neg") return "text-[#E8A0A0]";
  if (tone === "pos") return "text-[#ACEBCE]";
  return "text-[#E4E4E7]";
}

const TEXT = "font-sans text-[13px] leading-5 text-[#D4D4D8]";

function RateAdjustmentsFiltersDrawer({
  open,
  onClose,
  draft,
  onChange,
  options,
  onApply,
  onClearAll,
}: {
  open: boolean;
  onClose: () => void;
  draft: Filters;
  onChange: (next: Filters) => void;
  options: RateAdjustmentsOptions | null;
  onApply: () => void;
  onClearAll: () => void;
}) {
  return (
    <DashboardDrawer
      open={open}
      onClose={onClose}
      title="Filters"
      widthClassName="max-w-[380px]"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <DashboardToolbarButton onClick={onClose}>Close</DashboardToolbarButton>
          <div className="flex gap-2">
            <DashboardToolbarButton onClick={onClearAll}>
              Clear All
            </DashboardToolbarButton>
            <PayrollPrimaryButton onClick={onApply}>Apply</PayrollPrimaryButton>
          </div>
        </div>
      }
    >
      <div className="space-y-4 px-5 py-4">
        <div className="flex items-start justify-between gap-3">
          <span className="shrink-0 pt-2 font-sans text-[12px] font-normal uppercase text-[#E4E4E7]">
            Date Range
          </span>
          <DashboardDateRange label="Date" from={draft.from} to={draft.to} onChange={(range) => onChange({ ...draft, ...range })} />
        </div>

        <label className="flex items-center justify-between gap-3">
          <span className="shrink-0 font-sans text-[12px] font-normal uppercase text-[#E4E4E7]">
            Customer
          </span>
          <DashboardSelect
            className={cn(fieldClass, "max-w-[220px]")}
            value={draft.customerId}
            onChange={(e) =>
              onChange({ ...draft, customerId: e.target.value })
            }
          >
            {(options?.customers ?? [{ value: "", label: "Any" }]).map((o) => (
              <option key={o.value || "any"} value={o.value}>
                {o.label}
              </option>
            ))}
          </DashboardSelect>
        </label>

        <label className="flex items-center justify-between gap-3">
          <span className="shrink-0 font-sans text-[12px] font-normal uppercase text-[#E4E4E7]">
            Made by
          </span>
          <DashboardSelect
            className={cn(fieldClass, "max-w-[220px]")}
            value={draft.adjustedById}
            onChange={(e) =>
              onChange({ ...draft, adjustedById: e.target.value })
            }
          >
            {(options?.adjustedBy ?? [{ value: "", label: "Any" }]).map(
              (o) => (
                <option key={o.value || "any"} value={o.value}>
                  {o.label}
                </option>
              ),
            )}
          </DashboardSelect>
        </label>

        <label className="flex items-center justify-between gap-3">
          <span className="max-w-[120px] shrink-0 font-sans text-[12px] font-normal uppercase leading-snug text-[#E4E4E7]">
            Amount of at least
          </span>
          <DashboardSelect
            className={cn(fieldClass, "max-w-[220px]")}
            value={draft.deltaThreshold}
            onChange={(e) =>
              onChange({ ...draft, deltaThreshold: e.target.value })
            }
          >
            {(
              options?.deltaThresholds ?? [{ value: "", label: "Any" }]
            ).map((o) => (
              <option key={o.value || "any"} value={o.value}>
                {o.label}
              </option>
            ))}
          </DashboardSelect>
        </label>
      </div>
    </DashboardDrawer>
  );
}

export function RateAdjustmentsReportPage() {
  const router = useRouter();
  const [q, setQ] = useUrlSearch();
  const [filters, setFilters] = React.useState<Filters>(EMPTY_FILTERS);
  const [draft, setDraft] = React.useState<Filters>(EMPTY_FILTERS);
  const [filterOpen, setFilterOpen] = React.useState(false);
  const [sortField, setSortField] = React.useState("date");
  const [sortDirection, setSortDirection] =
    React.useState<DashboardSortDirection>("desc");
  const [options, setOptions] = React.useState<RateAdjustmentsOptions | null>(
    null,
  );
  const [report, setReport] = React.useState<RateAdjustmentsReport | null>(
    null,
  );
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [reloadKey, setReloadKey] = React.useState(0);

  useSetHeaderBreadcrumb("Report / Ticket Adjustments");
  useSetHeaderActions(
    <PayrollPrimaryButton
      className="gap-1.5"
      onClick={() => router.push("/operations/sales-tickets")}
    >
      <PlusTicketIcon />
      Open Ticket
    </PayrollPrimaryButton>,
    [router],
  );

  const refresh = React.useCallback(() => setReloadKey((k) => k + 1), []);

  const queryParams = React.useMemo(
    () => ({
      q: q || undefined,
      customerId: filters.customerId || undefined,
      adjustedById: filters.adjustedById || undefined,
      from: filters.from || undefined,
      to: filters.to || undefined,
      deltaThreshold: filters.deltaThreshold
        ? Number(filters.deltaThreshold)
        : undefined,
      sort: sortField as "date" | "delta" | "customer" | "ticket",
      direction: sortDirection,
    }),
    [q, filters, sortField, sortDirection],
  );

  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await reportsApi.rateAdjustmentsOptions();
        if (!cancelled) setOptions(res.data);
      } catch (err) {
        if (!cancelled) toastApiError(err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  React.useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    void (async () => {
      try {
        const res = await reportsApi.rateAdjustments(queryParams);
        if (!cancelled) setReport(res.data);
      } catch (err) {
        if (!cancelled) {
          setLoadError("Couldn't load the ticket adjustments report.");
          setReport(null);
          toastApiError(err);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [queryParams, reloadKey]);

  const filtersActive = Boolean(
    filters.customerId ||
      filters.adjustedById ||
      filters.from ||
      filters.to ||
      filters.deltaThreshold,
  );

  async function runExport() {
    try {
      const res = await reportsApi.rateAdjustmentsExport(queryParams);
      downloadCsv(res.data.csv, res.data.filename);
    } catch (err) {
      toastApiError(err);
    }
  }

  const columns = React.useMemo<
    DashboardDataTableColumn<RateAdjustmentsRow>[]
  >(
    () => [
      {
        id: "date",
        header: "Date",
        cell: (row) => (
          <span className="font-sans text-[12px] uppercase text-[#C8C8C8]">
            {row.dateLabel}
          </span>
        ),
      },
      {
        id: "ticket",
        header: "Ticket",
        cell: (row) => (
          <RecordLink href={`/operations/sales-tickets/${row.ticketId}`} className="whitespace-nowrap text-[13px]">{row.ticketCode}</RecordLink>
        ),
      },
      {
        id: "customer",
        header: "Customer",
        cell: (row) => <RecordLink href={`/crm/accounts/${row.customerId}`} className="text-[13px]">{row.customerName}</RecordLink>,
      },
      { id: "tech", header: "Technician", cell: (row) => <span className={TEXT}>{row.technician}</span> },
      { id: "kind", header: "Type", cell: (row) => <span className={TEXT}>{row.kind}</span> },
      {
        id: "delta",
        header: "Amount",
        cell: (row) => <span className={cn("whitespace-nowrap font-sans text-[13px] tabular-nums", row.takenOffAt ? "text-[#A1A1AA] line-through" : deltaToneClass(row.deltaTone))}>{row.deltaLabel}</span>,
      },
      { id: "reason", header: "Reason", cell: (row) => <span className={cn(TEXT, "block max-w-[320px] whitespace-normal break-words")}>{row.reason}</span> },
      { id: "by", header: "Made by", cell: (row) => <span className={TEXT}>{row.adjustedBy}</span> },
      {
        id: "takenOff",
        header: "Taken off",
        cell: (row) => <span className={TEXT}>{row.takenOffAt ? `${formatYardDate(row.takenOffAt)}${row.takenOffBy ? `, ${row.takenOffBy}` : ""}` : ""}</span>,
      },
    ],
    [],
  );

  if (loading && !report) {
    return (
      <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
        <OpsLoadingListState rows={6} />
      </div>
    );
  }

  if (loadError && !report) {
    return (
      <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
        <OpsLoadFailedState description={loadError} onRetry={() => refresh()} />
      </div>
    );
  }

  if (!report) return null;

  const kpis = report.kpis;

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <DashboardStatGrid>
        <DashboardStatRow columns={4}>
          <DashboardStatCell
            title="Adjustments This Cycle"
            value={String(kpis.adjustmentsThisCycle)}
            meta={kpis.adjustmentsMeta}
            icon="lightning"
          />
          <DashboardStatCell
            title="Total Dollar Impact"
            value={kpis.totalDollarImpactLabel}
            meta={kpis.totalDollarImpactMeta}
            icon="document"
          />
          <DashboardStatCell
            title="Largest Adjustment"
            value={kpis.largestAdjustmentLabel}
            meta={kpis.largestAdjustmentMeta}
            icon="alert"
          />
          <DashboardStatCell
            title="Most Adjustments By"
            value={kpis.mostAdjustmentsBy}
            meta={kpis.mostAdjustmentsMeta}
            icon="folder"
          />
        </DashboardStatRow>
      </DashboardStatGrid>

      <DashboardListToolbar
        search={
          <DashboardSearchInput
            placeholder="Search ticket, customer, tech…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        }
        filters={
          <DashboardToolbarButton
            leftIcon={<DashboardToolbarIcons.Filter className="shrink-0" />}
            rightIcon={
              filtersActive ? (
                <FilterCheckIcon />
              ) : undefined
            }
            onClick={() => {
              setDraft(filters);
              setFilterOpen(true);
            }}
          >
            Filter
          </DashboardToolbarButton>
        }
        actions={
          <>
            <DashboardSortMenu
              options={SORT_OPTIONS}
              field={sortField}
              direction={sortDirection}
              onFieldChange={setSortField}
              onDirectionChange={setSortDirection}
              directionFormat="long"
            />
            <DashboardExportMenu
              items={[
                {
                  id: "view-csv",
                  label: "Export current view • CSV",
                  onSelect: () => void runExport(),
                },
                {
                  id: "all-csv",
                  label: "Export all • CSV",
                  onSelect: () => void runExport(),
                },
              ]}
            />
          </>
        }
      />

      {report.rows.length === 0 ? (
        <RecordEmpty
          title={q || filtersActive ? "Nothing matches this search" : "No office lines on sales tickets yet"}
          later={q || filtersActive ? undefined : "A discount or correction the office puts on a sales ticket shows here, also after it was taken off."}
        />
      ) : (
        <DashboardDataTable
          columns={columns}
          rows={report.rows}
          getRowId={(row) => row.id}
        />
      )}

      <RateAdjustmentsFiltersDrawer
        open={filterOpen}
        onClose={() => setFilterOpen(false)}
        draft={draft}
        onChange={setDraft}
        options={options}
        onApply={() => {
          setFilters(draft);
          setFilterOpen(false);
        }}
        onClearAll={() => {
          setDraft(EMPTY_FILTERS);
          setFilters(EMPTY_FILTERS);
          setFilterOpen(false);
        }}
      />
    </div>
  );
}
