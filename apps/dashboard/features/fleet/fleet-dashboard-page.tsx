"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { DashboardBadge, DashboardColumnChart, DashboardPanel, DashboardToolbarButton, cn, nameCase, personCase, sentenceCase } from "@dark-horse-safety/ui";
import { fleetApi, type FleetCockpit, type FleetPlaceCard } from "@/lib/fleet-api";
import { dueWords } from "@/lib/yard-time";
import { useCanManage } from "@/features/app-shell/managers-only";
import { AMBER, GREEN, RED, SectionHead } from "@/features/dashboard/cockpit-ui";
import { dayText } from "@/features/dashboard/period-picker";
import { RecordLoad, RecordSelect, useRecordData } from "@/features/records/record-list";
import { EmptyLine, RecordLink, RecordRows, RelatedRow } from "@/features/records/record-parts";
import { RecordTable, type RecordColumn } from "@/features/records/record-table";
import { ShortList } from "@/features/records/short-list";
import { CardBones, ChartBones, HeadingBones, SectionBones, Skeleton, TableBones } from "@/features/loading/skeletons";
import { monthName } from "./fleet-ui";
import { PROBLEMS, assetHref, byUrgency, reasonsOf, truckStatusBadge } from "./truck-tabs";

/** Bars shown before "Show all". */
const TYPE_ROWS = 10;
const MONTH = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" });
const number = (n: number) => n.toLocaleString("en-US");
const href = (path: string, params: Record<string, string>) => `${path}?${new URLSearchParams(params)}`;
const Quiet = ({ children }: { children: React.ReactNode }) => <span className="text-[#A1A1AA]">{children}</span>;

/** "4 out of service, 3 failed": each count opens its list; the zeros are left out. */
function Counts({ items }: { items: Array<{ n: number; words: string; to: string }> }) {
  return items
    .filter(({ n }) => n)
    .map(({ n, words, to }, index) => (
      <React.Fragment key={to}>
        {index ? ", " : null}
        <RecordLink href={to}>
          {number(n)} {words}
        </RecordLink>
      </React.Fragment>
    ));
}

const assetName = ({ name }: { name: string }) => sentenceCase(name);
/** Its number, unless that is all it is called, and the truck or location it is on. */
const whereabouts = ({ code, name, truck }: { code: string; name: string; truck: string | null }) => [name === code ? null : code, truck ? `Listed on ${truck}` : "Not on a truck"];

