"use client";

import * as React from "react";
import { DashboardBadge, cn, nameCase, personCase, sentenceCase, type DashboardBadgeVariant } from "@dark-horse-safety/ui";
import {
  fleetApi,
  type FleetAssetCalibration,
  type FleetAssetCheck,
  type FleetAssetEvent,
  type FleetAssetOverview,
  type FleetCheckState,
  type FleetNamedLink,
} from "@/lib/fleet-api";
import { jobStatusBadge } from "@/lib/job-label";
import { useUrlParams } from "@/lib/use-url-search";
import { formatYardDate, formatYardDateTime } from "@/lib/yard-time";
import { RecordList, RecordLoad, RecordPager, RecordSearch, RecordSelect, useRecordData } from "@/features/records/record-list";
import { EmptyLine, Facts, RecordLink, RecordEmpty, RecordMissing, RecordPanel, RecordRows, RelatedList, RelatedRow, money, type RecordEmptyProps } from "@/features/records/record-parts";

/** `version` goes up after a change made on the page, so an open tab loads again. */
type TabProps = { asset: FleetAssetOverview; version: number };

export const words = (value: string) => value.replace(/_/g, " ").toLowerCase();
export const pageOf = (value: string) => Math.max(1, Number(value) || 1);
export const dated = (value: string | null) => (value ? formatYardDate(value) : "No date");
/** Days written inside a text ("due 2026-08-01") read like every other date on the page. */
export const withDates = (value: string) => value.replace(/\b\d{4}-\d{2}-\d{2}\b/g, (day) => formatYardDate(day));

export const STATE: Record<FleetCheckState, { label: string; variant: DashboardBadgeVariant }> = {
  pass: { label: "Pass", variant: "success" },
  warn: { label: "Warning", variant: "warning" },
  fail: { label: "Fail", variant: "error" },
  none: { label: "Not recorded", variant: "neutral" },
};

export const TEXT_BUTTON = "font-sans text-[12px] uppercase readable:normal-case text-[#A1A1AA] underline underline-offset-2 hover:text-[#E4E4E7]";

export function TextButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className={TEXT_BUTTON}>
      {children}
    </button>
  );
}

/** "Open", with the record's name for screen readers. */
function OpenLink({ href, what }: { href: string | null; what: string }) {
  if (!href) return null;
  return (
    <RecordLink href={href} className="font-sans text-[12px] uppercase readable:normal-case text-[#A1A1AA]">
      Open<span className="sr-only"> {what}</span>
    </RecordLink>
  );
}

export function PersonLink({ person }: { person: FleetNamedLink | null }) {
  return person ? <RecordLink href={person.id ? `/hr/employees/${person.id}` : null}>{personCase(person.name)}</RecordLink> : null;
}

export const CustomerLink = ({ customer }: { customer: { id: string | null; name: string } | null }) =>
  customer ? <RecordLink href={customer.id ? `/crm/accounts/${customer.id}` : null}>{nameCase(customer.name)}</RecordLink> : null;

/** What a person can do about a reason; the header's button does it. */
const WHAT_TO_DO: Record<string, string> = {
  UNCONFIRMED: "Confirm where it is and it can go out again.",
  MISSING: "Mark it found when it turns up.",
  INSPECTION: "It stays off until a newer inspection passes it.",
  CALIBRATION_FAILED: "It stays off until a newer calibration passes it.",
};

/** The first reason, for the header: what is wrong, why, what to do, and the record that says so. */
export function mainProblem(asset: FleetAssetOverview) {
  const [reason] = asset.reasons;
  if (!reason) return null;
  const facts = [
    reason.date ? `${reason.key === "CALIBRATION_OVERDUE" ? "Was due " : reason.key === "UNCONFIRMED" ? "Last seen " : ""}${formatYardDate(reason.date)}` : null,
    reason.person ? <PersonLink person={reason.person} /> : null,
    source(reason.source),
  ].filter(Boolean);
  return {
    tone: reason.effect === "block" ? ("error" as const) : ("warning" as const),
    // Not on an inventory is a question to answer, not a fault.
    ...(reason.key === "UNCONFIRMED" ? { tone: "warning" as const } : {}),
    text: (
      <>
        <strong className="font-[590]">{sentenceCase(reason.title)}.</strong>
        {reason.found ? ` ${withDates(sentenceCase(reason.found)).replace(/\.$/, "")}.` : null}
        {WHAT_TO_DO[reason.key] ? ` ${WHAT_TO_DO[reason.key]}` : null}
        <span className="mt-0.5 block text-[13px] text-[#A1A1AA]">
          {facts.map((fact, index) => (
            <React.Fragment key={index}>
              {index ? " · " : null}
              {fact}
            </React.Fragment>
          ))}
          {reason.href ? (
            <>
              {" · "}
              <OpenLink href={reason.href} what={reason.title} />
            </>
          ) : null}
        </span>
      </>
    ),
  };
}

