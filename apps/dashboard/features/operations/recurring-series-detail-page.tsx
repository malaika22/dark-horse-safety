"use client";

import * as React from "react";
import { DashboardToolbarButton, cn, nameCase, personCase, plainText, sentenceCase, type DashboardMenuItem } from "@dark-horse-safety/ui";
import { jobStatusBadge } from "@/lib/job-label";
import { operationsApi, type RecurringSeriesDetail, type RecurringSeriesJob } from "@/lib/operations-api";
import { toastApiError, toastInfo, toastSuccess } from "@/lib/toast";
import { listBackHref } from "@/lib/use-url-search";
import { formatYardDate, formatYardDateTime } from "@/lib/yard-time";
import { useSetHeaderBreadcrumb } from "@/features/app-shell/header-actions-context";
import { useCanManage } from "@/features/app-shell/managers-only";
import { useCrmDialogs } from "@/features/crm/use-crm-dialogs";
import { HistoryTimeline } from "@/features/records/history-timeline";
import { useRecordData } from "@/features/records/record-list";
import { Facts, RecordHeader, RecordLink, RecordMenu, RecordPanel, money } from "@/features/records/record-parts";
import { RecordTable, type RecordColumn } from "@/features/records/record-table";
import { RecordTabs, useRecordTab } from "@/features/records/record-tabs";
import { LinesSkeleton, RecordSkeleton } from "@/features/loading/skeletons";
import { OpsDetailStateGate } from "./operations-states";
import { EditSeriesModal, MakeNextModal, hoursWords } from "./recurring-series-modals";
import { seriesBadge } from "./recurring-series-page";

const quiet = "text-[#A1A1AA]";
const plainLink = "no-underline hover:underline focus-visible:underline";

const COLUMNS: RecordColumn<RecurringSeriesJob>[] = [
  {
    id: "job",
    header: "Work order",
    className: "w-[170px]",
    cell: (row) => (
      <>
        <RecordLink href={`/operations/work-orders/${row.id}`} className="font-[510]">
          {row.code}
        </RecordLink>
        <span className={cn("block", quiet)}>{jobStatusBadge(row).label}</span>
      </>
    ),
  },
  {
    id: "day",
    header: "Planned day",
    cell: (row) => (
      <>
        {formatYardDate(row.plannedDay)}
        {row.day && row.day !== row.plannedDay ? <span className={cn("block", quiet)}>Moved to {formatYardDate(row.day)}</span> : null}
      </>
    ),
  },
  {
    id: "crew",
    header: "Technicians",
    cell: (row) =>
      row.crew.length ? (
        row.crew.map((person) => (
          <RecordLink key={person.id} href={`/hr/employees/${person.id}`} className={cn("block", plainLink)}>
            {personCase(person.name)}
          </RecordLink>
        ))
      ) : (
        <span className={quiet}>Nobody assigned</span>
      ),
  },
  { id: "billed", header: "Billed", align: "right", strong: true, className: "w-[130px]", cell: (row) => (row.billed == null ? <span className={quiet}>Not billed</span> : money(row.billed)) },
];

