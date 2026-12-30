"use client";

import * as React from "react";
import { ApiError } from "@dark-horse-safety/api-client";
import {
  DashboardStatCell,
  DashboardStatGrid,
  DashboardStatRow,
  DashboardToolbarButton,
  cn,
} from "@dark-horse-safety/ui";
import {
  hrApi,
  type HrGpsFlagDetail,
  type HrGpsFlagListItem,
  type HrGpsFlagsOverview,
} from "@/lib/hr-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { useCrmDialogs } from "@/features/crm/use-crm-dialogs";
import { PageLoader } from "@/features/loading/brand-loader";
import {
  useSetHeaderActions,
  useSetHeaderBreadcrumb,
} from "@/features/app-shell/header-actions-context";
import { PayrollPrimaryButton } from "@/features/hr/payroll-resolve-modals";
import {
  RejectGpsFlagModal,
  RequestMoreInfoModal,
} from "@/features/hr/gps-flag-modals";

const EMPTY: HrGpsFlagsOverview = {
  kpis: {
    openFlags: 0,
    openMeta: "Unresolved",
    avgDistance: "—",
    avgMeta: "From job site",
    oldestFlag: "—",
    oldestMeta: "Awaiting review",
  },
  flags: [],
};

function RefreshIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M20.5 12a8.5 8.5 0 01-14.55 6.05"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
      <path
        d="M3.5 12A8.5 8.5 0 0118.05 5.95"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
      <path
        d="M20.5 7.5V12H16"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M3.5 16.5V12H8"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function CameraIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M4 8.5A2.5 2.5 0 016.5 6h2l1.2-1.8A1.5 1.5 0 0111 3.5h2a1.5 1.5 0 011.3.7L15.5 6h2A2.5 2.5 0 0120 8.5v9A2.5 2.5 0 0117.5 20h-11A2.5 2.5 0 014 17.5v-9z"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <circle cx="12" cy="13" r="3.25" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

function isUnavailable(type: string, label: string) {
  return (
    type === "GPS_UNAVAILABLE" ||
    label.toUpperCase().includes("UNAVAILABLE")
  );
}

function TypeBadge({
  type,
  label,
  solid,
}: {
  type: string;
  label: string;
  solid?: boolean;
}) {
  const unavailable = isUnavailable(type, label);
  if (solid && !unavailable) {
    return (
      <span className="inline-flex rounded-md bg-[#CAC897] px-2.5 py-1 font-sans text-[12px] font-[590] uppercase tracking-[-0.01em] text-[#111111]">
        {label}
      </span>
    );
  }
  if (unavailable) {
    return (
      <span className="inline-flex rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] px-2 py-1 font-sans text-[12px] font-normal uppercase tracking-[-0.01em] text-[#71717B]">
        {label}
      </span>
    );
  }
  return (
    <span className="inline-flex rounded-md bg-[#3A2A14] px-2 py-1 font-sans text-[12px] font-normal uppercase tracking-[-0.01em] text-[#D4A35A]">
      {label}
    </span>
  );
}

/** The flag's real decision state: open flags are PENDING or MORE INFO (waiting on the technician). */
function DecisionBadge({ decision }: { decision: string }) {
  return (
    <span
      className={cn(
        "inline-flex rounded-full px-2.5 py-1 font-sans text-[12px] font-normal uppercase tracking-[-0.01em]",
        decision === "MORE_INFO" ? "bg-[#2A2210] text-[#E8C47C]" : "bg-[#18181B] text-[#C8C8C8]",
      )}
    >
      {decision.replaceAll("_", " ")}
    </span>
  );
}

/** The mobile app saves the uploaded photo's URL; older rows hold a plain label. */
const isPhotoUrl = (value?: string | null) => Boolean(value && /^(https?:\/\/|\/)/i.test(value));