/** The reasons after the first one, which the header shows; each with the record that raised it. */
export function ReasonsPanel({ asset }: { asset: FleetAssetOverview }) {
  const others = asset.reasons.slice(1);
  if (!others.length) return null;
  return (
    <RecordPanel title="Also needs attention" icon="lightning">
      <RecordRows
        items={others}
        getKey={(reason) => reason.key}
        render={(reason) => (
          <RelatedRow
            title={
              <span className="flex flex-wrap items-center gap-2">
                {sentenceCase(reason.title)}
                <DashboardBadge variant={reason.effect === "block" ? "error" : "warning"}>{reason.effect === "block" ? "Stops use" : "Warning"}</DashboardBadge>
              </span>
            }
            meta={[
              reason.found ? <span className="text-[#C8C8C8]">{withDates(sentenceCase(reason.found))}</span> : null,
              reason.date ? `${reason.key === "CALIBRATION_OVERDUE" ? "Was due " : ""}${formatYardDate(reason.date)}` : "Date not recorded",
              reason.person ? <PersonLink person={reason.person} /> : null,
              `Source: ${source(reason.source)}`,
            ]}
            trailing={<OpenLink href={reason.href} what={reason.title} />}
          />
        )}
      />
    </RecordPanel>
  );
}

/** "Latest inspection: TRUCK INVENTORY": the form's name in normal case. */
const source = (text: string) => text.split(": ").map(sentenceCase).join(": ");

function CheckRow({ check, openTab }: { check: FleetAssetCheck; openTab: (id: string) => void }) {
  const state = STATE[check.state];
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0 break-words">
        <div>{check.label}</div>
        {check.answer === state.label ? null : <div className="text-[#C8C8C8]">{check.answer}</div>}
        {check.detail ? <div className="text-[12px] text-[#A1A1AA]">{sentenceCase(check.detail)}</div> : null}
        {check.date || check.person ? (
          <div className="text-[12px] text-[#A1A1AA]">
            {check.date ? formatYardDate(check.date) : null}
            {check.date && check.person ? " · " : null}
            <PersonLink person={check.person} />
          </div>
        ) : null}
        <div className="text-[12px] text-[#71717B] readable:text-[#A1A1AA]">Source: {source(check.source)}</div>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1.5">
        <DashboardBadge variant={state.variant}>{state.label}</DashboardBadge>
        {check.href ? (
          <OpenLink href={check.href} what={`the record behind ${check.label}`} />
        ) : check.tab ? (
          <TextButton onClick={() => openTab(check.tab!)}>See {check.tab}</TextButton>
        ) : null}
      </div>
    </div>
  );
}

function EventRow({ event }: { event: FleetAssetEvent }) {
  return (
    <RelatedRow
      title={
        <span className="flex flex-wrap items-center gap-2">
          {sentenceCase(event.title)}
          {event.result ? <DashboardBadge variant={STATE[event.result.state].variant}>{event.result.label}</DashboardBadge> : null}
        </span>
      }
      meta={[dated(event.date), event.person ? <PersonLink person={event.person} /> : null, event.detail ? (event.kind === "JOB" || event.kind === "CALIBRATION" || event.kind === "CHECKOUT" ? nameCase(event.detail) : sentenceCase(event.detail)) : null]}
      trailing={<OpenLink href={event.href} what={`${event.title}, ${dated(event.date)}`} />}
    />
  );
}

