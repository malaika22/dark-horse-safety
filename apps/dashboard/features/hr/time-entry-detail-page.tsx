"use client";

import * as React from "react";
import { DashboardToolbarButton, nameCase, personCase, sentenceCase } from "@dark-horse-safety/ui";
import { ApiError } from "@dark-horse-safety/api-client";
import { hrApi, type HrTimeEntryDetail } from "@/lib/hr-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { listBackHref } from "@/lib/use-url-search";
import { formatYardDate, formatYardDateTime } from "@/lib/yard-time";
import { useSetHeaderActions, useSetHeaderBreadcrumb } from "@/features/app-shell/header-actions-context";
import { useCrmDialogs } from "@/features/crm/use-crm-dialogs";
import { cycleDates } from "@/features/dashboard/cycle-heading";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { MissingParts } from "@/features/records/missing-parts";
import { EmptyLine, Facts, RecordHeader, RecordLink, RecordMenu, RecordMissing, RecordPanel, RelatedList, RelatedRow, money } from "@/features/records/record-parts";
import { RecordTable, type RecordColumn } from "@/features/records/record-table";
import { useRecordData } from "@/features/records/record-list";
import { RecordSkeleton } from "@/features/loading/skeletons";
import { AskForCorrection, Breaks, EditHours, EntryHistory, FormsAskedFor, Location, OfficeNote, PaidAndBilled, type RunChange } from "./time-entry-app-parts";
import { categoryWords, clockRange, clockTime, endsNextDay, hours, hoursInWords, insteadOfJob, isClientEntry, statusWords, typedJob } from "./time-words";

type Entry = HrTimeEntryDetail;
type PeriodRow = Entry["period"]["entries"][number];

const entryHref = (id: string) => `/hr/time-entries/${id}`;
const jobHref = (id: string) => `/operations/work-orders/${id}`;
const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const plainLink = "no-underline hover:underline focus-visible:underline";
const quiet = "text-[#A1A1AA]";
const needsJob = (entry: Entry) => insteadOfJob(entry) === null;
const dates = (range: { startDate: string; endDate: string }) => cycleDates(range);

/** Another entry opens clean, on its own address. */
export function TimeEntryDetailPage({ entryId }: { entryId: string }) {
  return <EntryPage key={entryId} entryId={entryId} />;
}

