"use client";

import * as React from "react";
import { DashboardBadge, cn, type DashboardBadgeVariant } from "@dark-horse-safety/ui";
import {
  fleetApi,
  type FleetAssetCheck,
  type FleetAssetEvent,
  type FleetAssetOverview,
  type FleetCheckState,
  type FleetNamedLink,
} from "@/lib/fleet-api";
import { useUrlParams } from "@/lib/use-url-search";
import { formatYardDate, formatYardDateTime } from "@/lib/yard-time";
import { RecordList, RecordLoad, RecordPager, RecordSearch, RecordSelect, useRecordData } from "@/features/records/record-list";
import { EmptyLine, Facts, RecordLink, RecordPanel, RecordRows, RelatedList, RelatedRow, money } from "@/features/records/record-parts";

/** `version` goes up after a change made on the page, so an open tab loads again. */
type TabProps = { asset: FleetAssetOverview; version: number };

const words = (value: string) => value.replace(/_/g, " ").toLowerCase();
const pageOf = (value: string) => Math.max(1, Number(value) || 1);
const dated = (value: string | null) => (value ? formatYardDate(value) : "No date");
/** Days written inside a text ("due 2026-08-01") read like every other date on the page. */
const withDates = (value: string) => value.replace(/\b\d{4}-\d{2}-\d{2}\b/g, (day) => formatYardDate(day));

const STATE: Record<FleetCheckState, { label: string; variant: DashboardBadgeVariant }> = {
  pass: { label: "Pass", variant: "success" },
  warn: { label: "Warning", variant: "warning" },
  fail: { label: "Fail", variant: "error" },
  none: { label: "Not recorded", variant: "neutral" },
};

const TEXT_BUTTON = "font-sans text-[12px] uppercase text-[#A1A1AA] underline underline-offset-2 hover:text-[#E4E4E7]";

function TextButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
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
    <RecordLink href={href} className="font-sans text-[12px] uppercase text-[#A1A1AA]">
      Open<span className="sr-only"> {what}</span>
    </RecordLink>
  );
}

export function PersonLink({ person }: { person: FleetNamedLink | null }) {
  return person ? <RecordLink href={person.id ? `/hr/employees/${person.id}` : null}>{person.name}</RecordLink> : null;
}

const CustomerLink = ({ customer }: { customer: { id: string | null; name: string } | null }) =>
  customer ? <RecordLink href={customer.id ? `/crm/accounts/${customer.id}` : null}>{customer.name}</RecordLink> : null;

const REASONS_TITLE: Record<string, string> = {
  OUT_OF_SERVICE: "Why it's out of service",
  RETIRED: "Why it's out of service",
  NEEDS_REVIEW: "Why it needs review",
  MISSING: "Why it's marked missing",
};

/** One line per reason, each with the record that raised it. */
export function ReasonsPanel({ asset }: { asset: FleetAssetOverview }) {
  if (!asset.reasons.length) return null;
  return (
    <RecordPanel title={REASONS_TITLE[asset.status.key] ?? "Needs attention"} icon="lightning">
      <RecordRows
        items={asset.reasons}
        getKey={(reason) => reason.key}
        render={(reason) => (
          <RelatedRow
            title={
              <span className="flex flex-wrap items-center gap-2">
                {reason.title}
                <DashboardBadge variant={reason.effect === "block" ? "error" : "warning"}>{reason.effect === "block" ? "Stops use" : "Warning"}</DashboardBadge>
              </span>
            }
            meta={[
              reason.found ? <span className="text-[#C8C8C8]">{reason.found}</span> : null,
              reason.date ? `${reason.key === "CALIBRATION_OVERDUE" ? "Was due " : ""}${formatYardDate(reason.date)}` : "Date not recorded",
              reason.person ? <PersonLink person={reason.person} /> : null,
              `Source: ${reason.source}`,
            ]}
            trailing={<OpenLink href={reason.href} what={reason.title} />}
          />
        )}
      />
    </RecordPanel>
  );
}