function NeedsAction({ data }: { data: FleetCockpit }) {
  const { unusable, repairs, unplaced } = data;
  const why = (problems: string[]) =>
    PROBLEMS.filter(({ key }) => ["OUT_OF_SERVICE", "FAILED_INSPECTION", "CALIBRATION_FAILED"].includes(key) && problems.includes(key))
      .map(({ label }, index) => (index ? label.toLowerCase() : label))
      .join(", ");
  const assets = (issue: string) => href("/fleet/assets", { issue });
  const unconfirmed = unplaced.total - unplaced.missing;
  return (
    <section>
      <SectionHead title="Needs action · now" />
      <div className="grid grid-cols-1 gap-2 lg:grid-cols-3">
        <ShortList
          title="Equipment that must not go out"
          about={
            unusable.total ? (
              <Counts
                items={[
                  { n: unusable.counts.OUT_OF_SERVICE, words: "out of service", to: assets("OUT_OF_SERVICE") },
                  { n: unusable.counts.FAILED_INSPECTION, words: "failed the last inspection", to: assets("FAILED_INSPECTION") },
                  { n: unusable.counts.CALIBRATION_FAILED, words: "failed the last calibration", to: assets("CALIBRATION_FAILED") },
                ]}
              />
            ) : (
              "Out of service, or failed the last inspection or calibration"
            )
          }
          total={unusable.total}
          all={assets("UNUSABLE")}
        >
          {unusable.rows.length ? (
            <RecordRows
              items={unusable.rows}
              getKey={(row) => row.code}
              render={(row) => <RelatedRow title={<RecordLink href={assetHref(row.code)}>{assetName(row)}</RecordLink>} meta={[...whereabouts(row), <span key="why" style={{ color: RED }}>{why(row.problems)}</span>]} />}
            />
          ) : (
            <EmptyLine>Nothing is out of service or failed</EmptyLine>
          )}
        </ShortList>
        <ShortList title="Open repairs" about="Reported and not closed yet" total={repairs.total} all={href("/fleet/repair-requests", { status: "NOT_CLOSED" })}>
          {repairs.rows.length ? (
            <RecordRows
              items={repairs.rows}
              getKey={(row) => row.id}
              render={(row) => (
                <RelatedRow title={<RecordLink href={`/fleet/repair-requests/${row.id}`}>{assetName(row)}</RecordLink>} meta={[...whereabouts(row), row.issue ? sentenceCase(row.issue) : null]} trailing={dayText(row.day)} />
              )}
            />
          ) : (
            <EmptyLine>No repair is waiting</EmptyLine>
          )}
        </ShortList>
        <ShortList
          title="Missing or not confirmed"
          about={
            unplaced.total ? (
              <>
                <Counts
                  items={[
                    { n: unplaced.missing, words: "reported missing", to: assets("MISSING") },
                    { n: unconfirmed, words: "not confirmed", to: assets("UNCONFIRMED") },
                  ]}
                />
                {unconfirmed ? ". Not confirmed: not on the truck's last inventory" : null}
              </>
            ) : (
              "Equipment nobody could place"
            )
          }
          total={unplaced.total}
          all="/fleet/assets?tab=missing"
        >
          {unplaced.rows.length ? (
            <RecordRows
              items={unplaced.rows}
              getKey={(row) => row.id}
              render={(row) => (
                <RelatedRow title={<RecordLink href={assetHref(row.code)}>{assetName(row)}</RecordLink>} meta={whereabouts(row)} trailing={row.missing ? <span style={{ color: RED }}>Missing since {dayText(row.day)}</span> : null} />
              )}
            />
          ) : (
            <EmptyLine>All equipment is accounted for</EmptyLine>
          )}
        </ShortList>
      </div>
    </section>
  );
}