function Glance({ label, main, lines }: { label: string; main: React.ReactNode; lines: React.ReactNode[] }) {
  return (
    <div className="min-w-0 break-words p-4 font-sans">
      <h2 className="text-[12px] uppercase leading-4 text-[#A1A1AA]">{label}</h2>
      <div className="mt-2 text-[16px] font-[510] leading-6 text-[#E4E4E7]">{main}</div>
      {lines.filter(Boolean).map((line, index) => (
        <div key={index} className="mt-1 text-[13px] leading-5 text-[#A1A1AA]">
          {line}
        </div>
      ))}
    </div>
  );
}

/** How many of the asset's inspections one person did: "2 of its 37 inspections". */
const shareOf = (count: number, total: number) =>
  total === 1 ? "its only inspection" : count === total ? `all ${total.toLocaleString("en-US")} of its inspections` : `${count.toLocaleString("en-US")} of its ${total.toLocaleString("en-US")} inspections`;

const placeLink = (place: { name: string; href: string }) => <RecordLink href={place.href}>{place.name}</RecordLink>;

/** What somebody in the yard asks first: where is it, and who had it. A part with nothing on file is left out. */
export function AtAGlance({ asset }: { asset: FleetAssetOverview }) {
  const { where, use } = asset;
  const [latest, ...earlier] = use.people;
  const cells = [
    where && (where.seenOn || where.listed) ? (
      <Glance
        key="where"
        label={where.seenOn ? "Last seen on" : "Listed on"}
        main={placeLink((where.seenOn ?? where.listed)!)}
        lines={[
          where.differs && where.listed ? <span className="text-[#FFB900]">The asset list still says {placeLink(where.listed)}. Move it if it stays on {where.seenOn?.name}.</span> : null,
          where.last ? (
            <>
              {sentenceCase(where.last.form) || "Form"}, <RecordLink href={where.last.href}>{formatYardDate(where.last.date)}</RecordLink>
            </>
          ) : where.seenOn && where.since ? (
            `Moved there in the app, ${formatYardDate(where.since)}`
          ) : (
            "No form names the truck it was on"
          ),
          where.last && where.since && where.times > 1 ? `There since ${formatYardDate(where.since)}, on ${where.times} forms in a row` : null,
        ]}
      />
    ) : null,
    latest ? (
      <Glance
        key="people"
        label="Last inspected by"
        main={<PersonLink person={latest.person} />}
        lines={[
          [latest.date ? formatYardDate(latest.date) : null, shareOf(latest.count, asset.counts.inspections)].filter(Boolean).join(" · "),
          earlier.length ? (
            <>
              Before:{" "}
              {earlier.map((item, index) => (
                <React.Fragment key={index}>
                  {index ? "; " : null}
                  <PersonLink person={item.person} />
                  {item.date ? `, ${formatYardDate(item.date)}` : null}
                </React.Fragment>
              ))}
            </>
          ) : null,
        ]}
      />
    ) : null,
  ].filter(Boolean);
  if (!cells.length) return null;
  return (
    <div
      className={cn(
        "grid grid-cols-1 divide-y-[0.5px] divide-[#27272A] rounded-lg border-[0.5px] border-divider bg-panel",
        cells.length > 1 && "md:divide-x-[0.5px] md:divide-y-0",
        cells.length === 2 && "md:grid-cols-2",
      )}
    >
      {cells}
    </div>
  );
}

const YEAR_PARTS = [
  { key: "passed", label: "passed", bar: "bg-[#05DF72]" },
  { key: "failed", label: "failed", bar: "bg-[#FF6467]" },
  { key: "other", label: "without a result", bar: "bg-[#71717B]" },
] as const;

/** Passed and failed inspections, year by year. */
function InspectionYears({ asset, openTab }: { asset: FleetAssetOverview; openTab: (id: string) => void }) {
  const years = asset.inspectionYears;
  if (!years.length) return null;
  const most = Math.max(...years.map((year) => year.passed + year.failed + year.other));
  return (
    <RecordPanel title="Inspections by year" icon="chart" trailing={<TextButton onClick={() => openTab("inspections")}>See all</TextButton>}>
      <ul className="space-y-3 font-sans text-[13px] leading-5 text-[#E4E4E7]">
        {years.map((year) => {
          const parts = YEAR_PARTS.filter(({ key }) => year[key] > 0);
          return (
            <li key={year.year}>
              <div className="flex flex-wrap justify-between gap-x-3">
                <span className="tabular-nums">{year.year}</span>
                <span className="text-[#A1A1AA]">
                  {parts.map(({ key, label }, index) => (
                    <React.Fragment key={key}>
                      {index ? ", " : null}
                      <span className={key === "failed" ? "text-[#FF6467]" : undefined}>
                        {year[key]} {label}
                      </span>
                    </React.Fragment>
                  ))}
                </span>
              </div>
              <div aria-hidden className="mt-1 flex h-1.5 gap-[2px]" style={{ width: `${((year.passed + year.failed + year.other) / most) * 100}%`, minWidth: 6 }}>
                {parts.map(({ key, bar }) => (
                  <span key={key} className={cn("rounded-full", bar)} style={{ flexGrow: year[key], minWidth: 4 }} />
                ))}
              </div>
            </li>
          );
        })}
      </ul>
    </RecordPanel>
  );
}

