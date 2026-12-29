"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowUpRight01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import {
  DashboardColumnChart,
  DashboardMenuPopover,
  DashboardPanel,
  DashboardToolbarButton,
  cn,
  nameCase,
  personCase,
} from "@dark-horse-safety/ui";
import { crmApi, downloadCsv, type CrmDashboardSummary } from "@/lib/crm-api";
import { activityKind, activityPurpose } from "@/lib/sales-activity-words";
import { AMBER, GREEN, Icon, RED, SectionHead, money } from "@/features/dashboard/cockpit-ui";
import { PeriodPicker, dayText, rangeText, type PeriodPick } from "@/features/dashboard/period-picker";
import { RecordLoad, useRecordData } from "@/features/records/record-list";
import { EmptyLine, RecordLink, RecordRows, RelatedRow } from "@/features/records/record-parts";
import { RecordTable, type RecordColumn } from "@/features/records/record-table";

type Summary = CrmDashboardSummary;

const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const shortMoney = (n: number) => (n >= 1e6 ? `$${+(n / 1e6).toFixed(1)}M` : n >= 1000 ? `$${Math.round(n / 1000)}K` : `$${Math.round(n)}`);
const href = (path: string, params: Record<string, string | undefined | null>) => {
  const search = new URLSearchParams(Object.entries(params).filter((p): p is [string, string] => Boolean(p[1])));
  return search.size ? `${path}?${search}` : path;
};
const link = "underline decoration-[#52525B] underline-offset-2 hover:decoration-current focus-visible:decoration-current";

/** The lists behind the numbers, each filtered so that it adds up to the number it is opened from. */
function lists({ period, rep }: Summary) {
  const dates = { from: period.from, to: period.to };
  const own = rep?.id;
  return {
    customers: (work: "jobs" | "new" | "returning" | "billed", forRep = own) =>
      href("/crm/accounts", { ...dates, work, rep: forRep, sort: "billed", dir: "desc" }),
    owed: href("/crm/accounts", { balance: "owed", rep: own, sort: "balance", dir: "desc" }),
    overdue: href("/crm/accounts", { balance: "overdue", rep: own, sort: "overdue", dir: "desc" }),
    quiet: href("/crm/accounts", { quiet: "yes", rep: own, sort: "billed", dir: "desc" }),
    jobs: (customerId?: string) => href("/operations/work-orders", { ...dates, customerId, rep: own }),
    quotes: (forRep = own) => href("/crm/quotes", { createdMin: period.from, createdMax: period.to, rep: forRep, sort: "amount" }),
    followUps: href("/crm/quotes", { followUp: "yes", rep: own, sort: "amount" }),
    // Activities without a rep cannot be listed on their own.
    activities: (forRep: string) => (forRep === "unassigned" ? null : href("/crm/sales", { ...dates, rep: forRep })),
    allActivities: href("/crm/sales", { rep: own }),
  };
}

/** "8% less than before", coloured by direction; nothing when there is no earlier figure to compare with. */
function Change({ now, before, short }: { now: number | null; before: number | null; short?: boolean }) {
  if (now === null || !before) return null;
  const pct = Math.round(((now - before) / before) * 100);
  // "84,500% more" says nothing.
  if (pct >= 1000) return <span style={{ color: GREEN }}>Hardly any before</span>;
  const text = pct === 0 ? "Same" : `${Math.abs(pct)}% ${pct > 0 ? "more" : "less"}`;
  return (
    <span style={{ color: pct > 0 ? GREEN : pct < 0 ? RED : undefined }}>
      {text}
      {short ? "" : pct === 0 ? " as before" : " than before"}
    </span>
  );
}

function Tile({ title, value, to, lines, tone }: { title: string; value: string; to: string; lines: React.ReactNode[]; tone?: string }) {
  return (
    <DashboardPanel className="flex min-w-0 flex-col gap-1.5 px-4 py-3.5 font-sans">
      <h3 className="text-[13px] leading-5 text-[#E4E4E7]">{title}</h3>
      <Link href={to} className="w-fit max-w-full truncate text-[20px] font-[450] leading-7 tracking-[-0.01em] text-[#E4E4E7] underline-offset-4 hover:underline focus-visible:underline" style={{ color: tone }}>
        {value}
      </Link>
      <div className="space-y-0.5 text-[13px] leading-5 text-[#A1A1AA]">
        {lines.filter(Boolean).map((line, i) => (
          <p key={i}>{line}</p>
        ))}
      </div>
    </DashboardPanel>
  );
}

