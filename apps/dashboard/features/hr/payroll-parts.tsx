"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DashboardBadge,
  DashboardPagination,
  DashboardPanel,
  DashboardRowActionMenu,
  DashboardSearchInput,
  DashboardToolbarButton,
  cn,
  personCase,
  sentenceCase,
  type DashboardBadgeVariant,
} from "@dark-horse-safety/ui";
import { ApiError } from "@dark-horse-safety/api-client";
import { hrApi, type HrPayrollException, type HrPayrollKpi, type HrPayrollRow } from "@/lib/hr-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { pushUrl, useDebouncedValue, useRememberListUrl, useUrlParams, useUrlSearch } from "@/lib/use-url-search";
import { formatYardDate } from "@/lib/yard-time";
import { CurrentCycleNote } from "@/features/dashboard/current-cycle-note";
import { cycleDates } from "@/features/dashboard/cycle-heading";
import { CyclePicker, cycleState, cycleYear } from "@/features/dashboard/cycle-picker";
import { FilterChoice, RecordLoad, RecordSelect, useRecordData } from "@/features/records/record-list";
import { RecordEmpty, RecordLink, money } from "@/features/records/record-parts";
import { RecordTable, type RecordColumn } from "@/features/records/record-table";
import { TableSkeleton } from "@/features/loading/skeletons";
import { leftToDo, people } from "./payroll-left";
import { hours } from "./time-words";

// Shared by the two steps of Payroll, so they never say different things about the same person.

const PAGE_SIZE = 25;
const FILTERS = { status: "", hasExceptions: "" };
const URL_DEFAULTS = { cycle: "", ...FILTERS, sort: "name", dir: "asc", page: "1" };
export const ADMIN_ONLY = "Only admins can see payroll";
/** Pay checks and timesheets round differently; less than this is not a difference. */
const ROUNDING = 0.05;

const STATUS: Record<string, { label: string; variant: DashboardBadgeVariant }> = {
  PAID: { label: "Paid", variant: "success" },
  NO_CHECK: { label: "No pay check", variant: "warning" },
  READY: { label: "Ready", variant: "success" },
  REVIEW: { label: "To review", variant: "warning" },
  BLOCK: { label: "Blocked", variant: "error" },
  EXPORTED: { label: "Exported", variant: "offline" },
};
const SORTS = [
  { value: "name.asc", label: "Person, A to Z" },
  { value: "total.desc", label: "Most hours first" },
  { value: "ot.desc", label: "Most overtime first" },
  { value: "paid.desc", label: "Most paid hours first" },
  { value: "gross.desc", label: "Highest gross first" },
  { value: "status.asc", label: "Status" },
];

const quiet = "text-[#A1A1AA]";
/** Hours on one line; a quiet 0 for a person who has hours, and nothing for one without any (their row says why). */
const some = (n: number, row: HrPayrollRow) => (n || row.totalHours ? <span className={cn("whitespace-nowrap", !n && quiet)}>{hours(n)}</span> : null);
/** "7.5 h more than the timesheet"; null when they agree. */
const difference = (paid: number, timesheet: number) =>
  Math.abs(paid - timesheet) < ROUNDING ? null : `${hours(Math.abs(paid - timesheet))} ${paid > timesheet ? "more" : "less"} than the timesheet`;

const failed = (err: unknown) => {
  throw err instanceof ApiError && err.status === 403 ? new Error(ADMIN_ONLY) : err;
};