export function OverviewTab({ asset, openTab }: { asset: FleetAssetOverview; openTab: (id: string) => void }) {
  const { counts } = asset;
  const none = [
    !counts.inspections && { text: "No inspections", tab: "inspections" },
    asset.calibrationDue && !counts.calibrations && { text: "No calibrations", tab: "calibration" },
    !(counts.repairs + counts.maintenance + counts.purchases) && { text: "No repairs", tab: "repairs" },
    !(counts.moves + counts.rentals) && { text: "No moves", tab: "movement" },
    !counts.jobs && { text: "No jobs", tab: "jobs" },
    !counts.photos && !asset.photoUrl && { text: "No pictures", tab: "photos" },
  ];
  return (
    <div className="space-y-4">
      <AtAGlance asset={asset} />
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(300px,380px)]">
      <div className="min-w-0 space-y-4">
        {asset.events.length ? (
          <RecordPanel title={asset.events.length === 5 ? "Last 5 events" : "Events"} icon="activity">
            <RecordRows items={asset.events} getKey={(event) => `${event.kind}-${event.id}`} render={(event) => <EventRow event={event} />} />
          </RecordPanel>
        ) : null}
        {asset.details.length ? (
          <RecordPanel title="Key facts" icon="document">
            <Facts items={asset.details.map(({ label, value, href }) => ({ label, value: <RecordLink href={href}>{withDates(sentenceCase(value))}</RecordLink> }))} />
          </RecordPanel>
        ) : null}
        <RecordMissing items={none} openTab={openTab} />
        {asset.notRecorded.length ? <EmptyLine>Not recorded: {asset.notRecorded.join(", ")}</EmptyLine> : null}
      </div>
        <div className="min-w-0 space-y-4">
          <RecordPanel title="Readiness checklist" icon="clipboard">
            <RecordRows items={asset.checks} getKey={(check) => check.key} render={(check) => <CheckRow check={check} openTab={openTab} />} />
          </RecordPanel>
          <InspectionYears asset={asset} openTab={openTab} />
        </div>
      </div>
    </div>
  );
}

const INSPECTION_URL = { inspectionResult: "", inspectionPage: "1" };
const RESULTS: Record<string, string> = { FAILED: "Failed", PASS_WITH_FINDINGS: "Passed with findings", PASS: "Passed", NOT_DONE: "No result on the form" };

