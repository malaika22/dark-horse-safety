"use client";

import * as React from "react";
import Link from "next/link";
import {
  DashboardBadge,
  DashboardToolbarButton,
  Dialog,
  DialogTitle,
  SheetContent,
} from "@dark-horse-safety/ui";
import { crmApi, type CrmTask } from "@/lib/crm-api";
import { toastApiError, toastSuccess } from "@/lib/toast";

function userShort(
  user?: {
    firstName?: string | null;
    lastName?: string | null;
    email?: string | null;
  } | null,
) {
  if (!user) return "—";
  const first = (user.firstName ?? "").trim();
  const last = (user.lastName ?? "").trim();
  if (first && last) return `${first.charAt(0)}. ${last}`.toUpperCase();
  return (last || first || user.email || "—").toUpperCase();
}

function formatDueFull(iso?: string | null) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const date = d
    .toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    })
    .toUpperCase();
  let h = d.getHours();
  const m = d.getMinutes();
  const am = h < 12;
  const h12 = h % 12 || 12;
  const mm = m === 0 ? "" : `:${String(m).padStart(2, "0")}`;
  return `${date} · ${h12}${mm}${am ? "A" : "P"}`;
}

function overdueByLabel(iso?: string | null, displayStatus?: string) {
  if (!iso || displayStatus !== "OVERDUE") return null;
  const due = new Date(iso);
  if (Number.isNaN(due.getTime())) return null;
  const days = Math.max(
    1,
    Math.floor((Date.now() - due.getTime()) / 86_400_000),
  );
  return `Overdue by ${days} day${days === 1 ? "" : "s"}`;
}

function formatCreatedFrom(task: CrmTask) {
  const sa = task.salesActivity;
  if (!sa) return null;
  const parts = [sa.activityCode];
  if (sa.type) parts.push(sa.type);
  if (sa.activityAt) {
    const d = new Date(sa.activityAt);
    if (!Number.isNaN(d.getTime())) {
      parts.push(
        d
          .toLocaleDateString("en-US", { month: "short", day: "numeric" })
          .replace(",", ""),
      );
    }
  }
  return parts.join(" · ");
}

