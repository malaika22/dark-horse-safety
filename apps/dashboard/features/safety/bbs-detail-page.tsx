"use client";

import * as React from "react";
import { useParams } from "next/navigation";
import { ApiError } from "@dark-horse-safety/api-client";
import { DashboardBadge, DashboardDateInput, DashboardSelectField, DashboardToolbarButton, nameCase, personCase, plainText, sentenceCase } from "@dark-horse-safety/ui";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { useCanManage } from "@/features/app-shell/managers-only";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { FilterChip } from "@/features/records/record-list";
import { EmptyLine, Facts, RecordHeader, RecordLink, RecordMissing, RecordPanel, RecordRows, RelatedList, RelatedRow } from "@/features/records/record-parts";
import { safetyRecordsApi, type BbsCardLine, type BbsJob, type BbsLinks, type BbsRecord, type FormSent } from "@/lib/safety-records-api";
import { toastApiError } from "@/lib/toast";
import { listBackHref } from "@/lib/use-url-search";
import { useStaffNames } from "@/lib/use-staff-names";
import { addDaysYmd, formatYardDate, yardTodayYmd } from "@/lib/yard-time";
import { RecordSkeleton } from "@/features/loading/skeletons";

type Card = BbsRecord & { links: BbsLinks; sent?: FormSent | null };
type FollowType = BbsRecord["follow"]["type"];

const TEXT = "whitespace-pre-wrap break-words font-sans text-[15px] leading-6 text-[#E4E4E7]";
const FOLLOW_WORDS: Record<FollowType, string> = { COACHING: "Coaching", RETRAIN: "Retraining", "WORK ORDER": "Work order", NONE: "No follow-up needed" };
const isDay = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);
const cardHref = (id: string) => `/safety/bbs/${encodeURIComponent(id)}`;
const customerHref = (id: string) => `/crm/accounts/${id}`;
const siteHref = (id: string) => `/crm/locations/${id}`;

/** Where the card says it was filled in: a card made in the app has its site in `well`. */
export const bbsSite = (row: BbsRecord) => row.site ?? (row.readOnlyReason || row.well === "—" ? null : row.well);

export function ResultBadge({ atRisk }: { atRisk: boolean }) {
  return <DashboardBadge variant={atRisk ? "warning" : "success"}>{atRisk ? "At risk" : "Safe"}</DashboardBadge>;
}

/** Another card opens clean. */
export function BbsDetailPage() {
  const { id } = useParams<{ id: string }>();
  return <CardPage key={id} id={decodeURIComponent(id)} />;
}

