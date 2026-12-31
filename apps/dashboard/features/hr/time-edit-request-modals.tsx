"use client";

import * as React from "react";
import {
  DashboardModal,
  DashboardToolbarButton,
  nameCase,
  personCase,
  sentenceCase,
} from "@dark-horse-safety/ui";
import type { HrTimeEditRequest } from "@/lib/hr-api";
import { sessionDisplayName, useSession } from "@/features/app-shell/session-context";
import { formatYardDate, formatYardDateTime } from "@/lib/yard-time";
import { clockRange, clockTime, hours } from "./time-words";

function metaLine(req: HrTimeEditRequest, extra?: string) {
  return [
    personCase(req.technician.name),
    req.workOrderCode,
    formatYardDate(req.workDate),
    req.customerName && nameCase(req.customerName),
    sentenceCase(extra ?? req.typeLabel),
  ]
    .filter(Boolean)
    .join(" · ");
}

function formatRange(clockIn?: string | null, clockOut?: string | null) {
  return clockRange(clockIn, clockOut) || "Not given";
}

function hoursLabel(n?: number | null) {
  return n == null ? "Not given" : hours(Number(n));
}

function FieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="mb-1.5 font-sans text-[12px] tracking-[-0.01em] text-[#A1A1AA]">
      {children}
    </p>
  );
}

function AlertBox({
  tone,
  title,
  children,
}: {
  tone: "info" | "warning" | "danger";
  title?: string;
  children: React.ReactNode;
}) {
  const styles =
    tone === "info"
      ? "border-[#1E3A5F] bg-[#0F1B2D] text-[#93C5FD]"
      : tone === "warning"
        ? "border-[#5C4A1F] bg-[#2A2210] text-[#E8C47C]"
        : "border-[#7F1D1D] bg-[#2A1212] text-[#F87171]";
  return (
    <div className={`rounded-lg border-[0.5px] px-3 py-3 ${styles}`}>
      {title ? (
        <p className="mb-1.5 font-sans text-[12px] font-normal tracking-[-0.01em] opacity-80">
          {title}
        </p>
      ) : null}
      <p className="font-sans text-[12px] leading-relaxed">
        {children}
      </p>
    </div>
  );
}

/** Same contextual alerts as the detail pane — GPS / audit where they belong. */
function RequestContextAlerts({ request }: { request: HrTimeEditRequest }) {
  const locked = Boolean(request.lockedCycle) || request.type === "ADMIN_OVERRIDE";
  return (
    <div className="space-y-3">
      {locked && request.auditWarning ? (
        <AlertBox tone="danger" title="Audit warning">
          {request.auditWarning}
        </AlertBox>
      ) : null}
      {!locked && request.gpsContext ? (
        <AlertBox tone="info" title="Phone position">
          {request.gpsContext}
        </AlertBox>
      ) : null}
    </div>
  );
}

