"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { DashboardColumnChart, DashboardPanel, cn, personCase, sentenceCase } from "@dark-horse-safety/ui";
import { jobStatusBadge, type JobLabel } from "@/lib/job-label";
import { operationsApi, type OperationsDashboard } from "@/lib/operations-api";
import { useCanManage } from "@/features/app-shell/managers-only";
import { AMBER, BLUE, GREEN, SectionHead, money } from "@/features/dashboard/cockpit-ui";
import { CycleHeading } from "@/features/dashboard/cycle-heading";
import { JobsToLookAt, Quiet, ShortLists, count, href } from "@/features/dashboard/dashboard-parts";
import { dayText } from "@/features/dashboard/period-picker";
import { hours } from "@/features/hr/time-words";
import { RecordLoad, useRecordData } from "@/features/records/record-list";
import { EmptyLine, RecordLink, RecordRows, RelatedRow } from "@/features/records/record-parts";
import { RecordTable } from "@/features/records/record-table";
import { FigureTiles } from "@/features/records/figures";
import { CardBones, ChartBones, HeadingBones, SectionBones, Skeleton, TableBones, TileBones } from "@/features/loading/skeletons";

const JOBS = "/operations/work-orders";

type Queue = { words: string; to: string; managersOnly?: boolean };
/** Each queue opens the list that counts the same rows. */
const WAITING: Record<OperationsDashboard["waiting"][number]["id"], Queue> = {
  FORMS: { words: "Filed forms to review", to: "/operations/review?type=form" },
  FORM_CORRECTIONS: { words: "Corrected forms to check", to: "/operations/review?type=correction" },
  CLOSEOUTS: { words: "Closeouts to review", to: "/operations/review?type=closeout" },
  CLOSEOUTS_HELD: { words: "Closeouts on hold", to: "/operations/review?type=closeout&state=held" },
  TICKETS: { words: "Sales tickets to review", to: "/operations/review?type=ticket" },
  READY_TO_INVOICE: { words: "Tickets ready to invoice", to: "/operations/billing?view=ready" },
  HELD_FOR_PO: { words: "Tickets held for a customer PO", to: "/operations/billing?view=po" },
  NO_TICKET: { words: "Finished jobs without a sales ticket", to: "/operations/billing?view=noticket" },
  EXTRA_FORMS: { words: "Requests for an extra form", to: "/operations/review?type=request" },
  TIME_EDITS: { words: "Time edits to approve", to: "/hr/time-entries?tab=edit-requests", managersOnly: true },
  GPS_FLAGS: { words: "GPS flags to review", to: "/hr/time-entries?tab=gps-flags", managersOnly: true },
};
const DISPATCH: Record<OperationsDashboard["dispatch"][number]["id"], Queue> = {
  NEEDS_TECHNICIAN: { words: "Open jobs with nobody assigned", to: href(JOBS, { status: "OPEN", exceptions: "UNASSIGNED" }) },
  DECLINED: { words: "Declined by the technician", to: href(JOBS, { status: "OPEN", exceptions: "DECLINED" }) },
  NO_ANSWER: { words: "Sent to a technician, no answer yet", to: href(JOBS, { status: "OPEN", exceptions: "NO ANSWER" }) },
  IN_PROGRESS: { words: "Jobs in progress", to: href(JOBS, { status: "IN_PROGRESS" }) },
  ON_HOLD: { words: "Jobs on hold", to: href(JOBS, { status: "ON_HOLD" }) },
};

function Queues({ title, rows }: { title: string; rows: Array<Queue & { id: string; count: number }> }) {
  const canManage = useCanManage();
  return (
    <section className="min-w-0">
      <SectionHead title={title} />
      <DashboardPanel className="p-4">
        <RecordRows
          items={rows}
          getKey={(row) => row.id}
          render={(row) => <RelatedRow title={row.managersOnly && !canManage ? row.words : <RecordLink href={row.to}>{row.words}</RecordLink>} trailing={row.count.toLocaleString("en-US")} />}
        />
      </DashboardPanel>
    </section>
  );
}

function Now({ data }: { data: OperationsDashboard }) {
  const waiting = data.waiting.map((row) => ({ ...row, ...WAITING[row.id] }));
  const dispatch = data.dispatch.map((row) => ({ ...row, ...DISPATCH[row.id] }));
  return (
    <div className={cn("grid grid-cols-1 gap-6", dispatch.length > 0 && waiting.length > 0 && "lg:grid-cols-2")}>
      {waiting.length ? <Queues title="Waiting for the office now" rows={waiting} /> : <EmptyLine>Nothing is waiting for the office</EmptyLine>}
      {dispatch.length ? <Queues title="Dispatch now" rows={dispatch} /> : null}
    </div>
  );
}