function Inspections({ data, onMonth }: { data: FleetCockpit; onMonth: (month: string) => void }) {
  const { month, chart, didNotPass } = data;
  if (!month) return null;
  const { from, to } = month;
  const name = monthName(month.id);
  const list = (result?: string) => href("/fleet/inspections", { from, to, ...(result ? { result } : {}) });
  const without = data.trucks.filter((card) => card.truck?.noForm).sort((a, b) => (a.truck?.lastForm?.day ?? "").localeCompare(b.truck?.lastForm?.day ?? "") || a.name.localeCompare(b.name));
  return (
    <section>
      <SectionHead title={`Inspections per month · ${name}`} href={list()} action={`View all ${number(month.n)}`} />
      <DashboardPanel className="p-4">
        <p className="mb-6 font-sans text-[13px] leading-5 text-[#A1A1AA]">
          Every piece of equipment checked on a form counts as one inspection. The number under a month is how many failed or had findings.
        </p>
        <DashboardColumnChart
          ariaLabel="Inspections per month. Choose a month to see only that month."
          formatTick={number}
          onPick={onMonth}
          columns={chart.map((m, i) => {
            const short = MONTH.format(new Date(`${m.id}-01T00:00:00Z`));
            return {
              id: m.id,
              label: short,
              shortLabel: short.slice(0, 1),
              sublabel: i === 0 || m.id.endsWith("-01") ? m.id.slice(0, 4) : undefined,
              value: m.n,
              note: number(m.failed + m.findings),
              title: monthName(m.id),
              lines: [
                `${number(m.n)} ${m.n === 1 ? "inspection" : "inspections"}`,
                m.failed ? `${number(m.failed)} failed` : "None failed",
                ...(m.findings ? [`${number(m.findings)} with findings`] : []),
                ...(m.noResult ? [`${number(m.noResult)} without a result`] : []),
              ],
              active: m.id === month.id,
            };
          })}
        />
      </DashboardPanel>
      <div className="mt-2 grid grid-cols-1 gap-2 lg:grid-cols-2">
        <ShortList
          title={`Failed or had findings in ${name}`}
          about={
            month.failed + month.findings ? (
              <Counts
                items={[
                  { n: month.failed, words: "failed", to: list("FAILED") },
                  { n: month.findings, words: "with findings", to: list("PASS_WITH_FINDINGS") },
                ]}
              />
            ) : (
              "By the date of the inspection"
            )
          }
          total={month.failed + month.findings}
          all={list("FAILED_OR_FINDINGS")}
        >
          {didNotPass.length ? (
            <RecordRows
              items={didNotPass}
              getKey={(row) => row.id}
              render={(row) => (
                <RelatedRow
                  title={<RecordLink href={`/fleet/inspections/${row.id}`}>{sentenceCase(row.name ?? row.code)}</RecordLink>}
                  meta={[row.code, row.truck ? `On ${row.truck}` : null, row.inspector ? personCase(row.inspector) : null, <span key="result" style={{ color: row.failed ? RED : AMBER }}>{row.failed ? "Failed" : "Had findings"}</span>]}
                  trailing={row.day ? dayText(row.day) : null}
                />
              )}
            />
          ) : (
            <EmptyLine>Nothing failed or had findings</EmptyLine>
          )}
        </ShortList>
        <ShortList title={`Trucks without a truck form in ${name}`} about="No truck inventory and no truck inspection that month" total={without.length} all={href("/fleet/trucks", { tab: "TRUCKS", noForm: month.id })}>
          {without.length ? (
            <RecordRows
              items={without.slice(0, 5)}
              getKey={(card) => card.id}
              render={(card) => (
                <RelatedRow
                  title={<RecordLink href={`/fleet/trucks/${card.id}`}>{card.name}</RecordLink>}
                  meta={[card.driver ? personCase(card.driver) : "Nobody assigned"]}
                  trailing={card.truck?.lastForm ? `Last form ${dayText(card.truck.lastForm.day)}` : "No form on record"}
                />
              )}
            />
          ) : (
            <EmptyLine>Every truck has a form</EmptyLine>
          )}
        </ShortList>
      </div>
    </section>
  );
}

const TRUCK_COLUMNS: RecordColumn<FleetPlaceCard>[] = [
  {
    id: "truck",
    header: "Truck",
    cell: (card) => (
      <>
        <RecordLink href={`/fleet/trucks/${card.id}`}>{card.name}</RecordLink>
        {card.unit && card.unit !== "—" ? <span className="block text-[13px] text-[#A1A1AA] sm:whitespace-nowrap">{nameCase(card.unit)}</span> : null}
      </>
    ),
  },
  { id: "driver", header: "Driver", cell: (card) => (card.driver ? personCase(card.driver) : <Quiet>Nobody assigned</Quiet>) },
  {
    id: "status",
    header: "Status",
    cell: (card) => {
      if (!card.truck) return null;
      const { label, variant } = truckStatusBadge(card.truck);
      return <DashboardBadge variant={variant}>{label}</DashboardBadge>;
    },
  },
  {
    id: "ready",
    header: "Equipment ready",
    align: "right",
    cell: (card) => (card.truck?.total ? <RecordLink href={href("/fleet/assets", { truck: card.name })} className="whitespace-nowrap">{`${card.truck.ready} of ${card.truck.total}`}</RecordLink> : <Quiet>None listed</Quiet>),
  },
  {
    id: "form",
    header: "Last truck form",
    align: "right",
    className: "whitespace-nowrap",
    cell: (card) => (card.truck?.lastForm ? <RecordLink href={`/fleet/inspections/${card.truck.lastForm.id}`} className="whitespace-nowrap">{dayText(card.truck.lastForm.day)}</RecordLink> : <Quiet>None on record</Quiet>),
  },
  { id: "wrong", header: "What is wrong", className: "sm:pl-4", cell: (card) => <span className="sm:block sm:pl-4">{reasonsOf(card).join(", ") || <Quiet>Nothing</Quiet>}</span> },
];