function CheckRow({ check, openTab }: { check: FleetAssetCheck; openTab: (id: string) => void }) {
  const state = STATE[check.state];
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0 break-words">
        <div>{check.label}</div>
        {check.answer === state.label ? null : <div className="text-[#C8C8C8]">{check.answer}</div>}
        {check.detail ? <div className="text-[12px] text-[#A1A1AA]">{check.detail}</div> : null}
        {check.date || check.person ? (
          <div className="text-[12px] text-[#A1A1AA]">
            {check.date ? formatYardDate(check.date) : null}
            {check.date && check.person ? " · " : null}
            <PersonLink person={check.person} />
          </div>
        ) : null}
        <div className="text-[12px] text-[#71717B]">Source: {check.source}</div>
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
          {event.title}
          {event.result ? <DashboardBadge variant={STATE[event.result.state].variant}>{event.result.label}</DashboardBadge> : null}
        </span>
      }
      meta={[dated(event.date), event.person ? <PersonLink person={event.person} /> : null, event.detail]}
      trailing={<OpenLink href={event.href} what={`${event.title}, ${dated(event.date)}`} />}
    />
  );
}

export function OverviewTab({ asset, openTab }: { asset: FleetAssetOverview; openTab: (id: string) => void }) {
  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(300px,380px)]">
      <div className="min-w-0 space-y-4">
        <RecordPanel title={asset.events.length === 5 ? "Last 5 events" : "Events"} icon="activity">
          {asset.events.length ? (
            <RecordRows items={asset.events} getKey={(event) => `${event.kind}-${event.id}`} render={(event) => <EventRow event={event} />} />
          ) : (
            <EmptyLine>No event on file</EmptyLine>
          )}
        </RecordPanel>
        {asset.details.length ? (
          <RecordPanel title="Key facts" icon="document">
            <Facts items={asset.details.map(({ label, value, href }) => ({ label, value: <RecordLink href={href}>{withDates(value)}</RecordLink> }))} />
          </RecordPanel>
        ) : null}
        {asset.notRecorded.length ? <EmptyLine>Not recorded: {asset.notRecorded.join(", ")}</EmptyLine> : null}
      </div>
      <RecordPanel title="Readiness checklist" icon="clipboard">
        <RecordRows items={asset.checks} getKey={(check) => check.key} render={(check) => <CheckRow check={check} openTab={openTab} />} />
      </RecordPanel>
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
              <RecordLink href={`/fleet/inspections/${line.id}`}>{line.form}</RecordLink>
              <DashboardBadge variant={STATE[line.state].variant}>{line.answer}</DashboardBadge>
            </span>
          }
          meta={[
            dated(line.date),
            line.person ? <PersonLink person={line.person} /> : null,
            line.marked ? `Marked "${words(line.marked)}"` : null,
            line.finding,
            line.truck ? <>On <RecordLink href={line.truck.href}>{line.truck.name}</RecordLink></> : null,
            line.job ? <>Job <RecordLink href={line.job.href}>{line.job.code}</RecordLink></> : null,
            line.job?.customer ? <RecordLink href={line.job.customerHref}>{line.job.customer}</RecordLink> : null,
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
const calibrationResult = (result: string) => CALIBRATION_RESULT[result] ?? { label: "No result recorded", state: "none" as const };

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
              { label: "Status", value: current.overdue ? <DashboardBadge variant="warning">Overdue: a warning</DashboardBadge> : words(current.status) },
              { label: "Last calibrated", value: current.last ? formatYardDate(current.last) : null },
              { label: "Due", value: current.due ? formatYardDate(current.due) : "No recorded due date" },
              { label: "Result", value: calibrationResult(current.result).label },
            ]}
          />
          <p className="mt-3 font-sans text-[12px] uppercase leading-5 text-[#71717B]">{current.basis}</p>
        </RecordPanel>
      ) : null}
      <RecordPanel title={`Every calibration on file · ${data.total.toLocaleString("en-US")}`} icon="document">
        <div aria-busy={busy} className={cn(busy && "opacity-60")}>
          <RecordRows
            items={data.items}
            getKey={(line) => line.id}
            render={(line) => {
              const result = calibrationResult(line.result);
              return (
                <RelatedRow
                  title={
                    <span className="flex flex-wrap items-center gap-2">
                      <RecordLink href={line.code ? `/fleet/calibration/${encodeURIComponent(line.code)}` : null}>{dated(line.date)}</RecordLink>
                      <DashboardBadge variant={STATE[result.state].variant}>{result.label}</DashboardBadge>
                    </span>
                  }
                  meta={[
                    line.person ? <PersonLink person={line.person} /> : null,
                    line.customer ? <CustomerLink customer={line.customer} /> : null,
                    line.job ? <>Job <RecordLink href={line.job.href}>{line.job.code}</RecordLink></> : null,
                    line.form ? [line.form, line.number].filter(Boolean).join(" ") : null,
                  ]}
                />
              );
            }}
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
                <RecordLink href={`/fleet/repair-requests/${repair.id}`}>{repair.issue}</RecordLink>
                <DashboardBadge variant={["CLOSED", "CANCELLED"].includes(repair.status) ? "neutral" : "warning"}>{words(repair.status)}</DashboardBadge>
              </span>
            }
            meta={[`Reported ${dated(repair.date)}`, repair.vendor, repair.done ? `Done: ${repair.done}` : null, repair.code]}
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
            title={line.description || "Vehicle maintenance"}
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
                move.why,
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
                line.condition,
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

