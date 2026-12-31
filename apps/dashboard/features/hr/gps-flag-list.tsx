"use client";

import * as React from "react";
import { DashboardBadge, DashboardPanel, DashboardStatCell, DashboardStatGrid, DashboardStatRow, DashboardToolbarButton, cn, nameCase, personCase, plainText } from "@dark-horse-safety/ui";
import { hrApi, type HrGpsFlagDetail, type HrGpsFlagListItem, type HrGpsFlagsOverview } from "@/lib/hr-api";
import { assetUrl } from "@/lib/api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { useRememberListUrl, useUrlParams } from "@/lib/use-url-search";
import { formatYardDateTime } from "@/lib/yard-time";
import { useCrmDialogs } from "@/features/crm/use-crm-dialogs";
import { FilterChip, RecordLoad, useRecordData } from "@/features/records/record-list";
import { EmptyLine, Facts, RecordEmpty, RecordLink } from "@/features/records/record-parts";
import { ListAndPanelBones, Skeleton, TileBones, ToolbarBones } from "@/features/loading/skeletons";
import { RejectGpsFlagModal, RequestMoreInfoModal } from "./gps-flag-modals";

/** The open flag, kept in the address so links and refresh keep it. */
const URL_DEFAULTS = { id: "", view: "" };
const muted = "text-[13px] leading-5 text-[#A1A1AA]";

type Flag = HrGpsFlagListItem;
const noGps = (flag: Flag) => flag.type === "GPS_UNAVAILABLE";
const notAssigned = (flag: Flag) => flag.type === "NOT_ASSIGNED";
const eventWords = (flag: Flag) => (flag.at === "CLOCK_OUT" ? "clock-out" : "clock-in");
/** "No GPS at clock-in" */
const problemWords = (flag: Flag) => (notAssigned(flag) ? "Not assigned to the job" : noGps(flag) ? `No GPS at ${eventWords(flag)}` : flag.type === "OUTSIDE_GEOFENCE" ? `Outside the job site at ${eventWords(flag)}` : flag.typeLabel);
const DECISIONS: Record<string, string> = { MORE_INFO: "Waiting for the technician", ACCEPTED: "Accepted", REJECTED: "Rejected" };
const stateWords = (flag: Flag) => DECISIONS[flag.decision] ?? (flag.explained ? "Explained" : "No explanation yet");
const isOpen = (flag: Flag) => ["PENDING", "MORE_INFO"].includes(flag.decision);
const REJECTED_FOR: Record<string, string> = { INSUFFICIENT_EXPLANATION: "The explanation was not enough", POLICY_VIOLATION: "Against company policy", OTHER: "Another reason" };

/** The mobile app saves the uploaded photo's URL; older rows hold a plain label. */
const isPhotoUrl = (value?: string | null) => Boolean(value && /^(https?:\/\/|\/)/i.test(value));

