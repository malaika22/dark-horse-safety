"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { DashboardColumnChart, DashboardPanel, cn, nameCase, sentenceCase } from "@dark-horse-safety/ui";
import { operationsApi, type MainDashboard } from "@/lib/operations-api";
import { useCanManage } from "@/features/app-shell/managers-only";
import { hours } from "@/features/hr/time-words";
import { RecordLoad, useRecordData } from "@/features/records/record-list";
import { EmptyLine, RecordLink, RecordRows, RelatedRow } from "@/features/records/record-parts";
import { RecordTable, type RecordColumn } from "@/features/records/record-table";
import { ShortList } from "@/features/records/short-list";
import { FigureTiles } from "@/features/records/figures";
import { CardBones, ChartBones, HeadingBones, SectionBones, Skeleton, TableBones, TileBones } from "@/features/loading/skeletons";
import { AMBER, SectionHead, money } from "./cockpit-ui";
import { CycleHeading } from "./cycle-heading";
import { JobsToLookAt, Quiet, ShortLists, count, href, owedCard, shortMoney } from "./dashboard-parts";
import { dayText, rangeText } from "./period-picker";

/** The lists behind the numbers, each filtered so that it adds up to the number it is opened from. */
const lists = ({ days }: MainDashboard) => ({
  billed: href("/crm/accounts", { ...days, work: "billed", sort: "billed", dir: "desc" }),
  customers: href("/crm/accounts", { ...days, work: "jobs", sort: "billed", dir: "desc" }),
  jobs: (more: { billing?: string; forms?: string; customerId?: string } = {}) => href("/operations/work-orders", { ...days, ...more }),
  hours: href("/hr/time-entries", days),
  overdue: href("/crm/accounts", { balance: "overdue", sort: "overdue", dir: "desc" }),
  quotes: href("/crm/quotes", { followUp: "yes", sort: "amount" }),
});

function Tiles({ data }: { data: MainDashboard }) {
  const canManage = useCanManage();
  const { billed, jobs, hours: worked, owed, overdue } = data.tiles;
  const { gross, chart } = data;
  const to = lists(data);
  // A running cycle is not finished: a percentage against a whole one would always read as a drop.
  const running = data.period.isCurrent;
  const compared = (now: number | null, before: number | null) => (running ? undefined : { now, before });
  const was = (before: number | null, words: (n: number) => string) => (running && before ? `${words(before)} in the cycle before` : null);
  const bars = (value: (cycle: MainDashboard["chart"][number], at: number) => number | null | undefined, words: (n: number) => string) =>
    chart.map((cycle, at) => ({ name: `${rangeText(cycle)}: ${words(value(cycle, at) ?? 0)}`, value: value(cycle, at), on: at === chart.length - 1 }));
  return (
    <FigureTiles
      tiles={[
        billed.value !== null && { kind: "bill", label: "Billed", value: money(billed.value), to: to.billed, before: compared(billed.value, billed.before), bars: bars((c) => c.billed, money), notes: [was(billed.before, money)] },
        jobs.value && { kind: "job", label: "Jobs", value: jobs.value.toLocaleString("en-US"), to: to.jobs(), before: compared(jobs.value, jobs.before), bars: bars((c) => c.jobs, (n) => count(n, "job")), notes: [was(jobs.before, String)] },
        worked.value && {
          kind: "hours",
          label: "Hours on timesheets",
          value: hours(worked.value),
          to: canManage ? to.hours : null,
          before: compared(worked.value, worked.before),
          bars: bars((c) => c.hours, hours),
          notes: [count(worked.people, "person", "people"), was(worked.before, hours)],
        },
        gross?.value && {
          kind: "pay",
          label: "Gross payroll",
          value: money(gross.value),
          to: href("/hr/payroll", { cycle: data.period.id }),
          // Pay of some people is not known: not the same thing as the cycle before.
          before: gross.withoutPay ? undefined : compared(gross.value, gross.before),
          bars: bars((_, at) => gross.chart?.[at], money),
          notes: [
            `${count(gross.people, "person", "people")}, ${gross.source === "PAY_CHECKS" ? "from pay checks" : "from hours and pay rates, no pay checks yet"}`,
            gross.withoutPay ? `Not known for ${count(gross.withoutPay, "person", "people")}` : was(gross.before, money),
          ],
        },
        owedCard(owed, overdue),
      ]}
    />
  );
}