export function InspectionsTab({ asset, version }: TabProps) {
  const [url, setUrl] = useUrlParams(INSPECTION_URL);
  const result = RESULTS[url.inspectionResult] ? url.inspectionResult : "";
  return (
    <RecordList
      title="Inspections"
      icon="clipboard"
      what="inspections"
      listKey={`${asset.code}|${version}|${result}`}
      load={(paging) => fleetApi.listAssetInspections(asset.code, { result: result || undefined, ...paging })}
      page={pageOf(url.inspectionPage)}
      onPage={(page) => setUrl({ inspectionPage: String(page) })}
      getKey={(line) => line.id}
      render={(line) => (
        <RelatedRow
          title={
            <span className="flex flex-wrap items-center gap-2">
              <RecordLink href={`/fleet/inspections/${line.id}`}>{sentenceCase(line.form)}</RecordLink>
              <DashboardBadge variant={STATE[line.state].variant}>{line.answer}</DashboardBadge>
            </span>
          }
          meta={[
            dated(line.date),
            line.person ? <PersonLink person={line.person} /> : null,
            line.marked ? `Marked "${words(line.marked)}"` : null,
            line.finding ? sentenceCase(line.finding) : null,
            line.truck ? <>On <RecordLink href={line.truck.href}>{line.truck.name}</RecordLink></> : null,
            line.job ? <>Job <RecordLink href={line.job.href}>{line.job.code}</RecordLink></> : null,
            line.job?.customer ? <RecordLink href={line.job.customerHref}>{nameCase(line.job.customer)}</RecordLink> : null,
            `Form ${line.number}`,
          ]}
        />
      )}
      empty="No inspections"
      filtered={Boolean(result)}
      onClear={() => setUrl(INSPECTION_URL)}
    >
      <RecordSelect
        label="Result"
        value={result}
        onChange={(inspectionResult) => setUrl({ inspectionResult, inspectionPage: "1" })}
        options={[
          { value: "", label: "All results" },
          ...Object.entries(RESULTS)
            .filter(([key]) => asset.inspectionResults[key] || key === result)
            .map(([value, label]) => ({ value, label: `${label} (${(asset.inspectionResults[value] ?? 0).toLocaleString("en-US")})` })),
        ]}
      />
    </RecordList>
  );
}

const CALIBRATION_URL = { calibrationPage: "1" };
const CALIBRATION_RESULT: Record<string, { label: string; state: FleetCheckState }> = {
  PASS: { label: "Passed", state: "pass" },
  PASS_WITH_ADJUSTMENT: { label: "Passed with adjustment", state: "pass" },
  FAILED: { label: "Failed", state: "fail" },
};
export const calibrationResult = (result: string) => CALIBRATION_RESULT[result] ?? { label: "No result recorded", state: "none" as const };

/** One calibration on file. `open`: its own page is the one being read, so it has no link. */
export function CalibrationRow({ line, open }: { line: FleetAssetCalibration; open?: boolean }) {
  const result = calibrationResult(line.result);
  return (
    <RelatedRow
      title={
        <span className="flex flex-wrap items-center gap-2">
          <RecordLink href={line.code && !open ? `/fleet/calibration/${encodeURIComponent(line.code)}` : null}>{dated(line.date)}</RecordLink>
          <DashboardBadge variant={STATE[result.state].variant}>{result.label}</DashboardBadge>
          {open ? <span className="text-[13px] text-[#A1A1AA]">This one</span> : null}
        </span>
      }
      meta={[
        line.person ? <PersonLink person={line.person} /> : null,
        line.customer ? <CustomerLink customer={line.customer} /> : null,
        line.job ? <>Job <RecordLink href={line.job.href}>{line.job.code}</RecordLink></> : null,
        line.form ? [sentenceCase(line.form), line.number].filter(Boolean).join(" ") : null,
      ]}
    />
  );
}

export function CalibrationTab({ asset, version }: TabProps) {
  const [url, setUrl] = useUrlParams(CALIBRATION_URL);
  const page = pageOf(url.calibrationPage);
  const { data, error, busy, reload } = useRecordData(`${asset.code}|${version}|${page}`, () => fleetApi.listAssetCalibrations(asset.code, { page, pageSize: 25 }));
  if (!data) {
    return (
      <RecordPanel title="Calibration" icon="cycle">
        <RecordLoad what="calibrations" error={error} onRetry={reload} />
      </RecordPanel>
    );
  }
  const { current } = data;
  return (
    <>
      {current ? (
        <RecordPanel title="Current calibration" icon="cycle" trailing={<OpenLink href={`/fleet/calibration/${encodeURIComponent(current.code)}`} what="the calibration record" />}>
          <Facts
            className="sm:grid-cols-4"
            items={[
              { label: "Status", value: current.overdue ? <DashboardBadge variant="warning">Overdue: a warning</DashboardBadge> : sentenceCase(current.status.replace(/_/g, " ")) },
              { label: "Last calibrated", value: current.last ? formatYardDate(current.last) : null },
              { label: "Due", value: current.due ? formatYardDate(current.due) : "No recorded due date" },
              { label: "Result", value: calibrationResult(current.result).label },
            ]}
          />
          <p className="mt-3 font-sans text-[12px] uppercase readable:normal-case leading-5 text-[#71717B] readable:text-[#A1A1AA]">{current.basis}</p>
        </RecordPanel>
      ) : null}
      <RecordPanel title={`Every calibration on file · ${data.total.toLocaleString("en-US")}`} icon="document">
        <div aria-busy={busy} className={cn(busy && "opacity-60")}>
          <RecordRows
            items={data.items}
            getKey={(line) => line.id}
            render={(line) => <CalibrationRow line={line} />}
          />
          <RecordPager page={page} total={data.total} onPage={(next) => setUrl({ calibrationPage: String(next) })} />
        </div>
      </RecordPanel>
    </>
  );
}

