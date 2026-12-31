"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { DashboardPagination, DashboardSearchInput, DashboardToolbarButton, cn, nameCase, personCase, sentenceCase } from "@dark-horse-safety/ui";
import { operationsApi, type RecurringSeriesRow } from "@/lib/operations-api";
import { useDebouncedValue, useRememberListUrl, useUrlParams, useUrlReady, useUrlSearch } from "@/lib/use-url-search";
import { formatYardDate } from "@/lib/yard-time";
import { useCanManage } from "@/features/app-shell/managers-only";
import { useRecordData } from "@/features/records/record-list";
import { RecordEmpty, RecordLink } from "@/features/records/record-parts";
import { RecordTable, type RecordColumn } from "@/features/records/record-table";
import { FigureRow } from "@/features/records/figures";
import { ListSkeleton } from "@/features/loading/skeletons";
import { OpsDetailStateGate } from "./operations-states";

/** A series starts with its first work order, so it is made on the same form. */
const NEW_SERIES = "/operations/work-orders/new?repeat=1";
const URL_DEFAULTS = { status: "", page: "1", pageSize: "25" };
const FIGURES = [
  { label: "All series", status: "ALL", about: "Jobs that repeat" },
  { kind: "date", label: "Active", status: "ACTIVE", about: "Work orders can be made" },
  { kind: "paused", label: "Paused", status: "PAUSED", about: "Nothing is made until resumed" },
  { kind: "archived", label: "Ended", status: "ENDED", about: "Kept to look back at" },
] as const;

/** A series that made all its work orders stays active, so that more can be added; it says so. */
export const seriesBadge = ({ status, made, endsAfter }: Pick<RecurringSeriesRow, "status" | "made" | "endsAfter">) =>
  status === "PAUSED"
    ? { label: "Paused", variant: "warning" as const }
    : status === "ENDED"
      ? { label: "Ended", variant: "neutral" as const }
      : made >= endsAfter
        ? { label: "All made", variant: "neutral" as const }
        : { label: "Active", variant: "success" as const };

const quiet = "text-[#A1A1AA]";
const plainLink = "no-underline hover:underline focus-visible:underline";

const COLUMNS: RecordColumn<RecurringSeriesRow>[] = [
  {
    id: "series",
    header: "Series",
    className: "w-[120px]",
    cell: (row) => (
      <>
        <RecordLink href={`/operations/recurring-series/${row.id}`} className="font-[510]">
          {row.code}
        </RecordLink>
        <span className={cn("block", row.status === "PAUSED" ? "text-[#FFB900]" : quiet)}>{seriesBadge(row).label}</span>
      </>
    ),
  },
  {
    id: "customer",
    header: "Customer and site",
    cell: (row) => (
      <>
        <RecordLink href={`/crm/accounts/${row.customer.id}`} className={plainLink}>
          {nameCase(row.customer.name)}
        </RecordLink>
        <span className={cn("block", quiet)}>
          {row.site ? (
            <RecordLink href={`/crm/locations/${row.site.id}`} className={plainLink}>
              {nameCase(row.site.name)}
            </RecordLink>
          ) : (
            "No site given"
          )}
        </span>
      </>
    ),
  },
  {
    id: "what",
    header: "What repeats",
    cell: (row) => (
      <>
        {sentenceCase(row.jobType.split(";").map((type) => type.trim()).join(", "))}
        <span className={cn("block", quiet)}>{row.repeats}</span>
      </>
    ),
  },
  {
    id: "crew",
    header: "Who usually goes",
    className: "w-[190px]",
    cell: (row) =>
      row.crew.length ? (
        row.crew.map((person) => (
          <span key={person.id} className="block">
            <RecordLink href={`/hr/employees/${person.id}`} className={plainLink}>
              {personCase(person.name)}
            </RecordLink>
            {person.truck ? <span className={quiet}> in {person.truck}</span> : null}
          </span>
        ))
      ) : (
        <span className={quiet}>Nobody chosen</span>
      ),
  },
  {
    id: "next",
    header: "Next planned day",
    className: "w-[140px]",
    cell: (row) => (row.nextDay ? formatYardDate(row.nextDay) : <span className={quiet}>None</span>),
  },
  { id: "made", header: "Work orders made", align: "right", className: "w-[130px]", cell: (row) => `${row.made} of ${row.endsAfter}` },
];

