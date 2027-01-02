"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  DashboardBadge,
  DashboardPanel,
  DashboardToolbarButton,
  useConfirm,
  type DashboardSelectOption,
} from "@dark-horse-safety/ui";
import { crmApi, type CrmTask } from "@/lib/crm-api";
import { assetUrl } from "@/lib/api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { formatYardDateTime, yardDateTimeToIso } from "@/lib/yard-time";
import { useCanManage } from "@/features/app-shell/managers-only";
import { CreateTaskModal, type CreateTaskFormPayload } from "@/features/crm/create-task-modals";
import { CrmDetailStateGate } from "@/features/crm/crm-states";
import {
  useSetHeaderActions,
  useSetHeaderBreadcrumb,
} from "@/features/app-shell/header-actions-context";
import { TaskDetailsDrawer } from "@/features/crm/task-details-drawer";
import { HeadingBones, PanelBones, Skeleton } from "@/features/loading/skeletons";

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

/** Yard time, like every other time in the app; never the reader's own clock. */
function formatDueFull(iso?: string | null) {
  return formatYardDateTime(iso).toUpperCase() || "—";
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

export function TaskDetailPage({ taskId }: { taskId: string }) {
  const [task, setTask] = React.useState<CrmTask | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [reloadKey, setReloadKey] = React.useState(0);
  const [busy, setBusy] = React.useState(false);
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  const [editOpen, setEditOpen] = React.useState(false);
  const [reps, setReps] = React.useState<DashboardSelectOption[]>([]);
  const [confirm, confirmDialog] = useConfirm();
  const canManage = useCanManage();
  const router = useRouter();

  const openEdit = () => {
    setEditOpen(true);
    if (reps.length) return;
    crmApi.lookupReps().then(
      ({ data }) => setReps(data.map((rep) => ({ value: rep.id, label: [rep.firstName, rep.lastName].filter(Boolean).join(" ") || rep.email || "" }))),
      toastApiError,
    );
  };

  async function saveTask(form: CreateTaskFormPayload) {
    if (!task) return;
    setBusy(true);
    try {
      let file: { url: string; fileName: string } | undefined;
      if (form.file) {
        if (form.file.size > 8 * 1024 * 1024) throw new Error("The file is over 8 MB");
        const picked = form.file;
        const contentBase64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(reader.error ?? new Error("Could not read the file"));
          reader.readAsDataURL(picked);
        });
        file = (await crmApi.uploadFile({ folder: "tasks", fileName: picked.name, mimeType: picked.type || undefined, contentBase64 })).data;
      }
      const type = form.taskType.trim();
      const notes = form.notes.trim();
      // A new task is named after its notes, or its type: the name follows while nobody named it otherwise.
      const ownTitle = task.title !== (task.notes?.trim() || task.taskType);
      await crmApi.updateTask(taskId, {
        taskType: type,
        ...(ownTitle ? {} : { title: (notes || type).slice(0, 200) }),
        priority: form.priority,
        dueAt: yardDateTimeToIso(`${form.dueDate}T${form.dueTime || "10:00"}`),
        reminder: form.reminder === "NONE" ? "" : form.reminder,
        notes,
        relatedLabel: form.relatedTo.trim(),
        assigneeId: form.assignedTo,
        ...(file ? { attachmentUrl: file.url, attachmentFileName: file.fileName } : {}),
      });
      toastSuccess("Task saved");
      setEditOpen(false);
      setReloadKey((k) => k + 1);
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  async function deleteTask() {
    if (!task || !(await confirm(`Delete task ${task.code}?`, { confirmLabel: "Delete task", destructive: true }))) return;
    setBusy(true);
    try {
      await crmApi.archiveTask(taskId);
      toastSuccess("Task deleted");
      router.push(task.salesActivityId ? `/crm/sales/${task.salesActivityId}` : "/crm/sales");
    } catch (err) {
      toastApiError(err);
      setBusy(false);
    }
  }

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await crmApi.getTask(taskId);
        if (!cancelled) setTask(res.data);
      } catch (err) {
        toastApiError(err);
        if (!cancelled) {
          setTask(null);
          setError(err instanceof Error ? err.message : "Couldn't load task");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [taskId, reloadKey]);

  useSetHeaderBreadcrumb(
    task?.code ? `CRM / Sales / Tasks / ${task.code}` : "CRM / Sales / Tasks",
  );

  useSetHeaderActions(
    task ? (
      <>
        <DashboardToolbarButton onClick={() => setDrawerOpen(true)}>
          Details
        </DashboardToolbarButton>
        <DashboardToolbarButton onClick={openEdit}>Edit</DashboardToolbarButton>
        {canManage ? <DashboardToolbarButton disabled={busy} onClick={() => void deleteTask()}>Delete</DashboardToolbarButton> : null}
        {task.salesActivityId ? (
          <Link href={`/crm/sales/${task.salesActivityId}`}>
            <DashboardToolbarButton>View Activity</DashboardToolbarButton>
          </Link>
        ) : null}
        {task.displayStatus !== "COMPLETE" && task.status !== "COMPLETE" ? (
          <DashboardToolbarButton
            variant="primary"
            disabled={busy}
            onClick={() => {
              void (async () => {
                setBusy(true);
                try {
                  await crmApi.completeTask(taskId);
                  toastSuccess("Task completed");
                  setReloadKey((k) => k + 1);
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
      </>
    ) : null,
    [task, taskId, busy, canManage, reps.length],
  );

  if (loading || !task || error) {
    return (
      <CrmDetailStateGate
        loading={loading}
        skeleton={
          <Skeleton what="the task" look="page" className="space-y-4">
            <HeadingBones />
            <PanelBones icon={false} lines={7} className="sm:p-5" />
          </Skeleton>
        }
        error={error}
        missing={!loading && !task && !error}
        missingTitle="Task Not Found"
        missingDescription="This task could not be found or is no longer available."
        onRetry={() => setReloadKey((k) => k + 1)}
      >
        {null}
      </CrmDetailStateGate>
    );
  }

  const status = task.displayStatus ?? task.status;
  const overdueHint = overdueByLabel(task.dueAt, status);
  const quoteLabel = task.quote
    ? `${task.quote.quoteNumber}${
        task.quote.revision != null ? ` (V${task.quote.revision})` : ""
      }`
    : "—";

  return (
    <div className="space-y-4 overflow-x-hidden bg-shell p-5">
      <div className="flex flex-wrap items-center gap-2">
        <DashboardBadge
          variant={
            status === "OVERDUE"
              ? "error"
              : status === "COMPLETE"
                ? "success"
                : "neutral"
          }
        >
          {status}
        </DashboardBadge>
        <span className="font-sans text-[12px] uppercase text-[#A1A1AA]">
          {task.code} · {task.taskType} · {task.priority}
        </span>
      </div>

      <DashboardPanel className="overflow-hidden p-4 sm:p-5">
        <h1 className="font-sans text-[16px] font-[590] uppercase text-[#E4E4E7]">
          {task.title}
        </h1>
        <div className="mt-5 space-y-0">
          {(
            [
              ["Task ID", task.code],
              ["Type", task.taskType],
              ["Customer", task.customer?.name || "—"],
              ["Assigned To", userShort(task.assignee)],
              ["Due", formatDueFull(task.dueAt)],
              ["Linked Quote", quoteLabel],
              ["Reminder", task.reminder || "—"],
            ] as const
          ).map(([label, value]) => (
            <div
              key={label}
              className="flex items-start justify-between gap-4 border-b-[0.5px] border-divider py-3 last:border-b-0"
            >
              <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">
                {label}
              </p>
              <div className="max-w-[65%] text-right">
                <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">
                  {value}
                </p>
                {label === "Due" && overdueHint ? (
                  <p className="mt-1 font-sans text-[12px] uppercase text-[#FF6B6B]">
                    {overdueHint}
                  </p>
                ) : null}
                {label === "Linked Quote" && task.quote ? (
                  <p className="mt-1 font-sans text-[12px] uppercase leading-snug text-[#A1A1AA]">
                    Pinned to V{task.quote.revision ?? 1}. If the quote is
                    revised, this task keeps referencing that version unless
                    re-pinned.
                  </p>
                ) : null}
              </div>
            </div>
          ))}
        </div>
        {task.notes ? (
          <div className="mt-5">
            <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">
              Notes
            </p>
            <p className="mt-1.5 font-sans text-[13px] uppercase leading-relaxed text-[#E4E4E7]">
              {task.notes}
            </p>
          </div>
        ) : null}
        {task.attachmentUrl ? (
          <div className="mt-5">
            <a
              href={assetUrl(task.attachmentUrl)}
              target="_blank"
              rel="noreferrer"
              className="page-link font-sans text-[13px] uppercase text-[#E4E4E7]"
            >
              {task.attachmentFileName || "Attachment"}
            </a>
          </div>
        ) : null}
        {task.salesActivityId ? (
          <div className="mt-5">
            <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">
              Created From
            </p>
            <Link
              href={`/crm/sales/${task.salesActivityId}`}
              className="page-link mt-1.5 inline-block font-sans text-[13px] uppercase text-[#E4E4E7]"
            >
              {task.salesActivity?.activityCode ?? "Sales Activity"}
              {task.salesActivity?.type
                ? ` · ${task.salesActivity.type}`
                : ""}
            </Link>
          </div>
        ) : null}
      </DashboardPanel>

      {confirmDialog}
      <CreateTaskModal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        busy={busy}
        task={task}
        defaults={{ relatedTo: "" }}
        reps={task.assigneeId && !reps.some((rep) => rep.value === task.assigneeId) ? [{ value: task.assigneeId, label: userShort(task.assignee) }, ...reps] : reps}
        onCreate={saveTask}
      />
      <TaskDetailsDrawer
        open={drawerOpen}
        taskId={taskId}
        onClose={() => setDrawerOpen(false)}
        onCompleted={() => setReloadKey((k) => k + 1)}
      />
    </div>
  );
}