function CycleChart({ data, onPick }: { data: MainDashboard; onPick: (cycleId: string) => void }) {
  const known = data.chart.filter((c): c is typeof c & { billed: number } => c.billed !== null);
  if (known.length < 2) return null;
  const best = known.reduce((a, b) => (b.billed > a.billed ? b : a));
  return (
    <section>
      <SectionHead title="Billed per pay cycle and number of jobs" />
      <DashboardPanel className="p-4">
        <p className="mb-6 font-sans text-[13px] leading-5 text-[#A1A1AA]">
          Best of these: {rangeText(best)}, {money(best.billed)} · The cycle shown is in blue
        </p>
        <DashboardColumnChart
          ariaLabel="Billed per pay cycle. Choose a cycle to see only that cycle."
          formatTick={shortMoney}
          onPick={onPick}
          columns={data.chart.map((c, i) => ({
            id: c.id,
            label: dayText(c.from).split(",")[0],
            shortLabel: dayText(c.from).slice(0, 1),
            sublabel: i === 0 || c.from.slice(0, 4) !== data.chart[i - 1].from.slice(0, 4) ? c.from.slice(0, 4) : undefined,
            value: c.billed,
            note: c.jobs.toLocaleString("en-US"),
            title: rangeText(c),
            lines: [c.billed === null ? "Nothing billed" : `${money(c.billed)} billed`, count(c.jobs, "job")],
            active: c.id === data.period.id,
          }))}
        />
      </DashboardPanel>
    </section>
  );
}

function Attention({ data }: { data: MainDashboard }) {
  const { notBilled, noForms, overdue, quotes } = data.attention;
  const to = lists(data);
  const items = [
    notBilled.total ? <JobsToLookAt key="billed" title="Jobs with nothing billed" about="Finished in this pay cycle, no amount on file" jobs={notBilled} all={to.jobs({ billing: "NOT_BILLED" })} /> : null,
    noForms.total ? <JobsToLookAt key="forms" title="Jobs with no form filed" about="Finished in this pay cycle, newest first" jobs={noForms} all={to.jobs({ forms: "NONE" })} /> : null,
    overdue.total ? (
      <ShortList key="overdue" title="Overdue balances now" about={`${money(overdue.amount)} past due · balance on file`} total={overdue.total} all={to.overdue}>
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
      </ShortList>
    ) : null,
    quotes.total ? (
      <ShortList key="quotes" title="Quotes to follow up now" about={`Sent in the last 6 months, no job for the customer since · ${money(quotes.amount)}`} total={quotes.total} all={to.quotes}>
        <RecordRows
          items={quotes.rows}
          getKey={(q) => q.id}
          render={(q) => <RelatedRow title={<RecordLink href={`/crm/quotes/${q.id}`}>{nameCase(q.customer)}</RecordLink>} meta={[`Quote ${q.number}`, dayText(q.day)]} trailing={money(q.amount)} />}
        />
      </ShortList>
    ) : null,
  ].filter(Boolean);
  return (
    <section>
      <SectionHead title="Needs attention" />
      {items.length ? <ShortLists>{items}</ShortLists> : <EmptyLine>Nothing needs attention</EmptyLine>}
    </section>
  );
}

function Customers({ data }: { data: MainDashboard }) {
  const { total, rows } = data.customers;
  if (!rows.length) return null;
  const to = lists(data);
  const all = data.tiles.billed.value ?? 0;
  const columns: RecordColumn<(typeof rows)[number]>[] = [
    { id: "customer", header: "Customer", cell: (c) => <RecordLink href={`/crm/accounts/${c.id}`}>{nameCase(c.name)}</RecordLink> },
    { id: "jobs", header: "Jobs", align: "right", cell: (c) => <RecordLink href={to.jobs({ customerId: c.id })}>{c.jobs.toLocaleString("en-US")}</RecordLink> },
    { id: "hours", header: "Hours on jobs", align: "right", cell: (c) => (c.hours ? hours(c.hours) : <Quiet>None</Quiet>) },
    { id: "billed", header: "Billed", align: "right", strong: true, cell: (c) => (c.billed === null ? <Quiet>Not billed yet</Quiet> : money(c.billed)) },
    { id: "share", header: "Of all billed", align: "right", cell: (c) => (c.billed === null || !all ? <Quiet>None</Quiet> : `${((c.billed / all) * 100).toFixed(1)}%`) },
  ];
  return (
    <section>
      <SectionHead title="Customers with jobs in this cycle" href={to.customers} action={`View all ${total}`} />
      <DashboardPanel className="p-4">
        <RecordTable label="Customers with jobs in this cycle" columns={columns} rows={rows} getKey={(c) => c.id} rowHref={(c) => `/crm/accounts/${c.id}`} />
      </DashboardPanel>
    </section>
  );
}