export function RepairsTab({ asset, version }: TabProps) {
  const { data, error, reload } = useRecordData(`${asset.code}|${version}`, () => fleetApi.getAssetRepairs(asset.code));
  if (!data) {
    return (
      <RecordPanel title="Repairs" icon="sync">
        <RecordLoad what="repairs" error={error} onRetry={reload} />
      </RecordPanel>
    );
  }
  return (
    <>
      <RelatedList
        title="Repair requests"
        icon="sync"
        first={25}
        items={data.repairs}
        getKey={(repair) => repair.id}
        render={(repair) => (
          <RelatedRow
            title={
              <span className="flex flex-wrap items-center gap-2">
                <RecordLink href={`/fleet/repair-requests/${repair.id}`}>{sentenceCase(repair.issue)}</RecordLink>
                <DashboardBadge variant={["CLOSED", "CANCELLED"].includes(repair.status) ? "neutral" : "warning"}>{words(repair.status)}</DashboardBadge>
              </span>
            }
            meta={[`Reported ${dated(repair.date)}`, repair.vendor ? nameCase(repair.vendor) : null, repair.done ? `Done: ${sentenceCase(repair.done)}` : null, repair.code]}
            trailing={repair.cost ? money(repair.cost) : null}
          />
        )}
      />
      <RelatedList
        title="Vehicle maintenance reports"
        icon="document"
        first={25}
        items={data.maintenance}
        getKey={(line, index) => `${line.number}-${index}`}
        render={(line) => (
          <RelatedRow
            title={sentenceCase(line.description) || "Vehicle maintenance"}
            meta={[
              dated(line.date),
              line.mileage ? `${line.mileage.toLocaleString("en-US")} mi` : null,
              line.person ? <PersonLink person={line.person} /> : null,
              line.number ? `Form ${line.number}` : null,
            ]}
            trailing={line.cost ? money(line.cost) : null}
          />
        )}
      />
      <RelatedList
        title="Bought for it"
        icon="document"
        first={25}
        items={data.purchases}
        getKey={(line) => line.id}
        render={(line) => (
          <RelatedRow
            title={line.item ? sentenceCase(line.item) : "Purchase"}
            meta={[
              dated(line.date),
              line.vendor ? nameCase(line.vendor) : null,
              line.number ? <>Purchase order <RecordLink href={`/operations/purchase-orders?q=${encodeURIComponent(line.number)}`}>{line.number}</RecordLink></> : null,
            ]}
            trailing={line.total ? money(line.total) : null}
          />
        )}
      />
    </>
  );
}

const MOVE_URL = { movePage: "1", rentalPage: "1" };