function EntryPage({ entryId }: { entryId: string }) {
  const { askPrompt, askConfirm, dialogs } = useCrmDialogs();
  const [missing, setMissing] = React.useState(false);
  const { data: entry, error, reload } = useRecordData(entryId, () =>
    hrApi.getTimeEntry(entryId).catch((err: unknown) => {
      setMissing(err instanceof ApiError && err.status === 404);
      throw err;
    }),
  );
  const [busy, setBusy] = React.useState(false);
  const [editing, setEditing] = React.useState(false);
  const person = entry ? personCase(entry.technician.name) : "";
  useSetHeaderBreadcrumb(entry ? `Employees & HR / Time Entries / ${person}, ${formatYardDate(entry.date)}` : "Employees & HR / Time Entries");
  useSetHeaderActions(null, [entryId]);

  if (!entry) {
    return (
      <OpsDetailStateGate
        loading={!error}
        skeleton={<RecordSkeleton what="the time entry" left={[5, 4]} right={[5, 3]} />}
        error={error ?? undefined}
        errorTitle={missing ? "Time entry not found" : undefined}
        backHref={missing ? listBackHref("/hr/time-entries") : undefined}
        onRetry={missing ? undefined : reload}
      >
        {null}
      </OpsDetailStateGate>
    );
  }

  const client = isClientEntry(entry);
  const run: RunChange = async (change, done) => {
    setBusy(true);
    try {
      await change();
      toastSuccess(done);
      reload();
      return true;
    } catch (err) {
      toastApiError(err);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const approve = async () => {
    const ok = await askConfirm({ title: "Approve this time?", description: `${hoursInWords(entry.hours)} for ${person} on ${formatYardDate(entry.date)}.`, confirmLabel: "Approve" });
    if (ok) await run(() => hrApi.approveTimeEntry(entry.id), "Time entry approved");
  };
  const reject = async () => {
    const reason = (await askPrompt({ title: "Reject this time", label: "Reason (required, the technician reads it)", placeholder: "Why is it rejected?", confirmLabel: "Reject" }))?.trim();
    if (reason) await run(() => hrApi.rejectTimeEntry(entry.id, reason), "Time entry rejected");
  };
  const instead = insteadOfJob(entry);
  const sameDay = entry.crew.filter((other) => other.sameDay);
  const otherDays = entry.crew.filter((other) => !other.sameDay);
  const hasJob = Boolean(entry.job || entry.customerName || entry.jobLocation || entry.ticket || typedJob(entry.workOrderCode));

  return (
    <OpsDetailStateGate>
      <div data-readable className="space-y-4 bg-shell p-3 sm:p-5">
        <RecordHeader
          code={entry.code ?? "Time entry"}
          title={`${hoursInWords(entry.hours)}, ${person}`}
          status={
            client
              ? undefined
              : { label: statusWords(entry.status), variant: entry.status === "APPROVED" ? "success" : ["PENDING", "MISSING_CO"].includes(entry.status) ? "warning" : "offline" }
          }
          clientRecord={client ? "From the client's timesheet: read-only" : false}
          problem={needsAttention(entry)}
          facts={[
            { label: "Person", value: <RecordLink href={`/hr/employees/${entry.technician.id}`}>{person}</RecordLink> },
            { label: "Date", value: formatYardDate(entry.date, { weekday: "short", month: "short", day: "numeric", year: "numeric" }) },
            { label: "Category", value: instead && instead !== categoryWords(entry.category) ? `${categoryWords(entry.category)}, ${instead.toLowerCase()}` : categoryWords(entry.category) },
            // "Non-billable" says it already.
            { label: "Billing", value: entry.category === "NON_BILLABLE" && !entry.billable ? null : entry.billable ? "Billable" : "Not billable" },
            {
              label: entry.status === "REJECTED" ? "Rejected by" : "Approved by",
              value: entry.decided ? [entry.decided.by && personCase(entry.decided.by), formatYardDateTime(entry.decided.at)].filter(Boolean).join(", ") : null,
            },
          ]}
          actions={
            client || entry.locked ? undefined : (
              <>
                <RecordMenu
                  items={[
                    { id: "edit", label: "Edit hours", onSelect: () => setEditing(true) },
                    { id: "reject", label: "Reject…", onSelect: () => void reject() },
                  ]}
                />
                <DashboardToolbarButton variant="primary" disabled={busy || entry.status === "APPROVED"} onClick={() => void approve()}>
                  Approve
                </DashboardToolbarButton>
              </>
            )
          }
        />
        <MissingParts of={entry} onRetry={reload} />
        {editing ? <EditHours entry={entry} busy={busy} run={run} onClose={() => setEditing(false)} /> : null}

        <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
          <div className="min-w-0 space-y-4">
            <RecordPanel title="Time" icon="cycle">
              <Facts
                items={[
                  { label: "In", value: entry.clockIn ? clockTime(entry.clockIn) : null },
                  { label: "Out", value: entry.clockOut ? `${clockTime(entry.clockOut)}${endsNextDay(entry.clockIn, entry.clockOut) ? " (next day)" : ""}` : null },
                  { label: "Hours", value: hours(entry.hours) },
                  { label: "Of which at work", value: entry.workHours ? hours(entry.workHours) : null },
                  { label: "Of which travel", value: entry.travelHours ? hours(entry.travelHours) : null },
                  { label: "Of which not billable", value: entry.nonBillableHours ? hours(entry.nonBillableHours) : null },
                  { label: "Pay cycle", value: entry.period.cycle ? <RecordLink href={`/hr/time-entries?cycle=${entry.period.cycle.id}`}>{dates(entry.period.cycle)}</RecordLink> : null },
                ]}
              />
              <Breaks pauses={entry.pauses} />
            </RecordPanel>
            {hasJob ? <Job entry={entry} /> : null}
            <RelatedList
              title="Also on the job that day"
              icon="activity"
              first={10}
              items={sameDay}
              getKey={(other) => other.entryId}
              render={(other) => <CrewRow other={other} />}
            />
            <RelatedList
              title="On the job on other days"
              icon="activity"
              items={otherDays}
              getKey={(other) => other.entryId}
              render={(other) => <CrewRow other={other} withDate />}
            />
            {client ? null : (
              <>
                <Location entry={entry} />
                <FormsAskedFor entry={entry} />
                <PaidAndBilled entry={entry} />
              </>
            )}
          </div>
          <div className="min-w-0 space-y-4">
            <Period entry={entry} />
            {client ? (
              <Origin entry={entry} />
            ) : (
              <>
                {/* Opens on what is saved, so saving never writes over it with a blank. */}
                <AskForCorrection key={`ask-${entry.nonBillableContext}`} entry={entry} busy={busy} run={run} />
                <OfficeNote key={`note-${entry.adminNote}`} entry={entry} busy={busy} run={run} />
                <EntryHistory entry={entry} />
              </>
            )}
          </div>
        </div>
        <RecordMissing
          openTab={() => undefined}
          items={[
            !entry.clockIn && !entry.clockOut && { text: "No clock-in or clock-out written down, only the hours" },
            // Regular time without a job is in the header already.
            !entry.job && !needsJob(entry) && { text: "No work order" },
            entry.job && !entry.job.location && !entry.jobLocation && { text: "No site on the work order" },
            entry.job && !entry.ticket && { text: "No sales ticket" },
            entry.job && !entry.crew.length && { text: "Nobody else has time on this job" },
            client && !entry.sheet?.supervisor && { text: "No supervisor found on the timesheet" },
          ]}
        />
      </div>
      {dialogs}
    </OpsDetailStateGate>
  );
}

/** "No GPS at clock-out.": what each open flag is about. An entry flagged without one, by an older version, says it in general. */
function gpsProblem(flags: Entry["gpsFlags"]) {
  if (!flags.length) return "The phone's position needs a review.";
  return flags.map((flag) => `${flag.notAssigned ? "The technician is not assigned to this job" : flag.noGps ? "The phone had no GPS" : "The phone was outside the job site"} at ${flag.at === "CLOCK_OUT" ? "clock-out" : "clock-in"}.`).join(" ");
}

/** What is wrong with the entry, only when something is. */
function needsAttention(entry: Entry) {
  const typed = typedJob(entry.workOrderCode);
  const lines = [
    entry.duplicateOfId && (
      <>
        This row repeats{" "}
        <RecordLink href={entryHref(entry.duplicateOfId)}>{entry.original ? `the entry of ${formatYardDate(entry.original.date)} (${hours(entry.original.hours)})` : "another entry"}</RecordLink>. It is not counted in the
        hours.
      </>
    ),
    (entry.status === "MISSING_CO" || (entry.clockIn && !entry.clockOut)) && "There is a clock-in but no clock-out.",
    !entry.job && !entry.customerName && needsJob(entry) && (typed ? `Work order ${typed} is not in the work order list.` : "Regular time without a work order."),
    !isClientEntry(entry) && entry.gpsFlagged && (
      <>
        {gpsProblem(entry.gpsFlags)} <RecordLink href={`/hr/time-entries?tab=gps-flags${entry.gpsFlags[0] ? `&id=${entry.gpsFlags[0].id}` : ""}`}>Open the GPS flag</RecordLink>
      </>
    ),
    !isClientEntry(entry) && (entry.editRequest ? <TimeChange request={entry.editRequest} /> : entry.correctionRequested && "Waiting for a correction from the technician."),
  ].filter(Boolean);
  return lines.length
    ? {
        tone: "warning" as const,
        text: lines.map((line, index) => (
          <span key={index} className="block">
            {line}
          </span>
        )),
      }
    : null;
}

/** The technician asked for other times: it is the office's turn, unless the office asked back. */
function TimeChange({ request }: { request: NonNullable<Entry["editRequest"]> }) {
  return (
    <>
      {request.status === "PENDING" ? "Time change waiting for your decision." : "Time change waiting for the technician's answer."}{" "}
      <RecordLink href={`/hr/time-entries?tab=edit-requests&status=OPEN&id=${request.id}`}>Open the request</RecordLink>
    </>
  );
}

function Job({ entry }: { entry: Entry }) {
  const { job, ticket } = entry;
  const customer = job?.customer?.name ?? entry.customerName;
  const site = job?.location?.name ?? entry.jobLocation;
  const type = entry.jobType ?? job?.jobType;
  const typed = typedJob(entry.workOrderCode);
  // Why no ticket opens from here.
  const noTicket =
    entry.jobTickets == null ? null : entry.jobTickets === 0 ? "The job has no ticket" : entry.jobTickets === 1 ? "Not on the job's ticket" : `The job has ${entry.jobTickets} tickets; this time is on none of them`;
  return (
    <RecordPanel title="Job" icon="lightning">
      <Facts
        items={[
          { label: "Work order", value: job ? <RecordLink href={jobHref(job.id)}>{job.code}</RecordLink> : typed ? `${typed}, not in the work order list` : null },
          { label: "Customer", value: customer ? <RecordLink href={job?.customer ? `/crm/accounts/${job.customer.id}` : null}>{nameCase(customer)}</RecordLink> : null },
          { label: "Site", value: site ? <RecordLink href={job?.location ? `/crm/locations/${job.location.id}` : null}>{nameCase(site)}</RecordLink> : null },
          { label: "Job type", value: type ? sentenceCase(type) : null },
          {
            label: "Sales ticket",
            value: ticket ? (
              <>
                <RecordLink href={`/operations/sales-tickets/${ticket.id}`}>{ticket.number}</RecordLink>
                {ticket.total == null ? null : `, ${money(ticket.total)}`}
              </>
            ) : noTicket,
          },
        ]}
      />
    </RecordPanel>
  );
}

function CrewRow({ other, withDate }: { other: Entry["crew"][number]; withDate?: boolean }) {
  const clock = clockRange(other.clockIn, other.clockOut);
  return (
    <RelatedRow
      title={<RecordLink href={`/hr/employees/${other.id}`}>{personCase(other.name)}</RecordLink>}
      meta={[withDate ? formatYardDate(other.date) : null, other.entries > 1 ? `${count(other.entries, "entry", "entries")} that day` : clock]}
      trailing={<RecordLink href={entryHref(other.entryId)}>{hours(other.hours)}</RecordLink>}
    />
  );
}

/** Everything this person worked in the pay cycle, with this entry in its place. */
function Period({ entry }: { entry: Entry }) {
  const { period } = entry;
  const others = period.entries.filter((row) => row.id !== entry.id);
  const title = `${personCase(entry.technician.name)}, ${dates(period)}`;
  if (!others.length) {
    return (
      <RecordPanel title={title} icon="cycle">
        <EmptyLine>No other time in this {period.cycle ? "pay cycle" : "week"}</EmptyLine>
      </RecordPanel>
    );
  }
  const columns: RecordColumn<PeriodRow>[] = [
    {
      id: "date",
      header: "Date",
      className: "w-[110px]",
      cell: (row) => (row.id === entry.id ? <span className="font-[590]">{formatYardDate(row.date)}</span> : <RecordLink href={entryHref(row.id)} className={plainLink}>{formatYardDate(row.date)}</RecordLink>),
    },
    {
      id: "what",
      header: "Work order",
      cell: (row) => {
        const code = row.workOrderId || typedJob(row.workOrderCode) ? row.workOrderCode : null;
        return (
          <>
            {code ? <RecordLink href={row.workOrderId ? jobHref(row.workOrderId) : null} className={plainLink}>{code}</RecordLink> : <span className={quiet}>{insteadOfJob(row) ?? "No work order"}</span>}
            {row.customerName ? <span className={`block ${quiet}`}>{nameCase(row.customerName)}</span> : null}
          </>
        );
      },
    },
    { id: "clock", header: "In and out", className: "w-[150px]", cell: (row) => clockRange(row.clockIn, row.clockOut) },
    {
      id: "hours",
      header: "Hours",
      align: "right",
      className: "w-[90px]",
      cell: (row) => (
        <>
          <span className={row.repeated ? quiet : undefined}>{hours(row.hours)}</span>
          {row.id === entry.id ? <span className={`block ${quiet}`}>This entry</span> : null}
          {row.repeated ? <span className={`block ${quiet}`}>Repeated</span> : null}
        </>
      ),
    },
  ];
  return (
    <RecordPanel title={title} icon="cycle" trailing={<span className="font-sans text-[14px] text-[#E4E4E7]">{hours(period.hours)}</span>}>
      <RecordTable label={title} columns={columns} rows={period.entries} getKey={(row) => row.id} />
      {period.entries.some((row) => row.repeated) ? <EmptyLine>Repeated rows are not counted in the total.</EmptyLine> : null}
    </RecordPanel>
  );
}

const SHEETS = { WEEKLY: "Weekly timesheet", OFFICE: "Office timesheet", DAILY: "Daily timesheet", CYCLE: "Timesheet workbook of the pay cycle" };
/** The client's own checks on the row that the header does not already say. */
const NOTES: Record<string, string> = {
  "work date outside its pay week": "The date is outside the week the sheet was sent in for.",
  "several WO numbers typed": "Several work order numbers were typed on the sheet; this is one of them.",
};

function Origin({ entry }: { entry: Entry }) {
  const { sheet } = entry;
  if (!sheet) return null;
  const typed = entry.workOrderCode?.trim();
  const notes = [
    ...(entry.importFlags ?? []).flatMap((flag) => NOTES[flag] ?? []),
    // Words such as "Office" in place of a number.
    typed && !entry.job && !typedJob(typed) && /[a-z]/i.test(typed) ? `The work order box says “${typed}”.` : null,
    sheet.byDay ? "The submission was found by person and day: this row is from another copy of the sheet." : null,
  ].filter(Boolean);
  return (
    <RecordPanel title="Where it came from" icon="document">
      <Facts
        items={[
          { label: "Client file", value: SHEETS[sheet.kind] },
          { label: "Submission", value: sheet.number },
          { label: "Form date", value: sheet.date ? formatYardDate(sheet.date) : null },
          { label: "Supervisor", value: sheet.supervisor ? <RecordLink href={sheet.supervisor.id ? `/hr/employees/${sheet.supervisor.id}` : null}>{personCase(sheet.supervisor.name)}</RecordLink> : null },
        ]}
      />
      {notes.length ? (
        <div className="mt-4">
          {notes.map((note) => (
            <EmptyLine key={note}>{note}</EmptyLine>
          ))}
        </div>
      ) : null}
    </RecordPanel>
  );
}
