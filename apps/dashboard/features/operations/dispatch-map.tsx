"use client";

import * as React from "react";
import { cn, nameCase, personCase } from "@dark-horse-safety/ui";
import { PinsMap, type MapPinSpec } from "@/features/maps/site-maps";
import { FilterChip, RecordLoad, useRecordData } from "@/features/records/record-list";
import { RecordEmpty, RecordLink, RecordPanel, RecordRows } from "@/features/records/record-parts";
import { agoWords, awayWords, clockText, sentWords, type LastPositions } from "@/lib/last-positions";
import { operationsApi, type DispatchFilters } from "@/lib/operations-api";
import { DISPATCH_REFRESH_MS, useAutoRefresh } from "@/lib/use-auto-refresh";
import { addDaysYmd, formatYardDate, yardTodayYmd } from "@/lib/yard-time";
import { MapBones, Skeleton } from "@/features/loading/skeletons";

const PERSON = "#ACEBCE";
const SITE = "#6EA8FE";
const MUTED = "text-[13px] leading-5 text-[#A1A1AA]";

const jobHref = (id: string) => `/operations/work-orders/${id}`;
const personPin = (id: string) => `person:${id}`;
const sitePin = (id: string) => `site:${id}`;
const initials = (name: string) => {
  const words = name.split(/\s+/).filter(Boolean);
  return [words[0], words.length > 1 ? words.at(-1) : ""].map((word) => word?.[0] ?? "").join("").toUpperCase();
};
const siteText = (job: { customerName: string; siteName: string | null }) => [job.siteName, job.customerName].flatMap((text) => (text ? [nameCase(text)] : [])).join(", ");

function pinsOf(data: LastPositions): MapPinSpec[] {
  return [
    ...data.jobs.flatMap((job): MapPinSpec[] => (job.place ? [{ id: sitePin(job.id), ...job.place, label: `Job ${job.code}: ${siteText(job)}`, color: SITE, shape: "site" }] : [])),
    ...data.technicians.map((person): MapPinSpec => ({
      id: personPin(person.id),
      ...person.place,
      label: `${personCase(person.name)}. ${sentWords(person)}`,
      color: PERSON,
      shape: "person",
      text: initials(person.name),
    })),
  ];
}

/** A row that centres the map: the button holds the name and what is known, the links stay outside it. */
function PlaceRow({ on, onPick, title, about, children }: { on: boolean; onPick?: () => void; title: string; about?: React.ReactNode; children?: React.ReactNode }) {
  const text = (
    <>
      <span className="block break-words">{title}</span>
      {about ? <span className={cn("block", MUTED)}>{about}</span> : null}
    </>
  );
  return (
    <div className={cn("-mx-2 rounded-md px-2 py-1", on && "bg-white/[0.06]")}>
      {onPick ? (
        <button type="button" aria-pressed={on} title="Show on the map" onClick={onPick} className="block w-full rounded-sm text-left hover:text-white">
          {text}
        </button>
      ) : (
        text
      )}
      {children ? <p className={cn("break-words", MUTED)}>{children}</p> : null}
    </div>
  );
}