const LABELS: string[] = ["NO_PAPERWORK", "SCHEDULED"] satisfies JobLabel[];
const statusWords = (id: string) => jobStatusBadge(LABELS.includes(id) ? { jobLabel: id as JobLabel } : { status: id }).label;

const STATUS_COLORS: Record<string, string | undefined> = { COMPLETE: GREEN, SCHEDULED: BLUE, IN_PROGRESS: BLUE, NO_PAPERWORK: undefined };

function Tiles({ data }: { data: OperationsDashboard }) {
  const canManage = useCanManage();
  const { days, jobs, billed, daily = [] } = data;
  const kinds = [
    { id: "ticket" as const, words: (n: number) => count(n, "sales ticket") },
    { id: "other" as const, words: (n: number) => count(n, "other document") },
  ].filter(({ id }) => billed[id].rows);
  const bars = (of: "billed" | "hours", words: (n: number) => string) => daily.map((day) => ({ name: `${dayText(day.day)}: ${words(day[of])}`, value: day[of], on: true }));
  return (
    <FigureTiles
      tiles={[
        jobs.total && {
          kind: "job",
          label: "Jobs",
          value: jobs.total.toLocaleString("en-US"),
          to: href(JOBS, days),
          parts: jobs.byStatus.map(({ id, n }) => ({
            words: `${n.toLocaleString("en-US")} ${id === "NO_PAPERWORK" ? "with " : ""}${statusWords(id).toLowerCase()}`,
            value: n,
            color: id in STATUS_COLORS ? STATUS_COLORS[id] : AMBER,
          })),
        },
        kinds.length && {
          kind: "bill",
          label: "Billed",
          value: money(billed.ticket.amount + billed.other.amount),
          to: href("/operations/sales-tickets", { ...days, billed: kinds.length > 1 ? "any" : kinds[0].id }),
          bars: bars("billed", money),
          notes: kinds.map(({ id, words }) => `${kinds.length > 1 ? `${money(billed[id].amount)} on ` : "On "}${words(billed[id].rows)}`),
        },
        data.hours.total && {
          kind: "hours",
          label: "Hours on timesheets",
          value: hours(data.hours.total),
          to: canManage ? href("/hr/time-entries", days) : null,
          bars: bars("hours", hours),
          notes: [count(data.hours.people, "person", "people")],
        },
      ]}
    />
  );
}

const WEEKDAY = new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "UTC" });

function JobsPerDay({ data }: { data: OperationsDashboard }) {
  const router = useRouter();
  if (!data.perDay.length) return null;
  const jobs = new Map(data.perDay.map((day) => [day.id, day.n]));
  const days: string[] = [];
  for (let day = data.days.from; day <= data.days.to; day = new Date(Date.parse(day) + 86_400_000).toISOString().slice(0, 10)) days.push(day);
  const busiest = data.perDay[0];
  return (
    <section>
      <SectionHead title="Jobs per day" />
      <DashboardPanel className="p-4">
        <p className="mb-6 font-sans text-[13px] leading-5 text-[#A1A1AA]">
          Busiest day: {WEEKDAY.format(new Date(busiest.id))}, {dayText(busiest.id)}, {count(busiest.n, "job")}
        </p>
        <DashboardColumnChart
          ariaLabel="Jobs per day. Choose a day to open its jobs."
          formatTick={(n) => (Number.isInteger(n) ? String(n) : "")}
          onPick={(day) => router.push(href(JOBS, { from: day, to: day }))}
          columns={days.map((day) => {
            const weekday = WEEKDAY.format(new Date(day));
            const n = jobs.get(day) ?? 0;
            return { id: day, label: weekday.slice(0, 3), shortLabel: weekday.slice(0, 1), note: String(Number(day.slice(8))), value: n, title: `${weekday}, ${dayText(day)}`, lines: [n ? count(n, "job") : "No jobs"], active: true };
          })}
        />
      </DashboardPanel>
    </section>
  );
}