function Tiles({ data }: { data: Summary }) {
  const { billed, customers, quoted, owed, overdue } = data.tiles;
  const to = lists(data);
  const onFile = "Balance on file, whatever the dates";
  return (
    <div className="grid grid-cols-1 gap-2 min-[360px]:grid-cols-2 max-lg:[&>*:last-child:nth-child(odd)]:col-span-full lg:auto-cols-fr lg:grid-flow-col lg:grid-cols-none">
      {billed.billed !== null || billed.jobs ? (
        <Tile
          title="Billed"
          value={billed.billed === null ? "Not billed yet" : money(billed.billed)}
          to={billed.billed === null ? to.customers("jobs") : to.customers("billed")}
          lines={[
            billed.jobs ? <Link key="jobs" href={to.jobs()} className={link}>{count(billed.jobs, "job")}</Link> : null,
            <Change key="change" now={billed.billed} before={billed.before} />,
          ]}
        />
      ) : null}
      {customers.total ? (
        <Tile
          title="Customers with jobs"
          value={customers.total.toLocaleString("en-US")}
          to={to.customers("jobs")}
          lines={[
            customers.newKnown ? (
              <React.Fragment key="split">
                {customers.new ? <Link href={to.customers("new")} className={cn(link, "whitespace-nowrap")}>{customers.new} new</Link> : null}
                {customers.new && customers.returning ? " · " : null}
                {customers.returning ? <Link href={to.customers("returning")} className={cn(link, "whitespace-nowrap")}>{customers.returning} returning</Link> : null}
              </React.Fragment>
            ) : null,
            <Change key="change" now={customers.total} before={customers.before} />,
          ]}
        />
      ) : null}
      {quoted.quotes ? (
        <Tile title="Quoted" value={money(quoted.amount)} to={to.quotes()} lines={[count(quoted.quotes, "quote"), <Change key="change" now={quoted.amount} before={quoted.before} />]} />
      ) : null}
      {owed?.amount ? <Tile title="Owed to us" value={money(owed.amount)} to={to.owed} lines={[count(owed.customers, "customer"), onFile]} /> : null}
      {owed && overdue?.amount ? (
        <Tile
          title="Overdue"
          value={money(overdue.amount)}
          to={to.overdue}
          tone={AMBER}
          lines={[
            count(overdue.customers, "customer"),
            overdue.oldestDays ? `Oldest ${count(overdue.oldestDays, "day")}` : null,
            owed.amount ? `${Math.round((overdue.amount / owed.amount) * 100)}% of what is owed` : null,
          ]}
        />
      ) : null}
    </div>
  );
}

const MONTH = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" });
const MONTH_YEAR = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const monthOf = (id: string) => new Date(`${id}-01T00:00:00Z`);

function BilledChart({ data, onPick }: { data: Summary; onPick: (pick: PeriodPick) => void }) {
  const { unit, bars } = data.chart;
  const known = bars.filter((b): b is typeof b & { billed: number } => b.billed !== null);
  if (!known.length) return null;
  const best = known.reduce((a, b) => (b.billed > a.billed ? b : a));
  const name = (id: string) => (unit === "year" ? id : MONTH_YEAR.format(monthOf(id)));
  const some = bars.some((b) => b.inPeriod) && bars.some((b) => !b.inPeriod);
  return (
    <section>
      <SectionHead title={`Billed per ${unit} and number of jobs`} />
      <DashboardPanel className="p-4">
        <p className="mb-6 font-sans text-[13px] leading-5 text-[#A1A1AA]">
          Best {unit}: {name(best.id)}, {money(best.billed)}
          {some ? ` · Your dates are in blue, whole ${unit}s are shown` : ""}
        </p>
        <DashboardColumnChart
          ariaLabel={`Billed per ${unit}. Choose a ${unit} to see only that ${unit}.`}
          formatTick={shortMoney}
          onPick={(id) => onPick({ period: id, from: "", to: "" })}
          columns={bars.map((b, i) => ({
            id: b.id,
            label: unit === "year" ? b.id : MONTH.format(monthOf(b.id)),
            shortLabel: unit === "month" ? MONTH.format(monthOf(b.id)).slice(0, 1) : undefined,
            sublabel: unit === "month" && (i === 0 || b.id.endsWith("-01")) ? b.id.slice(0, 4) : undefined,
            value: b.billed,
            note: b.jobs.toLocaleString("en-US"),
            title: name(b.id),
            lines: [b.billed === null ? "Nothing billed" : `${money(b.billed)} billed`, count(b.jobs, "job")],
            active: b.inPeriod,
          }))}
        />
      </DashboardPanel>
    </section>
  );
}