const capital = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

/** Equipment and safety, whatever the cycle. Loads by itself so that the page does not wait for it. */
function Now() {
  const { data, error, reload } = useRecordData("now", () => operationsApi.dashboardNow());
  if (!data)
    return (
      <RecordLoad
        what="fleet and safety"
        error={error}
        onRetry={reload}
        skeleton={
          <Skeleton what="fleet and safety">
            <SectionBones>
              <CardBones count={2} className="gap-2 xl:grid-cols-2" />
            </SectionBones>
          </Skeleton>
        }
      />
    );
  const { fleet, safety } = data;
  const items = [
    fleet.assets ? (
      <ShortList key="fleet" title="Equipment blocked from check-out" about={`${count(fleet.assets, "item")}, some for more than one reason`}>
        <RecordRows
          items={fleet.issues}
          getKey={(issue) => issue.id}
          render={(issue) => (
            <RelatedRow
              title={<RecordLink href={href("/fleet/assets", { issue: issue.id })}>{capital(issue.words)}</RecordLink>}
              meta={[`${issue.names.map((asset) => asset.name === asset.code ? asset.code : `${asset.code} ${nameCase(asset.name)}`).join(", ")}${issue.assets > issue.names.length ? ` and ${issue.assets - issue.names.length} more` : ""}`]}
              trailing={issue.assets.toLocaleString("en-US")}
            />
          )}
        />
      </ShortList>
    ) : null,
    safety.actions.total || safety.recordable ? (
      <ShortList
        key="safety"
        title={safety.actions.total ? "Open safety actions" : "Safety"}
        about={[
          safety.actions.overdue ? `${safety.actions.overdue} past their due date` : null,
          safety.recordable ? `${count(safety.recordable.days, "day")} since the last recordable incident (${dayText(safety.recordable.day)})` : null,
        ].filter(Boolean).join(" · ") || "To fix after an inspection or incident"}
        total={safety.actions.total}
        all="/safety/corrective-actions"
      >
        <RecordRows
          items={safety.actions.rows}
          getKey={(a) => a.id}
          render={(a) => (
            <RelatedRow
              title={<RecordLink href={`/safety/corrective-actions/${encodeURIComponent(a.id)}`}>{a.text ? sentenceCase(a.text) : `From ${a.from}`}</RecordLink>}
              meta={[a.overdueDays ? <span key="late" style={{ color: AMBER }}>{count(a.overdueDays, "day")} overdue</span> : null]}
              trailing={a.day ? <Quiet>{dayText(a.day)}</Quiet> : null}
            />
          )}
        />
      </ShortList>
    ) : null,
  ].filter(Boolean);
  if (!items.length) return null;
  return (
    <section>
      <SectionHead title="Now" />
      <ShortLists>{items}</ShortLists>
    </section>
  );
}

/** The main dashboard: how the business did in a pay cycle, and what needs a decision. The cycle lives in the address. */
export function MainDashboardPage() {
  const router = useRouter();
  const cycleId = useSearchParams().get("cycleId") ?? "";
  const { data, error, busy, reload } = useRecordData(`main:${cycleId}`, () => operationsApi.dashboardMain(cycleId || undefined));
  const show = (id: string) => router.push(href("/dashboard", { cycleId: id }), { scroll: false });
  if (!data) {
    return error ? (
      <div className="p-5">
        <RecordLoad what="the dashboard" error={error} onRetry={reload} />
      </div>
    ) : (
      <Skeleton what="the dashboard" look="dashboard">
        <HeadingBones actions={1} />
        <TileBones kind="dashboard" count={5} />
        <SectionBones>
          <ChartBones />
        </SectionBones>
        <SectionBones>
          <CardBones count={4} className="gap-2 xl:grid-cols-4" />
        </SectionBones>
        <SectionBones>
          <TableBones records cols={5} rows={5} />
        </SectionBones>
        <SectionBones>
          <CardBones count={2} className="gap-2 xl:grid-cols-2" />
        </SectionBones>
      </Skeleton>
    );
  }
  return (
    <div data-readable className="space-y-6 overflow-x-hidden bg-shell p-4 sm:p-5">
      <CycleHeading period={data.period} cycleId={cycleId} busy={busy} onPick={show} />
      <div aria-busy={busy} className={cn("space-y-6 transition-opacity", busy && "opacity-60")}>
        <Tiles data={data} />
        <CycleChart data={data} onPick={show} />
        <Attention data={data} />
        <Customers data={data} />
        <Now />
      </div>
    </div>
  );
}
