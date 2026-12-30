"use client";

import * as React from "react";
import { DashboardBadge, DashboardPagination, DashboardToolbarButton, cn, personCase, sentenceCase } from "@dark-horse-safety/ui";
import { downloadCsv, hrApi } from "@/lib/hr-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { formatYardDate } from "@/lib/yard-time";
import { RecordLoad, RecordSearch, useRecordData } from "@/features/records/record-list";
import { Facts, RecordEmpty, RecordLink, RecordPanel } from "@/features/records/record-parts";
import { RecordTable, type RecordColumn } from "@/features/records/record-table";
import { hours } from "./time-words";

type Overview = Awaited<ReturnType<typeof hrApi.offCycleKpi>>["data"];
type Entry = Awaited<ReturnType<typeof hrApi.listOffCycle>>["data"]["items"][number];
type PastRun = Overview["pastRuns"][number];

const PAGE_SIZE = 25;
const quiet = "text-[#A1A1AA]";
/** The server writes "—" where the request gives nothing; the cell stays empty then. */
const given = (text: string) => (/[^—→\s]/.test(text) ? text : null);
/** Sep 11, 2026 */
const day = (ymd: string) => (ymd ? formatYardDate(`${ymd.slice(0, 10)}T00:00:00.000Z`) : null);
const status = (text: string) => <DashboardBadge variant={/process|closed/i.test(text) ? "success" : "warning"}>{sentenceCase(text)}</DashboardBadge>;

const ENTRIES: RecordColumn<Entry>[] = [
  {
    id: "person",
    header: "Person",
    cell: (row) => (
      <>
        <RecordLink href={`/hr/employees/${row.employeeId}`} className="font-[510]">
          {personCase(row.name)}
        </RecordLink>
        <span className={cn("block text-[13px]", quiet)}>{row.code}</span>
      </>
    ),
  },
  { id: "cycle", header: "Original cycle", cell: (row) => row.originalCycle },
  { id: "reason", header: "Reason for the change", cell: (row) => given(sentenceCase(row.reason)) },
  { id: "original", header: "Original", cell: (row) => given(row.original) },
  { id: "updated", header: "Changed to", cell: (row) => given(row.updated) },
  { id: "delta", header: "Difference", align: "right", cell: (row) => row.delta },
  { id: "impact", header: "Pay difference", align: "right", cell: (row) => sentenceCase(row.dollarImpact) },
  { id: "status", header: "Status", cell: (row) => status(row.status) },
];

const RUNS: RecordColumn<PastRun>[] = [
  { id: "check", header: "Check date", cell: (row) => day(row.checkDate) },
  { id: "period", header: "Pay period", cell: (row) => [day(row.periodStart), day(row.periodEnd)].filter(Boolean).join(" to ") },
  { id: "checks", header: "Checks", align: "right", cell: (row) => row.checks },
  { id: "hours", header: "Hours", align: "right", cell: (row) => hours(row.hours) },
  { id: "status", header: "Status", cell: (row) => status(row.status) },
];

/** Payroll, off-cycle runs: time changed after its cycle was locked, and the extra runs the client already paid. */
export function OffCycleRuns({ overview, error, onChanged }: { overview: Overview | null; error: string | null; onChanged: () => void }) {
  const [busy, setBusy] = React.useState(false);
  const [q, setQ] = React.useState("");
  const [page, setPage] = React.useState(1);
  const list = useRecordData(JSON.stringify([q, page]), () => hrApi.listOffCycle({ q: q || undefined, page, pageSize: PAGE_SIZE }));

  if (!overview) return <RecordLoad what="the off-cycle runs" error={error} onRetry={onChanged} />;

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  };
  const process = () =>
    void run(async () => {
      const { data } = await hrApi.processOffCycleRun();
      toastSuccess(data.message);
      onChanged();
      list.reload();
    });
  const download = () =>
    void run(async () => {
      const { data } = await hrApi.offCycleCsv({ q: q || undefined });
      downloadCsv(data.csv, data.filename);
    });

  return (
    <>
      <p className={cn("max-w-[90ch] font-sans text-[14px] leading-5", quiet)}>Pay outside the normal cycles: time that was changed after its cycle was locked, and the extra runs already paid. This is for all pay cycles together.</p>
      {overview.entriesReopened ? (
        <RecordPanel
          title="Time changed after the lock"
          icon="cycle"
          trailing={
            <div className="flex flex-wrap gap-2">
              <DashboardToolbarButton disabled={busy || !list.data?.total} onClick={download}>
                Export entries
              </DashboardToolbarButton>
              {overview.pendingCount ? (
                <DashboardToolbarButton variant="primary" disabled={busy} onClick={process}>
                  Process run
                </DashboardToolbarButton>
              ) : null}
            </div>
          }
        >
          <div className="space-y-4">
            <Facts
              items={[
                { label: "Entries reopened", value: overview.entriesReopened },
                { label: "Hours difference", value: overview.totalDeltaHours },
                { label: "Pay difference", value: sentenceCase(overview.totalDeltaDollars) },
                { label: "Run status", value: overview.pendingCount ? `${overview.pendingCount} waiting to be processed` : sentenceCase(overview.runStatus) },
                { label: "Last run processed by", value: given(personCase(overview.approvedBy)) },
              ]}
            />
            <RecordSearch
              label="Search person or pay cycle"
              value={q}
              onSearch={(next) => {
                setQ(next);
                setPage(1);
              }}
            />
            {!list.data ? (
              <RecordLoad what="the entries" error={list.error} onRetry={list.reload} />
            ) : list.data.items.length ? (
              <div aria-busy={list.busy} className={cn("overflow-x-auto transition-opacity", list.busy && "pointer-events-none opacity-50")}>
                <RecordTable label="Time changed after the lock" className="sm:min-w-[820px]" columns={ENTRIES} rows={list.data.items} getKey={(row) => row.id} />
              </div>
            ) : (
              <RecordEmpty bare title="No entry matches" action={{ label: "Clear search", onClick: () => setQ("") }} />
            )}
            {list.data && list.data.total > PAGE_SIZE ? <DashboardPagination page={page} pageSize={PAGE_SIZE} total={list.data.total} onPageChange={setPage} /> : null}
          </div>
        </RecordPanel>
      ) : (
        <RecordEmpty icon="cycle" title="No time was changed after its cycle was locked" later="A change to the time of a locked cycle waits here until an admin processes it." />
      )}
      {overview.pastRuns.length ? (
        <RecordPanel title="Extra runs already paid" icon="document">
          <p className={cn("mb-3 font-sans text-[14px] leading-5", quiet)}>From the client&apos;s ADP payroll files.</p>
          <div className="overflow-x-auto">
            <RecordTable label="Extra runs already paid" columns={RUNS} rows={overview.pastRuns} getKey={(row) => row.code} />
          </div>
        </RecordPanel>
      ) : null}
    </>
  );
}