/** The cycle, filters and page in the address, with the figures and rows they give. */
export function usePayroll() {
  useRememberListUrl();
  // Only read here and changed with pushUrl, so Back and a link to this same page also change what is shown.
  const [raw] = useUrlParams(URL_DEFAULTS);
  const [typed, setTyped] = useUrlSearch();
  const q = useDebouncedValue(typed.trim());
  const [busy, setBusy] = React.useState(false);
  // Older links say "ANY", or ask for a status that no longer exists (HOLD, ERROR): everybody.
  const url = { ...raw, status: STATUS[raw.status] ? raw.status : "", hasExceptions: raw.hasExceptions === "ANY" ? "" : raw.hasExceptions };
  const page = Math.max(1, Number(url.page) || 1);
  const query = {
    cycleId: url.cycle || undefined,
    q: q || undefined,
    status: url.status || undefined,
    hasExceptions: url.hasExceptions || undefined,
    sort: url.sort,
    direction: url.dir === "desc" ? ("desc" as const) : ("asc" as const),
  };
  const figures = useRecordData(url.cycle, () =>
    hrApi.payrollReviewKpi(query.cycleId).then((res) => {
      // The dashboard and the server are updated one after the other.
      if (!res.data.hours) throw new Error("The app is being updated. Try again in a few minutes.");
      return res;
    }, failed),
  );
  const list = useRecordData(JSON.stringify([query, page]), () => hrApi.listPayrollReview({ ...query, page, pageSize: PAGE_SIZE }).catch(failed));
  const kpi = figures.data;
  // Only a cycle that can be locked has something that stops the lock.
  const toLock = kpi && !kpi.paidOn && kpi.canLock ? kpi.cycleId : "";
  const lock = useRecordData(toLock, () => (toLock ? hrApi.payrollLockPreview(toLock) : Promise.resolve({ data: null })));
  const reload = () => {
    figures.reload();
    list.reload();
    lock.reload();
  };
  /** Runs one action: its message, or its error. */
  const run = async (work: () => Promise<string | void>) => {
    setBusy(true);
    try {
      const done = await work();
      if (done) toastSuccess(done);
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  };
  return {
    url,
    /** Another filter starts at the first page. */
    filter: (patch: Partial<typeof URL_DEFAULTS> & { tab?: string; q?: string }) => pushUrl({ page: "", ...patch }),
    typed,
    setTyped,
    page,
    /** What the rows are filtered by, for a download of all of them; the cycle is the one on screen. */
    query: { ...query, cycleId: kpi?.cycleId ?? query.cycleId },
    kpi,
    list: list.data,
    /** What stops the lock of the cycle on screen; undefined until it is known. */
    problems: toLock ? (lock.data?.cycleId === toLock ? lock.data.problems : undefined) : [],
    problemsError: lock.error,
    loading: figures.busy || list.busy,
    error: figures.error,
    listError: list.error,
    reload,
    busy,
    run,
  };
}
export type Payroll = ReturnType<typeof usePayroll>;

/** One step: what it is for, the cycle, what is left to do in it, its figures and its people. */
export function PayrollStep({
  what,
  payroll,
  actions,
  detailed,
  onException,
  children,
}: {
  /** What the step is for, in plain words. */
  what: string;
  payroll: Payroll;
  actions: (kpi: HrPayrollKpi) => React.ReactNode;
  /** Splits the worked hours into jobs and other work; the reviewer makes room for it. */
  detailed?: boolean;
  /** Opens the dialog of an exception that is solved here; the others are links. */
  onException?: (exception: HrPayrollException) => void;
  /** The step's dialogs. */
  children?: React.ReactNode;
}) {
  const router = useRouter();
  const cycles = useRecordData("cycles", hrApi.payrollCycles);
  const { url, filter, typed, setTyped, page, kpi, list, loading, listError, reload } = payroll;

  if (!kpi) return null;
  const { items, total } = list ?? { items: [], total: 0 };
  const filtered = Boolean(typed.trim() || url.status || url.hasExceptions);
  const clear = () => filter({ q: "", ...FILTERS });
  const dates = cycleDates(kpi);

  return (
    <>
      <p className={cn("max-w-[90ch] font-sans text-[14px] leading-5", quiet)}>{what}</p>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1 font-sans text-[14px] leading-5 text-[#A1A1AA]">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h2 className="text-[16px] font-[510] text-[#E4E4E7]">Cycle {kpi.cycleCode}</h2>
            <CyclePicker
              value={kpi.cycleId}
              label={dates}
              onPick={(cycle) => filter({ cycle })}
              cycles={(cycles.data ?? []).map((c) => ({ id: c.id, dates: cycleDates(c), year: cycleYear(c.code), state: cycleState(c.status) }))}
            />
            {kpi.paidOn ? (
              <DashboardBadge variant="success">Paid {formatYardDate(kpi.paidOn)}</DashboardBadge>
            ) : (
              <DashboardBadge variant="offline">{sentenceCase(kpi.cycleStatus)}</DashboardBadge>
            )}
          </div>
          {kpi.paidOn ? null : (
            <p>
              {kpi.payrollApprovedAt ? `Payroll approved ${formatYardDate(kpi.payrollApprovedAt)}${kpi.payrollApprovedBy ? ` by ${personCase(kpi.payrollApprovedBy)}` : ""}` : "Payroll not approved yet"}
              {kpi.payrollExportedAt ? ` · Last export ${formatYardDate(kpi.payrollExportedAt)}` : ""}
            </p>
          )}
          {kpi.cycleSource === "generated" ? <p>The app added this cycle by its biweekly calendar; the client has not sent it.</p> : null}
          {kpi.currentCycle ? <CurrentCycleNote cycle={kpi.currentCycle} isEmpty={kpi.currentIsEmpty} onShow={(cycle) => filter({ cycle })} /> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">{actions(kpi)}</div>
      </div>

      <Left payroll={payroll} kpi={kpi} />
      {kpi.people ? <Figures kpi={kpi} on={url.hasExceptions === "YES"} onExceptions={(on) => filter({ hasExceptions: on ? "YES" : "" })} /> : null}
      <Notes kpi={kpi} />

      <div className="flex flex-wrap items-center gap-2">
        <DashboardSearchInput
          containerClassName="w-full flex-none sm:w-[260px]"
          aria-label="Search name or employee number"
          placeholder="Search name or number"
          value={typed}
          onChange={(event) => {
            // Another page's rows: the search starts at the first one.
            if (page === 1) setTyped(event.target.value);
            else filter({ q: event.target.value });
          }}
        />
        {/* One status for everybody is nothing to choose from. */}
        {url.status || Object.keys(kpi.statuses).length > 1 ? (
          <FilterChoice
            label="Status"
            all="Any status"
            value={url.status}
            choices={Object.entries(kpi.statuses).map(([value, n]) => ({ value, label: value, n }))}
            words={(status) => STATUS[status]?.label ?? sentenceCase(status)}
            onChange={(status) => filter({ status })}
          />
        ) : null}
        <RecordSelect
          label="Sort"
          value={SORTS.some(({ value }) => value === `${url.sort}.${url.dir}`) ? `${url.sort}.${url.dir}` : "name.asc"}
          options={SORTS}
          onChange={(next) => {
            const [sort, dir] = next.split(".");
            filter({ sort, dir });
          }}
        />
        {filtered ? <DashboardToolbarButton onClick={clear}>Clear filters</DashboardToolbarButton> : null}
      </div>

      {!list ? (
        <RecordLoad skeleton={<TableSkeleton what="the people" cols={7} />} what="the people" error={listError} onRetry={reload} />
      ) : items.length ? (
        <>
          {/* Old rows stay readable but dimmed while the next answer loads. */}
          <div aria-busy={loading} className={cn("overflow-x-auto rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-4 pt-3 sm:px-2 sm:pt-2 transition-opacity", loading && "pointer-events-none opacity-50")}>
            <RecordTable
              label="People in this cycle"
              className="sm:min-w-[820px]"
              columns={columnsFor(kpi, detailed, kpi.paidOn ? undefined : onException)}
              rows={items}
              getKey={(row) => row.id}
              rowHref={(row) => `/hr/employees/${row.employeeId}`}
              menu={(row) => (
                <DashboardRowActionMenu
                  items={[
                    { id: "open", label: "Open employee", onSelect: () => router.push(`/hr/employees/${row.employeeId}`) },
                    { id: "time", label: "Time entries in this cycle", onSelect: () => router.push(`/hr/time-entries?cycle=${kpi.cycleId}&tech=${row.employeeId}`) },
                    ...(kpi.missingAdp && !row.adpCode ? [{ id: "adp", label: "Add the ADP employee ID", onSelect: () => router.push(`/hr/employees/${row.employeeId}/edit`) }] : []),
                  ]}
                />
              )}
            />
          </div>
          {total > PAGE_SIZE ? <DashboardPagination page={page} pageSize={PAGE_SIZE} total={total} onPageChange={(next) => filter({ page: String(next) })} /> : null}
        </>
      ) : total ? (
        <RecordEmpty title="Nothing on this page" action={{ label: "First page", onClick: () => filter({}) }} />
      ) : filtered ? (
        <RecordEmpty icon="cycle" title="Nobody matches" why="No person in this cycle matches the search and filters together." action={{ label: "Clear filters", onClick: clear }} />
      ) : (
        <RecordEmpty
          icon="cycle"
          title={`No hours or pay checks from ${dates}`}
          why="There is nothing to review or export in this cycle. Hours count once they are approved."
          action={kpi.latestWithData ? { label: "Show the last worked cycle", onClick: () => filter({ cycle: kpi.latestWithData!.id }) } : null}
        />
      )}
      {children}
    </>
  );
}

/** What the office still has to do in the cycle on screen, the same on both steps. */
function Left({ payroll, kpi }: { payroll: Payroll; kpi: HrPayrollKpi }) {
  const { problems, problemsError, filter, reload } = payroll;
  const checking = !problems && !problemsError;
  const left = checking ? [] : leftToDo(kpi, problems ?? []);
  const running = kpi.cycleStatus === "OPEN" && !kpi.paidOn;
  // The empty state below says it.
  if (!kpi.people && !left.length && !problemsError) return null;
  return (
    <DashboardPanel className="min-w-0 px-4 py-3">
      <section aria-label="Left to do in this cycle" className="space-y-1 font-sans text-[14px] leading-5 text-[#E4E4E7]">
        <h3 className="font-[510]">
          {kpi.paidOn
            ? `Nothing left to do: this cycle was paid on ${formatYardDate(kpi.paidOn)}`
            : checking
              ? "Checking what is left to do…"
              : left.length || problemsError
                ? "Left to do in this cycle"
                : "Nothing left to do in this cycle"}
        </h3>
        {kpi.paidOn ? <p className={quiet}>Both steps show it as it was paid. It can&apos;t be approved, locked or exported again.</p> : null}
        {running ? <p className={quiet}>This cycle runs until {formatYardDate(kpi.endDate)}, so more hours can still come in.</p> : null}
        {problemsError ? (
          <p role="alert" className="text-[#FFB900]">
            Could not check what stops the lock.{" "}
            <button type="button" className="underline underline-offset-2" onClick={reload}>
              Try again
            </button>
          </p>
        ) : null}
        {left.length ? (
          <ol className="divide-y-[0.5px] divide-[#27272A]">
            {left.map((item) => (
              <li key={item.step + item.text} className="flex items-baseline gap-3 py-2">
                <span className={cn("w-[52px] shrink-0 text-[13px]", quiet)}>{item.step}</span>
                <span className="min-w-0 flex-1">{item.text}</span>
                {item.blocked ? (
                  <button type="button" className="shrink-0 underline decoration-[#52525B] underline-offset-2 hover:decoration-current" onClick={() => filter({ tab: "", q: "", ...FILTERS, status: "BLOCK" })}>
                    Show them
                  </button>
                ) : item.href ? (
                  <RecordLink href={item.href} className="shrink-0">
                    {item.open ?? "Open"}
                    <span className="sr-only">: {item.text}</span>
                  </RecordLink>
                ) : null}
              </li>
            ))}
          </ol>
        ) : null}
      </section>
    </DashboardPanel>
  );
}

/** A column nobody in the cycle has anything in is left out, so a search never makes columns come and go. */
function columnsFor(kpi: HrPayrollKpi, detailed?: boolean, onException?: (exception: HrPayrollException) => void): RecordColumn<HrPayrollRow>[] {
  const { hours: sum } = kpi;
  const column = (id: string, header: string, cell: RecordColumn<HrPayrollRow>["cell"]): RecordColumn<HrPayrollRow> => ({ id, header, align: "right", cell });
  const under = (text: string) => <span className={cn("block text-[13px]", quiet)}>{text}</span>;
  return [
    {
      id: "person",
      header: "Person",
      cell: (row: HrPayrollRow) => (
        <>
          <RecordLink href={`/hr/employees/${row.employeeId}`} className="font-[510]">
            {personCase(row.name)}
          </RecordLink>
          {under(row.code)}
        </>
      ),
    },
    detailed && sum.job && column("job", "Job hours", (row) => some(row.jobHours, row)),
    detailed && sum.otherWork && column("otherWork", "Other work", (row) => some(row.otherWorkHours, row)),
    sum.worked &&
      column("worked", "Worked", (row) =>
        row.totalHours || !kpi.withTimesheet ? (
          <>
            {some(row.workedHours, row)}
            {row.otHours ? under(`${hours(row.rtHours)} regular`) : null}
            {/* Said once above the table when it is everybody. */}
            {row.hoursFromChecks && kpi.withTimesheet ? under("From the pay check") : null}
          </>
        ) : (
          <span className={quiet}>No timesheet</span>
        ),
      ),
    sum.overtime && column("overtime", kpi.overtimeFromChecks ? "Overtime" : "Overtime, calculated", (row) => some(row.otHours, row)),
    sum.holiday && column("holiday", "Holiday", (row) => some(row.holidayHours, row)),
    sum.sick && column("sick", "Sick", (row) => some(row.sickHours, row)),
    sum.vacation && column("vacation", "Vacation", (row) => some(row.vacationHours, row)),
    sum.pto && column("pto", "Paid time off", (row) => some(row.ptoHours, row)),
    sum.other && column("other", "Other", (row) => some(row.otherHours, row)),
    // Without leave or other hours it would repeat the worked hours.
    sum.total !== sum.worked && column("total", "Total", (row) => some(row.totalHours, row)),
    kpi.checks &&
      column("paid", "Paid hours", (row) => {
        if (row.paidHours === null) return null;
        if (!row.paidHours) return <span className={quiet}>No hours on the check</span>;
        const gap = row.totalHours && !row.hoursFromChecks ? difference(row.paidHours, row.totalHours) : null;
        return (
          <>
            {some(row.paidHours, row)}
            {gap ? under(gap) : null}
          </>
        );
      }),
    column("gross", "Gross", (row) => (row.gross === null ? <span className={quiet}>{row.grossLabel}</span> : money(row.gross))),
    kpi.exceptions && {
      id: "exceptions",
      header: "Exceptions",
      cell: (row: HrPayrollRow) =>
        row.exceptions.length ? (
          <span className="flex flex-wrap gap-x-3 gap-y-1 max-sm:justify-end">
            {row.exceptions.map((exception) =>
              exception.href ? (
                <RecordLink key={exception.id} href={exception.href} className="text-[#FFB900]">
                  {exception.label}
                </RecordLink>
              ) : onException && exception.targetId ? (
                <button key={exception.id} type="button" onClick={() => onException(exception)} className="text-[#FFB900] underline decoration-[#52525B] underline-offset-2 hover:decoration-current">
                  {exception.label}
                </button>
              ) : (
                <span key={exception.id}>{exception.label}</span>
              ),
            )}
          </span>
        ) : null,
    },
    kpi.anyAdp && { id: "adp", header: "ADP number", cell: (row: HrPayrollRow) => row.adpCode },
    !detailed && kpi.anyReviewer && { id: "reviewer", header: "Reviewer", cell: (row: HrPayrollRow) => (row.reviewerName ? personCase(row.reviewerName) : null) },
    {
      id: "status",
      header: "Status",
      cell: (row: HrPayrollRow) => (
        <DashboardBadge variant={STATUS[row.status]?.variant ?? "offline"}>
          {row.status === "EXPORTED" && row.exportNumber ? `In export ${row.exportNumber}` : (STATUS[row.status]?.label ?? sentenceCase(row.status))}
        </DashboardBadge>
      ),
    },
  ].filter((entry): entry is RecordColumn<HrPayrollRow> => Boolean(entry));
}

/** The whole cycle, whatever the search: each figure is the sum of its column. One that is 0 is left out. */
function Figures({ kpi, on, onExceptions }: { kpi: HrPayrollKpi; on: boolean; onExceptions: (on: boolean) => void }) {
  const { hours: sum, grossParts } = kpi;
  const leave = sum.holiday + sum.sick + sum.vacation + sum.pto;
  const parts = (list: Array<[number, string]>) => list.filter(([n]) => n).map(([n, what]) => `${hours(n)} ${what}`);
  const tiles: Array<{ title: string; value: string; lines: Array<string | null | false> } | false | 0> = [
    sum.worked && {
      title: "Worked hours",
      value: hours(sum.worked),
      lines: kpi.withTimesheet ? parts([[sum.job, "on jobs"], [sum.otherWork, "other work and training"]]) : ["From the pay checks"],
    },
    sum.overtime && {
      title: kpi.overtimeFromChecks ? "Overtime" : "Overtime, calculated",
      value: hours(sum.overtime),
      lines: ["Part of the worked hours", !kpi.overtimeFromChecks && `Over ${kpi.weeklyLimit} h in a week`],
    },
    leave && { title: "Leave", value: hours(leave), lines: parts([[sum.holiday, "holiday"], [sum.sick, "sick"], [sum.vacation, "vacation"], [sum.pto, "paid time off"]]) },
    sum.other && { title: "Other hours", value: hours(sum.other), lines: ["The pay checks do not say what for"] },
    sum.paid && {
      title: "Paid hours",
      value: hours(sum.paid),
      lines: [`On ${kpi.checks.toLocaleString("en-US")} pay ${kpi.checks === 1 ? "check" : "checks"}`, Boolean(kpi.withTimesheet) && difference(sum.paid, sum.total)],
    },
    {
      title: "Gross",
      value: kpi.gross,
      lines: [
        ...(grossParts ? [`${grossParts.regular} regular, ${grossParts.overtime} overtime`, `${grossParts.leave} leave, ${grossParts.other} other`] : [kpi.checks ? "From the pay checks" : "Approved job hours × pay rate"]),
        kpi.withoutPay > 0 && `Not known for ${people(kpi.withoutPay)}`,
      ],
    },
  ];
  const tile = "flex h-full w-full min-w-0 flex-col gap-1 px-4 py-3.5 text-left font-sans";
  const inside = (title: string, value: string, lines: Array<string | null | false>) => (
    <>
      <span className="text-[13px] leading-5 text-[#E4E4E7]">{title}</span>
      <span className="text-[20px] font-[450] leading-7 tracking-[-0.01em] text-[#E4E4E7]">{value}</span>
      {lines.filter(Boolean).map((line) => (
        <span key={String(line)} className={cn("text-[13px] leading-5", quiet)}>
          {line}
        </span>
      ))}
    </>
  );
  return (
    <div className="grid grid-cols-1 gap-2 min-[360px]:grid-cols-2 max-lg:[&>*:last-child:nth-child(odd)]:col-span-full lg:auto-cols-fr lg:grid-flow-col lg:grid-cols-none">
      {tiles.map((entry) =>
        entry ? (
          <DashboardPanel key={entry.title} className="min-w-0">
            <div className={tile}>{inside(entry.title, entry.value, entry.lines)}</div>
          </DashboardPanel>
        ) : null,
      )}
      {kpi.exceptions || on ? (
        <DashboardPanel className="min-w-0">
          <button type="button" aria-pressed={on} onClick={() => onExceptions(!on)} className={cn(tile, "hover:bg-white/[0.03]", on && "bg-white/[0.06]")}>
            {inside("With exceptions", people(kpi.exceptions), [on ? "Press to show everybody" : "Press to list them"])}
          </button>
        </DashboardPanel>
      ) : null}
    </div>
  );
}

/** What the figures are and are not, in as few lines as the cycle needs. */
function Notes({ kpi }: { kpi: HrPayrollKpi }) {
  const { hours: sum } = kpi;
  const left = sum.total - kpi.basisHours;
  const notes = [
    sum.overtime && !kpi.overtimeFromChecks
      ? `Overtime is calculated: hours worked over ${kpi.weeklyLimit} in a week, Sunday to Saturday, without leave. The client's payroll file does not give it, so it changes no pay amount.`
      : null,
    kpi.noTimesheet && !kpi.withTimesheet ? "Nobody has a timesheet in this cycle: the hours are from the pay checks." : null,
    kpi.people && !kpi.paidOn ? "The clock rounding, grace period, minimum shift, daily overtime and double time from Payroll Rules are not applied to these hours." : null,
    // The paid hours are rounded to a tenth, so a smaller gap is only rounding.
    kpi.people && !kpi.checks && left >= 1 ? `Gross is worked out from ${hours(kpi.basisHours)} of approved job time. The other ${hours(left)} (other work and leave) and the overtime rate for calculated overtime are not in it.` : null,
  ].filter(Boolean);
  return notes.length ? (
    <div className={cn("space-y-1 font-sans text-[14px] leading-5", quiet)}>
      {notes.map((note) => (
        <p key={note}>{note}</p>
      ))}
    </div>
  ) : null;
}
