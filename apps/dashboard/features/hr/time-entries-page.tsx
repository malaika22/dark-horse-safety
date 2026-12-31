"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DashboardBadge,
  DashboardBulkSelectBar,
  DashboardDateRange,
  DashboardExportMenu,
  DashboardPagination,
  DashboardRowActionMenu,
  DashboardSearchInput,
  DashboardToolbarButton,
  cn,
  nameCase,
  personCase,
  sentenceCase,
} from "@dark-horse-safety/ui";
import { downloadCsv, hrApi, type HrTimeEntry, type HrTimeEntryKpi } from "@/lib/hr-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { openListTab, useDebouncedValue, useRememberListUrl, useUrlParams, useUrlReady, useUrlSearch, useUrlValue } from "@/lib/use-url-search";
import { formatYardDate } from "@/lib/yard-time";
import { ManagersOnly } from "@/features/app-shell/managers-only";
import { useCrmDialogs } from "@/features/crm/use-crm-dialogs";
import { CurrentCycleNote } from "@/features/dashboard/current-cycle-note";
import { cycleDates } from "@/features/dashboard/cycle-heading";
import { CyclePicker, cycleYear } from "@/features/dashboard/cycle-picker";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { MissingParts } from "@/features/records/missing-parts";
import { FilterChoice, RecordSelect, useRecordData } from "@/features/records/record-list";
import { RecordEmpty, RecordLink } from "@/features/records/record-parts";
import { RecordTable, type RecordColumn } from "@/features/records/record-table";
import { RecordTabs } from "@/features/records/record-tabs";
import { FigureRow, type Figure } from "@/features/records/figures";
import { HeadingBones, Skeleton, TabBones, TableBones, TileBones, ToolbarBones } from "@/features/loading/skeletons";
import { GpsFlagList } from "./gps-flag-list";
import { TimeEditRequests } from "./time-edit-requests-page";
import { FLAG_WORDS, categoryWords, clockRange, hours, insteadOfJob, isClientEntry, statusWords, typedJob } from "./time-words";

// Filters, sort and page live in the URL, so refresh, Back and shared links keep them. `cycle` empty: the current pay
// cycle, or the last worked one while the current is empty; "all": every day.
const FILTERS = { status: "", tech: "", customer: "", jobType: "", cat: "", bill: "", wo: "", flag: "", mco: "", gps: "" };
const DAYS = { cycle: "", from: "", to: "" };
const URL_DEFAULTS = { ...DAYS, ...FILTERS, sort: "date", dir: "desc", page: "1", size: "25" };
/** The filters the figures on top set; pressing one replaces the others. */
const NO_FIGURE = { status: "", bill: "", wo: "", flag: "", mco: "", gps: "" };

const SORTS = [
  { value: "date.desc", label: "Newest first" },
  { value: "date.asc", label: "Oldest first" },
  { value: "hours.desc", label: "Most hours first" },
  { value: "person.asc", label: "Person, A to Z" },
];
const WO_WORDS: Record<string, string> = { yes: "With a work order", no: "Without a work order", missing: "Regular time without one" };

const count = (n: number) => n.toLocaleString("en-US");
const plural = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;
const quiet = "text-[#A1A1AA]";
/** The only colour in the table: somebody in the office has to act. */
const act = "text-[#FFB900]";
const plainLink = "no-underline hover:underline focus-visible:underline";

const canApprove = (entry: HrTimeEntry) => !isClientEntry(entry) && !entry.locked && !["APPROVED", "LOCKED"].includes(entry.status);