/** The places phones sent on one day, on a map and as a list. Only what was sent: nothing here follows anybody. */
export function DispatchMap({ day, week, onDay, filters, version, onClearFilters }: {
  day: string;
  /** The Monday of the week shown. */
  week: string;
  onDay: (day: string) => void;
  filters: DispatchFilters;
  /** Goes up when something was changed on the page. */
  version: number;
  /** Null when nothing is filtered. */
  onClearFilters: (() => void) | null;
}) {
  const { data, error, busy, reload, refresh } = useRecordData(JSON.stringify([day, filters, version]), async () => {
    const answer = await operationsApi.dispatchPositions({ day, ...filters });
    return { ...answer, data: { ...answer.data, readAt: new Date() } };
  });
  useAutoRefresh(refresh, DISPATCH_REFRESH_MS);
  const [picked, setPicked] = React.useState<string | null>(null);
  const [now, setNow] = React.useState(() => new Date());
  const mapBox = React.useRef<HTMLDivElement>(null);
  // How old the places are stays right, also when reading them again fails.
  React.useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const shown = data?.day === day ? data : null;
  const pins = React.useMemo(() => (shown ? pinsOf(shown) : []), [shown]);

  const pick = (id: string) => {
    setPicked((before) => (before === id ? null : id));
    mapBox.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  };
  const today = yardTodayYmd(now);
  const dayName = formatYardDate(day, { weekday: "long", month: "long", day: "numeric" });
  // A place can be newer than the last tick.
  const clock = shown && shown.readAt > now ? shown.readAt : now;

  return (
    <div data-readable className="space-y-4 font-sans normal-case">
      <div>
        <h2 className="text-[16px] font-[510] leading-6 text-[#E4E4E7]">Last known positions</h2>
        <p className="mt-1 max-w-[75ch] text-[14px] leading-5 text-[#A1A1AA]">
          The phone sends a position when somebody clocks in or out, sends a form or photo, or checks in. This is not live tracking.
          {shown ? ` Read at ${clockText(shown.readAt)}, and again every minute.` : null}
        </p>
      </div>
      <div role="group" aria-label="Day" className="flex flex-wrap gap-2">
        {Array.from({ length: 7 }, (_, index) => addDaysYmd(week, index)).map((ymd) => (
          <FilterChip key={ymd} on={ymd === day} onClick={() => onDay(ymd)}>
            {ymd === today ? "Today, " : ""}
            {formatYardDate(ymd, { weekday: "short", month: "short", day: "numeric" })}
          </FilterChip>
        ))}
      </div>

      {!shown ? (
        <RecordLoad what="the last known positions" error={error} onRetry={reload} skeleton={<Skeleton what="the last known positions"><MapBones /></Skeleton>} />
      ) : !shown.jobs.length && !shown.technicians.length ? (
        onClearFilters ? (
          <RecordEmpty bare icon="document" title={`No job on ${dayName} matches`} why="The search and filters above leave no job on this day." action={{ label: "Clear search and filters", onClick: onClearFilters }} />
        ) : (
          <RecordEmpty bare icon="document" title={`No jobs on ${dayName}`} why="No job is on the schedule for this day, and no phone sent a position." />
        )
      ) : (
        <div aria-busy={busy} className={cn("grid grid-cols-1 gap-4", pins.length > 0 && "lg:grid-cols-2")}>
          {pins.length ? (
            <div ref={mapBox} className="min-w-0 scroll-mt-4">
              <PinsMap pins={pins} cluster selectedId={picked} onSelect={setPicked} label="Map of last known positions and job sites. The lists hold the same." className="h-[320px] w-full rounded-xl border-[0.5px] border-[#27272A] sm:h-[440px]" />
              <p className={cn("mt-2 flex flex-wrap items-center gap-x-5 gap-y-1", MUTED)}>
                <span className="inline-flex items-center gap-2">
                  <span aria-hidden className="h-3 w-3 rounded-full" style={{ background: PERSON }} />
                  Round, with initials: technician
                </span>
                <span className="inline-flex items-center gap-2">
                  <span aria-hidden className="h-2.5 w-2.5 rotate-45" style={{ background: SITE }} />
                  Diamond: job site
                </span>
              </p>
            </div>
          ) : null}

          <div className="min-w-0 space-y-4">
            {shown.technicians.length ? (
              <RecordPanel title={`Technicians with a position · ${shown.technicians.length}`} icon="document">
                <RecordRows
                  items={shown.technicians}
                  getKey={(person) => person.id}
                  render={(person) => {
                    const id = personPin(person.id);
                    return (
                      <PlaceRow on={picked === id} onPick={() => pick(id)} title={personCase(person.name)} about={[sentWords(person), agoWords(person.at, clock)].filter(Boolean).join(", ")}>
                        {person.job ? (
                          <>
                            <RecordLink href={jobHref(person.job.id)}>Job {person.job.code}</RecordLink>, {siteText(person.job)}. {capital(awayWords(person.milesToSite) ?? "the site has no coordinates, so the distance is not known")}.
                          </>
                        ) : (
                          "Not sent for a job."
                        )}
                      </PlaceRow>
                    );
                  }}
                />
              </RecordPanel>
            ) : (
              <RecordPanel title={day < today ? "No positions on this day" : "No positions yet"} icon="document">
                <p className="text-[14px] leading-5 text-[#A1A1AA]">
                  {day < today
                    ? "No phone sent a position on this day."
                    : "A technician shows here after clocking in or out, sending a form or photo, or checking in with the phone app, when the phone is allowed to give its location."}
                  {pins.length ? " The map shows the job sites." : ""}
                </p>
              </RecordPanel>
            )}

            {shown.withoutPosition.length ? (
              <RecordPanel title={`On a job, ${day < today ? "no position" : "no position yet"} · ${shown.withoutPosition.length}`} icon="document">
                <RecordRows
                  items={shown.withoutPosition}
                  getKey={(person) => person.id}
                  render={(person) => (
                    <PlaceRow on={false} title={personCase(person.name)} about={person.nearHome ? "Sent a position from near home, so it is not shown" : null}>
                      {person.jobs.map((job, index) => (
                        <React.Fragment key={job.id}>
                          {index ? ", " : null}
                          <RecordLink href={jobHref(job.id)}>Job {job.code}</RecordLink>
                        </React.Fragment>
                      ))}
                    </PlaceRow>
                  )}
                />
              </RecordPanel>
            ) : null}

            {shown.jobs.length ? (
              <RecordPanel title={`Job sites · ${shown.jobs.length}`} icon="document">
                <RecordRows
                  items={shown.jobs}
                  getKey={(job) => job.id}
                  render={(job) => {
                    const id = sitePin(job.id);
                    return (
                      <PlaceRow on={picked === id} onPick={job.place ? () => pick(id) : undefined} title={siteText(job)} about={job.place ? null : "Not on the map: the site has no coordinates"}>
                        <RecordLink href={jobHref(job.id)}>Job {job.code}</RecordLink>
                        {job.technicians.length ? `, ${job.technicians.map(personCase).join(", ")}` : ", nobody assigned"}
                      </PlaceRow>
                    );
                  }}
                />
              </RecordPanel>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