/** Dark map: pin positions projected from live job/clock lat-lng. */
function FlagMap({ flag }: { flag: HrGpsFlagDetail }) {
  const event = flag.at === "CLOCK_OUT" ? "Clock-out" : "Clock-in";
  const jobLat = flag.map?.jobLat;
  const jobLng = flag.map?.jobLng;
  const clockLat = flag.map?.clockLat;
  const clockLng = flag.map?.clockLng;

  const hasJob = jobLat != null && jobLng != null;
  const hasClock = clockLat != null && clockLng != null && !noGps(flag);

  if (!hasJob && !hasClock) return <EmptyLine>No position on file for the job site or the {event.toLowerCase()}, so there is no map.</EmptyLine>;

  // Project lon/lat into % of map box (relative to the job site, else the clock-in, as center)
  function project(lat: number, lng: number): { left: number; top: number } {
    const baseLat = hasJob ? jobLat! : clockLat!;
    const baseLng = hasJob ? jobLng! : clockLng!;
    const dLat = (lat - baseLat) * 1200; // scale degrees → %
    const dLng = (lng - baseLng) * 900;
    const left = Math.min(88, Math.max(12, 28 + dLng));
    const top = Math.min(78, Math.max(18, 38 - dLat));
    return { left, top };
  }

  const jobPos = hasJob ? project(jobLat!, jobLng!) : null;
  const clockPos = hasClock ? project(clockLat!, clockLng!) : null;

  // Only pins with real coordinates are drawn; the trail needs both ends.
  const pathD = jobPos && clockPos
    ? `M${(jobPos.left / 100) * 400} ${(jobPos.top / 100) * 240} C${(jobPos.left / 100) * 400 + 40} ${(jobPos.top / 100) * 240 + 20}, ${(clockPos.left / 100) * 400 - 40} ${(clockPos.top / 100) * 240 - 10}, ${(clockPos.left / 100) * 400} ${(clockPos.top / 100) * 240}`
    : null;

  return (
    <div className="relative overflow-hidden rounded-lg border-[0.5px] border-[#27272A] bg-[#14181E]">
      <div
        className="absolute inset-0 opacity-35"
        style={{
          backgroundImage:
            "linear-gradient(#2A3038 1px, transparent 1px), linear-gradient(90deg, #2A3038 1px, transparent 1px)",
          backgroundSize: "28px 28px",
        }}
      />
      <div className="relative h-[240px]">
        {jobPos ? (
        <div
          className="absolute flex flex-col items-center"
          style={{ left: `${jobPos.left}%`, top: `${jobPos.top}%`, transform: "translate(-50%, -50%)" }}
        >
          <div className="relative flex h-[72px] w-[72px] items-center justify-center">
            <div className="absolute inset-0 rounded-full border-2 border-dashed border-[#3B82F6]/85 bg-[#1A2744]/35" />
            <div className="relative h-2.5 w-2.5 rounded-full bg-[#3B82F6] shadow-[0_0_0_4px_rgba(59,130,246,0.28)]" />
          </div>
          <span className="mt-1.5 font-sans text-[13px] font-normal tracking-[-0.01em] text-[#6B9EFF]">
            Job site
            <span className="block text-center text-[13px] text-[#A1A1AA]">
              {jobLat!.toFixed(4)}, {jobLng!.toFixed(4)}
            </span>
          </span>
        </div>
        ) : null}

        {pathD ? (
          <svg
            className="absolute inset-0 h-full w-full"
            viewBox="0 0 400 240" preserveAspectRatio="none"
            fill="none"
            aria-hidden
          >
            <path
              d={pathD}
              stroke="#EF4444"
              strokeWidth="2"
              strokeDasharray="5 5"
              opacity="0.9"
            />
          </svg>
        ) : null}

        {clockPos ? (
        <div
          className="absolute flex flex-col items-center"
          style={{ left: `${clockPos.left}%`, top: `${clockPos.top}%`, transform: "translate(-50%, -50%)" }}
        >
          <div className="h-3.5 w-3.5 rounded-full bg-[#EF4444] shadow-[0_0_0_5px_rgba(239,68,68,0.22)]" />
          <span className="mt-1.5 font-sans text-[13px] font-normal tracking-[-0.01em] text-[#F87171]">
            {event}
            <span className="block text-center text-[13px] text-[#A1A1AA]">
              {clockLat!.toFixed(4)}, {clockLng!.toFixed(4)}
            </span>
          </span>
        </div>
        ) : null}
      </div>

      <div className="relative flex flex-wrap items-center gap-4 border-t-[0.5px] border-[#18181B] bg-[#12161C]/90 px-3 py-2.5">
        <span className="inline-flex items-center gap-1.5 font-sans text-[13px] tracking-[-0.01em] text-[#A1A1AA]">
          <span className="h-2 w-2 rounded-full bg-[#3B82F6]" /> Job site
        </span>
        <span className="inline-flex items-center gap-1.5 font-sans text-[13px] tracking-[-0.01em] text-[#A1A1AA]">
          <span className="h-2 w-2 rounded-full bg-[#EF4444]" /> {event}
        </span>
        <span className="inline-flex items-center gap-1.5 font-sans text-[13px] tracking-[-0.01em] text-[#A1A1AA]">
          <span className="h-0.5 w-4 border-t-[0.5px] border-dashed border-[#A1A1AA]" />{" "}
          Distance
        </span>
        {flag.distanceLabel && flag.distanceLabel !== "-" ? (
          <span className="ml-auto font-sans text-[13px] text-[#E8C547]">
            {flag.distanceLabel.toLowerCase()} apart
          </span>
        ) : null}
      </div>
    </div>
  );
}