const COLUMNS: RecordColumn<HrTimeEntry>[] = [
  {
    id: "date",
    header: "Date",
    className: "w-[115px]",
    cell: (entry) => <RecordLink href={`/hr/time-entries/${entry.id}`} className="font-[510]">{formatYardDate(entry.date)}</RecordLink>,
  },
  {
    id: "person",
    header: "Person",
    className: "w-[145px]",
    cell: (entry) => <RecordLink href={`/hr/employees/${entry.technician.id}`} className={plainLink}>{personCase(entry.technician.name)}</RecordLink>,
  },
  {
    id: "job",
    header: "Work order",
    cell: (entry) => {
      const job = entry.workOrderId || typedJob(entry.workOrderCode) ? entry.workOrderCode : null;
      if (!job) {
        const instead = insteadOfJob(entry);
        return <span className={instead ? quiet : isClientEntry(entry) ? undefined : act}>{instead ?? "No work order"}</span>;
      }
      return (
        <>
          <RecordLink href={entry.workOrderId ? `/operations/work-orders/${entry.workOrderId}` : null} className={entry.workOrderId ? plainLink : undefined}>{job}</RecordLink>
          <span className={cn("block", quiet)}>{entry.customerName ? nameCase(entry.customerName) : entry.workOrderId ? null : "Not in the work order list"}</span>
        </>
      );
    },
  },
  {
    id: "ticket",
    header: "Sales ticket",
    className: "w-[100px]",
    cell: (entry) =>
      entry.salesTicketId ? <RecordLink href={`/operations/sales-tickets/${entry.salesTicketId}`} className={plainLink}>{entry.salesTicketCode ?? "Open"}</RecordLink> : null,
  },
  {
    id: "category",
    header: "Category",
    className: "w-[110px]",
    cell: (entry) => (
      <>
        {categoryWords(entry.category)}
        {/* "Non-billable" says it already. */}
        {entry.category === "NON_BILLABLE" && !entry.billable ? null : <span className={cn("block", quiet)}>{entry.billable ? "Billable" : "Not billable"}</span>}
      </>
    ),
  },
  {
    id: "clock",
    header: "In and out",
    className: "w-[155px]",
    cell: (entry) => (
      <>
        {clockRange(entry.clockIn, entry.clockOut) || <span className={quiet}>Only hours given</span>}
        {entry.clockIn && !entry.clockOut ? <span className={cn("block", act)}>No clock-out</span> : null}
      </>
    ),
  },
  {
    id: "hours",
    header: "Hours",
    align: "right",
    className: "w-[80px]",
    cell: (entry) => (
      <>
        <span className={entry.duplicateOfId ? quiet : undefined}>{hours(entry.hours)}</span>
        {entry.duplicateOfId ? <span className={cn("block", quiet)}>Repeated</span> : null}
      </>
    ),
  },
  {
    id: "status",
    header: "Status",
    className: "w-[140px]",
    cell: (entry) =>
      isClientEntry(entry) ? (
        <DashboardBadge>Client timesheet</DashboardBadge>
      ) : (
        <DashboardBadge variant={entry.status === "APPROVED" ? "success" : canApprove(entry) ? "warning" : "offline"}>{statusWords(entry.status)}</DashboardBadge>
      ),
  },
];

const EntryBones = () => (
  <>
    <TileBones kind="list" count={5} />
    <ToolbarBones filters={10} />
    <TableBones cols={COLUMNS.length} records />
  </>
);

/** HR → Time Entries: the hours, the requests to change them, and the clock-ins with a GPS problem. */
export function TimeEntriesPage() {
  // The first render may still read the previous page's URL: wait for this page's filters.
  const ready = useUrlReady();
  return (
    <ManagersOnly>
      {ready ? (
        <TimeTabs />
      ) : (
        <Skeleton what="time entries" look="records">
          <HeadingBones />
          <TabBones count={3} />
          <EntryBones />
        </Skeleton>
      )}
    </ManagersOnly>
  );
}