export function RecurringSeriesPage() {
  useRememberListUrl();
  // The first render may still read the previous page's URL: wait for this page's filters.
  return useUrlReady() ? <SeriesList /> : LOADING;
}

const LOADING = <ListSkeleton what="the recurring series" look="records" heading tiles={4} filters={0} cols={6} />;

function SeriesList() {
  const router = useRouter();
  const canManage = useCanManage();
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  const [typed, setTyped] = useUrlSearch();
  const q = useDebouncedValue(typed.trim());
  const page = Math.max(1, Number(url.page) || 1);
  const pageSize = Number(url.pageSize) || 25;
  const asked = { q: q || undefined, status: url.status || undefined, page, pageSize };
  const { data, error, busy, reload } = useRecordData(JSON.stringify(asked), () => operationsApi.listRecurringSeries(asked));

  if (!data) {
    return (
      <OpsDetailStateGate loading={!error} skeleton={LOADING} error={error ?? undefined} onRetry={reload}>
        {null}
      </OpsDetailStateGate>
    );
  }
  const { items, total, counts } = data;
  const none = !counts.ALL && !q;

  return (
    <div data-readable className="space-y-4 bg-shell p-3 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-sans text-[18px] font-[590] text-[#E4E4E7] md:text-[22px]">Recurring series</h1>
        {canManage && !none ? (
          <DashboardToolbarButton variant="primary" onClick={() => router.push(NEW_SERIES)}>
            New series
          </DashboardToolbarButton>
        ) : null}
      </div>

      {none ? (
        <RecordEmpty
          icon="clipboard"
          title="No recurring series yet"
          why="A series is a job that repeats: the same customer, site, people and hours, every week, month or year."
          later="It starts with its first work order. For each next planned day a manager presses one button on the page of the series. Nothing is made by itself."
          action={canManage && { label: "New series", href: NEW_SERIES }}
          link={{ label: "All work orders", href: "/operations/work-orders" }}
        />
      ) : (
        <>
          <FigureRow
            figures={FIGURES.map(({ status, ...figure }) => {
              const value = status === "ALL" ? "" : status;
              return { ...figure, value: counts[status].toLocaleString("en-US"), on: url.status === value, onPick: () => setUrl({ status: url.status === value ? "" : value, page: "1" }) };
            })}
          />
          <DashboardSearchInput
            containerClassName="w-full flex-none sm:w-[320px]"
            aria-label="Search series, customer, site or job type"
            placeholder="Search series, customer, site or job type"
            value={typed}
            onChange={(event) => {
              setTyped(event.target.value);
              if (page !== 1) setUrl({ page: "1" });
            }}
          />
          {total && !items.length ? (
            <RecordEmpty title="Nothing on this page" action={{ label: "First page", onClick: () => setUrl({ page: "1" }) }} />
          ) : items.length ? (
            <>
              <div aria-busy={busy} className={cn("overflow-x-auto rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-4 pt-3 sm:px-2 sm:pt-2 transition-opacity", busy && "pointer-events-none opacity-50")}>
                <RecordTable label="Recurring series" className="sm:min-w-[900px]" columns={COLUMNS} rows={items} getKey={(row) => row.id} rowHref={(row) => `/operations/recurring-series/${row.id}`} />
              </div>
              <DashboardPagination
                page={page}
                pageSize={pageSize}
                total={total}
                onPageChange={(next) => setUrl({ page: String(next) })}
                onPageSizeChange={(size) => setUrl({ pageSize: String(size), page: "1" })}
              />
            </>
          ) : (
            <RecordEmpty
              icon="clipboard"
              title="No series matches"
              why={q ? `Nothing found for “${q}”${url.status ? " with this filter" : ""}.` : "No series is in this state."}
              action={{
                label: "Show all series",
                onClick: () => {
                  setTyped("");
                  setUrl({ status: "", page: "1" });
                },
              }}
            />
          )}
        </>
      )}
    </div>
  );
}