function ShortList({ title, about, total, all, children }: { title: string; about: string; total: number; all: string; children: React.ReactNode }) {
  return (
    <DashboardPanel className="flex min-w-0 flex-col p-4 font-sans">
      <div className="flex items-start justify-between gap-3">
        <h3 className="text-[14px] leading-5 text-[#E4E4E7]">{title}</h3>
        {total ? (
          <Link href={all} className="flex shrink-0 items-center gap-0.5 text-[13px] leading-5 text-[#E4E4E7] hover:text-white">
            View all {total}
            <Icon icon={ArrowUpRight01Icon} />
          </Link>
        ) : null}
      </div>
      <p className="mb-3 mt-1 text-[13px] leading-5 text-[#A1A1AA]">{about}</p>
      {children}
    </DashboardPanel>
  );
}

function Attention({ data }: { data: Summary }) {
  const { quiet, overdue, quotes } = data.attention;
  const to = lists(data);
  const latest = data.period.dataEnds;
  return (
    <section>
      <SectionHead title={latest ? `Needs attention · as of ${dayText(latest)}, the last day with regular work` : "Needs attention today"} />
      <div className="grid grid-cols-1 gap-2 lg:grid-cols-3">
        <ShortList
          title="Customers gone quiet"
          about={quiet.customers ? `Regular work before, no job for ${quiet.days} days · ${money(quiet.billed)} billed in the year before they stopped` : `Regular work before, no job for ${quiet.days} days`}
          total={quiet.customers}
          all={to.quiet}
        >
          {quiet.rows.length ? (
            <RecordRows
              items={quiet.rows}
              getKey={(c) => c.id}
              render={(c) => (
                <RelatedRow
                  title={<RecordLink href={`/crm/accounts/${c.id}`}>{nameCase(c.name)}</RecordLink>}
                  meta={[c.lastJob ? `Last job ${dayText(c.lastJob)}` : null, count(c.jobs, "job")]}
                  trailing={c.billed === null ? null : money(c.billed)}
                />
              )}
            />
          ) : (
            <EmptyLine>No regular customer has gone quiet</EmptyLine>
          )}
        </ShortList>
        {data.tiles.overdue ? (
          <ShortList title="Overdue balances" about={overdue.customers ? `${money(overdue.amount)} past due · balance on file` : "Balance on file"} total={overdue.customers} all={to.overdue}>
            {overdue.rows.length ? (
              <RecordRows
                items={overdue.rows}
                getKey={(c) => c.id}
                render={(c) => (
                  <RelatedRow
                    title={<RecordLink href={`/crm/accounts/${c.id}?tab=billing`}>{nameCase(c.name)}</RecordLink>}
                    meta={[c.days ? `${count(c.days, "day")} overdue` : null]}
                    trailing={<span style={{ color: AMBER }}>{money(c.overdue)}</span>}
                  />
                )}
              />
            ) : (
              <EmptyLine>Nobody is overdue</EmptyLine>
            )}
          </ShortList>
        ) : null}
        <ShortList title="Quotes to follow up" about={quotes.total ? `Sent in the last 6 months, no job for the customer since · ${money(quotes.amount)}` : "Sent in the last 6 months, no job for the customer since"} total={quotes.total} all={to.followUps}>
          {quotes.rows.length ? (
            <RecordRows
              items={quotes.rows}
              getKey={(q) => q.id}
              render={(q) => <RelatedRow title={<RecordLink href={`/crm/quotes/${q.id}`}>{nameCase(q.customer)}</RecordLink>} meta={[`Quote ${q.number}`, dayText(q.day)]} trailing={money(q.amount)} />}
            />
          ) : (
            <EmptyLine>No open quotes to follow up</EmptyLine>
          )}
        </ShortList>
      </div>
    </section>
  );
}

const Quiet = ({ children }: { children: React.ReactNode }) => <span className="text-[#A1A1AA]">{children}</span>;

