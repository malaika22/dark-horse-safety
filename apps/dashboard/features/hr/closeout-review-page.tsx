"use client";

import * as React from "react";
import {
  DashboardModal,
  DashboardStatCell,
  DashboardStatGrid,
  DashboardStatRow,
  DashboardTextAreaField,
  DashboardToolbarButton,
  cn,
  personCase,
} from "@dark-horse-safety/ui";
import { money } from "@/features/records/record-parts";
import { assetUrl } from "@/lib/api";
import { formatYardDateTime } from "@/lib/yard-time";
import { useUrlParams } from "@/lib/use-url-search";
import { useSession } from "@/features/app-shell/session-context";
import {
  hrApi,
  type HrCloseoutDetail,
  type HrCloseoutListItem,
  type HrCloseoutsOverview,
} from "@/lib/hr-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { useSetHeaderBreadcrumb } from "@/features/app-shell/header-actions-context";
import { PayrollPrimaryButton } from "@/features/hr/payroll-resolve-modals";
import {
  OpsAlreadyActionedState,
  OpsAllCloseoutsReviewedState,
  OpsLoadFailedState,
  OpsLoadingListState,
} from "@/features/operations/operations-states";
import { ApiError } from "@dark-horse-safety/api-client";

const EMPTY: HrCloseoutsOverview = {
  kpis: {
    openFlags: 0,
    openMeta: "Unresolved",
    avgDistance: "—",
    avgMeta: "From job site",
    oldestFlag: "—",
    oldestMeta: "Awaiting review",
  },
  status: "PENDING",
  pending: [],
  pendingCount: 0,
  counts: { PENDING: 0, HELD: 0, RETURNED: 0 },
};

const URL_DEFAULTS = { status: "PENDING", id: "" };
const TABS = [
  { value: "PENDING", label: "Pending" },
  { value: "HELD", label: "Held" },
  { value: "RETURNED", label: "Returned" },
] as const;
type Decision = "ACCEPT" | "RETURN" | "HOLD";
const DECISION_LABEL: Record<Decision, string> = {
  ACCEPT: "Accept",
  RETURN: "Return for Correction",
  HOLD: "Hold",
};

const hours = (n: number | null) => (n == null ? "—" : `${n.toFixed(1)} H`);

function WarnIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M12 4l9 16H3L12 4z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path d="M12 10v4" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
      <circle cx="12" cy="17" r="1" fill="currentColor" />
    </svg>
  );
}

function LockIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
      <rect
        x="6"
        y="11"
        width="12"
        height="9"
        rx="1.5"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <path
        d="M8.5 11V8.5a3.5 3.5 0 017 0V11"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

const ROUND_WORDS: Record<string, string> = {
  CLOSEOUT_SENT: "Sent",
  CLOSEOUT_ADDED: "Added to by another technician",
  CLOSEOUT_ACCEPTED: "Accepted",
  CLOSEOUT_RETURNED: "Returned",
  CLOSEOUT_HELD: "Put on hold",
};

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="mb-2 font-sans text-[12px] font-normal uppercase text-[#71717B]">
      {children}
    </p>
  );
}