function TimeTabs() {
  const tab = useUrlValue("tab");
  // The whole lists, whatever the filters under the tabs.
  const entries = useRecordData("entries", () => hrApi.listTimeEntries({ cycle: "all", page: 1, pageSize: 1 }));
  const requests = useRecordData("requests", () => hrApi.listTimeEditRequests({ status: "ALL", page: 1, pageSize: 1 }));
  const forms = useRecordData("forms", () => hrApi.correctionForms({ pageSize: 1 }));
  const gps = useRecordData("gps", () => hrApi.gpsFlagsOverview());
  return (
    <div data-readable className="space-y-4 bg-shell p-3 sm:p-5">
      <h1 className="font-sans text-[18px] font-[590] text-[#E4E4E7] md:text-[22px]">Time entries</h1>
      <RecordTabs
        label="Time entries"
        value={tab}
        onChange={openListTab}
        tabs={[
          { id: "entries", label: "Time entries", count: entries.data?.total, render: () => <EntryList /> },
          {
            id: "edit-requests",
            label: "Edit requests",
            count: requests.data && forms.data ? requests.data.total + forms.data.all : undefined,
            render: () => <TimeEditRequests sent={requests.data?.total} forms={forms.data?.all} onChanged={requests.reload} />,
          },
          { id: "gps-flags", label: "GPS flags", count: gps.data?.flags.length, render: () => <GpsFlagList overview={gps.data} error={gps.error} onChanged={gps.reload} /> },
        ]}
      />
    </div>
  );
}