function TopCustomers({ data }: { data: Summary }) {
  const to = lists(data);
  const total = data.tiles.billed.billed ?? 0;
  const compared = Boolean(data.period.previous);
  if (!data.top.length) return null;
  const share = (n: number) => Math.round((data.top.slice(0, n).reduce((sum, c) => sum + (c.billed ?? 0), 0) / total) * 100);
  const columns: RecordColumn<Summary["top"][number]>[] = [
    {
      id: "customer",
      header: "Customer",
      cell: (c) => <RecordLink href={`/crm/accounts/${c.id}`}>{nameCase(c.name)}</RecordLink>,
    },
    { id: "billed", header: "Billed", align: "right", cell: (c) => (c.billed === null ? <Quiet>Not billed yet</Quiet> : money(c.billed)) },
    { id: "share", header: "Of total", align: "right", cell: (c) => (c.billed === null || !total ? <Quiet>None</Quiet> : `${((c.billed / total) * 100).toFixed(1)}%`) },
    ...(compared
      ? [
          {
            id: "change",
            header: "Change",
            align: "right" as const,
            cell: (c: Summary["top"][number]) =>
              c.isNew ? "New customer" : c.before ? <Change now={c.billed} before={c.before} short /> : <Quiet>Nothing before</Quiet>,
          },
        ]
      : []),
    { id: "jobs", header: "Jobs", align: "right", cell: (c) => (c.jobs ? <RecordLink href={to.jobs(c.id)}>{c.jobs.toLocaleString("en-US")}</RecordLink> : <Quiet>None</Quiet>) },
    { id: "last", header: "Last job", align: "right", cell: (c) => (c.lastJob ? dayText(c.lastJob) : <Quiet>Not yet</Quiet>) },
    {
      id: "owed",
      header: "Owed to us",
      align: "right",
      cell: (c) =>
        c.balance === null ? (
          <Quiet>Not on file</Quiet>
        ) : c.balance <= 0 ? (
          <Quiet>{c.balance < 0 ? `${money(-c.balance)} credit` : "Nothing"}</Quiet>
        ) : (
          <RecordLink href={`/crm/accounts/${c.id}?tab=billing`}>{money(c.balance)}</RecordLink>
        ),
    },
  ];
  return (
    <section>
      <SectionHead title="Top customers by billed" href={to.customers(total ? "billed" : "jobs")} action={`View all ${total ? data.tiles.billed.customers : data.tiles.customers.total}`} />
      <DashboardPanel className="p-4">
        {total && data.top.length > 5 ? (
          <p className="mb-4 font-sans text-[13px] leading-5 text-[#A1A1AA]">
            The biggest customer is {share(1)}% of billed, the top 5 are {share(5)}%{data.top.length > 9 ? `, the top 10 are ${share(10)}%` : ""}
          </p>
        ) : null}
        <RecordTable label="Top customers by billed" columns={columns} rows={data.top} getKey={(c) => c.id} rowHref={(c) => `/crm/accounts/${c.id}`} />
      </DashboardPanel>
    </section>
  );
}

type RepRow = Summary["byRep"][number];
/** The figures of the export, each in its own column. */
const REP_FIGURES: Array<{ id: Exclude<keyof RepRow, "id" | "name">; header: string }> = [
  { id: "billed", header: "Billed" },
  { id: "quotes", header: "Quotes" },
  { id: "quoted", header: "Quoted" },
  { id: "activities", header: "Sales activities" },
  { id: "calls", header: "Calls" },
  { id: "visits", header: "Visits" },
];

/** What the activities were, adding up to all of them: "126 visits, 35 calls, 144 other". */
function activityWords({ activities, calls, visits }: RepRow) {
  const other = activities - calls - visits;
  return [visits ? count(visits, "visit") : null, calls ? count(calls, "call") : null, other ? (visits || calls ? `${other.toLocaleString("en-US")} other` : "Emails and messages") : null].filter(Boolean).join(", ");
}