/** Dark map: pin positions projected from live job/clock lat-lng. */
function FlagMap({ flag }: { flag: HrGpsFlagDetail }) {
  const unavailable = isUnavailable(flag.type, flag.typeLabel);
  const jobLat = flag.map?.jobLat;
  const jobLng = flag.map?.jobLng;
  const clockLat = flag.map?.clockLat;
  const clockLng = flag.map?.clockLng;

  const hasJob = jobLat != null && jobLng != null;
  const hasClock = clockLat != null && clockLng != null && !unavailable;

  if (!hasJob && !hasClock) {
    return (
      <div className="flex h-[240px] items-center justify-center rounded-lg border-[0.5px] border-[#27272A] bg-[#14181E] font-sans text-[12px] uppercase tracking-[-0.01em] text-[#71717B]">
        No coordinates recorded
      </div>
    );
  }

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
          <span className="mt-1.5 font-sans text-[12px] font-normal uppercase tracking-[-0.01em] text-[#6B9EFF]">
            Job Site
            <span className="block text-center text-[12px] text-[#71717B]">
              {jobLat!.toFixed(4)}, {jobLng!.toFixed(4)}
            </span>
          </span>
        </div>
        ) : null}

        {pathD ? (
          <svg
            className="absolute inset-0 h-full w-full"
            viewBox="0 0 400 240"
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
          <span className="mt-1.5 font-sans text-[12px] font-normal uppercase tracking-[-0.01em] text-[#F87171]">
            Clock-In
            <span className="block text-center text-[12px] text-[#71717B]">
              {clockLat!.toFixed(4)}, {clockLng!.toFixed(4)}
            </span>
          </span>
        </div>
        ) : null}
      </div>

      <div className="relative flex flex-wrap items-center gap-4 border-t-[0.5px] border-[#18181B] bg-[#12161C]/90 px-3 py-2.5">
        <span className="inline-flex items-center gap-1.5 font-sans text-[12px] uppercase tracking-[-0.01em] text-[#71717B]">
          <span className="h-2 w-2 rounded-full bg-[#3B82F6]" /> Job Site
        </span>
        <span className="inline-flex items-center gap-1.5 font-sans text-[12px] uppercase tracking-[-0.01em] text-[#71717B]">
          <span className="h-2 w-2 rounded-full bg-[#EF4444]" /> Clock-In
        </span>
        <span className="inline-flex items-center gap-1.5 font-sans text-[12px] uppercase tracking-[-0.01em] text-[#71717B]">
          <span className="h-0.5 w-4 border-t-[0.5px] border-dashed border-[#A1A1AA]" />{" "}
          GPS Trail
        </span>
        {flag.distanceLabel && flag.distanceLabel !== "-" ? (
          <span className="ml-auto font-sans text-[12px] uppercase text-[#E8C547]">
            {flag.distanceLabel} offset
          </span>
        ) : null}
      </div>
    </div>
  );
}