export function CloseoutReviewPage() {
  const { user } = useSession();
  // The API refuses decisions to other roles.
  const canDecide = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  const status = (TABS.some((t) => t.value === url.status) ? url.status : "PENDING") as HrCloseoutsOverview["status"];
  const selectedId = url.id || null;
  const setSelectedId = React.useCallback((id: string | null) => setUrl({ id: id ?? "" }), [setUrl]);
  const [overview, setOverview] = React.useState<HrCloseoutsOverview>(EMPTY);
  const [confirm, setConfirm] = React.useState<Decision | null>(null);
  const [note, setNote] = React.useState("");
  const [detail, setDetail] = React.useState<HrCloseoutDetail | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [detailLoading, setDetailLoading] = React.useState(false);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [reloadKey, setReloadKey] = React.useState(0);
  const [alreadyActioned, setAlreadyActioned] = React.useState<{
    actionedBy: string;
    actionedAgo: string;
  } | null>(null);

  useSetHeaderBreadcrumb("Employees & HR / Closeout Review");

  const refresh = React.useCallback(() => setReloadKey((k) => k + 1), []);

  React.useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    void (async () => {
      try {
        const res = await hrApi.closeoutsOverview({ status });
        if (cancelled) return;
        setOverview(res.data);
        // Keep a linked closeout open even after it leaves this list; otherwise pick the first.
        if (!url.id && res.data.pending[0]) setSelectedId(res.data.pending[0].id);
      } catch (err) {
        if (!cancelled) {
          setLoadError("Couldn't load closeout review.");
          setOverview(EMPTY);
          toastApiError(err);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadKey, status]);

  React.useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      setAlreadyActioned(null);
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    setAlreadyActioned(null);
    void (async () => {
      try {
        const res = await hrApi.getCloseout(selectedId);
        if (cancelled) return;
        setDetail(res.data);
        if (!["PENDING", "HELD"].includes(res.data.status)) {
          setAlreadyActioned({
            actionedBy: res.data.decidedByName || "Someone",
            actionedAgo: res.data.actionedAgo || "just now",
          });
        }
      } catch (err) {
        if (!cancelled) {
          setDetail(null);
          toastApiError(err);
        }
      } finally {
        if (!cancelled) setDetailLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedId, reloadKey]);

  // A/R/H open the confirm dialog (never decide straight away); arrows move. Modifier keys are left to the browser.
  React.useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (busy || !selectedId || confirm || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      const idx = overview.pending.findIndex((p) => p.id === selectedId);
      const key = e.key.toLowerCase();
      const decision: Decision | null = key === "a" ? "ACCEPT" : key === "r" ? "RETURN" : key === "h" ? "HOLD" : null;
      if (e.key === "ArrowDown" && idx < overview.pending.length - 1) {
        e.preventDefault();
        setSelectedId(overview.pending[idx + 1]!.id);
      } else if (e.key === "ArrowUp" && idx > 0) {
        e.preventDefault();
        setSelectedId(overview.pending[idx - 1]!.id);
      } else if (decision && canDecide && detail && !alreadyActioned && (decision !== "HOLD" || detail.status !== "HELD")) {
        e.preventDefault();
        openConfirm(decision);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, selectedId, overview.pending, confirm, canDecide, detail, alreadyActioned]);

  function openConfirm(decision: Decision) {
    setNote("");
    setConfirm(decision);
  }

  async function decide(decision: Decision) {
    if (!selectedId || busy) return;
    setBusy(true);
    try {
      await hrApi.decideCloseout(selectedId, { decision, note: note.trim() || undefined });
      setConfirm(null);
      toastSuccess(
        decision === "ACCEPT"
          ? "Closeout accepted"
          : decision === "RETURN"
            ? "Returned for correction"
            : "Closeout held",
      );
      setAlreadyActioned(null);
      refresh();
    } catch (err) {
      if (err instanceof ApiError && err.code === "ALREADY_ACTIONED") {
        setAlreadyActioned({
          actionedBy: err.details?.actionedBy?.[0] || "Someone",
          actionedAgo: err.details?.actionedAgo?.[0] || "just now",
        });
        setConfirm(null);
        refresh();
        return;
      }
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  if (loading && overview === EMPTY) {
    return (
      <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
        <OpsLoadingListState rows={5} />
      </div>
    );
  }

  if (loadError && overview.pending.length === 0) {
    return (
      <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
        <OpsLoadFailedState description={loadError} onRetry={() => refresh()} />
      </div>
    );
  }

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

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Closeout status">
        {TABS.map((t) => (
          <button
            key={t.value}
            type="button"
            role="tab"
            aria-selected={status === t.value}
            onClick={() => setUrl({ status: t.value, id: "" })}
            className={cn(
              "rounded-lg border-[0.5px] px-3 py-1.5 font-sans text-[12px] uppercase",
              status === t.value
                ? "border-[#E4E4E7] bg-[#E4E4E7] text-[#0B0B0C]"
                : "border-[#27272A] text-[#C8C8C8] hover:bg-[#18181B]",
            )}
          >
            {t.label} ({overview.counts[t.value]})
          </button>
        ))}
      </div>

      {overview.pending.length === 0 && !selectedId ? (
        status === "PENDING" ? (
          <OpsAllCloseoutsReviewedState />
        ) : (
          <p className="rounded-lg border-[0.5px] border-[#27272A] bg-panel px-4 py-6 text-center font-sans text-[12px] uppercase text-[#71717B]">
            No {status.toLowerCase()} closeouts
          </p>
        )
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(260px,320px)_minmax(0,1fr)]">
          <aside className="rounded-lg border-[0.5px] border-[#27272A] bg-panel">
            <div className="border-b-[0.5px] border-[#18181B] px-3 py-3">
              <p className="font-sans text-[12px] font-normal uppercase text-[#71717B]">
                {overview.counts[status]} Closeout
                {overview.counts[status] === 1 ? "" : "s"}{" "}
                {status === "PENDING" ? "Pending Review" : status === "HELD" ? "On Hold" : "Returned to Technician"}
              </p>
            </div>
            <ul className="max-h-[70vh] overflow-y-auto">
              {overview.pending.map((item) => (
                <CloseoutListRow
                  key={item.id}
                  item={item}
                  selected={item.id === selectedId}
                  onSelect={() => {
                    setAlreadyActioned(null);
                    setSelectedId(item.id);
                  }}
                />
              ))}
            </ul>
          </aside>

          <section className="rounded-lg border-[0.5px] border-[#27272A] bg-panel">
            {alreadyActioned ? (
              <div className="p-4 sm:p-5">
                <OpsAlreadyActionedState
                  actionedBy={alreadyActioned.actionedBy}
                  actionedAgo={alreadyActioned.actionedAgo}
                />
                {detail?.id === selectedId && detail.recordsKept && detail.status !== "PENDING" && detail.status !== "HELD" ? (
                  <div className="-mx-4 mt-2 sm:-mx-5">
                    <CloseoutDetailPanel detail={detail} busy={busy} canDecide={canDecide} onDecide={openConfirm} />
                  </div>
                ) : null}
              </div>
            ) : detailLoading && !detail ? (
              <div className="p-4">
                <OpsLoadingListState rows={4} />
              </div>
            ) : detail ? (
              <CloseoutDetailPanel
                detail={detail}
                busy={busy}
                canDecide={canDecide}
                onDecide={openConfirm}
              />
            ) : (
              <div className="p-6">
                <OpsAllCloseoutsReviewedState />
              </div>
            )}
          </section>
        </div>
      )}

      <DashboardModal
        open={confirm !== null}
        onClose={() => setConfirm(null)}
        title={confirm ? DECISION_LABEL[confirm] : ""}
        widthClassName="max-w-md"
        footer={
          <div className="flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={() => setConfirm(null)}
              className="font-sans text-[12px] uppercase text-[#71717B]"
            >
              Cancel
            </button>
            <PayrollPrimaryButton
              disabled={busy || (confirm === "RETURN" && !note.trim())}
              onClick={() => confirm && void decide(confirm)}
            >
              {confirm ? DECISION_LABEL[confirm] : ""}
            </PayrollPrimaryButton>
          </div>
        }
      >
        <div className="space-y-3">
          <p className="font-sans text-[12px] uppercase text-[#C8C8C8]">
            {detail?.headerLabel}
            {confirm === "RETURN" ? " goes back to the technician to correct." : ""}
          </p>
          <DashboardTextAreaField
            label={confirm === "RETURN" ? "Reason (the technician sees this)" : "Note (optional)"}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={2000}
            rows={3}
            required={confirm === "RETURN"}
          />
        </div>
      </DashboardModal>
    </div>
  );
}

function CloseoutListRow({
  item,
  selected,
  onSelect,
}: {
  item: HrCloseoutListItem;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onSelect}
        className={cn(
          "flex w-full items-start gap-2 border-b-[0.5px] border-[#18181B] px-3 py-3 text-left transition-colors",
          selected
            ? "border-l-2 border-l-[#CAC897] bg-[#1A1814]"
            : "border-l-2 border-l-transparent hover:bg-[#161616]",
        )}
      >
        <div className="min-w-0 flex-1">
          <p className="truncate font-sans text-[12px] font-normal uppercase text-[#E4E4E7]">
            {item.workOrderCode} · {item.customerShort}
          </p>
          <p className="mt-1 font-sans text-[12px] uppercase text-[#71717B]">
            {item.technician}
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <span className="font-sans text-[12px] uppercase text-[#71717B]">
            {item.ageLabel}
          </span>
          {item.flagCount > 0 ? (
            <span className="inline-flex items-center gap-1 rounded-md bg-[#3B2020] px-1.5 py-0.5 font-sans text-[12px] font-normal text-[#E8A0A0]">
              <WarnIcon />
              {item.flagCount}
            </span>
          ) : null}
        </div>
      </button>
    </li>
  );
}

type Photo = HrCloseoutDetail["photos"][number];

function PhotoSection({ title, photos, empty }: { title: string; photos: Photo[]; empty: string }) {
  return (
    <div>
      <SectionLabel>{title}</SectionLabel>
      {photos.length === 0 ? <Empty>{empty}</Empty> : null}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {photos.map((p, i) =>
          p.url ? (
            <a
              key={i}
              href={assetUrl(p.url)}
              target="_blank"
              rel="noreferrer"
              className="flex aspect-square flex-col overflow-hidden rounded-lg border-[0.5px] border-[#18181B] bg-[#18181B]"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={assetUrl(p.url)} alt={p.label} className="min-h-0 flex-1 object-contain" />
              <span className="px-2 py-1 font-sans text-[12px] uppercase text-[#71717B]">{p.label}</span>
            </a>
          ) : (
            <div
              key={i}
              className="flex aspect-square flex-col items-center justify-center gap-1.5 rounded-lg border-[0.5px] border-[#18181B] bg-[#18181B] text-[#71717B]"
            >
              <LockIcon />
              <span className="font-sans text-[12px] uppercase">{p.label} · not uploaded</span>
            </div>
          ),
        )}
      </div>
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="font-sans text-[12px] uppercase text-[#71717B]">{children}</p>;
}

function CloseoutDetailPanel({
  detail,
  busy,
  canDecide,
  onDecide,
}: {
  detail: HrCloseoutDetail;
  busy: boolean;
  canDecide: boolean;
  onDecide: (decision: Decision) => void;
}) {
  const open = detail.status === "PENDING" || detail.status === "HELD";
  return (
    <div className="flex min-h-full flex-col">
      <div className="space-y-5 p-4 sm:p-5">
        <div>
          <h2 className="font-sans text-[14px] font-[590] uppercase text-[#E4E4E7]">
            {detail.headerLabel}
          </h2>
          <p className="mt-2 font-sans text-[12px] uppercase text-[#71717B]">
            Service date: {detail.serviceDateLabel} · Submitted by:{" "}
            {detail.submittedBy} · Submitted: {detail.submittedAtLabel}
            {detail.avgDistanceMi != null ? ` · Clock-in ${detail.avgDistanceMi.toFixed(1)} mi from site` : ""}
          </p>
        </div>

        <div>
          <SectionLabel>Technician Notes</SectionLabel>
          {detail.submissionNote ? (
            <p className="whitespace-pre-wrap font-sans text-[12px] text-[#E4E4E7]">{detail.submissionNote}</p>
          ) : (
            <Empty>No notes</Empty>
          )}
        </div>

        {detail.decisionNote ? (
          <div>
            <SectionLabel>
              Reviewer Note{detail.decidedByName ? ` · ${detail.decidedByName}` : ""}
            </SectionLabel>
            <p className="whitespace-pre-wrap font-sans text-[12px] text-[#E4E4E7]">{detail.decisionNote}</p>
          </div>
        ) : null}

        {/* A corrected closeout keeps what was sent before and why it came back. */}
        {detail.rounds && detail.rounds.length > 1 ? (
          <div>
            <SectionLabel>Rounds</SectionLabel>
            <ol className="space-y-1.5 font-sans text-[12px] text-[#E4E4E7]">
              {detail.rounds.map((step) => (
                <li key={step.id}>
                  {ROUND_WORDS[step.action] ?? "Changed"}
                  {step.round ? `, round ${step.round}` : ""} · {personCase(step.by)} · {formatYardDateTime(step.at)}
                  {step.note ? <span className="block whitespace-pre-wrap text-[#A1A1AA]">{step.note}</span> : null}
                </li>
              ))}
            </ol>
          </div>
        ) : null}

        {detail.flags.length > 0 ? (
          <div>
            <div className="mb-2 flex items-center gap-2 text-[#CAC897]">
              <WarnIcon />
              <SectionLabel>Auto-Flagged</SectionLabel>
            </div>
            <div className="space-y-2">
              {detail.flags.map((f, i) => (
                <div
                  key={i}
                  className="rounded-lg border-[0.5px] border-[#CAC897]/35 bg-[#2A2618] px-3 py-2.5 font-sans text-[12px] uppercase text-[#CAC897]"
                >
                  {f.message}
                </div>
              ))}
            </div>
          </div>
        ) : null}

        <div>
          <SectionLabel>Time Summary</SectionLabel>
          {detail.timeRows.length === 0 ? (
            <Empty>No time entries on this job</Empty>
          ) : (
          <div className="overflow-x-auto rounded-lg border-[0.5px] border-[#18181B]">
            <table className="w-full">
              <thead>
                <tr className="border-b-[0.5px] border-[#18181B] bg-[#161616]">
                  {["Technician", "Clocked", "Billable", "Non-Billable"].map(
                    (h) => (
                      <th
                        key={h}
                        className="px-3 py-2 text-left font-sans text-[12px] font-normal uppercase text-[#71717B]"
                      >
                        {h}
                      </th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                {detail.timeRows.map((row, i) => (
                  <tr
                    key={i}
                    className="border-b-[0.5px] border-[#18181B] last:border-0"
                  >
                    <td className="px-3 py-2 font-sans text-[12px] uppercase text-[#E4E4E7]">
                      {row.technician}
                    </td>
                    <td className="px-3 py-2 font-sans text-[12px] uppercase text-[#C8C8C8]">
                      {row.clocked.toFixed(1)} H
                    </td>
                    <td className="px-3 py-2 font-sans text-[12px] uppercase text-[#C8C8C8]">
                      {hours(row.billable)}
                    </td>
                    <td className="px-3 py-2 font-sans text-[12px] uppercase text-[#C8C8C8]">
                      {hours(row.nonBillable)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          )}
        </div>

        {detail.travel?.length ? (
          <div>
            <SectionLabel>Mileage and extra costs</SectionLabel>
            <ul className="space-y-2">
              {detail.travel.map((person) => (
                <li key={person.id} className="rounded-lg border-[0.5px] border-[#18181B] bg-[#161616] px-3 py-2.5 font-sans text-[12px] uppercase text-[#E4E4E7]">
                  <div className="flex items-center justify-between gap-3">
                    <span>{person.technician}</span>
                    <span className="shrink-0">{person.mileage == null ? "Miles not entered" : `${person.mileage.toLocaleString("en-US")} mi`}</span>
                  </div>
                  {(person.extraCosts ?? []).map((cost, i) => (
                    <div key={i} className="mt-1 flex items-center justify-between gap-3 text-[#C8C8C8]">
                      <span className="min-w-0 break-words">{cost.item}</span>
                      <span className="shrink-0">{money(cost.amount)}</span>
                    </div>
                  ))}
                </li>
              ))}
            </ul>
            <p className="mt-2 font-sans text-[12px] text-[#A1A1AA]">Entered on the phone. Not billed by itself: add it to the sales ticket to bill it.</p>
          </div>
        ) : null}

        <div>
          <SectionLabel>Required Forms</SectionLabel>
          {detail.forms.length === 0 ? <Empty>No required forms set for this job</Empty> : null}
          <div className="grid gap-2 sm:grid-cols-2">
            {detail.forms.map((form, i) => {
              const ok = form.status === "SUBMITTED";
              return (
                <div
                  key={i}
                  className="flex items-center gap-2 rounded-lg border-[0.5px] border-[#18181B] bg-[#161616] px-3 py-2"
                >
                  <span
                    className={cn(
                      "h-2 w-2 shrink-0 rounded-full",
                      ok ? "bg-[#22C55E]" : "bg-[#EF4444]",
                    )}
                  />
                  <span className="font-sans text-[12px] uppercase text-[#E4E4E7]">
                    {form.name}
                  </span>
                  <span className={cn("ml-auto font-sans text-[12px] uppercase", ok ? "text-[#22C55E]" : "text-[#EF4444]")}>
                    {ok ? "Submitted" : "Missing"}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        <PhotoSection title="Photos" photos={detail.photos.filter((photo) => !photo.locked)} empty="No photos on this job" />
        <PhotoSection title="Signatures" photos={detail.photos.filter((photo) => photo.locked)} empty="No signatures" />

        <div>
          <SectionLabel>Sales Ticket</SectionLabel>
          <div className="overflow-hidden rounded-lg border-[0.5px] border-[#18181B]">
            <table className="w-full">
              <thead>
                <tr className="border-b-[0.5px] border-[#18181B] bg-[#161616]">
                  {["Line Item", "Hours / Qty", "Total"].map((h) => (
                    <th
                      key={h}
                      className={cn(
                        "px-3 py-2 font-sans text-[12px] font-normal uppercase text-[#71717B]",
                        h === "Total" ? "text-right" : "text-left",
                      )}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {detail.salesLines.length === 0 ? (
                  <tr>
                    <td colSpan={3} className="px-3 py-2 font-sans text-[12px] uppercase text-[#71717B]">
                      No sales ticket on this job
                    </td>
                  </tr>
                ) : null}
                {detail.salesLines.map((line, i) => (
                  <tr
                    key={i}
                    className="border-b-[0.5px] border-[#18181B] last:border-0"
                  >
                    <td className="px-3 py-2 font-sans text-[12px] uppercase text-[#E4E4E7]">
                      {line.item}
                    </td>
                    <td className="px-3 py-2 font-sans text-[12px] uppercase text-[#C8C8C8]">
                      {line.hoursLabel}
                    </td>
                    <td className="px-3 py-2 text-right font-sans text-[12px] uppercase text-[#E4E4E7]">
                      {line.totalLabel}
                    </td>
                  </tr>
                ))}
                <tr className="bg-[#161616]">
                  <td
                    colSpan={2}
                    className="px-3 py-2 text-right font-sans text-[12px] font-normal uppercase text-[#71717B]"
                  >
                    Total
                  </td>
                  <td className="px-3 py-2 text-right font-sans text-[12px] font-[590] uppercase text-[#E4E4E7]">
                    {detail.salesTotalLabel}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div>
          <SectionLabel>Purchase Orders</SectionLabel>
          {detail.purchaseOrders.length === 0 ? <Empty>No purchase orders on this job</Empty> : null}
          <ul className="space-y-2">
            {detail.purchaseOrders.map((po, i) => (
              <li
                key={i}
                className="flex items-center justify-between gap-3 rounded-lg border-[0.5px] border-[#18181B] bg-[#161616] px-3 py-2.5"
              >
                <span
                  className={cn(
                    "font-sans text-[12px] uppercase",
                    po.overThreshold ? "text-[#CAC897]" : "text-[#E4E4E7]",
                  )}
                >
                  {po.code} · {po.label}
                </span>
                <span
                  className={cn(
                    "shrink-0 font-sans text-[12px] uppercase",
                    po.overThreshold ? "text-[#CAC897]" : "text-[#C8C8C8]",
                  )}
                >
                  {po.amountLabel}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="mt-auto flex flex-col gap-3 border-t-[0.5px] border-[#18181B] px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <p className="font-sans text-[12px] uppercase text-[#71717B]">
          {canDecide && open ? "Keyboard: A = Accept · R = Return · H = Hold (each asks to confirm) · ↑↓ to move" : "↑↓ to move"}
        </p>
        {canDecide && open ? (
          <div className="flex flex-wrap justify-end gap-2">
            <DashboardToolbarButton disabled={busy} onClick={() => onDecide("RETURN")}>
              Return for Correction
            </DashboardToolbarButton>
            {detail.status !== "HELD" ? (
              <DashboardToolbarButton disabled={busy} onClick={() => onDecide("HOLD")}>
                Hold
              </DashboardToolbarButton>
            ) : null}
            <PayrollPrimaryButton disabled={busy} onClick={() => onDecide("ACCEPT")}>
              Accept
            </PayrollPrimaryButton>
          </div>
        ) : null}
      </div>
    </div>
  );
}
