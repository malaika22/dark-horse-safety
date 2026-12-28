"use client";

import * as React from "react";
import Link from "next/link";
import {
  DashboardDataTable,
  DashboardFilterTabs,
  DashboardPagination,
  DashboardSearchInput,
  DashboardSortMenu,
  type DashboardDataTableColumn,
  type DashboardSortDirection,
} from "@dark-horse-safety/ui";
import { hrApi, type HrTrainingRecord } from "@/lib/hr-api";
import { toastApiError } from "@/lib/toast";
import { formatYardDate } from "@/lib/yard-time";
import { useDebouncedValue, useUrlParams, useUrlReady, useUrlSearch } from "@/lib/use-url-search";

const cell = "font-sans text-[12px] uppercase text-[#C8C8C8]";
const sub = "font-sans text-[12px] uppercase text-[#71717B]";

/** Result tab, people tab, sort and page as they sit in the URL. */
const URL_DEFAULTS = { result: "certified", people: "all", sort: "date", dir: "desc", page: "1", pageSize: "25" };

const RESULT_TABS = [
  { id: "certified", label: "Certified" },
  { id: "rostered", label: "Rostered" },
  { id: "failed", label: "Failed" },
  { id: "not_current", label: "Not current" },
  { id: "expired", label: "Expired" },
  { id: "all", label: "All records" },
];
const PEOPLE_TABS = [
  { id: "all", label: "Everyone" },
  { id: "employees", label: "Employees" },
  { id: "outside", label: "Outside trainees" },
];
const SORT_OPTIONS = [
  { id: "date", label: "Date" },
  { id: "employee", label: "Name" },
  { id: "topic", label: "Course" },
  { id: "expiry", label: "Expiry" },
  { id: "status", label: "Result" },
];

/** The training file's result, as HR / Training labels it (imported PENDING is the client's ROSTERED). */
function resultLabel(status: string) {
  switch (status) {
    case "COMPLETE":
      return "Completed";
    case "CURRENT":
      return "Current at check";
    case "PENDING":
      return "Rostered";
    case "NEEDS_REVIEW":
      return "Not current at check";
    case "FAILED":
      return "Failed";
    case "EXPIRED":
      return "Expired";
    default:
      return status.replace(/_/g, " ");
  }
}

/** EXT- (customers' workers) and TRN- (training-file people not on payroll) are not DHS employees. */
const isOutside = (code: string) => /^(EXT|TRN)-/.test(code);

const columns: DashboardDataTableColumn<HrTrainingRecord>[] = [
  {
    id: "person",
    header: "Person",
    cell: (row) => (
      <div className="min-w-0">
        {isOutside(row.employeeCode) ? (
          <span className={cell}>{row.employee}</span>
        ) : (
          <Link href={`/hr/employees/${row.employeeId}`} className={`${cell} text-[#E4E4E7] hover:underline`}>
            {row.employee}
          </Link>
        )}
        <p className={sub}>
          {row.employeeCode} · {isOutside(row.employeeCode) ? "Outside trainee" : "Employee"}
        </p>
        {isOutside(row.employeeCode) && row.company ? (
          <p className={`${sub} max-w-[240px] truncate`} title={row.company}>
            {row.company}
          </p>
        ) : null}
      </div>
    ),
  },
  {
    id: "topic",
    header: "Course / record",
    cell: (row) => (
      <div className="min-w-0">
        <p className={cell}>{row.topic}</p>
        <p className={sub}>{[row.certType?.replace(/_/g, " "), row.source, row.reference].filter(Boolean).join(" · ") || row.type}</p>
      </div>
    ),
  },
  { id: "date", header: "Date", cell: (row) => <span className={cell}>{row.dateRaw ? formatYardDate(row.dateRaw) : "—"}</span> },
  {
    id: "result",
    header: "Result",
    cell: (row) => (
      <span className={cell}>
        {resultLabel(row.status)}
        {row.score ? ` · ${row.score}` : ""}
      </span>
    ),
  },
  // Course validity periods are not set up (a client question), so imported records carry no expiry.
  {
    id: "expiry",
    header: "Expires",
    cell: (row) => <span className={cell}>{row.expiry ? formatYardDate(row.expiry) : "No expiry set"}</span>,
  },
  { id: "verification", header: "Verification", cell: (row) => <span className={cell}>{row.verification}</span> },
];