function EntryList() {
  const router = useRouter();
  const { askPrompt, dialogs } = useCrmDialogs();
  const [raw, setUrl] = useUrlParams(URL_DEFAULTS);
  const [typed, setTyped] = useUrlSearch();
  useRememberListUrl();
  const q = useDebouncedValue(typed.trim());
  const [picked, setPicked] = React.useState<string[]>([]);
  const [busy, setBusy] = React.useState(false);

  // Older links say "ANY" for no filter, and the HR dashboard asks for missing clock-outs as a status.
  const url = Object.fromEntries(Object.entries(raw).map(([key, value]) => [key, value === "ANY" ? "" : value])) as typeof URL_DEFAULTS;
  if (url.status === "MISSING_CO") {
    url.status = "";
    url.mco = "1";
  }
  const dated = Boolean(url.from || url.to);
  const filters = {
    q: q || undefined,
    cycle: dated ? undefined : url.cycle || undefined,
    dateFrom: url.from || undefined,
    dateTo: url.to || undefined,
    status: url.status || undefined,
    technicianId: url.tech || undefined,
    customer: url.customer || undefined,
    jobType: url.jobType || undefined,
    category: url.cat || undefined,
    billable: url.bill || undefined,
    wo: url.wo || undefined,
    flag: url.flag || undefined,
    missingClockOut: url.mco || undefined,
    gpsFlagged: url.gps || undefined,
  };
  const page = Math.max(1, Number(url.page) || 1);
  const pageSize = Number(url.size) || 25;
  const paging = { page, pageSize, sort: url.sort, direction: url.dir === "asc" ? ("asc" as const) : ("desc" as const) };
  const list = useRecordData(JSON.stringify([filters, paging]), () => hrApi.listTimeEntries({ ...filters, ...paging }));
  const figures = useRecordData(JSON.stringify(filters), () => hrApi.timeEntriesKpi(filters));
  const options = useRecordData(JSON.stringify(filters), () => hrApi.timeEntryFilterOptions(filters));
  const refresh = () => {
    setPicked([]);
    list.reload();
    figures.reload();
    options.reload();
  };

  /** Another filter starts at the first page, with nothing selected. */
  const filter = (patch: Partial<typeof URL_DEFAULTS>) => {
    setPicked([]);
    setUrl({ ...patch, page: "1" });
  };
  const clear = () => {
    setTyped("");
    filter(FILTERS);
  };

  if (!list.data || !figures.data || !options.data) {
    const error = list.error ?? figures.error ?? options.error;
    return (
      <OpsDetailStateGate loading={!error} skeleton={<Skeleton what="time entries"><EntryBones /></Skeleton>} error={error ?? undefined} onRetry={refresh}>
        {null}
      </OpsDetailStateGate>
    );
  }
  const { items, total } = list.data;
  const kpi = figures.data;
  const choices = options.data;
  const { period } = kpi;
  const filtered = Boolean(q || Object.keys(FILTERS).some((key) => url[key as keyof typeof FILTERS]));
  const currentEmpty = Boolean(period && period.latestId !== period.current.id);
  const cycles = [
    // The current cycle can be picked while nothing is in it yet.
    ...(period && !choices.cycles.some((cycle) => cycle.id === period.current.id) ? [{ ...period.current, code: period.current.endDate, state: "Current" }] : []),
    ...choices.cycles.map((cycle) => ({ ...cycle, state: undefined })),
  ].map((cycle) => ({ id: cycle.id, dates: cycleDates(cycle), year: cycleYear(cycle.code), state: cycle.state }));

  const run = async (work: () => Promise<string>, changes = true) => {
    setBusy(true);
    try {
      toastSuccess(await work());
      if (changes) refresh();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  };
  const ask = async (entry: HrTimeEntry, title: string, label: string, confirmLabel: string, send: (text: string) => Promise<unknown>, done: string) => {
    const text = (await askPrompt({ title: `${title}: ${personCase(entry.technician.name)}, ${formatYardDate(entry.date)}`, label, confirmLabel }))?.trim();
    if (text) await run(() => send(text).then(() => done));
  };
  const exportAll = () =>
    run(async () => {
      const { data } = await hrApi.exportTimeEntries({ ...filters, sort: paging.sort, direction: paging.direction });
      downloadCsv(data.csv, data.filename);
      return `${plural(data.count, "entry", "entries")} exported`;
    }, false);

  // Only entries made in the app can be approved, so only they can be selected.
  const open = items.filter(canApprove);
  const toggle = (ids: string[], on: boolean) => setPicked((now) => (on ? [...new Set([...now, ...ids])] : now.filter((id) => !ids.includes(id))));
  const columns: RecordColumn<HrTimeEntry>[] = open.length
    ? [
        COLUMNS[0],
        {
          id: "select",
          header: "Select",
          className: "w-[60px]",
          cell: (entry) =>
            canApprove(entry) ? (
              <input type="checkbox" className="h-4 w-4" checked={picked.includes(entry.id)} onChange={(event) => toggle([entry.id], event.target.checked)} aria-label={`Select ${personCase(entry.technician.name)}, ${formatYardDate(entry.date)}`} />
            ) : null,
        },
        ...COLUMNS.slice(1),
      ]
    : COLUMNS;

  return (
    <div className="space-y-4">
      {period && !period.isCurrent ? (
        <CurrentCycleNote
          cycle={{ id: period.current.id, dateRange: cycleDates(period.current) }}
          isEmpty={currentEmpty && period.id === period.latestId}
          onShow={(cycle) => filter({ ...DAYS, cycle })}
        />
      ) : null}

      <MissingParts of={choices} onRetry={refresh} />
      <Figures kpi={kpi} url={url} onPick={(patch) => filter({ ...NO_FIGURE, ...patch })} onPeople={(sort) => filter(sort)} />

      <div className="flex flex-wrap items-center gap-2">
        <DashboardSearchInput
          containerClassName="w-full flex-none sm:w-[300px]"
          aria-label="Search person, job, customer or site"
          placeholder="Search person, job, customer or site"
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value);
            setPicked([]);
            if (page !== 1) setUrl({ page: "1" });
          }}
        />
        <CyclePicker
          cycles={cycles}
          value={dated ? "" : url.cycle === "all" ? "all" : (period?.id ?? url.cycle)}
          label={dated ? "Pay cycle" : undefined}
          pinned={[{ id: "all", label: "All time" }]}
          onPick={(cycle) => filter({ ...DAYS, cycle })}
        />
        <DashboardDateRange className="h-8" label="Dates" from={url.from} to={url.to} onChange={(range) => filter({ ...DAYS, ...range })} />
        <FilterChoice label="Person" all="Everybody" value={url.tech} choices={choices.technicians} words={personCase} onChange={(tech) => filter({ tech })} />
        <FilterChoice label="Customer" all="All customers" value={url.customer} choices={choices.customers} words={nameCase} onChange={(customer) => filter({ customer })} />
        <FilterChoice label="Job type" all="All job types" value={url.jobType} choices={choices.jobTypes} words={sentenceCase} onChange={(jobType) => filter({ jobType })} />
        <FilterChoice
          label="Work order"
          all="With or without a work order"
          value={url.wo}
          choices={[...choices.workOrder, ...(url.wo === "missing" ? [{ value: "missing", label: "missing", n: kpi.jobMissing }] : [])]}
          words={(value) => WO_WORDS[value] ?? value}
          onChange={(wo) => filter({ wo })}
        />
        <FilterChoice label="Category" all="All categories" value={url.cat} choices={choices.categories} words={categoryWords} onChange={(cat) => filter({ cat })} />
        <FilterChoice label="Billable" all="Billable or not" value={url.bill} choices={choices.billable} words={(value) => (value === "BILLABLE" ? "Billable" : "Not billable")} onChange={(bill) => filter({ bill })} />
        <FilterChoice label="Check" all="Any check" value={url.flag} choices={choices.flags} words={(value) => FLAG_WORDS[value] ?? value} onChange={(flag) => filter({ flag })} />
        {/* Every client row is approved: a status only tells entries made in the app apart. */}
        <FilterChoice
          label="Status"
          all="Any status"
          value={url.status}
          choices={[...choices.statuses, ...(url.status === "TO_APPROVE" ? [{ value: "TO_APPROVE", label: "TO_APPROVE", n: kpi.toApprove }] : [])]}
          words={(status) => (status === "TO_APPROVE" ? "Waiting for a decision" : statusWords(status))}
          onChange={(status) => filter({ status, mco: "" })}
        />
        <RecordSelect
          label="Sort"
          value={SORTS.some(({ value }) => value === `${url.sort}.${url.dir}`) ? `${url.sort}.${url.dir}` : "date.desc"}
          options={SORTS}
          onChange={(next) => {
            const [sort, dir] = next.split(".");
            filter({ sort, dir });
          }}
        />
        {filtered ? <DashboardToolbarButton onClick={clear}>Clear filters</DashboardToolbarButton> : null}
        <div className="sm:ml-auto">
          <DashboardExportMenu items={[{ id: "csv", label: `Export ${plural(total, "entry", "entries")} (CSV)`, onSelect: () => void exportAll() }]} />
        </div>
      </div>

      <DashboardBulkSelectBar
        selectedCount={picked.length}
        actions={
          <>
            <DashboardToolbarButton onClick={() => setPicked([])}>Clear selection</DashboardToolbarButton>
            <DashboardToolbarButton variant="primary" disabled={busy} onClick={() => void run(() => hrApi.bulkApproveTimeEntries(picked).then((res) => res.data.message))}>
              Approve
            </DashboardToolbarButton>
          </>
        }
      />

      {items.length ? (
        <>
          {open.length > 1 ? (
            <DashboardToolbarButton onClick={() => toggle(open.map((entry) => entry.id), true)}>Select the {open.length} to approve on this page</DashboardToolbarButton>
          ) : null}
          {/* Old rows stay readable but dimmed while the next page loads. */}
          <div aria-busy={list.busy} className={cn("overflow-x-auto rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-4 pt-3 sm:px-2 sm:pt-2 transition-opacity", list.busy && "pointer-events-none opacity-50")}>
            <RecordTable
              label="Time entries"
              className="sm:min-w-[1060px]"
              columns={columns}
              rows={items}
              getKey={(entry) => entry.id}
              rowHref={(entry) => `/hr/time-entries/${entry.id}`}
              menu={(entry) => (
                <DashboardRowActionMenu
                  items={[
                    { id: "open", label: "Open entry", onSelect: () => router.push(`/hr/time-entries/${entry.id}`) },
                    ...(isClientEntry(entry)
                      ? []
                      : [
                          ...(canApprove(entry) ? [{ id: "approve", label: "Approve", onSelect: () => void run(() => hrApi.approveTimeEntry(entry.id).then(() => "Time entry approved")) }] : []),
                          ...(entry.locked
                            ? []
                            : [
                                {
                                  id: "correction",
                                  label: "Ask for a correction…",
                                  onSelect: () => void ask(entry, "Ask for a correction", "What is wrong", "Send", (reason) => hrApi.requestTimeEntryCorrection(entry.id, { reason }), "Correction requested"),
                                },
                              ]),
                          { id: "note", label: "Add a note…", onSelect: () => void ask(entry, "Add a note", "Note", "Add", (text) => hrApi.addTimeEntryNote(entry.id, text), "Note added") },
                        ]),
                  ]}
                />
              )}
            />
          </div>
          <DashboardPagination
            page={page}
            pageSize={pageSize}
            total={total}
            onPageChange={(next) => {
              setPicked([]);
              setUrl({ page: String(next) });
            }}
            onPageSizeChange={(size) => filter({ size: String(size) })}
          />
        </>
      ) : total ? (
        <RecordEmpty title="Nothing on this page" action={{ label: "First page", onClick: () => setUrl({ page: "1" }) }} />
      ) : filtered ? (
        <RecordEmpty icon="cycle" title="No time entry matches" why={q ? `Nothing found for “${q}” with these filters.` : "No entry matches these filters together."} action={{ label: "Clear filters", onClick: clear }} />
      ) : (
        <RecordEmpty
          icon="cycle"
          title={period ? `No time from ${cycleDates(period)}` : "No time on these days"}
          later="Clock-ins from the phone show here."
          action={{ label: currentEmpty && period?.isCurrent ? "Show the last worked cycle" : "Show all time", onClick: () => filter({ ...DAYS, cycle: currentEmpty && period?.isCurrent ? "" : "all" }) }}
        />
      )}
      {dialogs}
    </div>
  );
}