function ByRep({ data }: { data: Summary }) {
  if (!data.byRep.length) return null;
  const to = lists(data);
  const exportCsv = () => {
    const cell = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
    const rows = [["Rep", ...REP_FIGURES.map((c) => c.header)], ...data.byRep.map((r) => [r.name, ...REP_FIGURES.map((c) => r[c.id] ?? 0)])];
    downloadCsv(rows.map((row) => row.map(cell).join(",")).join("\n"), `sales-by-rep-${data.period.from}-${data.period.to}.csv`);
  };
  const noActivity = !data.byRep.some((r) => r.activities);
  const columns: RecordColumn<RepRow>[] = [
    {
      id: "rep",
      header: "Rep",
      cell: (r) => (
        <span className="inline-flex items-center gap-2">
          {personCase(r.name)}
          {r.id === data.rep?.id ? <Icon icon={Tick02Icon} /> : null}
        </span>
      ),
    },
    { id: "billed", header: "Billed", align: "right", cell: (r) => (r.billed ? <RecordLink href={to.customers("billed", r.id)}>{money(r.billed)}</RecordLink> : <Quiet>None</Quiet>) },
    {
      id: "quotes",
      header: "Quotes",
      align: "right",
      cell: (r) =>
        r.quotes ? (
          <>
            <RecordLink href={to.quotes(r.id)}>{count(r.quotes, "quote")}</RecordLink>
            <span className="block text-[13px] text-[#A1A1AA]">{money(r.quoted)}</span>
          </>
        ) : (
          <Quiet>None</Quiet>
        ),
    },
    {
      id: "activity",
      header: "Sales activity",
      align: "right",
      cell: (r) =>
        r.activities ? (
          <>
            <RecordLink href={to.activities(r.id)}>{r.activities.toLocaleString("en-US")}</RecordLink>
            <span className="block text-[13px] text-[#A1A1AA]">{activityWords(r)}</span>
          </>
        ) : (
          <Quiet>None</Quiet>
        ),
    },
  ];
  return (
    <section>
      <div className="mb-2 flex items-center justify-between gap-3">
        <div className="font-sans text-[#A1A1AA]">
          <h2 className="text-[13px] uppercase leading-5">By rep</h2>
          <p className="text-[13px] leading-5">Billed counts the customers a rep owns. Choose a rep to see only their numbers.</p>
        </div>
        <DashboardToolbarButton onClick={exportCsv}>Export CSV</DashboardToolbarButton>
      </div>
      <DashboardPanel className="p-4">
        <RecordTable
          label="By rep"
          columns={columns}
          rows={data.byRep}
          getKey={(r) => r.id}
          rowHref={(r) => href("/crm", { rep: r.id, ...(data.period.id === "custom" ? { from: data.period.from, to: data.period.to } : { period: data.period.id }) })}
        />
      </DashboardPanel>
      {noActivity && data.latest.rows[0] ? (
        <div className="mt-2">
          <EmptyLine>No sales activity in these dates. The last one on record is from {dayText(data.latest.rows[0].day)}.</EmptyLine>
        </div>
      ) : null}
    </section>
  );
}

function LatestActivity({ data }: { data: Summary }) {
  const { total, rows } = data.latest;
  if (!rows.length) return null;
  return (
    <section className="min-w-0">
      <SectionHead title="Latest sales activity" href={lists(data).allActivities} action={`View all ${total.toLocaleString("en-US")}`} />
      <DashboardPanel className="p-4">
        <RecordRows
          items={rows}
          getKey={(a) => a.id}
          render={(a) => (
            <RelatedRow
              title={
                <RecordLink href={`/crm/sales/${a.id}`}>
                  {activityKind({ type: a.type, sourceChannel: a.channel })}
                  {a.customer ? ` · ${nameCase(a.customer)}` : a.contact ? ` · ${personCase(a.contact)}` : ""}
                </RecordLink>
              }
              meta={[a.customer && a.contact ? personCase(a.contact) : null, a.rep ? personCase(a.rep) : null, activityPurpose(a.note), a.notes]}
              trailing={dayText(a.day)}
            />
          )}
        />
      </DashboardPanel>
    </section>
  );
}

function Tasks({ data }: { data: Summary }) {
  if (!data.tasks.length) return null;
  return (
    <section className="min-w-0">
      <SectionHead title="Next tasks" />
      <DashboardPanel className="p-4">
        <RecordRows
          items={data.tasks}
          getKey={(t) => t.id}
          render={(t) => (
            <RelatedRow
              title={<RecordLink href={`/crm/tasks/${t.id}`}>{t.title}</RecordLink>}
              meta={[t.customer ? nameCase(t.customer) : null]}
              trailing={t.due ? <span style={{ color: t.due < data.period.today ? RED : undefined }}>{t.due < data.period.today ? `Was due ${dayText(t.due)}` : `Due ${dayText(t.due)}`}</span> : null}
            />
          )}
        />
      </DashboardPanel>
    </section>
  );
}