function DetailRow({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-4 border-b-[0.5px] border-[#27272A] py-3 last:border-b-0">
      <span className="shrink-0 font-sans text-[12px] uppercase text-[#71717B]">
        {label}
      </span>
      <div className="min-w-0 max-w-[65%] text-right font-sans text-[13px] uppercase text-[#E4E4E7]">
        {children}
      </div>
    </div>
  );
}

export function TaskDetailsDrawer({
  open,
  taskId,
  onClose,
  onCompleted,
}: {
  open: boolean;
  taskId: string | null;
  onClose: () => void;
  onCompleted?: () => void;
}) {
  const [task, setTask] = React.useState<CrmTask | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (!open || !taskId) {
      setTask(null);
      return;
    }
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const res = await crmApi.getTask(taskId);
        if (!cancelled) setTask(res.data);
      } catch (err) {
        toastApiError(err);
        if (!cancelled) setTask(null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, taskId]);

  const status = task?.displayStatus ?? task?.status ?? "OPEN";
  const overdueHint = overdueByLabel(task?.dueAt, status);
  const createdFrom = task ? formatCreatedFrom(task) : null;
  const quoteLabel = task?.quote
    ? `${task.quote.quoteNumber}${
        task.quote.revision != null ? ` (V${task.quote.revision})` : ""
      }`
    : "—";

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetContent className="max-w-[420px]">
        <div className="flex shrink-0 items-center justify-between gap-3 border-b-[0.5px] border-[#27272A] px-5 py-4">
          <DialogTitle className="font-sans text-[13px] font-normal uppercase text-[#E4E4E7]">
            Task Details
          </DialogTitle>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#E4E4E7] transition-colors hover:bg-[#27272A]"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
              <path
                d="M6 6l12 12M18 6L6 18"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-2 scrollbar-hidden">
          {loading && !task ? (
            <p className="py-8 font-sans text-[13px] uppercase text-[#71717B]">
              Loading…
            </p>
          ) : !task ? (
            <p className="py-8 font-sans text-[13px] uppercase text-[#71717B]">
              Task not found
            </p>
          ) : (
            <>
              <DetailRow label="Task ID">{task.code}</DetailRow>
              <DetailRow label="Title">{task.title}</DetailRow>
              <DetailRow label="Type">{task.taskType}</DetailRow>
              <DetailRow label="Status">
                <DashboardBadge
                  variant={status === "OVERDUE" ? "error" : status === "COMPLETE" ? "success" : "neutral"}
                  pill
                >
                  {status}
                </DashboardBadge>
              </DetailRow>
              <DetailRow label="Priority">
                <DashboardBadge
                  variant={
                    task.priority === "HIGH"
                      ? "error"
                      : task.priority === "LOW"
                        ? "neutral"
                        : "warning"
                  }
                  pill
                >
                  {task.priority}
                </DashboardBadge>
              </DetailRow>
              <DetailRow label="Customer">
                {task.customer?.name ?? "—"}
              </DetailRow>
              <DetailRow label="Assigned To">
                {userShort(task.assignee)}
              </DetailRow>
              <DetailRow label="Due">
                <div className="space-y-1">
                  <p>{formatDueFull(task.dueAt)}</p>
                  {overdueHint ? (
                    <p className="font-sans text-[12px] uppercase text-[#FF6B6B]">
                      {overdueHint}
                    </p>
                  ) : null}
                </div>
              </DetailRow>
              <DetailRow label="Linked Quote">
                <div className="space-y-1">
                  {task.quoteId ? (
                    <Link
                      href={`/crm/quotes/${task.quoteId}`}
                      className="text-[#7EB6FF] underline underline-offset-2"
                      onClick={onClose}
                    >
                      {quoteLabel}
                    </Link>
                  ) : (
                    quoteLabel
                  )}
                  {task.quote ? (
                    <p className="font-sans text-[12px] uppercase leading-snug text-[#71717B]">
                      Pinned to V{task.quote.revision ?? 1}. If the quote is
                      revised, this task keeps referencing that version unless
                      re-pinned.
                    </p>
                  ) : null}
                </div>
              </DetailRow>
              <DetailRow label="Reminder">{task.reminder || "—"}</DetailRow>
              <DetailRow label="Created">
                {task.createdAt
                  ? new Date(task.createdAt)
                      .toLocaleDateString("en-US", {
                        month: "short",
                        day: "numeric",
                        year: "numeric",
                      })
                      .toUpperCase()
                  : "—"}
              </DetailRow>
              <DetailRow label="Created From">
                {task.salesActivityId && createdFrom ? (
                  <Link
                    href={`/crm/sales/${task.salesActivityId}`}
                    className="text-[#7EB6FF] underline underline-offset-2"
                    onClick={onClose}
                  >
                    {createdFrom}
                  </Link>
                ) : (
                  "—"
                )}
              </DetailRow>
              {task.notes ? (
                <div className="border-b-[0.5px] border-[#27272A] py-3 last:border-b-0">
                  <p className="mb-2 font-sans text-[12px] uppercase text-[#71717B]">
                    Notes
                  </p>
                  <p className="font-sans text-[13px] uppercase leading-relaxed text-[#E4E4E7]">
                    {task.notes}
                  </p>
                </div>
              ) : null}
            </>
          )}
        </div>

        <div className="flex shrink-0 items-center justify-between gap-2 border-t-[0.5px] border-[#27272A] px-5 py-4">
          <DashboardToolbarButton onClick={onClose}>Close</DashboardToolbarButton>
          <div className="flex items-center gap-2">
            {task ? (
              <Link href={`/crm/tasks/${task.id}`} onClick={onClose}>
                <DashboardToolbarButton>Edit</DashboardToolbarButton>
              </Link>
            ) : null}
            {task && status !== "COMPLETE" ? (
              <DashboardToolbarButton
                variant="primary"
                disabled={busy}
                onClick={() => {
                  void (async () => {
                    setBusy(true);
                    try {
                      await crmApi.completeTask(task.id);
                      toastSuccess("Task completed");
                      onCompleted?.();
                      onClose();
                    } catch (err) {
                      toastApiError(err);
                    } finally {
                      setBusy(false);
                    }
                  })();
                }}
              >
                Mark Complete
              </DashboardToolbarButton>
            ) : null}
          </div>
        </div>
      </SheetContent>
    </Dialog>
  );
}
