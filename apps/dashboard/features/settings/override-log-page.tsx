"use client";

import * as React from "react";
import {
  DashboardDataTable,
  DashboardPagination,
  DashboardSearchInput,
  DashboardSelect,
  DashboardToolbarButton,
  personCase,
  plainText,
  type DashboardDataTableColumn,
} from "@dark-horse-safety/ui";
import { FilterChoice } from "@/features/records/record-list";
import { RecordEmpty, RecordLink } from "@/features/records/record-parts";
import { settingsApi, type OverrideLog, type OverrideRow } from "@/lib/settings-api";
import { toastApiError } from "@/lib/toast";
import { useDebouncedValue, useRememberListUrl, useUrlParams, useUrlReady, useUrlSearch } from "@/lib/use-url-search";
import { formatYardDate, formatYardTime } from "@/lib/yard-time";
import { DispatchCheckSettings } from "./dispatch-check-settings";
import { SettingsPanel, settingsPageClass } from "./settings-frame";

const URL_DEFAULTS = { kind: "", days: "", page: "1", pageSize: "25" };
const TEXT = "font-sans text-[13px] normal-case leading-5";
const same = (label: string) => label;

const columns: DashboardDataTableColumn<OverrideRow>[] = [
  { id: "when", header: "When", width: "130px", wrap: true, cell: (row) => <span>{formatYardDate(row.at)}<span className="block text-[12px] text-[#A1A1AA]">{formatYardTime(row.at)} CT</span></span> },
  {
    id: "passed",
    header: "What was passed",
    width: "290px",
    wrap: true,
    cell: (row) => (
      <span className={TEXT}>
        {row.passed}
        <span className="block text-[12px] text-[#A1A1AA]">{row.kinds.map((kind) => kind.label).join(", ")}</span>
      </span>
    ),
  },
  {
    id: "record",
    header: "Record",
    width: "130px",
    wrap: true,
    cell: (row) => (
      <span>
        <RecordLink href={row.record.href}>{row.record.label}</RecordLink>
        {row.alsoOn ? (
          <span className="block">
            <RecordLink href={row.alsoOn.href}>{row.alsoOn.label}</RecordLink>
          </span>
        ) : null}
      </span>
    ),
  },
  {
    id: "about",
    header: "About",
    width: "150px",
    wrap: true,
    // The job without its forms is about nobody but the job.
    cell: (row) => (
      <span>
        {row.about ? <RecordLink href={row.about.href}>{personCase(row.about.label)}</RecordLink> : "The job"}
        {row.day ? <span className="block text-[12px] text-[#A1A1AA]">For {formatYardDate(row.day)}</span> : null}
      </span>
    ),
  },
  { id: "reason", header: "Reason", width: "230px", wrap: true, cell: (row) => <span className={TEXT}>{plainText(row.reason)}</span> },
  { id: "by", header: "By", width: "130px", cell: (row) => personCase(row.by) },
];

/** Every rule a manager let something past: read from the history, so nothing here can be changed. */
export function OverrideLogPage() {
  const [search, setSearch] = useUrlSearch();
  const q = useDebouncedValue(search.trim(), 250);
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  const ready = useUrlReady();
  useRememberListUrl();
  const [data, setData] = React.useState<OverrideLog | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [reloadKey, setReloadKey] = React.useState(0);

  React.useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    settingsApi.overrides({ ...url, q }).then(
      (res) => {
        if (cancelled) return;
        setData(res.data);
        setFailed(false);
      },
      (error: unknown) => {
        if (cancelled) return;
        setFailed(true);
        toastApiError(error);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [ready, url, q, reloadKey]);

  const filter = (patch: Partial<typeof URL_DEFAULTS>) => setUrl({ ...patch, page: "1" });

  return (
    <div className={settingsPageClass}>
      {data && !data.any && !failed ? (
        <SettingsPanel className="p-5">
          <RecordEmpty
            bare
            icon="clipboard"
            title="Nothing was overridden yet"
            why="No manager has let anything past a check."
            later="When a manager puts somebody on a job against a check, lets work start without its forms, or makes a job from a quote that is not ready, it shows here with the reason and their name."
          />
        </SettingsPanel>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <DashboardSearchInput
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                if (url.page !== "1") filter({});
              }}
              aria-label="Search the Override Log"
              placeholder="Search job, quote, name or reason"
              containerClassName="min-w-64 max-w-sm"
            />
            <FilterChoice label="Kind" all="Every kind" value={url.kind} choices={data?.kinds ?? []} words={same} onChange={(kind) => filter({ kind })} />
            <DashboardSelect aria-label="Period" value={url.days} onChange={(event) => filter({ days: event.target.value })} className="h-8 rounded-[8px] border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[13px] uppercase readable:normal-case text-[#E4E4E7]">
              <option value="">All time</option>
              <option value="7">Last 7 days</option>
              <option value="30">Last 30 days</option>
              <option value="90">Last 90 days</option>
            </DashboardSelect>
          </div>
          <SettingsPanel>
            <DashboardDataTable
              embedded
              packed
              columns={columns}
              rows={data?.items ?? []}
              getRowId={(row) => row.id}
              emptyMessage={
                failed ? (
                  <span className="inline-flex items-center gap-3">
                    Could not load the Override Log.
                    <DashboardToolbarButton onClick={() => setReloadKey((key) => key + 1)}>Try again</DashboardToolbarButton>
                  </span>
                ) : data ? (
                  "No override matches this search or filter."
                ) : (
                  "Loading…"
                )
              }
            />
            <DashboardPagination
              className="px-4 py-3"
              page={data?.page ?? 1}
              pageSize={data?.pageSize ?? 25}
              total={data?.total ?? 0}
              onPageChange={(page) => setUrl({ page: String(page) })}
              onPageSizeChange={(size) => setUrl({ pageSize: String(size), page: "1" })}
            />
          </SettingsPanel>
        </>
      )}
      <DispatchCheckSettings />
    </div>
  );
}