function RepPicker({ data, disabled, onRep }: { data: Summary; disabled: boolean; onRep: (rep: string) => void }) {
  const [open, setOpen] = React.useState(false);
  const anchor = React.useRef<HTMLButtonElement>(null);
  const value = data.rep?.id ?? "";
  return (
    <>
      <DashboardToolbarButton ref={anchor} showChevron disabled={disabled} aria-haspopup="menu" aria-expanded={open} aria-label={`Rep: ${data.rep?.name ?? "all reps"}. Change`} onClick={() => setOpen((was) => !was)}>
        <span className="max-w-[160px] truncate leading-4">{data.rep ? personCase(data.rep.name) : "All reps"}</span>
      </DashboardToolbarButton>
      <DashboardMenuPopover open={open} onClose={() => setOpen(false)} anchorRef={anchor} items={[]} className="max-h-[min(360px,var(--radix-popover-content-available-height))] w-[240px] px-2 py-2">
        {[{ id: "", name: "All reps" }, ...data.reps].map((r) => (
          <button
            key={r.id}
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              if (r.id !== value) onRep(r.id);
            }}
            className="flex w-full items-center justify-between gap-3 rounded-md px-2 py-2 text-left font-sans text-[13px] leading-4 text-[#E4E4E7] transition-colors hover:bg-white/5 focus-visible:bg-white/5"
          >
            {personCase(r.name)}
            {r.id === value ? <Icon icon={Tick02Icon} /> : null}
          </button>
        ))}
      </DashboardMenuPopover>
    </>
  );
}

/** The CRM dashboard. The period and the rep live in the address, so links and Back keep them. */
export function CrmDashboardPage() {
  const router = useRouter();
  const search = useSearchParams();
  const params = {
    period: search.get("period") ?? undefined,
    from: search.get("from") ?? undefined,
    to: search.get("to") ?? undefined,
    rep: search.get("rep") ?? undefined,
  };
  const { data, error, busy, reload } = useRecordData(JSON.stringify(params), () => crmApi.dashboardSummary(params));
  const go = (patch: Partial<PeriodPick & { rep: string }>) => router.push(href("/crm", { ...params, ...patch }), { scroll: false });

  if (!data) {
    return (
      <div className="p-5">
        <RecordLoad what="the CRM dashboard" error={error} onRetry={reload} />
      </div>
    );
  }
  const { period, rep, tiles } = data;
  const nothing = !tiles.billed.jobs && tiles.billed.billed === null && !data.byRep.length && !tiles.quoted.quotes;
  const isDefault = period.id === "12m";
  return (
    <div data-readable className="space-y-6 overflow-x-hidden bg-shell p-4 sm:p-5">
      <header className="space-y-2">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 font-sans">
            <h1 className="text-[18px] font-[590] leading-6 text-[#E4E4E7]">{rangeText(period)}</h1>
            <p className="mt-1 text-[13px] leading-5 text-[#A1A1AA]">
              {period.label}
              {period.previous ? ` · compared with ${rangeText(period.previous)}` : ""}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <RepPicker data={data} disabled={busy} onRep={(next) => go({ rep: next })} />
            <PeriodPicker period={period} disabled={busy} onPick={go} />
          </div>
        </div>
        {rep && !rep.known ? (
          <p className="flex flex-wrap items-center gap-x-2 font-sans text-[13px] leading-5 text-[#A1A1AA]">
            Nothing is recorded for a rep called {personCase(rep.name)}.
            <button type="button" onClick={() => go({ rep: "" })} className="text-[#E4E4E7] underline">
              Show all reps
            </button>
          </p>
        ) : nothing ? (
          <p className="flex flex-wrap items-center gap-x-2 font-sans text-[13px] leading-5 text-[#A1A1AA]">
            No jobs, billing, quotes or sales activity in these dates.
            {isDefault ? null : (
              <button type="button" onClick={() => go({ period: "", from: "", to: "" })} className="text-[#E4E4E7] underline">
                Show the latest 12 months
              </button>
            )}
          </p>
        ) : null}
      </header>
      <div aria-busy={busy} className={cn("space-y-6 transition-opacity", busy && "opacity-60")}>
        <Tiles data={data} />
        <BilledChart data={data} onPick={go} />
        <Attention data={data} />
        <TopCustomers data={data} />
        <ByRep data={data} />
        <div className={cn("grid grid-cols-1 gap-6", data.tasks.length > 0 && "lg:grid-cols-2")}>
          <Tasks data={data} />
          <LatestActivity data={data} />
        </div>
      </div>
    </div>
  );
}