export function ClarifyRequestModal({
  open,
  request,
  busy,
  onClose,
  onConfirm,
}: {
  open: boolean;
  request: HrTimeEditRequest | null;
  busy?: boolean;
  onClose: () => void;
  onConfirm: (question: string) => void;
}) {
  const [question, setQuestion] = React.useState("");

  React.useEffect(() => {
    if (open) setQuestion("");
  }, [open, request?.id]);

  if (!request) return null;

  const clockFocus =
    request.type === "CLOCK_OUT_CHANGE"
      ? {
          original: request.originalClockOut ? clockTime(request.originalClockOut) : "Not given",
          requested: request.requestedClockOut ? clockTime(request.requestedClockOut) : "Not given",
          originalHint: "Clock-out",
          requestedHint: request.deltaLabel,
        }
      : {
          original: request.originalClockIn ? clockTime(request.originalClockIn) : "Not given",
          requested: request.requestedClockIn ? clockTime(request.requestedClockIn) : "Not given",
          originalHint: "Clock-in",
          requestedHint: request.deltaLabel,
        };

  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title="Request Clarification"
      widthClassName="max-w-xl"
      footer={
        <>
          <DashboardToolbarButton disabled={busy} onClick={onClose}>
            Cancel
          </DashboardToolbarButton>
          <DashboardToolbarButton
            variant="primary"
            disabled={busy || !question.trim()}
            onClick={() => onConfirm(question.trim())}
          >
            Send request
          </DashboardToolbarButton>
        </>
      }
    >
      <div className="space-y-5">
        <p className="font-sans text-[12px] text-[#A1A1AA]">
          {metaLine(request)}
        </p>

        <div className="grid grid-cols-2 gap-6">
          <div>
            <p className="font-sans text-[12px] text-[#A1A1AA]">
              Original
            </p>
            <p className="mt-1.5 font-sans text-[20px] font-[590] tracking-[-0.03em] text-[#E4E4E7]">
              {clockFocus.original}
            </p>
            <p className="mt-1 font-sans text-[12px] text-[#A1A1AA]">
              {clockFocus.originalHint}
            </p>
          </div>
          <div>
            <p className="font-sans text-[12px] text-[#A1A1AA]">
              Requested
            </p>
            <p className="mt-1.5 font-sans text-[20px] font-[590] tracking-[-0.03em] text-[#E4E4E7]">
              {clockFocus.requested}
            </p>
            <p className="mt-1 font-sans text-[12px] text-[#A1A1AA]">
              {clockFocus.requestedHint}
            </p>
          </div>
        </div>

        <RequestContextAlerts request={request} />

        <div>
          <FieldLabel>Question for the technician (required)</FieldLabel>
          <textarea
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            rows={4}
            placeholder="For example: what time was the BBS form completed?"
            className="w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2.5 font-sans text-[12px] text-[#E4E4E7] outline-none placeholder:text-[#A1A1AA]"
          />
        </div>

        <AlertBox tone="warning">
          This will pause the request and notify the technician to provide more
          detail before it can be approved or rejected.
        </AlertBox>
      </div>
    </DashboardModal>
  );
}

export function ApproveRequestModal({
  open,
  request,
  busy,
  onClose,
  onConfirm,
}: {
  open: boolean;
  request: HrTimeEditRequest | null;
  busy?: boolean;
  onClose: () => void;
  onConfirm: (adminNote: string) => void;
}) {
  const [note, setNote] = React.useState("");

  React.useEffect(() => {
    if (open) setNote("");
  }, [open, request?.id]);

  if (!request) return null;

  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title="Approve Request"
      widthClassName="max-w-xl"
      footer={
        <>
          <DashboardToolbarButton disabled={busy} onClick={onClose}>
            Cancel
          </DashboardToolbarButton>
          <DashboardToolbarButton
            variant="primary"
            disabled={busy}
            onClick={() => onConfirm(note.trim())}
          >
            Approve {request.deltaLabel}
          </DashboardToolbarButton>
        </>
      }
    >
      <div className="space-y-5">
        <p className="font-sans text-[12px] text-[#A1A1AA]">
          {metaLine(request)}
        </p>

        <div className="grid grid-cols-3 gap-4">
          <div>
            <p className="font-sans text-[12px] text-[#A1A1AA]">
              Original
            </p>
            <p className="mt-1.5 font-sans text-[14px] font-normal text-[#E4E4E7]">
              {formatRange(request.originalClockIn, request.originalClockOut)}
            </p>
            <p className="mt-1 font-sans text-[12px] text-[#A1A1AA]">
              {hoursLabel(request.originalHours)}
            </p>
          </div>
          <div>
            <p className="font-sans text-[12px] text-[#A1A1AA]">
              Requested
            </p>
            <p className="mt-1.5 font-sans text-[14px] font-normal text-[#E4E4E7]">
              {formatRange(request.requestedClockIn, request.requestedClockOut)}
            </p>
            <p className="mt-1 font-sans text-[12px] text-[#A1A1AA]">
              {hoursLabel(request.requestedHours)} ({request.deltaLabel})
            </p>
          </div>
          <div>
            <p className="font-sans text-[12px] text-[#A1A1AA]">
              Difference
            </p>
            <p className="mt-1.5 font-sans text-[18px] font-[590] tracking-[-0.03em] text-[#E4E4E7]">
              {request.deltaLabel}
            </p>
            <p className="mt-1 font-sans text-[12px] text-[#A1A1AA]">
              {sentenceCase(request.differenceKind)}
            </p>
          </div>
        </div>

        {request.technicianReason ? (
          <div>
            <FieldLabel>Reason from the technician</FieldLabel>
            <div className="rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-3">
              <p className="font-sans text-[12px] leading-relaxed text-[#E4E4E7]">
                {request.technicianReason}
              </p>
            </div>
          </div>
        ) : null}

        <RequestContextAlerts request={request} />

        <div>
          <FieldLabel>Note for the technician (optional)</FieldLabel>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={3}
            placeholder="Sent to the phone with the approval"
            className="w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2.5 font-sans text-[12px] text-[#E4E4E7] outline-none placeholder:text-[#A1A1AA]"
          />
        </div>

        <AlertBox tone="info">
          Approving will update the technician&apos;s payroll hours for this pay
          cycle. This action is logged in the audit history.
        </AlertBox>
      </div>
    </DashboardModal>
  );
}

