"use client";

import * as React from "react";
import {
  DashboardModal,
  DashboardPanelTitle,
  DashboardStatCell,
  DashboardStatGrid,
  DashboardStatRow,
  DashboardToolbarButton,
  cn,
} from "@dark-horse-safety/ui";
import {
  hrApi,
  type HrOnCallAssignment,
  type HrOnCallMonth,
} from "@/lib/hr-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { useSession } from "@/features/app-shell/session-context";
import { openListTab, useUrlParams, useUrlReady, useUrlValue } from "@/lib/use-url-search";
import { yardTodayYmd } from "@/lib/yard-time";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { RecordTabs } from "@/features/records/record-tabs";
import { OnCallRulesPage } from "@/features/settings/on-call-rules-page";
import {
  AssignmentDetailModal,
  GenerateRotationModal,
  SwapRequestModal,
} from "@/features/hr/on-call-modals";
import { CalendarBones, PanelBones, Skeleton, TabBones, TileBones } from "@/features/loading/skeletons";

// ?month=YYYY-MM; "" is the yard's current month.
const URL_DEFAULTS = { month: "" };

const EMPTY: HrOnCallMonth = {
  year: 0,
  month: 0,
  monthLabel: "",
  kpis: {
    onCallToday: "—",
    onCallTodayMeta: "—",
    unassignedDays: 0,
    unassignedMeta: "This month",
    swapRequests: 0,
    swapMeta: "Pending review",
  },
  calendar: {
    weekdays: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
    cells: [],
  },
  techCounts: [],
};

function GlobeIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="8" stroke="currentColor" strokeWidth="1.75" />
      <path
        d="M4.5 12h15M12 4c2.5 2.8 3.8 5.5 3.8 8s-1.3 5.2-3.8 8c-2.5-2.8-3.8-5.5-3.8-8s1.3-5.2 3.8-8z"
        stroke="currentColor"
        strokeWidth="1.75"
      />
    </svg>
  );
}

function PeopleIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="9" cy="8" r="3" stroke="currentColor" strokeWidth="1.5" />
      <path
        d="M3.5 19c0-2.8 2.5-5 5.5-5s5.5 2.2 5.5 5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <path
        d="M16 8a3 3 0 11.2 5.9M20.5 19c0-2.2-1.6-4-3.8-4.6"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** Zone badges — small dark chips as in Figma. */
function ZonePill({ zone }: { zone: string }) {
  const z = zone.toUpperCase();
  const tone =
    z === "NORTH"
      ? "bg-[#162456] text-[#51A2FF]"
      : z === "SOUTH"
        ? "bg-[#032E15] text-[#05DF72]"
        : "bg-[#461901] text-[#FFB900]";
  return (
    <span
      className={cn(
        "inline-flex w-fit self-start rounded-full px-2 py-0.5 font-sans text-[11px] font-normal uppercase leading-4",
        tone,
      )}
    >
      {z}
    </span>
  );
}

/** HR → On-Call: who is on call, and the rules the rotation follows. */
export function OnCallPage() {
  // The first render may still read the previous page's URL.
  return useUrlReady() ? (
    <OnCallTabs />
  ) : (
    <Skeleton what="the rotation" look="page">
      <TabBones count={2} />
      <RotationBones />
    </Skeleton>
  );
}

const RotationBones = () => (
  <>
    <TileBones kind="list" count={3} icons />
    <CalendarBones cell="min-h-[108px]" />
    <PanelBones lines={6} />
  </>
);

function OnCallTabs() {
  const tab = useUrlValue("tab");
  return (
    <div className="overflow-x-hidden bg-[#09090B] p-5">
      <RecordTabs
        label="On-call"
        value={tab}
        onChange={openListTab}
        tabs={[
          { id: "rotation", label: "Rotation", render: () => <Rotation /> },
          { id: "rules", label: "Rules", render: () => <OnCallRulesPage /> },
        ]}
      />
    </div>
  );
}