export function JobsTab({ asset, version }: TabProps) {
  const [url, setUrl] = useUrlParams(JOB_URL);
  return (
    <RecordList
      title="Jobs"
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
              {job.status === "COMPLETE" ? null : <DashboardBadge variant="neutral">{words(job.status)}</DashboardBadge>}
            </span>
          }
          meta={[
            dated(job.date),
            job.customer ? <CustomerLink customer={job.customer} /> : null,
            job.location ? <RecordLink href={`/crm/locations/${job.location.id}`}>{job.location.name}</RecordLink> : null,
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

const PHOTO_URL = { photoPage: "1" };
const PHOTOS_SHOWN = 48;

export function PhotosTab({ asset, version }: TabProps) {
  const [url, setUrl] = useUrlParams(PHOTO_URL);
  const page = pageOf(url.photoPage);
  const { data, error, busy, reload } = useRecordData(`${asset.code}|${version}|${page}`, () => fleetApi.listAssetPhotos(asset.code, { page, pageSize: PHOTOS_SHOWN }));
  return (
    <RecordPanel title={data ? `Form photos · ${data.total.toLocaleString("en-US")}` : "Form photos"} icon="document">
      {!data ? (
        <RecordLoad what="photos" error={error} onRetry={reload} />
      ) : (
        <div aria-busy={busy} className={cn(busy && "opacity-60")}>
          <p className="mb-3 font-sans text-[12px] uppercase leading-5 text-[#71717B]">
            From the forms this asset is on, newest first. A form covers several assets, so a picture can show another one.
          </p>
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
            {data.items.map((photo) => (
              <li key={photo.url} className="min-w-0">
                <a href={photo.url} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-lg border-[0.5px] border-[#27272A] bg-[#141414]">
                  {/* eslint-disable-next-line @next/next/no-img-element -- R2 photos, not optimised by next/image */}
                  <img src={photo.url} alt={[photo.formName, photo.columnName].filter(Boolean).join(", ") || "Form photo"} loading="lazy" className="h-24 w-full object-cover" />
                  <span aria-hidden className="block truncate px-2 py-1 font-sans text-[11px] uppercase text-[#71717B]">
                    {photo.columnName ?? photo.formName ?? "Photo"}
                  </span>
                </a>
              </li>
            ))}
          </ul>
          {data.items.length ? null : <EmptyLine>Nothing on this page</EmptyLine>}
          <RecordPager page={page} total={data.total} pageSize={PHOTOS_SHOWN} onPage={(next) => setUrl({ photoPage: String(next) })} />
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
        render={(note) => <RelatedRow title={note.text} meta={[note.at ? formatYardDateTime(note.at) : "No date"]} />}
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