function Trucks({ data }: { data: FleetCockpit }) {
  if (!data.trucks.length) return null;
  const trucks = [...data.trucks].sort((a, b) => byUrgency(a, b) || a.name.localeCompare(b.name));
  const withStatus = (key: string) => trucks.filter((card) => card.truck?.key === key).length;
  const ready = withStatus("READY");
  const empty = withStatus("NO_EQUIPMENT");
  return (
    <section>
      <SectionHead title="Trucks · now" href={href("/fleet/trucks", { tab: "TRUCKS" })} action={`View all ${trucks.length}`} />
      <DashboardPanel className="p-4">
        <p className="mb-4 font-sans text-[13px] leading-5 text-[#A1A1AA]">
          {ready ? <RecordLink href={href("/fleet/trucks", { tab: "TRUCKS", filters: "READY" })}>{`${ready} of ${trucks.length} trucks are ready`}</RecordLink> : "No truck is ready"}
          {empty ? <>, <RecordLink href={href("/fleet/trucks", { tab: "TRUCKS", filters: "NO_EQUIPMENT" })}>{empty} with no equipment listed</RecordLink></> : null}. The others have something to look at, most serious first.
        </p>
        <RecordTable label="Trucks" columns={TRUCK_COLUMNS} rows={trucks} getKey={(card) => card.id} rowHref={(card) => `/fleet/trucks/${card.id}`} />
      </DashboardPanel>
    </section>
  );
}

function Calibration({ data }: { data: FleetCockpit }) {
  const { total, counts, allPast, lastDone, overdue } = data.calibration;
  if (!total) return null;
  const list = (status: string) => href("/fleet/calibration", { status });
  return (
    <section className="min-w-0">
      <SectionHead title="Calibration · now" />
      <ShortList
        title={allPast ? "Every calibration with a due date is past due" : "Longest overdue"}
        about={
          <>
            {lastDone ? `The last calibration on file is from ${dayText(lastDone)}. ` : null}
            <Counts
              items={[
                { n: counts.OVERDUE, words: "overdue", to: list("OVERDUE") },
                { n: counts.DUE_SOON, words: "due soon", to: list("DUE_SOON") },
                { n: counts.OUT_OF_SERVICE, words: "failed or out of service", to: list("OUT_OF_SERVICE") },
                { n: counts.NO_INTERVAL, words: "without a due date", to: list("NO_INTERVAL") },
              ]}
            />
            {counts.OVERDUE ? ". Overdue is only a warning: the equipment can still go out." : null}
          </>
        }
        total={counts.OVERDUE}
        all={list("OVERDUE")}
      >
        {overdue.length ? (
          <RecordRows
            items={overdue}
            getKey={(row) => row.id}
            render={(row) => (
              <RelatedRow title={<RecordLink href={`/fleet/calibration/${encodeURIComponent(row.number)}`}>{assetName(row)}</RecordLink>} meta={whereabouts(row)} trailing={<span style={{ color: AMBER }}>{dueWords(row.due)}</span>} />
            )}
          />
        ) : (
          <EmptyLine>No calibration is overdue</EmptyLine>
        )}
      </ShortList>
    </section>
  );
}