function CardPage({ id }: { id: string }) {
  const canManage = useCanManage();
  const [card, setCard] = React.useState<Card | null>(null);
  const [error, setError] = React.useState<{ message: string; missing: boolean } | null>(null);
  const [version, setVersion] = React.useState(0);
  useSetHeaderActions(null, [id]);

  React.useEffect(() => {
    let live = true;
    safetyRecordsApi
      .observation(id)
      .then((res) => live && setCard(res.data))
      .catch((err: unknown) => {
        if (!live) return;
        const missing = err instanceof ApiError && err.status === 404;
        setError({ message: missing ? `There is no BBS card ${id}.` : err instanceof Error ? err.message : "Couldn't load this card", missing });
      });
    return () => {
      live = false;
    };
  }, [id, version]);

  if (!card) {
    return (
      <OpsDetailStateGate
        loading={!error}
        skeleton={<RecordSkeleton what="the card" facts={7} left={[4, 3]} right={[4]} columns="lg:grid-cols-[minmax(0,1.6fr)_280px]" />}
        error={error?.message}
        errorTitle={error?.missing ? "Card not found" : undefined}
        backHref={error?.missing ? listBackHref("/safety/bbs") : undefined}
        onRetry={
          error?.missing
            ? undefined
            : () => {
                setError(null);
                setVersion((v) => v + 1);
              }
        }
      >
        {null}
      </OpsDetailStateGate>
    );
  }

  const { links } = card;
  // The client's own cards are history: the API refuses every change to them, so no action shows.
  const client = Boolean(card.readOnlyReason);
  const canChange = canManage && !client && !card.closed;
  const site = bbsSite(card);
  const observer = card.observerName ?? card.observer;

  // A change answers with the card alone; what it is matched to stays.
  const save = (request: Promise<{ data: BbsRecord }>) => request.then((res) => setCard((prev) => prev && { ...prev, ...res.data }), toastApiError);
  const follow = (body: { type: FollowType; assignedTo?: string; dueDate?: string }) => save(safetyRecordsApi.followUp(card.id, body));
  const assign = (type: FollowType) => {
    if (type === "NONE" && !window.confirm(`No follow-up needed? This closes ${card.id}, and a closed card takes no more follow-ups.`)) return;
    void follow({ type, dueDate: type === "NONE" ? undefined : card.follow.dueDate || addDaysYmd(yardTodayYmd(), 7) });
  };
  const close = () => {
    if (window.confirm(`Close ${card.id}? A closed card takes no more follow-ups.`)) void save(safetyRecordsApi.closeObservation(card.id));
  };

  return (
    <OpsDetailStateGate>
      <div data-readable className="space-y-4 bg-shell p-3 sm:p-5">
        <RecordHeader
          title={card.id}
          code={client ? `BBS card · ${sentenceCase(card.behavior)}` : "BBS card"}
          status={{ label: card.atRisk ? "At risk" : "Safe", variant: card.atRisk ? "warning" : "success" }}
          statusNote={client ? null : card.closed ? "Closed" : "Open"}
          clientRecord={client && "From the client's BBS records: read-only"}
          facts={[
            { label: "Observer", value: <RecordLink href={links.observerId && `/hr/employees/${links.observerId}`}>{personCase(observer)}</RecordLink> },
            { label: "Person observed", value: card.technician && personCase(card.technician) },
            { label: "Date", value: card.dateOn ? [formatYardDate(card.dateOn), card.sent?.time].filter(Boolean).join(", ") : personCase(card.date) },
            {
              label: "Customer",
              value: links.customer ? <RecordLink href={customerHref(links.customer.id)}>{nameCase(links.customer.name)}</RecordLink> : card.customer && nameCase(card.customer),
            },
            { label: "Site", value: site && <RecordLink href={links.site?.own ? siteHref(links.site.id) : null}>{nameCase(site)}</RecordLink> },
            { label: "Job type", value: card.jobType && sentenceCase(card.jobType) },
            { label: "Truck", value: card.truck && card.truck !== "—" && card.truck },
          ]}
          actions={
            canChange ? (
              <>
                <DashboardToolbarButton onClick={close}>Close observation</DashboardToolbarButton>
                <DashboardToolbarButton onClick={() => assign("RETRAIN")}>Create training assignment</DashboardToolbarButton>
                <DashboardToolbarButton variant="primary" onClick={() => assign("COACHING")}>
                  Assign coaching
                </DashboardToolbarButton>
              </>
            ) : client ? (
              <RecordLink href={`/forms/${encodeURIComponent(`bbs~${card.id}`)}`} className="font-sans text-[14px] text-[#D4D4D8]">
                Form as filed
              </RecordLink>
            ) : null
          }
        />

        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(280px,1fr)]">
          <div className="min-w-0 space-y-4">
            <SeenPanel card={card} client={client} />
            {card.comment.trim() ? (
              <RecordPanel title={client ? "What the observer wrote" : "Comment"} icon="document">
                <p className={TEXT}>{plainText(card.comment.trim(), [personCase(observer)])}</p>
              </RecordPanel>
            ) : null}
            {card.photos.length ? (
              <RecordPanel title={card.photos.length > 1 ? `Photos · ${card.photos.length}` : "Photo"} icon="document">
                <div className="space-y-3">
                  {card.photos.map((photo, index) => (
                    <Picture key={photo.url ?? index} url={photo.url} what="Photo" className="max-h-[460px] max-w-full rounded-md border-[0.5px] border-[#27272A] object-contain" />
                  ))}
                </div>
              </RecordPanel>
            ) : null}
            {card.signatures?.map((signature, index) => (
              <div key={signature.url ?? index} className="flex items-center gap-3 font-sans text-[13px] leading-5 text-[#A1A1AA]">
                <Picture url={signature.url} what="Signature" className="h-12 w-28 rounded-md bg-[#E4E4E7] object-contain p-1" />
                Signature on the card
              </div>
            ))}
            {client ? (
              <RecordMissing
                openTab={() => undefined}
                items={[
                  !card.technician && { text: "The card does not say who was observed" },
                  !card.comment.trim() && { text: "No comment written" },
                  !card.photos.length && { text: "No photo" },
                  !card.signatures?.length && { text: "No signature" },
                  !/\d/.test(card.gps) && { text: "No GPS position" },
                ]}
              />
            ) : null}
          </div>
          <div className="min-w-0 space-y-4">
            {client ? null : <FollowUpPanel card={card} canChange={canChange} onAssign={assign} onFollow={follow} />}
            <PlacePanel card={card} site={site} />
            <JobPanel job={links.job} />
            <RelatedList
              title={`Other cards by ${personCase(observer)}`}
              icon="clipboard"
              items={links.sameObserver}
              getKey={(line) => line.id}
              render={(line) => <CardLine line={line} detail={line.site || line.customer} />}
            />
            <RelatedList
              title="Same customer or site"
              icon="clipboard"
              items={links.samePlace}
              getKey={(line) => line.id}
              render={(line) => <CardLine line={line} detail={line.site || line.customer} by={line.observer} />}
            />
            {client ? null : <HistoryPanel card={card} />}
          </div>
        </div>
      </div>
    </OpsDetailStateGate>
  );
}

