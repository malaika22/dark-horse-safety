"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  DashboardBadge,
  DashboardMenuPopover,
  DashboardModal,
  DashboardStatCell,
  DashboardStatGrid,
  DashboardStatRow,
  DashboardToolbarButton,
  cn,
} from "@dark-horse-safety/ui";
import { crmApi, downloadCsv, type CrmEodReport, type CrmSalesActivity } from "@/lib/crm-api";
import { eodRepLabel, eodSubmittedLate, yardTime } from "@/lib/crm-mappers";
import { addDaysYmd, formatYardDate, formatYardDateTime, yardYmd } from "@/lib/yard-time";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { CrmDetailStateGate } from "@/features/crm/crm-states";
import {
  useSetHeaderActions,
  useSetHeaderBreadcrumb,
} from "@/features/app-shell/header-actions-context";
import {
  useSession,
  sessionDisplayName,
} from "@/features/app-shell/session-context";
import {
  EodRequestDetailModal,
  EodSendReminderModal,
  type EodAttentionItem,
  type RequestDetailPayload,
  type SendReminderPayload,
} from "./eod-flow-modals";
import { repDayActivitiesHref } from "./eod-reports-page";
import { useCanManage } from "@/features/app-shell/managers-only";
import { RecordSkeleton } from "@/features/loading/skeletons";

type ThreadComment = {
  id: string;
  author: string;
  at: string;
  text: string;
};

/** The manager acknowledgement (and approval) the API keeps at the end of the notes. */
type Ack = { by: string; at: string; note?: string | null; approvedBy?: string; approvedAt?: string };

type FollowTask = {
  id: string;
  label: string;
  done: boolean;
  /** The activity's status to go back to when unticked. */
  openStatus: string;
};

function shortName(full?: string | null) {
  if (!full?.trim()) return "—";
  const parts = full.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0]!.toUpperCase();
  return `${parts[0]![0]}. ${parts[parts.length - 1]}`.toUpperCase();
}

function initials(full?: string | null) {
  if (!full?.trim()) return "?";
  const parts = full.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
  }
  return full.slice(0, 2).toUpperCase();
}

/** "SEP 10, 2026": every date here is a yard (Texas) day. */
const fmtLongDate = (iso?: string | null) => formatYardDate(iso).toUpperCase();

/** "6:58 PM" yard time, or "—". */
const fmtTime = (iso?: string | null) => yardTime(iso) || "—";

/** "SEP 10, 2026, 6:58 PM CT" (just the date for a date-only value). */
const fmtStamp = (iso?: string | null) => formatYardDateTime(iso).toUpperCase();

function moneyK(value?: string | number | null) {
  if (value == null || value === "") return "$0";
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n) || n === 0) return "$0";
  if (Math.abs(n) >= 1000) return `$${Math.round(n / 1000)}K`;
  return `$${Math.round(n)}`;
}

/** "of SEP 7 – SEP 11": the Monday–Friday work week of the report's yard day, as on Accountability. */
function weekRangeHint(iso?: string | null) {
  const day = yardYmd(iso);
  if (!day) return "";
  const monday = addDaysYmd(day, -((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7));
  const short = (ymd: string) => formatYardDate(`${ymd}T00:00:00.000Z`, { month: "short", day: "numeric" });
  return `of ${short(monday)} – ${short(addDaysYmd(monday, 4))}`;
}

/** One rep: a user id, or the name of a rep with no login. */
const repKey = (r: CrmEodReport) => r.rep?.id ?? (r.repName?.trim() || null);

function isOnTime(submittedAt?: string | null, reportDate?: string | null) {
  return Boolean(yardTime(submittedAt)) && !eodSubmittedLate(submittedAt, reportDate);
}

function statusVariant(status: string) {
  const s = status.toUpperCase();
  if (s === "SUBMITTED" || s === "COMPLETE") return "success" as const;
  if (s === "PENDING" || s === "NEEDS_REVIEW" || s === "IN_PROGRESS")
    return "warning" as const;
  return "neutral" as const;
}

function Card({
  title,
  trailing,
  children,
  className,
}: {
  title?: string;
  trailing?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "overflow-hidden rounded-lg border-[0.5px] border-[#27272A] bg-panel",
        className,
      )}
    >
      {title ? (
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3.5 sm:px-5">
          <p className="font-sans text-[12px] font-normal uppercase text-[#A1A1AA]">
            {title}
          </p>
          {trailing}
        </div>
      ) : null}
      <div className={cn("px-4 pb-4 sm:px-5", !title && "pt-4 sm:pt-5")}>
        {children}
      </div>
    </div>
  );
}