export function RecurringSeriesDetailPage({ seriesId }: { seriesId: string }) {
  const canManage = useCanManage();
  const { askPrompt, dialogs } = useCrmDialogs();
  const [tab, setTab] = useRecordTab();
  const [modal, setModal] = React.useState<"next" | "edit" | null>(null);
  const { data: series, error, reload: reloadSeries } = useRecordData(seriesId, () => operationsApi.getRecurringSeries(seriesId));
  const history = useRecordData(`${seriesId} history`, () => operationsApi.getRecurringSeriesHistory(seriesId));
  useSetHeaderBreadcrumb(series ? `Operations / Recurring Series / ${series.code}` : "Operations / Recurring Series");

  const reload = () => {
    reloadSeries();
    history.reload();
  };

  if (!series) {
    return (
      <OpsDetailStateGate loading={!error} skeleton={<RecordSkeleton what="the series" facts={6} tabs={3} left={[6]} right={[]} />} error={error ?? undefined} errorTitle="This series could not be opened" backHref={listBackHref("/operations/recurring-series")} onRetry={reload}>
        {null}
      </OpsDetailStateGate>
    );
  }

  const { code, status, made, endsAfter, nextDay, customer, site, crew } = series;
  const run = async (send: () => Promise<unknown>, done: string) => {
    try {
      await send();
      toastSuccess(done);
    } catch (err) {
      toastApiError(err);
    }
    // Also after a refusal: the page then shows what changed meanwhile.
    reload();
  };
  /** Pausing and ending are kept with a reason, or not done. */
  const withReason = async (title: string, confirmLabel: string, send: (reason: string) => Promise<unknown>, done: string) => {
    const typed = await askPrompt({ title, label: "Reason (required, kept in the history of the series)", confirmLabel });
    if (typed === null) return;
    if (!typed.trim()) return toastInfo("Nothing was changed: write down a reason.");
    await run(() => send(typed.trim()), done);
  };

  const resume: DashboardMenuItem = { id: "resume", label: "Resume series", onSelect: () => void run(() => operationsApi.resumeRecurringSeries(seriesId), `${code} is active again`) };
  const menu: DashboardMenuItem[] = [
    { id: "edit", label: "Edit series", onSelect: () => setModal("edit") },
    ...(status === "ACTIVE"
      ? [{ id: "pause", label: "Pause series", onSelect: () => void withReason(`Pause ${code}?`, "Pause series", (reason) => operationsApi.pauseRecurringSeries(seriesId, reason), `${code} is paused`) }]
      : []),
    {
      id: "end",
      label: "End series",
      destructive: true,
      onSelect: () => void withReason(`End ${code} for good? The work orders it made stay.`, "End series", (reason) => operationsApi.endRecurringSeries(seriesId, reason), `${code} has ended`),
    },
  ];
  const stopped = status === "ACTIVE" ? null : history.data?.items.find((event) => event.action === (status === "PAUSED" ? "SERIES_PAUSED" : "SERIES_ENDED"));

  return (
    <div data-readable className="space-y-4 bg-shell p-3 sm:p-5">
      <RecordHeader
        title={code}
        code="Recurring series"
        status={seriesBadge(series)}
        statusNote={`${made} of ${endsAfter} work orders made`}
        problem={
          status === "ACTIVE"
            ? null
            : {
                tone: "warning",
                text: [
                  `${status === "PAUSED" ? "Paused" : "Ended"}${stopped?.reason ? `: ${plainText(stopped.reason)}` : ""}`,
                  stopped ? `By ${personCase(stopped.userName)}, ${formatYardDateTime(stopped.createdAt)}` : null,
                  status === "PAUSED" ? "No work order is made until it is resumed" : "No more work orders are made. The ones it made stay",
                ]
                  .filter(Boolean)
                  .join(" · "),
              }
        }
        facts={[
          { label: "Customer", value: <RecordLink href={`/crm/accounts/${customer.id}`}>{nameCase(customer.name)}</RecordLink> },
          { label: "Site", value: site && <RecordLink href={`/crm/locations/${site.id}`}>{nameCase(site.name)}</RecordLink> },
          { label: "Job type", value: sentenceCase(series.jobType.split(";").map((type) => type.trim()).join(", ")) },
          { label: "Repeats", value: series.repeats },
          { label: "Next planned day", value: nextDay ? formatYardDate(nextDay) : status === "ACTIVE" ? "None, all are made" : null },
          {
            label: "Who usually goes",
            value: crew.length
              ? crew.map((person, index) => (
                  <React.Fragment key={person.id}>
                    {index ? ", " : null}
                    <RecordLink href={`/hr/employees/${person.id}`}>{personCase(person.name)}</RecordLink>
                    {person.truck ? <span className={quiet}> in {person.truck}</span> : null}
                  </React.Fragment>
                ))
              : "Nobody chosen",
          },
        ]}
        actions={
          canManage && status !== "ENDED" ? (
            <>
              {status === "PAUSED" ? (
                <DashboardToolbarButton variant="primary" onClick={resume.onSelect}>
                  {resume.label}
                </DashboardToolbarButton>
              ) : nextDay ? (
                <DashboardToolbarButton variant="primary" onClick={() => setModal("next")}>
                  Make next work order
                </DashboardToolbarButton>
              ) : null}
              <RecordMenu items={menu} />
            </>
          ) : null
        }
      />
      <RecordTabs
        label={`Series ${code}`}
        value={tab}
        onChange={setTab}
        tabs={[
          {
            id: "jobs",
            label: "Work orders",
            count: series.workOrders.length,
            empty: !series.workOrders.length && { icon: "clipboard", title: "This series made no work order yet", later: "Every work order it makes shows here, with its status." },
            render: () => (
              <div className="overflow-x-auto rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-4 pt-3 sm:px-2 sm:pt-2">
                <RecordTable label={`Work orders of ${code}`} columns={COLUMNS} rows={series.workOrders} getKey={(row) => row.id} rowHref={(row) => `/operations/work-orders/${row.id}`} />
              </div>
            ),
          },
          { id: "plan", label: "Plan", render: () => <Plan series={series} /> },
          {
            id: "history",
            label: "History",
            count: history.data?.total,
            render: () => (history.busy && !history.data ? <LinesSkeleton what="the history" /> : <HistoryTimeline history={history.data} recorded={[]} onRetry={history.reload} />),
          },
        ]}
      />
      {dialogs}
      {modal === "next" && nextDay ? <MakeNextModal series={series} day={nextDay} onClose={() => setModal(null)} onDone={reload} /> : null}
      {modal === "edit" ? <EditSeriesModal series={series} onClose={() => setModal(null)} onDone={reload} /> : null}
    </div>
  );
}

function Plan({ series }: { series: RecurringSeriesDetail }) {
  return (
    <>
      <RecordPanel title="What each work order starts with" icon="clipboard">
        <Facts
          items={[
            { label: "Job title", value: series.title },
            { label: "Contact", value: series.contact && <RecordLink href={`/crm/contacts/${series.contact.id}`}>{personCase(series.contact.name)}</RecordLink> },
            { label: "Hours", value: hoursWords(series) },
            { label: "Length", value: series.jobDays === 1 ? "1 day" : `${series.jobDays} days` },
            { label: "PO number for every work order", value: series.poNumber },
            { label: "Planned days are counted from", value: series.startDate && formatYardDate(series.startDate) },
            { label: "What is to be done", value: series.scope && <span className="whitespace-pre-line">{series.scope}</span> },
          ]}
        />
      </RecordPanel>
      <RecordPanel title="How the next day is found" icon="activity">
        <ul className="list-disc space-y-1.5 pl-5 font-sans text-[14px] leading-5 text-[#E4E4E7]">
          <li>A manager makes each work order here. Nothing is made by itself.</li>
          <li>The next day is the first planned day, today or later, that has no work order. A day that passed without one is skipped.</li>
          <li>A work order that is cancelled or moved to another day keeps its planned day, so that day is not made again.</li>
          <li>The series is done after {series.endsAfter} work orders, cancelled ones included.</li>
        </ul>
      </RecordPanel>
    </>
  );
}