function EquipmentByType({ data }: { data: FleetCockpit }) {
  const [all, setAll] = React.useState(false);
  const { total, ready, types } = data.equipment;
  if (!total) return null;
  return (
    <section className="min-w-0">
      <SectionHead title="Equipment by type · now" href="/fleet/assets" action={`View all ${number(total)}`} />
      <DashboardPanel className="p-4 font-sans">
        <p className="mb-3 text-[13px] leading-5 text-[#A1A1AA]">
          <RecordLink href={href("/fleet/assets", { status: "READY" })}>{`${number(ready)} of ${number(total)} pieces are ready`}</RecordLink>. Choose a type to see its equipment.
        </p>
        <ul>
          {(all ? types : types.slice(0, TYPE_ROWS)).map((type) => (
            <li key={type.name}>
              <Link href={href("/fleet/assets", { type: type.name || "NONE" })} className="group grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_84px] items-center gap-3 py-1.5 text-[14px] leading-5 text-[#E4E4E7]">
                <span className="break-words group-hover:underline group-focus-visible:underline">{type.name ? sentenceCase(type.name) : "No type"}</span>
                <span aria-hidden className="h-1.5 overflow-hidden rounded-full bg-[#3F3F46]">
                  <span className="block h-full rounded-full" style={{ width: `${(type.ready / type.total) * 100}%`, background: GREEN }} />
                </span>
                <span className="whitespace-nowrap text-right tabular-nums">
                  {number(type.ready)} of {number(type.total)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
        {types.length > TYPE_ROWS ? (
          <button type="button" aria-expanded={all} onClick={() => setAll((was) => !was)} className="mt-2 text-[13px] leading-5 text-[#E4E4E7] underline underline-offset-2">
            {all ? `Show the ${TYPE_ROWS} largest` : `Show all ${types.length} types`}
          </button>
        ) : null}
      </DashboardPanel>
    </section>
  );
}

/** The Fleet dashboard. The month lives in the address, so links and Back keep it. */
export function FleetDashboardPage() {
  const router = useRouter();
  const canManage = useCanManage();
  const asked = useSearchParams().get("month") ?? "";
  const { data, error, busy, reload } = useRecordData(asked, () => fleetApi.dashboardCockpit(asked || undefined));
  const go = (month: string) => router.push(month === data?.latestMonth?.id ? "/fleet" : href("/fleet", { month }), { scroll: false });

  if (!data) {
    return error ? (
      <div className="p-5">
        <RecordLoad what="the Fleet dashboard" error={error} onRetry={reload} />
      </div>
    ) : (
      <Skeleton what="the Fleet dashboard" look="dashboard">
        <HeadingBones actions={1} />
        <SectionBones>
          <CardBones count={3} className="gap-2 md:grid-cols-1 lg:grid-cols-3" />
        </SectionBones>
        <SectionBones>
          <ChartBones />
        </SectionBones>
        <SectionBones>
          <CardBones count={2} className="gap-2 xl:grid-cols-2" />
        </SectionBones>
        <SectionBones>
          <TableBones records cols={6} rows={5} />
        </SectionBones>
        <SectionBones>
          <CardBones count={2} className="gap-6 xl:grid-cols-2" />
        </SectionBones>
      </Skeleton>
    );
  }
  const { month, latestMonth, months } = data;
  const isLatest = month?.id === latestMonth?.id;
  return (
    <div data-readable className="space-y-6 overflow-x-hidden bg-shell p-4 sm:p-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 font-sans">
          <h1 className="text-[18px] font-[590] leading-6 text-[#E4E4E7]">{month ? monthName(month.id) : "Fleet"}</h1>
          <p className="mt-1 text-[13px] leading-5 text-[#A1A1AA]">
            {!month || !latestMonth
              ? "No inspections on record yet"
              : isLatest
                ? `The latest month with inspections${latestMonth.lastDay ? `, the last one on ${dayText(latestMonth.lastDay)}` : ""}`
                : `The latest month with inspections is ${monthName(latestMonth.id)}`}
            {month ? ". Blocks marked now do not follow the month." : null}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {month ? <RecordSelect label="Month" value={month.id} onChange={go} options={months.map(({ id }) => ({ value: id, label: monthName(id) }))} /> : null}
          {canManage ? <DashboardToolbarButton onClick={() => router.push("/fleet/assets/new")}>Add asset</DashboardToolbarButton> : null}
        </div>
      </header>
      <div aria-busy={busy} className={cn("space-y-6 transition-opacity", busy && "opacity-60")}>
        <NeedsAction data={data} />
        <Inspections data={data} onMonth={go} />
        <Trucks data={data} />
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <Calibration data={data} />
          <EquipmentByType data={data} />
        </div>
      </div>
    </div>
  );
}