function MetaPair({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">
        {label}
      </p>
      <p className="mt-1.5 font-sans text-[13px] font-normal uppercase text-[#E4E4E7]">
        {value}
      </p>
    </div>
  );
}

function ChevronNav({
  label,
  value,
  hint,
  onPrev,
  onNext,
  disablePrev,
  disableNext,
}: {
  label: string;
  value: string;
  hint?: string;
  onPrev: () => void;
  onNext: () => void;
  disablePrev?: boolean;
  disableNext?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="font-sans text-[12px] uppercase text-[#A1A1AA]">
        {label}
      </span>
      <div className="inline-flex h-8 items-center overflow-hidden rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B]">
        <button
          type="button"
          aria-label={`Previous ${label}`}
          disabled={disablePrev}
          onClick={onPrev}
          className="inline-flex h-full w-8 items-center justify-center text-[#E4E4E7] transition-colors hover:bg-[#27272A] disabled:opacity-30"
        >
          ‹
        </button>
        <span className="min-w-[120px] px-2 text-center font-sans text-[12px] font-normal uppercase text-[#E4E4E7]">
          {value}
        </span>
        <button
          type="button"
          aria-label={`Next ${label}`}
          disabled={disableNext}
          onClick={onNext}
          className="inline-flex h-full w-8 items-center justify-center text-[#E4E4E7] transition-colors hover:bg-[#27272A] disabled:opacity-30"
        >
          ›
        </button>
      </div>
      {hint ? (
        <span className="font-sans text-[12px] uppercase text-[#A1A1AA]">
          {hint}
        </span>
      ) : null}
    </div>
  );
}

function PipelineRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b-[0.5px] border-[#27272A] py-2.5 last:border-b-0">
      <span className="font-sans text-[12px] uppercase text-[#A1A1AA]">
        {label}
      </span>
      <span className="text-right font-sans text-[13px] font-normal uppercase text-[#E4E4E7]">
        {value}
      </span>
    </div>
  );
}

function avatarTone(seed: string) {
  const tones = [
    "bg-[#5B4B8A] text-[#E8E0FF]",
    "bg-[#1F4B4B] text-[#B8F0F0]",
    "bg-[#4A3A1A] text-[#F5E6B8]",
    "bg-[#3A1515] text-[#FB2C36]",
  ];
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h + seed.charCodeAt(i) * 17) % tones.length;
  return tones[h]!;
}

function parseNotesBlob(raw?: string | null) {
  const text = raw ?? "";
  const comments: ThreadComment[] = [];
  let ack: Ack | null = null;
  let body = text;

  const ackMatch = text.match(/---ACK---\s*(\{[\s\S]*?\})\s*$/m);
  if (ackMatch) {
    try {
      ack = JSON.parse(ackMatch[1]!) as Ack;
    } catch {
      /* ignore */
    }
    body = body.replace(ackMatch[0], "").trim();
  }

  const commentsMatch = body.match(/---COMMENTS---\s*([\s\S]*?)(?=---ACK---|$)/);
  if (commentsMatch) {
    const block = commentsMatch[1] ?? "";
    for (const line of block.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("{")) continue;
      try {
        const c = JSON.parse(trimmed) as ThreadComment;
        if (c.author && c.text) comments.push(c);
      } catch {
        /* ignore */
      }
    }
    body = body.replace(commentsMatch[0], "").trim();
  }

  return { body, comments, ack };
}

function serializeNotesBlob(
  body: string,
  comments: ThreadComment[],
  ack: Ack | null,
) {
  const parts = [body.trim()];
  if (comments.length) {
    parts.push(
      "---COMMENTS---",
      ...comments.map((c) => JSON.stringify(c)),
    );
  }
  if (ack) {
    parts.push("---ACK---", JSON.stringify(ack));
  }
  return parts.filter(Boolean).join("\n");
}