export function GpsFlagReviewPage() {
  const [overview, setOverview] = React.useState<HrGpsFlagsOverview>(EMPTY);
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [detail, setDetail] = React.useState<HrGpsFlagDetail | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [detailLoading, setDetailLoading] = React.useState(false);
  const [reloadKey, setReloadKey] = React.useState(0);
  const [rejectOpen, setRejectOpen] = React.useState(false);
  const [infoOpen, setInfoOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [managerOnly, setManagerOnly] = React.useState(false);
  const { askConfirm, dialogs } = useCrmDialogs();

  useSetHeaderBreadcrumb("Employees & HR / GPS Flag Review");

  const refresh = React.useCallback(() => {
    setReloadKey((k) => k + 1);
  }, []);

  useSetHeaderActions(
    managerOnly ? null : (
      <DashboardToolbarButton leftIcon={<RefreshIcon />} onClick={refresh}>
        Refresh Flags
      </DashboardToolbarButton>
    ),
    [refresh, managerOnly],
  );

  React.useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const res = await hrApi.gpsFlagsOverview();
        if (cancelled) return;
        setOverview(res.data);
        setSelectedId((prev) => {
          if (prev && res.data.flags.some((f) => f.id === prev)) return prev;
          return res.data.flags[0]?.id ?? null;
        });
      } catch (err) {
        if (err instanceof ApiError && err.status === 403) setManagerOnly(true);
        else toastApiError(err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  React.useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    void (async () => {
      try {
        const res = await hrApi.getGpsFlag(selectedId);
        if (!cancelled) setDetail(res.data);
      } catch (err) {
        toastApiError(err);
      } finally {
        if (!cancelled) setDetailLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedId, reloadKey]);

  async function accept() {
    if (!detail) return;
    const ok = await askConfirm({
      title: "Accept explanation?",
      description: `Accept ${detail.employee}'s explanation. The clock-in stops blocking payroll.`,
      confirmLabel: "Accept",
    });
    if (!ok) return;
    setBusy(true);
    try {
      await hrApi.decideGpsFlag(detail.id, { decision: "ACCEPTED" });
      toastSuccess("Explanation accepted");
      setReloadKey((k) => k + 1);
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  // only the first load blanks the page; Refresh keeps the KPIs in place
  if (loading && overview === EMPTY) {
    return (
      <PageLoader />
    );
  }

  if (managerOnly)
    return (
      <div className="p-5">
        <div className="rounded-lg border-[0.5px] border-divider bg-panel px-4 py-6 text-center">
          <p className="font-sans text-[12px] uppercase text-[#E4E4E7]">Only admins and supervisors can review GPS flags.</p>
        </div>
      </div>
    );

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <DashboardStatGrid>
        <DashboardStatRow columns={3}>
          <DashboardStatCell
            title="Open Flags"
            value={String(overview.kpis.openFlags)}
            meta={overview.kpis.openMeta}
            icon="document"
          />
          <DashboardStatCell
            title="Avg Distance"
            value={overview.kpis.avgDistance}
            meta={overview.kpis.avgMeta}
            icon="gps"
          />
          <DashboardStatCell
            title="Oldest Flag"
            value={overview.kpis.oldestFlag}
            meta={overview.kpis.oldestMeta}
            icon="time"
          />
        </DashboardStatRow>
      </DashboardStatGrid>

      <div className="grid gap-4 lg:grid-cols-[minmax(260px,0.9fr)_minmax(0,2.1fr)]">
        {/* Left: flag list */}
        <section className="overflow-hidden rounded-lg border-[0.5px] border-[#27272A] bg-panel">
          <div className="border-b-[0.5px] border-[#18181B] px-4 py-3">
            <p className="font-sans text-[12px] font-normal uppercase text-[#CAC897]">
              {overview.flags.length} Open GPS Flags
            </p>
          </div>
          <div className="max-h-[70vh] overflow-auto">
            {overview.flags.map((flag: HrGpsFlagListItem) => {
              const active = flag.id === selectedId;
              return (
                <button
                  key={flag.id}
                  type="button"
                  onClick={() => setSelectedId(flag.id)}
                  className={cn(
                    "relative flex w-full flex-col gap-1.5 border-b-[0.5px] border-[#27272A] px-4 py-3.5 text-left transition-colors",
                    active ? "bg-[#1F1C16]" : "hover:bg-[#171717]",
                  )}
                >
                  {active ? (
                    <span className="absolute inset-y-0 left-0 w-[3px] bg-[#CAC897]" />
                  ) : null}
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-sans text-[13px] font-[590] uppercase text-[#E4E4E7]">
                      {flag.employee}
                    </p>
                    <span className="shrink-0 font-sans text-[12px] uppercase tracking-[-0.01em] text-[#CAC897]">
                      {flag.ageLabel}
                    </span>
                  </div>
                  <p className="font-sans text-[12px] uppercase tracking-[-0.01em] text-[#71717B]">
                    {flag.eventAtLabel}
                  </p>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                    <TypeBadge type={flag.type} label={flag.typeLabel} />
                    {flag.decision === "MORE_INFO" ? <DecisionBadge decision={flag.decision} /> : flag.explained ? <DecisionBadge decision="EXPLAINED" /> : null}
                    <span className="font-sans text-[12px] font-normal uppercase tracking-[-0.01em] text-[#71717B]">
                      {flag.distanceLabel}
                    </span>
                  </div>
                </button>
              );
            })}
            {overview.flags.length === 0 ? (
              <p className="px-4 py-8 text-center font-sans text-[12px] uppercase text-[#71717B]">
                No open GPS flags
              </p>
            ) : null}
          </div>
        </section>

        {/* Right: detail */}
        <section className="rounded-lg border-[0.5px] border-[#27272A] bg-panel">
          {detailLoading && !detail ? (
            <PageLoader className="min-h-[280px] bg-transparent" />
          ) : detail ? (
            <div className="space-y-4 p-4 md:p-5">
              <div className="flex flex-wrap items-center gap-2.5">
                <TypeBadge
                  type={detail.type}
                  label={detail.typeLabel}
                  solid
                />
                <p className="font-sans text-[13px] font-normal uppercase text-[#C8C8C8]">
                  {detail.title}
                </p>
              </div>

              <FlagMap flag={detail} />

              <div className="rounded-lg border-[0.5px] border-[#5A2020] bg-[#3B1515] px-4 py-2.5">
                <p className="font-sans text-[12px] font-normal uppercase tracking-[-0.01em] text-[#F0A0A0]">
                  {detail.alertBanner}
                </p>
              </div>

              <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
                {[
                  { label: "Time of Event", value: detail.timeOfEvent },
                  { label: "Work Order", value: detail.workOrder || "—" },
                  { label: "Customer", value: detail.customer || "—" },
                  { label: "Flag Age", value: detail.flagAge },
                ].map((row) => (
                  <div key={row.label}>
                    <p className="mb-1 font-sans text-[12px] uppercase tracking-[-0.01em] text-[#71717B]">
                      {row.label}
                    </p>
                    <p className="font-sans text-[13px] font-normal uppercase text-[#E4E4E7]">
                      {row.value}
                    </p>
                  </div>
                ))}
              </div>

              {detail.decisionNotes ? (
                <div>
                  <p className="mb-1.5 font-sans text-[12px] uppercase tracking-[-0.01em] text-[#71717B]">
                    Question to the Technician
                  </p>
                  <div className="rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-3 font-sans text-[12px] uppercase leading-relaxed tracking-[-0.01em] text-[#C8C8C8]">
                    {detail.decisionNotes}
                  </div>
                </div>
              ) : null}

              <div>
                <p className="mb-1.5 font-sans text-[12px] uppercase tracking-[-0.01em] text-[#71717B]">
                  Technician Explanation{detail.explainedAtLabel ? ` · ${detail.explainedAtLabel}` : ""}
                </p>
                <div className="rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-3 font-sans text-[12px] uppercase leading-relaxed tracking-[-0.01em] text-[#C8C8C8]">
                  {detail.explanation || "No explanation submitted."}
                </div>
              </div>

              {detail.photoMeta || detail.photoLabel ? (
                <div>
                  <p className="mb-1.5 font-sans text-[12px] uppercase tracking-[-0.01em] text-[#71717B]">
                    Attached Photo
                  </p>
                  {isPhotoUrl(detail.photoLabel) ? (
                    <a href={detail.photoLabel!} target="_blank" rel="noreferrer" className="flex items-center gap-3">
                      {/* eslint-disable-next-line @next/next/no-img-element -- an uploaded file, not a build asset */}
                      <img src={detail.photoLabel!} alt="Photo attached by the technician" className="h-14 w-14 shrink-0 rounded-lg border-[0.5px] border-[#27272A] object-cover" />
                      <span className="font-sans text-[12px] text-[#60A5FA] underline">Open photo</span>
                    </a>
                  ) : (
                    <div className="flex items-center gap-3">
                      <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-lg border-[0.5px] border-[#27272A] bg-[#27272A] text-[#71717B]">
                        <CameraIcon />
                      </div>
                      <p className="min-w-0 font-sans text-[12px] uppercase leading-relaxed tracking-[-0.01em] text-[#C8C8C8]">
                        {detail.photoMeta || detail.photoLabel}
                      </p>
                    </div>
                  )}
                </div>
              ) : null}

              <div className="space-y-3 border-t-[0.5px] border-[#18181B] pt-4">
                <div className="flex items-center justify-between gap-3">
                  <span className="font-sans text-[12px] uppercase tracking-[-0.01em] text-[#71717B]">
                    Supervisor Decision
                  </span>
                  <DecisionBadge decision={detail.decision} />
                </div>
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <DashboardToolbarButton onClick={() => setRejectOpen(true)}>
                    Reject with Reason
                  </DashboardToolbarButton>
                  <DashboardToolbarButton onClick={() => setInfoOpen(true)}>
                    Request More Information
                  </DashboardToolbarButton>
                  <PayrollPrimaryButton
                    disabled={busy}
                    onClick={() => void accept()}
                  >
                    Accept Explanation
                  </PayrollPrimaryButton>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex min-h-[40vh] items-center justify-center px-4">
              <p className="font-sans text-[12px] uppercase text-[#71717B]">
                {overview.flags.length ? "Select a flag to review" : "Nothing to review"}
              </p>
            </div>
          )}
        </section>
      </div>

      <RejectGpsFlagModal
        open={rejectOpen}
        onClose={() => setRejectOpen(false)}
        flag={detail}
        onSaved={() => setReloadKey((k) => k + 1)}
      />
      <RequestMoreInfoModal
        open={infoOpen}
        onClose={() => setInfoOpen(false)}
        flag={detail}
        onSaved={() => setReloadKey((k) => k + 1)}
      />
      {dialogs}
    </div>
  );
}