export function MovementTab({ asset, version }: TabProps) {
  const [url, setUrl] = useUrlParams(MOVE_URL);
  return (
    <>
      {asset.counts.moves ? (
        <RecordList
          title="Moves between trucks"
          icon="sync"
          what="moves"
          listKey={`${asset.code}|${version}`}
          load={(paging) => fleetApi.listAssetMoves(asset.code, paging)}
          page={pageOf(url.movePage)}
          onPage={(page) => setUrl({ movePage: String(page) })}
          getKey={(move) => move.id}
          render={(move) => (
            <RelatedRow
              title={
                <>
                  {move.from ? <RecordLink href={move.from.href}>{move.from.name}</RecordLink> : "No truck"}
                  {" to "}
                  {move.to ? <RecordLink href={move.to.href}>{move.to.name}</RecordLink> : "no truck"}
                </>
              }
              meta={[
                move.source === "app" ? formatYardDateTime(move.date) : dated(move.date),
                move.person ? <PersonLink person={move.person} /> : null,
                move.why ? sentenceCase(move.why) : null,
                move.source === "app" ? "Moved in the app" : `First inspected on the new truck${move.number ? `, form ${move.number}` : ""}`,
              ]}
              trailing={<OpenLink href={move.href} what="the inspection that saw it there" />}
            />
          )}
          empty="No moves"
        />
      ) : null}
      {asset.counts.rentals ? (
        <RecordList
          title="Rental check-outs and returns"
          icon="cycle"
          what="rental reports"
          listKey={`${asset.code}|${version}`}
          load={(paging) => fleetApi.listAssetRentals(asset.code, paging)}
          page={pageOf(url.rentalPage)}
          onPage={(page) => setUrl({ rentalPage: String(page) })}
          getKey={(line) => line.id}
          render={(line) => (
            <RelatedRow
              title={line.title}
              meta={[
                dated(line.date),
                line.customer ? <CustomerLink customer={line.customer} /> : null,
                line.job ? <>Job <RecordLink href={line.job.href}>{line.job.code}</RecordLink></> : null,
                line.condition ? sentenceCase(line.condition) : null,
                line.number ? `Form ${line.number}` : null,
              ]}
            />
          )}
          empty="No rental reports"
        />
      ) : null}
    </>
  );
}

const JOB_URL = { jobSearch: "", jobPage: "1" };

/** `title` where another list of jobs stands next to it. */
export function JobsTab({ asset, version, title = "Jobs" }: { asset: Pick<FleetAssetOverview, "code">; version: number; title?: string }) {
  const [url, setUrl] = useUrlParams(JOB_URL);
  return (
    <RecordList
      title={title}
      icon="lightning"
      what="jobs"
      listKey={`${asset.code}|${version}|${url.jobSearch}`}
      load={(paging) => fleetApi.listAssetJobs(asset.code, { q: url.jobSearch || undefined, ...paging })}
      page={pageOf(url.jobPage)}
      onPage={(page) => setUrl({ jobPage: String(page) })}
      getKey={(job) => job.id}
      render={(job) => (
        <RelatedRow
          title={
            <span className="flex flex-wrap items-center gap-2">
              <RecordLink href={`/operations/work-orders/${job.id}`}>{job.code}</RecordLink>
              {!job.jobLabel && (job.shownStatus ?? job.status) === "COMPLETE" ? null : <DashboardBadge variant={jobStatusBadge(job).variant}>{jobStatusBadge(job).label}</DashboardBadge>}
            </span>
          }
          meta={[
            dated(job.date),
            job.customer ? <CustomerLink customer={job.customer} /> : null,
            job.location ? <RecordLink href={`/crm/locations/${job.location.id}`}>{nameCase(job.location.name)}</RecordLink> : null,
          ]}
        />
      )}
      empty="No jobs"
      filtered={Boolean(url.jobSearch)}
      onClear={() => setUrl(JOB_URL)}
    >
      <RecordSearch label="Search job, customer or site" value={url.jobSearch} onSearch={(jobSearch) => setUrl({ jobSearch, jobPage: "1" })} />
    </RecordList>
  );
}

/** No page: the other pictures are still closed. */
const PHOTO_URL = { photoPage: "" };
const PHOTOS_SHOWN = 24;

/** "Truck inventory, Aug 3, 2026": the form a picture was taken on. */
export const pictureCaption = (picture: { form: string; date: string }) => [sentenceCase(picture.form), picture.date ? formatYardDate(picture.date) : null].filter(Boolean).join(", ");