export function RejectRequestModal({
  open,
  request,
  busy,
  onClose,
  onConfirm,
}: {
  open: boolean;
  request: HrTimeEditRequest | null;
  busy?: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = React.useState("");

  React.useEffect(() => {
    if (open) setReason("");
  }, [open, request?.id]);

  if (!request) return null;

  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title="Reject Request"
      widthClassName="max-w-xl"
      footer={
        <>
          <DashboardToolbarButton disabled={busy} onClick={onClose}>
            Cancel
          </DashboardToolbarButton>
          <button
            type="button"
            disabled={busy || !reason.trim()}
            onClick={() => onConfirm(reason.trim())}
            className="inline-flex h-8 items-center justify-center rounded-lg bg-[#DC2626] px-4 font-sans text-[13px] font-normal leading-none text-white transition-opacity disabled:opacity-50"
          >
            Reject request
          </button>
        </>
      }
    >
      <div className="space-y-5">
        <p className="font-sans text-[12px] text-[#A1A1AA]">
          {metaLine(request)}
        </p>

        <div className="grid grid-cols-2 gap-6">
          <div>
            <p className="font-sans text-[12px] text-[#A1A1AA]">
              Original
            </p>
            <p className="mt-1.5 font-sans text-[14px] font-normal text-[#E4E4E7]">
              {formatRange(request.originalClockIn, request.originalClockOut)}
            </p>
            <p className="mt-1 font-sans text-[12px] text-[#A1A1AA]">
              {hoursLabel(request.originalHours)}
            </p>
          </div>
          <div>
            <p className="font-sans text-[12px] text-[#A1A1AA]">
              Requested
            </p>
            <p className="mt-1.5 font-sans text-[14px] font-normal text-[#E4E4E7]">
              {formatRange(request.requestedClockIn, request.requestedClockOut)}
            </p>
            <p className="mt-1 font-sans text-[12px] text-[#A1A1AA]">
              {hoursLabel(request.requestedHours)} ({request.deltaLabel})
            </p>
          </div>
        </div>

        <RequestContextAlerts request={request} />

        <div>
          <FieldLabel>Reason for rejecting (required)</FieldLabel>
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={4}
            placeholder="Why is it rejected?"
            className="w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2.5 font-sans text-[12px] text-[#E4E4E7] outline-none placeholder:text-[#A1A1AA]"
          />
        </div>

        <AlertBox tone="danger">
          Rejecting will close this request without changing hours. The
          technician will be notified and can resubmit with more detail.
        </AlertBox>
      </div>
    </DashboardModal>
  );
}