function ClipboardCheckIcon({ className }: { className?: string }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden
      className={className}
    >
      <path
        d="M9 5h6M9 3.5h6A1.5 1.5 0 0116.5 5v1H18a1 1 0 011 1v12a1 1 0 01-1 1H6a1 1 0 01-1-1V7a1 1 0 011-1h1.5V5A1.5 1.5 0 019 3.5z"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      <path
        d="M9 13l2 2 4-4"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** A typed report line; its customer links to the customer record when exactly one matches the name. */
function ReportLine({ line }: { line: NonNullable<CrmEodReport["activityLines"]>[number] }) {
  const name = line.customerName?.trim();
  if (!name) return <>{line.summary}</>;
  const customer = line.customerId ? (
    <Link href={`/crm/accounts/${line.customerId}`} className="underline underline-offset-2 hover:opacity-80">
      {name}
    </Link>
  ) : (
    name
  );
  const at = line.summary.toUpperCase().indexOf(name.toUpperCase());
  // Some lines were saved without their customer (a second customer column on the form): add it back.
  if (at < 0) return <>{line.summary.replace(/[\s|]+$/, "")} | {customer}</>;
  return (
    <>
      {line.summary.slice(0, at)}
      {customer}
      {line.summary.slice(at + name.length)}
    </>
  );
}

function activityLine(a: CrmSalesActivity) {
  const bits = [
    a.activityCode,
    a.type,
    a.customer?.name ?? a.sourceCustomer,
    a.subject,
    a.outcome,
  ]
    .filter(Boolean)
    .map((x) => String(x).toUpperCase());
  return bits.join(" · ");
}

export function EodReportDetailPage({ reportId }: { reportId: string }) {
  const canManage = useCanManage();
  const router = useRouter();
  const { user } = useSession();
  const [detail, setDetail] = React.useState<CrmEodReport | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [reloadKey, setReloadKey] = React.useState(0);
  const [activities, setActivities] = React.useState<CrmSalesActivity[]>([]);
  // Sales activities logged for this rep and day: what "View all" opens.
  const [activitiesTotal, setActivitiesTotal] = React.useState(0);
  const [tasks, setTasks] = React.useState<FollowTask[]>([]);
  const [sameDayReports, setSameDayReports] = React.useState<CrmEodReport[]>([]);
  const [dateNeighbors, setDateNeighbors] = React.useState<{
    prevId?: string;
    nextId?: string;
  }>({});
  const [noteDraft, setNoteDraft] = React.useState("");
  const [approveOpen, setApproveOpen] = React.useState(false);
  const [approveConfirm, setApproveConfirm] = React.useState(false);
  const approveRef = React.useRef<HTMLButtonElement>(null);
  const [moreOpen, setMoreOpen] = React.useState(false);
  const moreRef = React.useRef<HTMLButtonElement>(null);
  const [requestDetailOpen, setRequestDetailOpen] = React.useState(false);
  const [sendReminderOpen, setSendReminderOpen] = React.useState(false);

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setLoadError(null);
      try {
        const res = await crmApi.getEodReport(reportId);
        if (cancelled) return;
        setDetail(res.data);

        const day = yardYmd(res.data.reportDate);
        const repId = repKey(res.data);

        const [actsRes, followRes, dayList, prevList, nextList] =
          await Promise.all([
            repId
              ? crmApi
                  .listSalesActivities({
                    repId,
                    from: day,
                    to: day,
                    pageSize: 50,
                    sort: "activityAt",
                    direction: "asc",
                  })
                  .catch(() => null)
              : Promise.resolve(null),
            repId
              ? crmApi
                  .listSalesActivities({
                    repId,
                    // With the reminders the app sent this rep.
                    automatic: "all",
                    pageSize: 30,
                    sort: "followUpAt",
                    direction: "asc",
                  })
                  .catch(() => null)
              : Promise.resolve(null),
            crmApi
              .listEodReports({
                dateFrom: day,
                dateTo: day,
                pageSize: 100,
                sort: "reportCode",
                direction: "asc",
              })
              .catch(() => null),
            // This rep's report on the nearest earlier and later day.
            crmApi
              .listEodReports({
                ...(repId ? { repId } : {}),
                dateTo: addDaysYmd(day, -1),
                pageSize: 1,
                sort: "reportDate",
                direction: "desc",
              })
              .catch(() => null),
            crmApi
              .listEodReports({
                ...(repId ? { repId } : {}),
                dateFrom: addDaysYmd(day, 1),
                pageSize: 1,
                sort: "reportDate",
                direction: "asc",
              })
              .catch(() => null),
          ]);

        if (cancelled) return;

        const dayActs = actsRes?.data.items ?? [];
        setActivities(dayActs);
        setActivitiesTotal(actsRes?.data.total ?? dayActs.length);

        const followItems = (followRes?.data.items ?? []).filter((a) => {
          if (!a.followUpAt) return false;
          const f = new Date(a.followUpAt);
          const reportDay = new Date(res.data.reportDate);
          if (Number.isNaN(f.getTime()) || Number.isNaN(reportDay.getTime()))
            return false;
          const diff = f.getTime() - reportDay.getTime();
          return diff >= -86_400_000 && diff <= 7 * 86_400_000;
        });

        setTasks(
          followItems.slice(0, 6).map((a) => {
            const status = (a.status || "").toUpperCase();
            return {
              id: a.id,
              label: [
                a.activityCode.replace(/^SA-/i, "TASK-"),
                a.subject || a.customer?.name || "Follow-up",
                a.followUpAt ? `Due ${fmtStamp(a.followUpAt)}` : null,
              ]
                .filter(Boolean)
                .join(" · ")
                .toUpperCase(),
              done: status === "COMPLETE",
              openStatus: status && status !== "COMPLETE" ? status : "OPEN",
            };
          }),
        );

        setSameDayReports(dayList?.data.items ?? []);
        setDateNeighbors({
          prevId: prevList?.data.items[0]?.id,
          nextId: nextList?.data.items[0]?.id,
        });
      } catch (err) {
        toastApiError(err);
        if (!cancelled) {
          setDetail(null);
          setLoadError(
            err instanceof Error ? err.message : "Couldn't load report",
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reportId, reloadKey]);

  const parsed = React.useMemo(
    () => parseNotesBlob(detail?.notes),
    [detail?.notes],
  );

  async function persistNotes(
    body: string,
    comments: ThreadComment[],
    ack: Ack | null,
  ) {
    if (!detail) return;
    const notes = serializeNotesBlob(body, comments, ack);
    const res = await crmApi.updateEodReport(detail.id, { notes });
    setDetail((prev) => (prev ? { ...prev, ...res.data } : res.data));
  }

  async function handleRequestDetail(payload: RequestDetailPayload) {
    if (!detail) return;
    try {
      const res = await crmApi.requestEodDetail(detail.id, payload);
      setDetail((prev) =>
        prev ? { ...prev, ...res.data.report } : res.data.report,
      );
      toastSuccess("Detail request sent");
      setReloadKey((k) => k + 1);
    } catch (err) {
      toastApiError(err);
      throw err;
    }
  }

  async function handleSendReminder(payload: SendReminderPayload) {
    if (!detail) return;
    try {
      const res = await crmApi.remindEodReport(detail.id, {
        message: payload.message,
        viaPush: payload.viaPush,
        viaEmail: payload.viaEmail,
      });
      toastSuccess(res.data.sent ? "Reminder sent" : "Not sent: this rep has no login or email");
      setReloadKey((k) => k + 1);
    } catch (err) {
      toastApiError(err);
      throw err;
    }
  }

  async function handleExportOne() {
    if (!detail) return;
    try {
      const res = await crmApi.exportEodReports({
        ids: detail.id,
        format: "csv",
      });
      if (!res.data.csv) throw new Error("No CSV file");
      downloadCsv(res.data.csv, res.data.filename);
      toastSuccess("Exported");
    } catch (err) {
      toastApiError(err);
    }
  }

  function handleContactRep() {
    if (!detail?.rep?.email) {
      toastApiError(new Error("No email on file for this rep"));
      return;
    }
    window.location.href = `mailto:${detail.rep.email}?subject=${encodeURIComponent(
      `EOD ${detail.reportCode}`,
    )}`;
  }

  async function handleAcknowledge() {
    if (!detail) return;
    try {
      // The API records the signed-in user and the time.
      const res = await crmApi.acknowledgeEodReport(detail.id);
      setDetail((prev) => (prev ? { ...prev, ...res.data } : res.data));
      toastSuccess("Report acknowledged");
    } catch (err) {
      toastApiError(err);
    }
  }

  async function handleApprove(mode: "approve" | "needs_review") {
    if (!detail) return;
    try {
      // Approving goes through acknowledge, which records who approved and when.
      const res =
        mode === "approve"
          ? await crmApi.acknowledgeEodReport(detail.id, { approve: true })
          : await crmApi.updateEodReport(detail.id, { status: "NEEDS_REVIEW" });
      setDetail((prev) => (prev ? { ...prev, ...res.data } : res.data));
      toastSuccess(
        mode === "approve" ? "Report approved" : "Marked needs review",
      );
    } catch (err) {
      toastApiError(err);
    }
  }

  async function handleAddNote() {
    const text = noteDraft.trim();
    if (!text) return;
    try {
      const author = shortName(sessionDisplayName(user));
      const next: ThreadComment[] = [
        ...parsed.comments,
        {
          id: `c-${Date.now()}`,
          author,
          at: new Date().toISOString(),
          text,
        },
      ];
      await persistNotes(parsed.body, next, parsed.ack);
      setNoteDraft("");
      toastSuccess("Note added");
    } catch (err) {
      toastApiError(err);
    }
  }

  /** A follow-up is a sales activity: ticking it marks the activity complete. */
  async function toggleTask(task: FollowTask) {
    const done = !task.done;
    const set = (value: boolean) =>
      setTasks((prev) => prev.map((x) => (x.id === task.id ? { ...x, done: value } : x)));
    set(done);
    try {
      await crmApi.updateSalesActivity(task.id, { status: done ? "COMPLETE" : task.openStatus });
    } catch (err) {
      set(!done);
      toastApiError(err);
    }
  }

  useSetHeaderBreadcrumb(
    detail?.reportCode
      ? `CRM / Customer / EOD Reports / ${detail.reportCode}`
      : "CRM / Customer / EOD Reports / Detail",
  );
  useSetHeaderActions(null, [reportId]);

  if (loading || !detail || loadError) {
    return (
      <CrmDetailStateGate
        loading={loading}
        skeleton={<RecordSkeleton what="the report" look="page" facts={0} tiles={4} left={[6]} right={[3]} columns="lg:grid-cols-3 lg:[&>*:first-child]:col-span-2" />}
        error={loadError}
        missing={!loading && !detail && !loadError}
        missingTitle="Report Not Found"
        missingDescription="This EOD report could not be found or is no longer available."
        onRetry={() => setReloadKey((k) => k + 1)}
      >
        {null}
      </CrmDetailStateGate>
    );
  }

  const repName = eodRepLabel(
    detail.rep
      ? [detail.rep.firstName, detail.rep.lastName].filter(Boolean).join(" ")
      : detail.repName ?? null,
  );
  const onTime = isOnTime(detail.submittedAt, detail.reportDate);
  const submittedLate = Boolean(detail.submittedAt) && !onTime;
  const statusLabel =
    detail.status.toUpperCase() === "COMPLETE"
      ? "Approved"
      : submittedLate && detail.status.toUpperCase() === "SUBMITTED"
        ? "Late"
        : detail.status.replace(/_/g, " ");
  const rawStatus = detail.status.toUpperCase();
  const approved = rawStatus === "COMPLETE";
  const missingReport = rawStatus === "PENDING" || rawStatus === "IN_PROGRESS";
  // Submitted with no time on file is not "not submitted".
  const timing = detail.submittedAt
    ? onTime
      ? "On Time"
      : "Late"
    : rawStatus === "SUBMITTED" || rawStatus === "COMPLETE"
      ? "Submit time not on file"
      : "Not Submitted";

  const emails = activities.filter((a) => a.type === "EMAIL").length;
  const calls =
    detail.callsCount ??
    activities.filter((a) => a.type === "CALL").length;
  const visits =
    detail.visitsCount ??
    activities.filter((a) => a.type === "VISIT").length;
  const meetings =
    detail.meetingsCount ??
    activities.filter((a) => a.type === "MEETING").length;
  const totalActs = detail.activitiesCount ?? activities.length;
  const reportLines = (detail.activityLines ?? []).filter((l) => l.summary.trim());

  const eodNotes = parsed.body || "No end-of-day notes.";

  const nextDayPlan =
    detail.nextDayPlan?.trim() ||
    (tasks.length ? `${tasks.length} Follow-Ups` : "—");

  // Rep ‹ › moves between reps on this day (a rep's first report), not between one rep's reports.
  const dayReps = sameDayReports.filter(
    (r, i) => sameDayReports.findIndex((x) => repKey(x)?.toUpperCase() === repKey(r)?.toUpperCase()) === i,
  );
  const dayIdx = Math.max(
    0,
    dayReps.findIndex((r) => repKey(r)?.toUpperCase() === repKey(detail)?.toUpperCase()),
  );
  const repHint =
    dayReps.length > 0
      ? `${dayIdx + 1} of ${dayReps.length} rep${dayReps.length === 1 ? "" : "s"}`
      : undefined;

  const defaultComments: ThreadComment[] = parsed.comments;

  const openTasks = tasks.filter((t) => !t.done).length;

  const activitiesHref = repDayActivitiesHref(repKey(detail), yardYmd(detail.reportDate));
  const detailReminderItems: EodAttentionItem[] = [
    {
      id: detail.id,
      kind: !detail.submittedAt ? "missing" : "late",
      repName,
      dateLabel: fmtLongDate(detail.reportDate),
      detail: !detail.submittedAt
        ? "Missing report"
        : `Submitted ${fmtTime(detail.submittedAt)}`,
      selectedByDefault: true,
      noLogin: !detail.rep,
    },
  ];

  return (
    <div className="space-y-5 overflow-x-hidden bg-shell p-5">
      {/* Title + actions */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <h1 className="font-sans text-[18px] font-[590] uppercase leading-none text-[#E4E4E7] md:text-[22px]">
          Eod Report · {detail.reportCode}
        </h1>
        <div className="flex flex-wrap items-center gap-2">
          {canManage ? (
            <>
              <DashboardToolbarButton
                onClick={() => setRequestDetailOpen(true)}
                disabled={!detail.rep}
                title={detail.rep ? undefined : "This rep has no login or email, so a request can't reach them"}
              >
                Request Detail
              </DashboardToolbarButton>
              <DashboardToolbarButton
                ref={approveRef}
                variant="primary"
                leftIcon={<ClipboardCheckIcon className="shrink-0" />}
                showChevron
                onClick={() => setApproveOpen((o) => !o)}
              >
                {approved ? "Approved" : "Approve"}
              </DashboardToolbarButton>
            </>
          ) : null}
          <DashboardMenuPopover
            open={approveOpen}
            onClose={() => setApproveOpen(false)}
            anchorRef={approveRef}
            align="right"
            items={[
              ...(approved
                ? []
                : [
                    {
                      id: "approve",
                      label: "Approve Report",
                      onSelect: () => setApproveConfirm(true),
                    },
                  ]),
              {
                id: "review",
                label: "Needs Review",
                onSelect: () => void handleApprove("needs_review"),
              },
            ]}
          />
          <DashboardToolbarButton
            ref={moreRef}
            showChevron
            onClick={() => setMoreOpen((o) => !o)}
          >
            More
          </DashboardToolbarButton>
          <DashboardMenuPopover
            open={moreOpen}
            onClose={() => setMoreOpen(false)}
            anchorRef={moreRef}
            align="right"
            className="min-w-[240px]"
            items={[
              {
                id: "activities",
                label: "View Reps Activities That Day",
                onSelect: () => router.push(activitiesHref),
              },
              // A reminder is for a report not in yet; acknowledging is once.
              ...(canManage && missingReport
                ? [
                    {
                      id: "reminder",
                      label: "Send Reminder",
                      onSelect: () => setSendReminderOpen(true),
                    },
                  ]
                : []),
              ...(!canManage || parsed.ack
                ? []
                : [
                    {
                      id: "ack",
                      label: "Acknowledge",
                      onSelect: () => void handleAcknowledge(),
                    },
                  ]),
              {
                id: "contact",
                label: "Contact Rep",
                onSelect: handleContactRep,
              },
              {
                id: "export",
                label: "Export",
                onSelect: () => void handleExportOne(),
              },
            ]}
          />
        </div>
      </div>

      {/* Date / Rep nav */}
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:gap-6">
        <ChevronNav
          label="Date"
          value={fmtLongDate(detail.reportDate)}
          hint={weekRangeHint(detail.reportDate)}
          onPrev={() => {
            if (dateNeighbors.prevId)
              router.push(`/crm/eod-reports/${dateNeighbors.prevId}`);
          }}
          onNext={() => {
            if (dateNeighbors.nextId)
              router.push(`/crm/eod-reports/${dateNeighbors.nextId}`);
          }}
          disablePrev={!dateNeighbors.prevId}
          disableNext={!dateNeighbors.nextId}
        />
        <ChevronNav
          label="Rep"
          value={repName}
          hint={repHint}
          onPrev={() => {
            if (dayIdx > 0 && dayReps[dayIdx - 1]) {
              router.push(`/crm/eod-reports/${dayReps[dayIdx - 1]!.id}`);
            }
          }}
          onNext={() => {
            if (dayIdx < dayReps.length - 1 && dayReps[dayIdx + 1]) {
              router.push(`/crm/eod-reports/${dayReps[dayIdx + 1]!.id}`);
            }
          }}
          disablePrev={dayIdx <= 0}
          disableNext={dayIdx >= dayReps.length - 1}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        <DashboardBadge
          variant={
            submittedLate ? "warning" : statusVariant(detail.status)
          }
        >
          {statusLabel}
        </DashboardBadge>
        <span className="font-sans text-[12px] uppercase text-[#A1A1AA]">
          {repName} · {fmtLongDate(detail.reportDate)} ·{" "}
          {fmtTime(detail.submittedAt)} · {timing}
        </span>
      </div>

      {/* KPI row */}
      <DashboardStatGrid>
        <DashboardStatRow columns={4}>
          <DashboardStatCell
            title="Activities"
            value={String(totalActs ?? 0)}
            icon="lightning"
          />
          <DashboardStatCell
            title="Calls"
            value={String(calls ?? 0)}
            icon="document"
          />
          <DashboardStatCell
            title="Visits"
            value={String(visits ?? 0)}
            icon="time"
          />
          <DashboardStatCell
            title="Meetings"
            value={String(meetings ?? 0)}
            icon="folder"
          />
        </DashboardStatRow>
      </DashboardStatGrid>

      {/* Main grid */}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <div className="mb-5 flex items-center gap-3">
              <div
                className={cn(
                  "flex h-12 w-12 shrink-0 items-center justify-center rounded-full font-sans text-[13px] font-normal",
                  avatarTone(repName),
                )}
              >
                {initials(
                  detail.rep
                    ? [detail.rep.firstName, detail.rep.lastName]
                        .filter(Boolean)
                        .join(" ")
                    : repName,
                )}
              </div>
              <div className="min-w-0">
                <p className="font-sans text-[14px] font-normal uppercase text-[#E4E4E7]">
                  {repName}
                </p>
                <p className="mt-1 font-sans text-[12px] uppercase text-[#A1A1AA]">
                  {fmtLongDate(detail.reportDate)}
                </p>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3">
              <MetaPair label="Submitted" value={fmtTime(detail.submittedAt)} />
              <MetaPair label="Total Activities" value={String(totalActs)} />
              <MetaPair label="Meetings" value={String(meetings)} />
              <MetaPair label="Emails" value={String(emails)} />
              <MetaPair label="Calls" value={String(calls)} />
              <MetaPair label="Visits" value={String(visits)} />
            </div>
          </Card>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Card title="Activities Today">
              {activities.length === 0 && reportLines.length > 0 ? (
                // Reps with no login: the activities are the lines typed on the report.
                <ul className="space-y-2.5">
                  {reportLines.map((l) => (
                    <li
                      key={l.id}
                      className="font-sans text-[12px] uppercase leading-relaxed text-[#E4E4E7]"
                    >
                      <ReportLine line={l} />
                    </li>
                  ))}
                </ul>
              ) : activities.length === 0 ? (
                <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">
                  {totalActs > 0
                    ? `${totalActs} counted · no activity detail on file`
                    : "No activities logged"}
                </p>
              ) : (
                <ul className="space-y-2.5">
                  {activities.slice(0, 5).map((a) => (
                    <li key={a.id}>
                      <Link
                        href={`/crm/sales/${a.id}`}
                        className="font-sans text-[12px] uppercase leading-relaxed text-[#E4E4E7] underline underline-offset-2 hover:opacity-80"
                      >
                        {activityLine(a)}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
              {/* The count is what the Sales page will list for this rep and day; typed report lines aren't there. */}
              {activitiesTotal > 0 ? (
                <button
                  type="button"
                  onClick={() => router.push(activitiesHref)}
                  className="mt-4 font-sans text-[12px] font-normal uppercase text-[#E4E4E7] underline underline-offset-2 hover:opacity-80"
                >
                  View All {activitiesTotal} {activitiesTotal === 1 ? "Activity" : "Activities"} →
                </button>
              ) : null}
            </Card>

            <Card title="End-Of-Day Notes">
              <p className="font-sans text-[13px] uppercase leading-relaxed text-[#E4E4E7]">
                {eodNotes}
              </p>
            </Card>
          </div>

          <Card
            title={`Follow-Up Tasks · ${tasks.length}${
              !tasks.length
                ? ""
                : openTasks === 0
                  ? " · All Done"
                  : openTasks === tasks.length
                    ? " · All Open"
                    : ` · ${openTasks} Open`
            }`}
          >
            {tasks.length === 0 ? (
              <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">
                No follow-up tasks
              </p>
            ) : (
              <ul className="space-y-2.5">
                {tasks.map((t) => (
                  <li
                    key={t.id}
                    className="flex flex-wrap items-center justify-between gap-3"
                  >
                    <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5">
                      <input
                        type="checkbox"
                        checked={t.done}
                        onChange={() => void toggleTask(t)}
                        className="mt-0.5 h-4 w-4 shrink-0 rounded border-[#27272A] bg-[#18181B]"
                      />
                      <span
                        className={cn(
                          "font-sans text-[12px] uppercase leading-relaxed",
                          t.done
                            ? "text-[#A1A1AA] line-through"
                            : "text-[#E4E4E7]",
                        )}
                      >
                        {t.label}
                      </span>
                    </label>
                    <DashboardBadge
                      variant={t.done ? "success" : "info"}
                    >
                      {t.done ? "Done" : "Open"}
                    </DashboardBadge>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {detail.formDetails?.length ? (
            <Card title="From The Client's Form">
              {detail.formDetails.map((row) => (
                <PipelineRow key={row.label} label={row.label} value={row.value} />
              ))}
            </Card>
          ) : null}
        </div>

        <div className="space-y-4">
          <Card title="Pipeline">
            <PipelineRow
              label="Quotes Sent"
              value={String(detail.quotesSent ?? detail.quotesNote ?? 0)}
            />
            <PipelineRow
              label="Added By This Rep"
              value={moneyK(detail.pipelineValue)}
            />
            <PipelineRow
              label="Closed Today"
              value={moneyK(detail.closedToday)}
            />
            <PipelineRow label="Next-Day Plan" value={String(nextDayPlan)} />
          </Card>

          <Card title="Notes">
            <ul className="space-y-4">
              {defaultComments.length === 0 ? (
                <li className="font-sans text-[12px] uppercase text-[#A1A1AA]">
                  No manager notes yet
                </li>
              ) : null}
              {defaultComments.map((c) => (
                <li key={c.id} className="flex gap-3">
                  <div
                    className={cn(
                      "flex h-9 w-9 shrink-0 items-center justify-center rounded-full font-sans text-[12px] font-normal",
                      avatarTone(c.author),
                    )}
                  >
                    {initials(c.author)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline gap-2">
                      <span className="font-sans text-[13px] font-normal uppercase text-[#E4E4E7]">
                        {shortName(c.author)}
                      </span>
                      <span className="font-sans text-[12px] uppercase text-[#A1A1AA]">
                        {fmtStamp(c.at)}
                      </span>
                    </div>
                    <p className="mt-1.5 font-sans text-[12px] uppercase leading-relaxed text-[#C8C8C8]">
                      {c.text}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
            <div className="mt-4 space-y-2">
              <textarea
                value={noteDraft}
                onChange={(e) => setNoteDraft(e.target.value)}
                rows={2}
                aria-label="Add a note"
                className="w-full rounded-lg border-0 bg-[#18181B] px-3 py-2 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none placeholder:text-[#A1A1AA]"
                placeholder="Add a note…"
              />
              <DashboardToolbarButton
                variant="primary"
                disabled={!noteDraft.trim()}
                onClick={() => void handleAddNote()}
              >
                Add Note
              </DashboardToolbarButton>
            </div>
          </Card>

          <Card title="Manager Acknowledgement">
            <DashboardToolbarButton
              className="h-11 w-full justify-center"
              disabled={!canManage || Boolean(parsed.ack)}
              onClick={() => void handleAcknowledge()}
            >
              {parsed.ack ? "Acknowledged" : "Acknowledge Report"}
            </DashboardToolbarButton>
            <p className="mt-3 text-center font-sans text-[12px] uppercase text-[#A1A1AA]">
              {parsed.ack
                ? `Acknowledged by ${shortName(parsed.ack.by)} · ${fmtStamp(parsed.ack.at)}`
                : "Not Yet Acknowledged"}
            </p>
            {parsed.ack?.approvedBy ? (
              <p className="mt-1 text-center font-sans text-[12px] uppercase text-[#A1A1AA]">
                Approved by {shortName(parsed.ack.approvedBy)} · {fmtStamp(parsed.ack.approvedAt)}
              </p>
            ) : null}
          </Card>
        </div>
      </div>

      <DashboardModal
        open={approveConfirm}
        onClose={() => setApproveConfirm(false)}
        title={`Approve ${detail.reportCode}?`}
        footer={
          <>
            <DashboardToolbarButton onClick={() => setApproveConfirm(false)}>Cancel</DashboardToolbarButton>
            <DashboardToolbarButton
              variant="primary"
              onClick={() => {
                setApproveConfirm(false);
                void handleApprove("approve");
              }}
            >
              Approve Report
            </DashboardToolbarButton>
          </>
        }
      >
        <p className="font-sans text-[13px] uppercase leading-relaxed text-[#A1A1AA]">
          {repName} · {fmtLongDate(detail.reportDate)}. The report is marked approved with your name and the time.
        </p>
      </DashboardModal>

      <EodRequestDetailModal
        open={requestDetailOpen}
        onClose={() => setRequestDetailOpen(false)}
        reportCode={detail.reportCode}
        onSend={handleRequestDetail}
      />

      <EodSendReminderModal
        open={sendReminderOpen}
        onClose={() => setSendReminderOpen(false)}
        items={detailReminderItems}
        onSend={handleSendReminder}
      />
    </div>
  );
}