/** Every figure is a filter (People sorts by person). One that is 0 is left out, unless its filter is on. */
function Figures({
  kpi,
  url,
  onPick,
  onPeople,
}: {
  kpi: HrTimeEntryKpi;
  url: typeof URL_DEFAULTS;
  onPick: (patch: Partial<typeof NO_FIGURE>) => void;
  onPeople: (sort: { sort: string; dir: string }) => void;
}) {
  const isOn = (patch: Partial<typeof NO_FIGURE>) => Object.entries({ ...NO_FIGURE, ...patch }).every(([key, value]) => url[key as keyof typeof NO_FIGURE] === value);
  const byPerson = url.sort === "person";
  const pick = (patch: Partial<typeof NO_FIGURE>) => ({ on: isOn(patch), onPick: () => onPick(isOn(patch) ? {} : patch) });
  const waiting: Array<{ n: number; patch: Partial<typeof NO_FIGURE> } & Omit<Figure, "value">> = [
    { kind: "waiting", label: "To approve", n: kpi.toApprove, about: "Sent from the phone", tone: "act", patch: { status: "TO_APPROVE" } },
    { kind: "problem", label: "Missing clock-out", n: kpi.missingClockOut, about: "Clocked in, never out", tone: "act", patch: { mco: "1" } },
    { kind: "job", label: "No work order", n: kpi.jobMissing, about: "Regular time without a job", tone: "act", patch: { wo: "missing" } },
    { kind: "site", label: "GPS flags", n: kpi.gpsFlagged, about: "Outside the job site or no GPS", patch: { gps: "1" } },
    { kind: "archived", label: "Repeated rows", n: kpi.repeated, about: "Not counted in the hours", patch: { flag: "repeated" } },
  ];
  return (
    <FigureRow
      figures={[
        { label: "All hours", value: hours(kpi.hours), note: plural(kpi.entries, "entry", "entries"), ...pick({}) },
        {
          kind: "person",
          label: "People",
          value: count(kpi.people),
          about: byPerson ? "Listed by person" : "Press to list by person",
          on: byPerson,
          onPick: () => onPeople(byPerson ? { sort: "date", dir: "desc" } : { sort: "person", dir: "asc" }),
        },
        (kpi.billableEntries || url.bill === "BILLABLE") && {
          kind: "money",
          label: "Billable hours",
          value: hours(kpi.billableHours),
          note: `In ${plural(kpi.billableEntries, "entry", "entries")}`,
          ...pick({ bill: "BILLABLE" }),
        },
        ...waiting.filter(({ n, patch }) => n || isOn(patch)).map(({ n, patch, ...figure }) => ({ ...figure, value: count(n), ...pick(patch) })),
      ]}
    />
  );
}