/** `none`: what to say when no picture is of this asset. */
export function PhotosTab({ asset, version, none }: TabProps & { none: RecordEmptyProps }) {
  const [url, setUrl] = useUrlParams(PHOTO_URL);
  const others = asset.counts.otherPhotos;
  const own = [...(asset.photoUrl ? [{ url: asset.photoUrl, caption: "Added in the app" }] : []), ...asset.pictures.map((picture) => ({ url: picture.url, caption: pictureCaption(picture) }))];
  return (
    <>
    {own.length ? (
      <RecordPanel title="Pictures of this asset" icon="document">
        {asset.pictures.length && !asset.truckPage ? <p className="mb-3 font-sans text-[13px] leading-5 text-[#A1A1AA]">The form pictures come from the line with this asset&apos;s number on it.</p> : null}
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {own.map((picture) => (
            <li key={picture.url} className="min-w-0">
              <a href={picture.url} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-lg border-[0.5px] border-[#27272A] bg-[#141414]">
                {/* eslint-disable-next-line @next/next/no-img-element -- R2 photos, not optimised by next/image */}
                <img src={picture.url} alt={`${asset.code}, ${picture.caption}`} loading="lazy" className="h-40 w-full object-cover" />
                <span aria-hidden className="block px-2 py-1.5 font-sans text-[13px] leading-5 text-[#A1A1AA]">
                  {picture.caption}
                </span>
              </a>
            </li>
          ))}
        </ul>
      </RecordPanel>
    ) : (
      <RecordEmpty {...none} />
    )}
    {!others ? null : url.photoPage ? (
      <OtherPhotos asset={asset} version={version} page={pageOf(url.photoPage)} onPage={(page) => setUrl({ photoPage: String(page) })} />
    ) : (
      <TextButton onClick={() => setUrl({ photoPage: "1" })}>
        {`${others.toLocaleString("en-US")} ${own.length ? "more " : ""}${others === 1 ? "picture" : "pictures"} from forms that list this asset`}
      </TextButton>
    )}
    </>
  );
}

/** Pictures on the asset's forms that are not marked with its number, loaded when somebody asks for them. */
function OtherPhotos({ asset, version, page, onPage }: TabProps & { page: number; onPage: (page: number) => void }) {
  const { data, error, busy, reload } = useRecordData(`${asset.code}|${version}|${page}`, () => fleetApi.listAssetPhotos(asset.code, { page, pageSize: PHOTOS_SHOWN }));
  return (
    <RecordPanel title={`Other pictures on its forms · ${asset.counts.otherPhotos.toLocaleString("en-US")}`} icon="document">
      {!data ? (
        <RecordLoad what="photos" error={error} onRetry={reload} />
      ) : (
        <div aria-busy={busy} className={cn(busy && "opacity-60")}>
          <p className="mb-3 font-sans text-[12px] uppercase readable:normal-case leading-5 text-[#71717B] readable:text-[#A1A1AA]">
            From the forms that list this asset, newest first. Most show the other assets on the same form.
          </p>
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
            {data.items.map((photo) => (
              <li key={photo.url} className="min-w-0">
                <a href={photo.url} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-lg border-[0.5px] border-[#27272A] bg-[#141414]">
                  {/* eslint-disable-next-line @next/next/no-img-element -- R2 photos, not optimised by next/image */}
                  <img src={photo.url} alt={[photo.formName, photo.columnName].filter(Boolean).join(", ") || "Form photo"} loading="lazy" className="h-24 w-full object-cover" />
                  <span aria-hidden className="block truncate px-2 py-1 font-sans text-[11px] uppercase readable:normal-case text-[#71717B] readable:text-[#A1A1AA]">
                    {sentenceCase(photo.columnName ?? photo.formName ?? "Photo")}
                  </span>
                </a>
              </li>
            ))}
          </ul>
          {data.items.length ? null : <EmptyLine>Nothing on this page</EmptyLine>}
          <RecordPager page={page} total={data.total} pageSize={PHOTOS_SHOWN} onPage={onPage} />
        </div>
      )}
    </RecordPanel>
  );
}

/** What people wrote or attached in the app. */
export function NotesTab({ asset }: { asset: FleetAssetOverview }) {
  return (
    <>
      <RelatedList
        title="Notes"
        icon="activity"
        first={25}
        items={asset.notes}
        getKey={(note) => note.id}
        render={(note) => <RelatedRow title={withDates(sentenceCase(note.text))} meta={[note.at ? formatYardDateTime(note.at) : "No date"]} />}
      />
      <RelatedList
        title="Documents"
        icon="document"
        first={25}
        items={asset.documents}
        getKey={(doc) => doc.id}
        render={(doc) => (
          <RelatedRow
            title={
              doc.url ? (
                <a href={doc.url} target="_blank" rel="noreferrer" className="break-all underline decoration-[#52525B] underline-offset-2 hover:decoration-current">
                  {doc.name}
                </a>
              ) : (
                doc.name
              )
            }
            meta={[doc.type, doc.expiry ? `Expires ${withDates(doc.expiry)}` : null, doc.status]}
          />
        )}
      />
    </>
  );
}
