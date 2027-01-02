"use client";

import * as React from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import {
  DashboardPanel,
  DashboardSelect,
  DashboardDrawer,
  DashboardToolbarButton,
  cn,
  DashboardDateRange,
} from "@dark-horse-safety/ui";
import {
  reportsApi,
  type QuoteVarianceOptions,
  type QuoteVarianceReport,
} from "@/lib/reports-api";
import { toastApiError } from "@/lib/toast";
import { PayrollPrimaryButton } from "@/features/hr/payroll-resolve-modals";
import { OpsLoadFailedState } from "@/features/operations/operations-states";
import { RecordLink } from "@/features/records/record-parts";
import { ChartBones, FactBones, HeadingBones, Skeleton, TableBones, ToolbarBones } from "@/features/loading/skeletons";

type Filters = {
  customerId: string;
  repId: string;
  from: string;
  to: string;
  varianceThreshold: string;
};

const EMPTY_FILTERS: Filters = {
  customerId: "",
  repId: "",
  from: "",
  to: "",
  varianceThreshold: "",
};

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

function toneClass(tone: string) {
  if (tone === "neg") return "text-[#E8A0A0]";
  if (tone === "pos") return "text-[#ACEBCE]";
  return "text-[#E4E4E7]";
}

function QuoteVarianceFiltersDrawer({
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
  options: QuoteVarianceOptions | null;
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
        <label className="flex items-center justify-between gap-3">
          <span className="shrink-0 font-sans text-[12px] font-normal uppercase text-[#A1A1AA]">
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
          <span className="shrink-0 font-sans text-[12px] font-normal uppercase text-[#A1A1AA]">
            Rep
          </span>
          <DashboardSelect
            className={cn(fieldClass, "max-w-[220px]")}
            value={draft.repId}
            onChange={(e) => onChange({ ...draft, repId: e.target.value })}
          >
            {(options?.reps ?? [{ value: "", label: "Any" }]).map((o) => (
              <option key={o.value || "any"} value={o.value}>
                {o.label}
              </option>
            ))}
          </DashboardSelect>
        </label>

        <div className="flex items-start justify-between gap-3">
          <span className="shrink-0 pt-2 font-sans text-[12px] font-normal uppercase text-[#A1A1AA]">
            Date Range
          </span>
          <DashboardDateRange label="Date" from={draft.from} to={draft.to} onChange={(range) => onChange({ ...draft, ...range })} />
        </div>

        <label className="flex items-center justify-between gap-3">
          <span className="max-w-[120px] shrink-0 font-sans text-[12px] font-normal uppercase leading-snug text-[#A1A1AA]">
            Variance Above Threshold
          </span>
          <DashboardSelect
            className={cn(fieldClass, "max-w-[220px]")}
            value={draft.varianceThreshold}
            onChange={(e) =>
              onChange({ ...draft, varianceThreshold: e.target.value })
            }
          >
            {(
              options?.varianceThresholds ?? [{ value: "", label: "Any" }]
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

export function QuoteVarianceReportPage() {
  const router = useRouter();
  const [filters, setFilters] = React.useState<Filters>(EMPTY_FILTERS);
  const [draft, setDraft] = React.useState<Filters>(EMPTY_FILTERS);
  const [filterOpen, setFilterOpen] = React.useState(false);
  const [options, setOptions] = React.useState<QuoteVarianceOptions | null>(
    null,
  );
  const [report, setReport] = React.useState<QuoteVarianceReport | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [reloadKey, setReloadKey] = React.useState(0);

  const refresh = React.useCallback(() => setReloadKey((k) => k + 1), []);

  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await reportsApi.quoteVarianceOptions();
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
        const res = await reportsApi.quoteVariance({
          customerId: filters.customerId || undefined,
          repId: filters.repId || undefined,
          from: filters.from || undefined,
          to: filters.to || undefined,
          varianceThreshold: filters.varianceThreshold
            ? Number(filters.varianceThreshold)
            : undefined,
        });
        if (!cancelled) setReport(res.data);
      } catch (err) {
        if (!cancelled) {
          setLoadError("Couldn't load quote variance report.");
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
  }, [filters, reloadKey]);

  const filtersActive = Boolean(
    filters.customerId ||
      filters.repId ||
      filters.from ||
      filters.to ||
      filters.varianceThreshold,
  );

  if (loading && !report) return (
      <Skeleton what="the quote variance report" look="page">
        <DashboardPanel className="space-y-6 p-4 sm:p-6">
          <ToolbarBones search={false} />
          <HeadingBones />
          <FactBones count={4} className="md:grid-cols-4" />
          <ChartBones />
          <TableBones cols={8} bare />
        </DashboardPanel>
      </Skeleton>
    );

  if (loadError && !report) {
    return (
      <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
        <OpsLoadFailedState description={loadError} onRetry={() => refresh()} />
      </div>
    );
  }

  if (!report) return null;

  return (
    <div className="overflow-x-hidden bg-[#09090B] p-5">
      <div className="w-full rounded-lg border-[0.5px] border-[#27272A] bg-panel p-4 sm:p-6">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <DashboardToolbarButton onClick={() => router.push("/reports")}>
            Cancel
          </DashboardToolbarButton>
          <DashboardToolbarButton
            onClick={() => {
              setDraft(filters);
              setFilterOpen(true);
            }}
          >
            <span className="inline-flex items-center gap-1.5">
              {filtersActive ? <FilterCheckIcon /> : null}
              Filter
            </span>
          </DashboardToolbarButton>
        </div>

        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <div className="mb-3 flex items-center gap-2">
              <Image
                src="/brand/logo.png"
                alt=""
                width={28}
                height={28}
                className="h-7 w-7 object-contain"
              />
              <p className="font-sans text-[13px] font-normal uppercase text-[#C8C8C8]">
                {report.meta.brand}
              </p>
            </div>
            <p className="max-w-xl font-sans text-[12px] uppercase leading-relaxed text-[#A1A1AA]">
              {report.meta.subtitle}
            </p>
          </div>
          <div className="space-y-1 text-left lg:text-right">
            <p className="font-sans text-[12px] uppercase text-[#C8C8C8]">
              Pay Cycle: {report.meta.payCycleLabel}
            </p>
            <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">
              Generated {report.meta.generatedAtLabel} ·{" "}
              {report.meta.generatedBy}
            </p>
          </div>
        </div>

        <div className="mt-6 flex flex-col gap-4 border-y-[0.5px] border-[#18181B] py-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="grid flex-1 grid-cols-2 gap-4 md:grid-cols-4">
            <div>
              <p className="font-sans text-[28px] font-[590] uppercase leading-none text-[#E4E4E7]">
                {report.kpis.quotesConverted}
              </p>
              <p className="mt-2 font-sans text-[12px] uppercase text-[#A1A1AA]">
                {report.kpis.quotesConvertedMeta}
              </p>
            </div>
            <div>
              <p className="font-sans text-[28px] font-[590] uppercase leading-none text-[#E4E4E7]">
                {report.kpis.totalQuotedLabel}
              </p>
              <p className="mt-2 font-sans text-[12px] uppercase text-[#A1A1AA]">
                {report.kpis.totalQuotedMeta}
              </p>
            </div>
            <div>
              <p className="font-sans text-[28px] font-[590] uppercase leading-none text-[#E4E4E7]">
                {report.kpis.totalInvoicedLabel}
              </p>
              <p className="mt-2 font-sans text-[12px] uppercase text-[#A1A1AA]">
                {report.kpis.totalInvoicedMeta}
              </p>
            </div>
            <div>
              <p
                className={cn(
                  "font-sans text-[28px] font-[590] uppercase leading-none",
                  report.kpis.avgVariancePct < 0
                    ? "text-[#E8A0A0]"
                    : report.kpis.avgVariancePct > 0
                      ? "text-[#ACEBCE]"
                      : "text-[#E4E4E7]",
                )}
              >
                {report.kpis.avgVarianceLabel}
              </p>
              <p className="mt-2 font-sans text-[12px] uppercase text-[#A1A1AA]">
                {report.kpis.avgVarianceMeta}
              </p>
            </div>
          </div>
          {report.kpis.underBilledCount > 0 ? (
            <div className="inline-flex items-center gap-2 rounded-lg border-[0.5px] border-[#7F1D1D] bg-[#3B2020] px-3 py-2 font-sans text-[12px] font-normal uppercase text-[#E8A0A0]">
              ⚠ {report.kpis.alertLabel}
            </div>
          ) : null}
        </div>

        <div className="mt-6">
          <p className="mb-3 font-sans text-[12px] font-normal uppercase text-[#A1A1AA]">
            Variance Distribution
          </p>
          <div className="flex h-40 items-end gap-3 sm:gap-5">
            {report.distribution.map((b) => (
              <div
                key={b.key}
                className="flex min-w-0 flex-1 flex-col items-center gap-2"
              >
                <span className="font-sans text-[12px] uppercase text-[#C8C8C8]">
                  {b.count}
                </span>
                <div className="flex h-28 w-full items-end justify-center">
                  <div
                    className={cn(
                      "w-full max-w-[48px] rounded-t-md",
                      b.tone === "neg" ? "bg-[#B45454]" : "bg-[#3D8B6E]",
                    )}
                    style={{
                      height: `${Math.max(b.count > 0 ? 12 : 2, b.heightPct)}%`,
                    }}
                  />
                </div>
                <span className="text-center font-sans text-[12px] uppercase leading-tight text-[#A1A1AA]">
                  {b.label}
                </span>
              </div>
            ))}
          </div>
          <p className="mt-3 font-sans text-[12px] uppercase leading-relaxed text-[#E8A0A0]">
            {report.insight}
          </p>
        </div>

        <div className="mt-6 overflow-x-auto">
          <table className="clear-table w-full min-w-[900px] border-collapse">
            <thead>
              <tr>
                {[
                  "Customer",
                  "Quote",
                  "Quoted",
                  "Invoiced",
                  "Variance $",
                  "Variance %",
                  "Reason",
                  "Rep",
                ].map((h) => (
                  <th
                    key={h}
                    className="px-2 py-2 text-left font-sans text-[12px] uppercase"
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {report.rows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-2 py-6 font-sans text-[12px] uppercase text-[#A1A1AA]">
                    {filtersActive
                      ? "No quote made into a job matches these filters."
                      : "No quote has been made into a job yet. Create a work order from a quote, and it is compared here with what was invoiced."}
                  </td>
                </tr>
              ) : null}
              {report.rows.map((row) => (
                <tr key={row.id}>
                  <td data-strong className="px-2 py-2.5 font-sans text-[12px] uppercase">
                    <RecordLink href={`/crm/accounts/${row.customerId}`}>{row.customerName}</RecordLink>
                  </td>
                  <td className="px-2 py-2.5 font-sans text-[12px] uppercase">
                    <RecordLink href={`/crm/quotes/${row.id}`}>{row.quoteNumber}</RecordLink>
                  </td>
                  <td className="px-2 py-2.5 font-sans text-[12px] uppercase">
                    {row.quotedLabel}
                  </td>
                  <td className="px-2 py-2.5 font-sans text-[12px] uppercase">
                    {row.invoicedLabel}
                  </td>
                  <td
                    className={cn(
                      "px-2 py-2.5 font-sans text-[12px] uppercase",
                      toneClass(row.tone),
                    )}
                  >
                    {row.varianceAmountLabel}
                  </td>
                  <td
                    className={cn(
                      "px-2 py-2.5 font-sans text-[12px] uppercase",
                      toneClass(row.tone),
                    )}
                  >
                    {row.variancePctLabel}
                  </td>
                  <td className="px-2 py-2.5 font-sans text-[12px] uppercase">
                    {row.reason}
                  </td>
                  <td className="px-2 py-2.5 font-sans text-[12px] uppercase">
                    {row.repName}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td data-strong className="px-2 py-3 font-sans text-[12px] uppercase">
                  {report.totals.quoteCountLabel}
                </td>
                <td className="px-2 py-3" />
                <td className="px-2 py-3 font-sans text-[12px] uppercase">
                  {report.totals.quotedLabel}
                </td>
                <td className="px-2 py-3 font-sans text-[12px] uppercase">
                  {report.totals.invoicedLabel}
                </td>
                <td
                  className={cn(
                    "px-2 py-3 font-sans text-[12px] uppercase",
                    toneClass(report.totals.tone),
                  )}
                >
                  {report.totals.varianceAmountLabel}
                </td>
                <td
                  className={cn(
                    "px-2 py-3 font-sans text-[12px] uppercase",
                    toneClass(report.totals.tone),
                  )}
                >
                  {report.totals.variancePctLabel}
                </td>
                <td colSpan={2} />
              </tr>
            </tfoot>
          </table>
        </div>

        <div className="mt-6 flex flex-col gap-3 border-t-[0.5px] border-[#18181B] pt-4 sm:flex-row sm:items-end sm:justify-between">
          <p className="max-w-2xl font-sans text-[12px] uppercase leading-relaxed text-[#A1A1AA]">
            {report.footerNote}
          </p>
          <div className="text-left sm:text-right">
            <p className="font-sans text-[13px] font-[590] uppercase text-[#E4E4E7]">
              {report.approvedBy}
            </p>
            <p className="mt-1 font-sans text-[12px] uppercase text-[#A1A1AA]">
              Approved By
            </p>
          </div>
        </div>
      </div>

      <QuoteVarianceFiltersDrawer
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