/** The clock-ins and clock-outs without GPS or away from the job, until somebody decides on them. */
export function GpsFlagList({ overview, error, onChanged }: { overview: HrGpsFlagsOverview | null; error: string | null; onChanged: () => void }) {
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  useRememberListUrl();
  const { askConfirm, dialogs } = useCrmDialogs();
  const [asking, setAsking] = React.useState<"reject" | "info" | null>(null);
  const [busy, setBusy] = React.useState(false);
  const past = url.view === "DECIDED";
  const flags = (past ? overview?.decided : overview?.flags) ?? [];
  const id = url.id || flags[0]?.id || "";
  const loaded = useRecordData(id, () => (id ? hrApi.getGpsFlag(id) : Promise.resolve({ data: null })));
  const flag = loaded.data?.id === id ? loaded.data : null;

  if (!overview) return <RecordLoad skeleton={<Skeleton what="the GPS flags"><ToolbarBones search={false} /><TileBones kind="list" count={3} /><ListAndPanelBones /></Skeleton>} what="the GPS flags" error={error} onRetry={onChanged} />;
  const views = (
    <div className="flex flex-wrap items-center gap-2">
      {[
        { view: "", label: "To decide", n: overview.kpis.openFlags },
        { view: "DECIDED", label: "Decided", n: overview.decidedCount },
      ].map(({ view, label, n }) => (
        <FilterChip key={label} on={url.view === view} onClick={() => setUrl({ view, id: "" })}>
          {label} ({n.toLocaleString("en-US")})
        </FilterChip>
      ))}
    </div>
  );
  if (!id) {
    return (
      <div className="space-y-4">
        {views}
        <RecordEmpty
          icon="clipboard"
          title={past ? "No GPS flag was decided yet" : "No GPS flag waits for a decision"}
          later="A clock-in or clock-out from the phone shows here when it had no GPS, was away from the job site, or was on a job the person is not assigned to."
          action={{ label: "Refresh", onClick: onChanged }}
        />
      </div>
    );
  }
  const refresh = () => {
    loaded.reload();
    onChanged();
  };
  /** A decided flag leaves the list: the next one opens. */
  const decided = () => {
    setUrl({ id: "" });
    refresh();
  };
  const accept = async (open: HrGpsFlagDetail) => {
    const ok = await askConfirm({ title: "Accept explanation?", description: `Accept ${personCase(open.employee)}'s explanation. This flag stops blocking payroll.`, confirmLabel: "Accept" });
    if (!ok) return;
    setBusy(true);
    try {
      await hrApi.decideGpsFlag(open.id, { decision: "ACCEPTED" });
      toastSuccess("Explanation accepted");
      decided();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  };
  const { kpis } = overview;
  const oldest = parseInt(kpis.oldestFlag);

  return (
    <div className="space-y-4">
      {views}
      {flags.length && !past ? (
        <DashboardStatGrid>
          <DashboardStatRow columns={3}>
            <DashboardStatCell title="Open flags" value={String(kpis.openFlags)} meta="Waiting for a decision" />
            {flags.every((row) => noGps(row) || notAssigned(row)) ? null : <DashboardStatCell title="Average distance" value={kpis.avgDistance.toLowerCase()} meta="From the job site" />}
            <DashboardStatCell title="Oldest flag" value={`${oldest} ${oldest === 1 ? "day" : "days"}`} meta="Since the clock-in or clock-out" />
          </DashboardStatRow>
        </DashboardStatGrid>
      ) : null}
      <div className="grid gap-4 xl:grid-cols-[320px_minmax(0,1fr)] xl:items-start">
        <DashboardPanel className="min-w-0 space-y-2 p-3">
          <DashboardToolbarButton onClick={refresh}>Refresh</DashboardToolbarButton>
          {flags.length ? (
            <ul className="space-y-1">
              {flags.map((row) => (
                <li key={row.id}>
                  <button
                    type="button"
                    aria-pressed={row.id === id}
                    onClick={() => setUrl({ id: row.id })}
                    className={cn("w-full rounded-lg border-[0.5px] px-3 py-2.5 text-left font-sans text-[14px] leading-5 text-[#E4E4E7]", row.id === id ? "border-[#3B82F6] bg-[#18181B]" : "border-transparent hover:bg-white/[0.03]")}
                  >
                    <span className="flex justify-between gap-2">
                      <span className="min-w-0 break-words">{personCase(row.employee)}</span>
                      {noGps(row) || notAssigned(row) ? null : <span className="shrink-0">{row.distanceLabel.toLowerCase()}</span>}
                    </span>
                    <span className={cn("flex justify-between gap-2", muted)}>
                      <span>{formatYardDateTime(row.eventAt)}</span>
                      {past ? null : <span className="shrink-0">{row.ageLabel.toLowerCase()}</span>}
                    </span>
                    <span className={cn("block", muted)}>
                      {problemWords(row)}. {stateWords(row)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyLine>{past ? "No other flag was decided" : "No other flag waits for a decision"}</EmptyLine>
          )}
        </DashboardPanel>

        <DashboardPanel className="min-w-0 space-y-4 p-4 font-sans">
          {flag ? (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-[18px] font-[590] leading-6 text-[#E4E4E7]">
                    <RecordLink href={`/hr/employees/${flag.employeeId}`}>{personCase(flag.employee)}</RecordLink>
                  </h2>
                  <p className={muted}>{problemWords(flag)}</p>
                  {flag.timeEntryId ? (
                    <p className="mt-1 text-[14px] leading-5 text-[#E4E4E7]">
                      <RecordLink href={`/hr/time-entries/${flag.timeEntryId}`}>Open the time entry</RecordLink>
                    </p>
                  ) : null}
                </div>
                <DashboardBadge variant={flag.decision === "ACCEPTED" ? "success" : flag.decision === "REJECTED" ? "offline" : "warning"}>{stateWords(flag)}</DashboardBadge>
              </div>
              <p className="rounded-lg border-[0.5px] border-[#7F1D1D] bg-[#2A1212] px-3 py-2.5 text-[14px] leading-5 text-[#FCA5A5]">
                {noGps(flag) ? `The phone had no GPS at ${eventWords(flag)}, so the distance from the job is not known.` : plainText(flag.alertBanner)}
              </p>
              <FlagMap flag={flag} />
              <Facts
                items={[
                  { label: `Time of the ${eventWords(flag)}`, value: formatYardDateTime(flag.eventAt) },
                  { label: "Flag age", value: isOpen(flag) ? flag.flagAge.toLowerCase() : null },
                  { label: "Decided", value: flag.decidedAt ? [formatYardDateTime(flag.decidedAt), flag.decidedBy && `by ${personCase(flag.decidedBy)}`].filter(Boolean).join(" ") : null },
                  { label: "Work order", value: flag.workOrder },
                  { label: "Customer", value: flag.customer ? nameCase(flag.customer) : null },
                  { label: "Rejected because", value: flag.rejectReason ? (REJECTED_FOR[flag.rejectReason] ?? flag.rejectReason) : null },
                ]}
              />
              {flag.decisionNotes ? <Block label={isOpen(flag) ? "Question to the technician" : "Note to the technician"}>{flag.decisionNotes}</Block> : null}
              <Block label={`Explanation from the technician${flag.explainedAt ? `, ${formatYardDateTime(flag.explainedAt)}` : ""}`}>{flag.explanation || "No explanation yet"}</Block>
              <Photo flag={flag} />
              {isOpen(flag) ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <DashboardToolbarButton disabled={busy} onClick={() => setAsking("info")}>
                      Request more information
                    </DashboardToolbarButton>
                    <DashboardToolbarButton disabled={busy} onClick={() => setAsking("reject")}>
                      Reject with a reason
                    </DashboardToolbarButton>
                  </div>
                  <DashboardToolbarButton variant="primary" disabled={busy} onClick={() => void accept(flag)}>
                    Accept explanation
                  </DashboardToolbarButton>
                </div>
              ) : null}
            </>
          ) : (
            <RecordLoad what="the flag" error={loaded.error} onRetry={loaded.reload} />
          )}
        </DashboardPanel>
      </div>
      <RejectGpsFlagModal open={asking === "reject"} onClose={() => setAsking(null)} flag={flag} onSaved={decided} />
      <RequestMoreInfoModal open={asking === "info"} onClose={() => setAsking(null)} flag={flag} onSaved={refresh} />
      {dialogs}
    </div>
  );
}

function Block({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <h3 className={cn("mb-1", muted)}>{label}</h3>
      <p className="break-words rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2.5 text-[14px] leading-5 text-[#E4E4E7]">{children}</p>
    </div>
  );
}

function Photo({ flag }: { flag: HrGpsFlagDetail }) {
  if (!isPhotoUrl(flag.photoLabel)) {
    const words = [flag.photoLabel, flag.photoMeta].filter(Boolean).join(", ");
    return words ? <Block label="Photo">{words}</Block> : null;
  }
  return (
    <div>
      <h3 className={cn("mb-1", muted)}>Photo</h3>
      <a href={assetUrl(flag.photoLabel)} target="_blank" rel="noreferrer" className="flex items-center gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element -- an uploaded file, not a build asset */}
        <img src={assetUrl(flag.photoLabel)} alt="Photo attached by the technician" className="h-14 w-14 shrink-0 rounded-lg border-[0.5px] border-[#27272A] object-cover" />
        <span className="text-[14px] text-[#60A5FA] underline">Open photo</span>
      </a>
      {flag.photoMeta ? <p className={cn("mt-1", muted)}>{flag.photoMeta}</p> : null}
    </div>
  );
}