export function OverrideConfirmModal({
  open,
  request,
  busy,
  onClose,
  onConfirm,
}: {
  open: boolean;
  request: HrTimeEditRequest | null;
  busy?: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const { user } = useSession();
  if (!request) return null;

  // Yard time, whatever the viewer's zone; the API stamps the real time and approver on confirm.
  const timestamp = formatYardDateTime(new Date().toISOString());

  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title="Locked-Cycle Override Confirmation"
      widthClassName="max-w-2xl"
      footer={
        <>
          <DashboardToolbarButton disabled={busy} onClick={onClose}>
            Cancel
          </DashboardToolbarButton>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className="inline-flex h-8 items-center justify-center rounded-lg bg-[#DC2626] px-4 font-sans text-[13px] font-normal leading-none text-white transition-opacity disabled:opacity-50"
          >
            Confirm override
          </button>
        </>
      }
    >
      <div className="space-y-5">
        <p className="font-sans text-[12px] text-[#A1A1AA]">
          {[
            personCase(request.technician.name),
            request.workOrderCode,
            formatYardDate(request.workDate),
            request.customerName && nameCase(request.customerName),
            request.payrollCycleLabel
              ? `${request.payrollCycleLabel} (Closed)`
              : "Locked cycle",
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>

        <AlertBox tone="danger" title="This override cannot be undone">
          {request.auditWarning ??
            "This cycle is closed and payroll was already exported. Approving reopens the entry and processes it as an off-cycle adjustment. The override will be permanently logged to the audit trail."}
        </AlertBox>

        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <p className="font-sans text-[12px] text-[#A1A1AA]">
              Original hours
            </p>
            <p className="mt-1 font-sans text-[14px] font-normal text-[#E4E4E7]">
              {hoursLabel(request.originalHours)}
            </p>
          </div>
          <div>
            <p className="font-sans text-[12px] text-[#A1A1AA]">
              New hours
            </p>
            <p className="mt-1 font-sans text-[14px] font-normal text-[#E4E4E7]">
              {hoursLabel(request.requestedHours)}
            </p>
          </div>
          {request.dollarDeltaLabel ? (
            <div>
              <p className="font-sans text-[12px] text-[#A1A1AA]">Change in pay</p>
              <p className="mt-1 font-sans text-[14px] font-normal text-[#E4E4E7]">{request.dollarDeltaLabel}</p>
            </div>
          ) : null}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <p className="font-sans text-[12px] text-[#A1A1AA]">
              Approved by
            </p>
            <p className="mt-1 font-sans text-[13px] font-normal text-[#E4E4E7]">
              {sessionDisplayName(user)}
            </p>
          </div>
          <div>
            <p className="font-sans text-[12px] text-[#A1A1AA]">
              Time
            </p>
            <p className="mt-1 font-sans text-[13px] font-normal text-[#E4E4E7]">
              {timestamp}
            </p>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <p className="font-sans text-[12px] text-[#A1A1AA]">
              Off-cycle adjustment run
            </p>
            <p className="mt-1 font-sans text-[13px] font-normal text-[#E4E4E7]">
              {request.offCycleRunLabel ?? "Off-cycle adjustment"}
            </p>
          </div>
          <div>
            <p className="font-sans text-[12px] text-[#A1A1AA]">
              In the audit log
            </p>
            <p className="mt-1 font-sans text-[13px] font-normal text-[#E4E4E7]">
              Kept permanently, flagged for payroll review
            </p>
          </div>
        </div>
      </div>
    </DashboardModal>
  );
}

export function isLockedOverride(req: HrTimeEditRequest) {
  return Boolean(req.lockedCycle) || req.type === "ADMIN_OVERRIDE";
}

export { formatRange, hoursLabel };