/** Certificates and training on file for every person, from the training records (also on Employees & HR / Training). */
export function CertificationsPage() {
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  const urlReady = useUrlReady();
  const [query, setQuery] = useUrlSearch();
  const q = useDebouncedValue(query.trim());
  const page = Math.max(1, Number(url.page) || 1);
  const pageSize = Number(url.pageSize) || 25;
  const dir: DashboardSortDirection = url.dir === "asc" ? "asc" : "desc";
  const [rows, setRows] = React.useState<HrTrainingRecord[]>([]);
  const [total, setTotal] = React.useState(0);
  // The list is loading until the response for the current filters is in (no setState in the effect body).
  const key = JSON.stringify([url.result, url.people, url.sort, dir, q, page, pageSize]);
  const [loadedKey, setLoadedKey] = React.useState<string | null>(null);
  const loading = loadedKey !== key;

  React.useEffect(() => {
    if (!urlReady) return;
    let cancelled = false;
    hrApi
      .listTrainingRecords({
        result: url.result === "all" ? undefined : url.result,
        people: url.people === "all" ? undefined : url.people,
        q: q || undefined,
        sort: url.sort,
        direction: dir,
        page,
        pageSize,
      })
      .then((res) => {
        if (cancelled) return;
        setRows(res.data.items ?? []);
        setTotal(res.data.total ?? 0);
      })
      .catch((err) => {
        if (!cancelled) toastApiError(err);
      })
      .finally(() => {
        if (!cancelled) setLoadedKey(key);
      });
    // A newer search, tab or page cancels this one, so the latest request wins.
    return () => {
      cancelled = true;
    };
  }, [urlReady, key, url.result, url.people, url.sort, dir, q, page, pageSize]);

  const filtered = Boolean(q) || url.result !== "all" || url.people !== "all";
  const label = RESULT_TABS.find((t) => t.id === url.result)?.label ?? "Records";

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <p className="font-sans text-[13px] uppercase text-[#71717B]">
        {label} · {loading ? "…" : total.toLocaleString("en-US")} training records · imported records have no expiry date
        (course validity periods are not set up)
      </p>
      <div className="flex flex-col gap-3 md:flex-row md:flex-wrap md:items-center">
        <DashboardFilterTabs className="md:w-auto" tabs={RESULT_TABS} value={url.result} onChange={(result) => setUrl({ result, page: "1" })} />
        <DashboardFilterTabs className="md:w-auto" tabs={PEOPLE_TABS} value={url.people} onChange={(people) => setUrl({ people, page: "1" })} />
      </div>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="min-w-0 flex-1">
          <DashboardSearchInput
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              if (page !== 1) setUrl({ page: "1" });
            }}
            placeholder="Search name, code, course, instructor or submission no..."
          />
        </div>
        <DashboardSortMenu
          options={SORT_OPTIONS}
          field={url.sort}
          direction={dir}
          onFieldChange={(sort) => setUrl({ sort, page: "1" })}
          onDirectionChange={(next) => setUrl({ dir: next, page: "1" })}
          directionFormat="long"
        />
      </div>
      <section className={`overflow-hidden rounded-lg border-[0.5px] border-[#18181B] ${loading ? "opacity-60" : ""}`} aria-busy={loading}>
        <DashboardDataTable
          columns={columns}
          rows={rows}
          getRowId={(r) => r.id}
          emptyMessage={loading ? "Loading…" : filtered ? "No records match these filters" : "No training records on file"}
          embedded
        />
        <DashboardPagination
          page={page}
          pageSize={pageSize}
          total={total}
          onPageChange={(next) => setUrl({ page: String(next) })}
          onPageSizeChange={(size) => setUrl({ pageSize: String(size), page: "1" })}
        />
      </section>
    </div>
  );
}