function Rotation() {
  const { user } = useSession();
  // The API refuses generate, publish, edits and swaps to other roles.
  const canEdit = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  const [year, month] = (/^\d{4}-\d{2}$/.test(url.month) ? url.month : yardTodayYmd().slice(0, 7))
    .split("-")
    .map(Number) as [number, number];
  const [data, setData] = React.useState<HrOnCallMonth>(EMPTY);
  const [publishOpen, setPublishOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [reloadKey, setReloadKey] = React.useState(0);
  const [technicians, setTechnicians] = React.useState<
    Array<{ id: string; name: string }>
  >([]);
  const [generateOpen, setGenerateOpen] = React.useState(false);
  const [detailOpen, setDetailOpen] = React.useState(false);
  const [swapOpen, setSwapOpen] = React.useState(false);
  const [selected, setSelected] = React.useState<HrOnCallAssignment | null>(
    null,
  );

  // The pool does not change with the month: load it once.
  React.useEffect(() => {
    void hrApi
      .onCallPool()
      .then((res) => setTechnicians(res.data.technicians))
      .catch(toastApiError);
  }, []);

  React.useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const monthRes = await hrApi.onCallMonth({ year, month });
        if (cancelled) return;
        setData(monthRes.data);
      } catch (err) {
        toastApiError(err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [year, month, reloadKey]);

  const openGenerate = React.useCallback(() => setGenerateOpen(true), []);
  const [publishing, setPublishing] = React.useState(false);
  const toPublish = data.calendar.cells.filter(
    (c) => c.inMonth && c.assignment && (!c.assignment.unassigned || c.assignment.backupId) && !c.assignment.published,
  ).length;
  async function publish() {
    setPublishing(true);
    try {
      const res = await hrApi.publishOnCall({ year, month });
      toastSuccess(`Published ${res.data.published} assignments`);
      setPublishOpen(false);
      setReloadKey((k) => k + 1);
    } catch (err) {
      toastApiError(err);
    } finally {
      setPublishing(false);
    }
  }

  useSetHeaderActions(
    canEdit ? (
      <div className="flex flex-wrap items-center gap-2">
        <DashboardToolbarButton
          leftIcon={<GlobeIcon />}
          onClick={() => setPublishOpen(true)}
        >
          Publish to Mobile
        </DashboardToolbarButton>
        <DashboardToolbarButton
          variant="primary"
          leftIcon={<PeopleIcon />}
          onClick={openGenerate}
        >
          Generate Rotation
        </DashboardToolbarButton>
      </div>
    ) : null,
    [openGenerate, canEdit],
  );

  function shiftMonth(delta: number) {
    const d = new Date(Date.UTC(year, month - 1 + delta, 1));
    setUrl({ month: d.toISOString().slice(0, 7) });
  }

  function openCell(assignment: HrOnCallAssignment | null) {
    if (!assignment) return;
    setSelected(assignment);
    setDetailOpen(true);
  }

  const monthShort =
    data.monthLabel.split(" ")[0]?.toUpperCase() ||
    new Date(Date.UTC(year, month - 1, 1)).toLocaleString("en-US", {
      month: "long",
      timeZone: "UTC",
    });

  if (loading && !data.year) {
    return (
      <Skeleton what="the rotation" className="space-y-5">
        <RotationBones />
      </Skeleton>
    );
  }

  return (
    <div className="space-y-5">
      <DashboardStatGrid>
        <DashboardStatRow columns={3}>
          <DashboardStatCell
            title="On-Call Today"
            value={data.kpis.onCallToday}
            meta={data.kpis.onCallTodayMeta}
            icon="document"
          />
          <DashboardStatCell
            title="Unassigned Days"
            value={String(data.kpis.unassignedDays)}
            meta={data.kpis.unassignedMeta}
            icon="time"
          />
          <DashboardStatCell
            title="Swap Requests"
            value={String(data.kpis.swapRequests)}
            meta={data.kpis.swapMeta}
            icon="time"
          />
        </DashboardStatRow>
      </DashboardStatGrid>

      <section className="overflow-hidden rounded-lg border-[0.5px] border-[#27272A] bg-panel">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b-[0.5px] border-[#18181B] px-4 py-3">
          <DashboardPanelTitle
            icon="lightning"
            title={`On-Call Rotation — ${data.monthLabel}`}
            titleClassName="text-[13px] md:text-[13px]"
          />
          {/* Design: ‹  MONTH  › */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => shiftMonth(-1)}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border-[0.5px] border-[#27272A] bg-transparent font-sans text-[16px] text-[#E4E4E7] hover:bg-[#18181B]"
              aria-label="Previous month"
            >
              ‹
            </button>
            <span className="inline-flex min-w-[88px] items-center justify-center">
              <button
                type="button"
                onClick={() => setUrl({ month: "" })}
                className="font-sans text-[12px] uppercase text-[#A1A1AA] hover:text-[#E4E4E7]"
              >
                This month
              </button>
            </span>
            <button
              type="button"
              onClick={() => shiftMonth(1)}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border-[0.5px] border-[#27272A] bg-transparent font-sans text-[16px] text-[#E4E4E7] hover:bg-[#18181B]"
              aria-label="Next month"
            >
              ›
            </button>
          </div>
        </div>

        <div className="grid grid-cols-7 border-b-[0.5px] border-[#18181B] bg-[#161616]">
          {data.calendar.weekdays.map((d) => (
            <div
              key={d}
              className="px-2 py-2.5 text-center font-sans text-[12px] font-normal uppercase tracking-[-0.01em] text-[#A1A1AA]"
            >
              {d}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-7">
          {data.calendar.cells.map((cell, idx) => {
            const a = cell.assignment;
            // A day with no row at all is as uncovered as an UNASSIGNED row.
            const unassigned = Boolean(cell.inMonth && (!a || a.unassigned));
            const assigned = Boolean(cell.inMonth && a && !a.unassigned);
            return (
              <button
                key={`${cell.iso ?? "x"}-${idx}`}
                type="button"
                disabled={!cell.inMonth || !a}
                aria-label={cell.inMonth ? `${cell.iso}: ${a?.employeeName ?? "unassigned"}` : undefined}
                onClick={() => openCell(a)}
                className={cn(
                  "relative flex min-h-[108px] flex-col border-b-[0.5px] border-r-[0.5px] border-[#18181B] p-2.5 text-left transition-colors last:border-r-0",
                  !cell.inMonth && "bg-[#09090B]",
                  assigned && "bg-panel hover:bg-[#18181B]",
                  unassigned &&
                    "border-[0.5px] border-[#EF4444] bg-[#451A1A] hover:bg-[#521F1F]",
                )}
              >
                <span
                  className={cn("mb-1.5 font-sans text-[12px] font-normal leading-none", cell.inMonth ? "text-[#A1A1AA]" : "text-[#71717B]")}
                >
                  {cell.day}
                </span>

                {unassigned ? (
                  <div className="flex min-w-0 flex-1 flex-col items-center justify-center gap-1">
                    <span className="font-sans text-[12px] font-[590] uppercase tracking-[-0.01em] text-[#E4E4E7]">
                      Unassigned
                    </span>
                    {a?.backupName ? (
                      <span className="max-w-full truncate font-sans text-[12px] uppercase tracking-[-0.01em] text-[#A1A1AA]">
                        {`Backup: ${a.backupName}`}
                      </span>
                    ) : null}
                  </div>
                ) : null}

                {assigned && a ? (
                  <div className="mt-0.5 flex min-w-0 flex-1 flex-col gap-1">
                    <p className="truncate font-sans text-[12px] font-[590] uppercase text-[#E4E4E7]">
                      {a.employeeName}
                    </p>
                    {a.zone ? <ZonePill zone={a.zone} /> : null}
                    <p className="mt-auto truncate font-sans text-[12px] uppercase tracking-[-0.01em] text-[#A1A1AA]">
                      {a.backupName ? `Backup: ${a.backupName}` : "Backup: —"}
                    </p>
                  </div>
                ) : null}
              </button>
            );
          })}
        </div>
      </section>

      <section className="rounded-lg border-[0.5px] border-[#27272A] bg-panel">
        <div className="border-b-[0.5px] border-[#18181B] px-4 py-3">
          <DashboardPanelTitle
            icon="lightning"
            title={`Technician Assignment Counts — ${monthShort}`}
            titleClassName="text-[13px] md:text-[13px]"
          />
        </div>
        <div className="space-y-4 px-4 py-5">
          {data.techCounts.map((t) => (
            <div key={t.id} className="flex items-center gap-4">
              <span className="w-32 shrink-0 truncate font-sans text-[12px] font-normal uppercase text-[#E4E4E7]">
                {t.name}
              </span>
              <div className="h-2.5 min-w-0 flex-1 overflow-hidden rounded-full bg-[#18181B]">
                <div
                  className={cn(
                    "h-full rounded-full transition-[width]",
                    t.barTone === "orange"
                      ? "bg-[#E8A070]"
                      : t.barTone === "blue"
                        ? "bg-[#5B8DEF]"
                        : "bg-[#6B6B6B]",
                  )}
                  style={{ width: `${Math.max(t.pct, 8)}%` }}
                />
              </div>
              <span className="w-16 shrink-0 text-right font-sans text-[12px] font-normal uppercase tracking-[-0.01em] text-[#A1A1AA]">
                {t.days} days
              </span>
            </div>
          ))}
          {data.techCounts.length === 0 ? (
            <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">
              No assignments this month
            </p>
          ) : null}
        </div>
      </section>

      <GenerateRotationModal
        open={generateOpen}
        onClose={() => setGenerateOpen(false)}
        onCreated={() => setReloadKey((k) => k + 1)}
      />
      <AssignmentDetailModal
        open={detailOpen}
        onClose={() => setDetailOpen(false)}
        assignment={selected}
        technicians={technicians}
        canEdit={canEdit}
        onRequestSwap={() => {
          setDetailOpen(false);
          setSwapOpen(true);
        }}
        onSaved={() => setReloadKey((k) => k + 1)}
      />
      <DashboardModal
        open={publishOpen}
        onClose={() => setPublishOpen(false)}
        title="Publish to Mobile"
        widthClassName="max-w-md"
        footer={
          <div className="flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={() => setPublishOpen(false)}
              className="font-sans text-[12px] uppercase text-[#A1A1AA]"
            >
              Cancel
            </button>
            <DashboardToolbarButton
              variant="primary"
              disabled={publishing || toPublish === 0}
              onClick={() => void publish()}
            >
              Publish {toPublish}
            </DashboardToolbarButton>
          </div>
        }
      >
        <p className="font-sans text-[12px] uppercase leading-relaxed text-[#C8C8C8]">
          {toPublish === 0
            ? `Nothing to publish in ${data.monthLabel}: no unpublished assignments.`
            : `${toPublish} unpublished assignment${toPublish === 1 ? "" : "s"} in ${data.monthLabel} will show in technicians' mobile app.`}
          {data.kpis.unassignedDays > 0 ? ` ${data.kpis.unassignedDays} days have nobody on call.` : ""}
        </p>
      </DashboardModal>
      <SwapRequestModal
        open={swapOpen}
        onClose={() => setSwapOpen(false)}
        assignment={selected}
        technicians={technicians}
        onSaved={() => setReloadKey((k) => k + 1)}
      />
    </div>
  );
}