function ToLookAt({ data }: { data: OperationsDashboard }) {
  const { notBilled, noForms, noPo } = data.attention;
  const all = (filter: Record<string, string>) => href(JOBS, { ...data.days, ...filter });
  const lists = [
    { title: "Nothing billed", about: "Finished jobs with no amount on file", jobs: notBilled, all: all({ billing: "NOT_BILLED" }) },
    { title: "No form filed", about: "Finished jobs, newest first", jobs: noForms, all: all({ forms: "NONE" }) },
    { title: "Customer PO missing", about: "The job asks for a customer PO and none is on file", jobs: noPo, all: all({ exceptions: "MISSING PO" }) },
  ].filter((list) => list.jobs.total);
  if (!lists.length) return null;
  return (
    <section>
      <SectionHead title="Jobs to look at" />
      <ShortLists>
        {lists.map((list) => (
          <JobsToLookAt key={list.title} {...list} />
        ))}
      </ShortLists>
    </section>
  );
}

function Work({ data }: { data: OperationsDashboard }) {
  const canManage = useCanManage();
  const { people, types, days } = data;
  if (!people.length && !types.length) return null;
  return (
    <div className={cn("grid grid-cols-1 gap-6", people.length > 0 && types.length > 0 && "lg:grid-cols-2")}>
      {people.length ? (
        <section className="min-w-0">
          <SectionHead title="Who worked most hours" />
          <DashboardPanel className="p-4">
            <RecordTable
              label="Who worked most hours"
              rows={people}
              getKey={(p) => p.id}
              columns={[
                { id: "name", header: "Employee", cell: (p) => (canManage ? <RecordLink href={`/hr/employees/${p.id}`}>{personCase(p.name)}</RecordLink> : personCase(p.name)) },
                { id: "hours", header: "Hours", align: "right", cell: (p) => (canManage ? <RecordLink href={href("/hr/time-entries", { tech: p.id, ...days })}>{hours(p.hours)}</RecordLink> : hours(p.hours)) },
                { id: "jobs", header: "Jobs", align: "right", cell: (p) => p.jobs || <Quiet>None</Quiet> },
              ]}
            />
          </DashboardPanel>
        </section>
      ) : null}
      {types.length ? (
        <section className="min-w-0">
          <SectionHead title="Jobs by type" />
          <DashboardPanel className="p-4">
            <RecordTable
              label="Jobs by type"
              rows={types}
              getKey={(t) => t.id}
              columns={[
                { id: "type", header: "Job type", cell: (t) => <RecordLink href={href(JOBS, { ...days, jobType: t.id })}>{sentenceCase(t.id)}</RecordLink> },
                { id: "jobs", header: "Jobs", align: "right", cell: (t) => t.n.toLocaleString("en-US") },
              ]}
            />
          </DashboardPanel>
        </section>
      ) : null}
    </div>
  );
}

/** The Operations dashboard: what waits for the office, and the work of a pay cycle. The cycle lives in the address. */
export function OperationsDashboardPage() {
  const router = useRouter();
  const cycleId = useSearchParams().get("cycleId") ?? "";
  const { data, error, busy, reload } = useRecordData(`operations:${cycleId}`, () => operationsApi.dashboardOperations(cycleId || undefined));
  if (!data) {
    return error ? (
      <div className="p-5">
        <RecordLoad what="the Operations dashboard" error={error} onRetry={reload} />
      </div>
    ) : (
      <Skeleton what="the Operations dashboard" look="dashboard">
        <SectionBones>
          <CardBones count={2} className="gap-2 xl:grid-cols-2" />
        </SectionBones>
        <HeadingBones actions={1} />
        <TileBones kind="dashboard" count={3} />
        <SectionBones>
          <ChartBones />
        </SectionBones>
        <SectionBones>
          <CardBones count={2} className="gap-2 xl:grid-cols-2" />
        </SectionBones>
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <TableBones records cols={3} rows={5} />
          <TableBones records cols={3} rows={5} />
        </div>
      </Skeleton>
    );
  }
  return (
    <div data-readable className="space-y-6 overflow-x-hidden bg-shell p-4 sm:p-5">
      <Now data={data} />
      <CycleHeading period={data.period} cycleId={cycleId} busy={busy} onPick={(id) => router.push(href("/operations", { cycleId: id }), { scroll: false })} />
      <div aria-busy={busy} className={cn("space-y-6 transition-opacity", busy && "opacity-60")}>
        <Tiles data={data} />
        <JobsPerDay data={data} />
        <ToLookAt data={data} />
        <Work data={data} />
      </div>
    </div>
  );
}