/** The items at risk by name; the safe ones are only a number on the client's card. */
function SeenPanel({ card, client }: { card: Card; client: boolean }) {
  const items = card.scorecard.flatMap((group) => group.rows).filter((item) => item.result === "AT-RISK");
  return (
    <RecordPanel title="What was seen" icon="activity">
      {client ? null : <p className={TEXT}>{plainText(card.behavior)}</p>}
      {items.length ? (
        <>
          <p className="font-sans text-[13px] leading-5 text-[#A1A1AA]">Marked at risk</p>
          <ul className="mt-1.5 space-y-1.5 font-sans text-[15px] leading-6 text-[#E4E4E7]">
            {items.map((item, index) => (
              <li key={index} className="flex items-start gap-2.5">
                <span aria-hidden className="mt-2 h-2 w-2 shrink-0 rounded-full bg-[#FFB900]" />
                <span className="min-w-0 break-words">{sentenceCase(item.label)}</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {card.items ? (
        <div className={items.length ? "mt-4" : undefined}>
          <p className="font-sans text-[14px] leading-5 text-[#E4E4E7]">{card.pass === card.items ? `All ${card.items} items safe` : `${card.pass} of ${card.items} items safe`}</p>
          <div aria-hidden className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#FFB900]">
            <div className="h-full bg-[#22C55E]" style={{ width: `${(card.pass / card.items) * 100}%` }} />
          </div>
          {client && card.pass ? <p className="mt-2 font-sans text-[13px] leading-5 text-[#A1A1AA]">The card counts the safe items but does not name them.</p> : null}
        </div>
      ) : null}
    </RecordPanel>
  );
}

/** A stored picture; click to open it in full. One that cannot be opened says so. */
function Picture({ url, what, className }: { url?: string; what: string; className: string }) {
  const [broken, setBroken] = React.useState(false);
  if (!url || broken) return <EmptyLine>{broken ? `${what} could not be opened` : `${what} not on file`}</EmptyLine>;
  return (
    <a href={url} target="_blank" rel="noreferrer" aria-label={`Open the ${what.toLowerCase()} in full`} className="block w-fit max-w-full">
      {/* eslint-disable-next-line @next/next/no-img-element -- stored pictures, not optimised by next/image */}
      <img src={url} alt={`${what} on the card`} onError={() => setBroken(true)} className={className} />
    </a>
  );
}

function PlacePanel({ card, site }: { card: Card; site: string | null }) {
  const { customer, customersWithName, site: known } = card.links;
  const gps = card.gps.match(/^(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)$/);
  if (!card.customer && !site && !gps) return null;
  return (
    <RecordPanel title="Customer and site" icon="lightning">
      <Facts
        className="min-[420px]:grid-cols-1"
        items={[
          {
            label: "Customer",
            value: card.customer && (
              <>
                <RecordLink href={customer && customerHref(customer.id)}>{nameCase(customer?.name ?? card.customer)}</RecordLink>
                {customer ? null : (
                  <span className="block text-[13px] text-[#A1A1AA]">{customersWithName ? `${customersWithName} customers have this name` : "Not in the customer list under this name"}</span>
                )}
              </>
            ),
          },
          {
            label: "Site",
            value: site && (
              <>
                <RecordLink href={known?.own ? siteHref(known.id) : null}>{nameCase(site)}</RecordLink>
                {known?.own ? null : known ? (
                  <span className="block text-[13px] text-[#A1A1AA]">
                    <RecordLink href={siteHref(known.id)}>A site with this name</RecordLink> is on file for {nameCase(known.customer.name)}
                  </span>
                ) : (
                  <span className="block text-[13px] text-[#A1A1AA]">Not in the site list under this name</span>
                )}
              </>
            ),
          },
          {
            label: "Card filled in at",
            value: gps && (
              <a href={`https://www.google.com/maps?q=${gps[1]},${gps[2]}`} target="_blank" rel="noreferrer" className="page-link">
                Open map
              </a>
            ),
          },
        ]}
      />
    </RecordPanel>
  );
}

const JobLink = ({ job }: { job: BbsJob }) => <RecordLink href={`/operations/work-orders/${job.id}`}>{job.code}</RecordLink>;

/** No card names its job: one exact match is shown as probable, several as possible, anything less in one sentence. */
function JobPanel({ job: { exact, near } }: { job: BbsLinks["job"] }) {
  const possible = exact.length ? exact : near;
  const [only] = possible;
  if (possible.length > 1) {
    return (
      <RecordPanel title={`Possible jobs · ${possible.length}`} icon="lightning">
        <p className="mb-3 font-sans text-[13px] leading-5 text-[#A1A1AA]">
          The card names no job. {exact.length ? "These were for the same customer, at the same site, that day." : "These share its day, and its customer or its site."}
        </p>
        <RecordRows items={possible} getKey={(job) => job.id} render={(job) => <RelatedRow title={<JobLink job={job} />} meta={jobDetails(job)} />} />
      </RecordPanel>
    );
  }
  return (
    <RecordPanel title="Job" icon="lightning">
      {exact.length ? (
        <div className="font-sans text-[14px] leading-5 text-[#E4E4E7]">
          <RelatedRow title={<>Probably <JobLink job={only} /></>} meta={[only.jobType && sentenceCase(only.jobType)]} />
          <p className="mt-2 text-[13px] text-[#A1A1AA]">The card names no job. This is the only one for this customer at this site that day.</p>
        </div>
      ) : (
        <p className="font-sans text-[13px] leading-5 text-[#A1A1AA]">
          {!only ? (
            "The card names no job, and no job that day has its customer or site."
          ) : near[0].same === "customer" ? (
            <>
              The card names no job. This customer had one that day, <JobLink job={only} />, {only.location ? `at ${nameCase(only.location.name)}` : "with no site on file"}.
            </>
          ) : (
            <>
              The card names no job. One that day was at a site of this name, <JobLink job={only} />, for {nameCase(only.customer.name)}.
            </>
          )}
        </p>
      )}
    </RecordPanel>
  );
}

const jobDetails = (job: BbsJob) => [job.jobType && sentenceCase(job.jobType), nameCase(job.customer.name), job.location && nameCase(job.location.name)];

function CardLine({ line, detail, by }: { line: BbsCardLine; detail: string; by?: string }) {
  return (
    <RelatedRow
      title={<RecordLink href={cardHref(line.id)}>{line.dateOn ? formatYardDate(line.dateOn) : line.id}</RecordLink>}
      meta={[detail && nameCase(detail), by && personCase(by)]}
      trailing={<ResultBadge atRisk={line.atRisk} />}
    />
  );
}

/** Only on cards made in the app. */
function FollowUpPanel({
  card,
  canChange,
  onAssign,
  onFollow,
}: {
  card: Card;
  canChange: boolean;
  onAssign: (type: FollowType) => void;
  onFollow: (body: { type: FollowType; assignedTo?: string; dueDate?: string }) => void;
}) {
  const staff = useStaffNames();
  const { type, assignedTo, dueDate, note } = card.follow;
  const set = type !== "NONE";
  return (
    <RecordPanel title="Follow-up" icon="clipboard">
      {canChange ? (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {(Object.keys(FOLLOW_WORDS) as FollowType[]).map((key) => (
              <FilterChip key={key} on={set && type === key} onClick={() => onAssign(key)}>
                {FOLLOW_WORDS[key]}
              </FilterChip>
            ))}
          </div>
          {set ? (
            <>
              <DashboardSelectField
                label="Assigned to"
                value={assignedTo}
                placeholder="Not assigned"
                onChange={(event) => onFollow({ type, assignedTo: event.target.value })}
                // The API keeps the name in capitals.
                options={[...(assignedTo ? [assignedTo] : []), ...staff.filter((name) => name.toUpperCase() !== assignedTo)].map((name) => ({ value: name, label: personCase(name) }))}
              />
              <label className="block font-sans text-[13px] text-[#A1A1AA]">
                Due date
                <DashboardDateInput
                  required
                  min={yardTodayYmd()}
                  value={isDay(dueDate) ? dueDate : ""}
                  onChange={(event) => event.target.value && onFollow({ type, dueDate: event.target.value })}
                  className="mt-1 block w-full rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 text-sm text-white"
                />
              </label>
            </>
          ) : (
            <EmptyLine>Nothing assigned yet</EmptyLine>
          )}
        </div>
      ) : set ? (
        <Facts
          items={[
            { label: "Follow-up", value: FOLLOW_WORDS[type] },
            { label: "Assigned to", value: assignedTo ? personCase(assignedTo) : "Nobody yet" },
            { label: "Due date", value: isDay(dueDate) && formatYardDate(dueDate) },
          ]}
        />
      ) : (
        <EmptyLine>{card.closed ? "Closed without a follow-up" : "Nothing assigned yet"}</EmptyLine>
      )}
      {set && note ? <p className="mt-3 font-sans text-[13px] leading-5 text-[#A1A1AA]">{plainText(note, [personCase(card.technician), "HR › Training"])}</p> : null}
    </RecordPanel>
  );
}

/** "FOLLOW-UP COACHING · ASSIGNED TO A. LEE · DUE 2026-01-31", as the API keeps it, in plain words. */
const historyWords = (text: string) =>
  text
    .split(" · ")
    .map((part) => {
      const [, name] = part.match(/^ASSIGNED TO (.+)$/) ?? [];
      const [, day] = part.match(/^DUE (\d{4}-\d{2}-\d{2})$/) ?? [];
      return name ? `assigned to ${personCase(name)}` : day ? `due ${formatYardDate(day)}` : sentenceCase(part);
    })
    .join(" · ");

function HistoryPanel({ card }: { card: Card }) {
  if (!card.history?.length) return null;
  return (
    <RecordPanel title="History" icon="cycle">
      <RecordRows
        items={card.history}
        getKey={(item, index) => `${item.meta}-${index}`}
        render={(item) => {
          const [who, ...when] = item.meta.split(" · ");
          return <RelatedRow title={historyWords(item.text)} meta={[personCase(who), plainText(when.join(" · "))]} />;
        }}
      />
    </RecordPanel>
  );
}
