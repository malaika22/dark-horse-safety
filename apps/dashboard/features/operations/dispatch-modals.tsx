"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DashboardSelect,
  DashboardModal,
  DashboardToolbarButton,
  cn,
  DashboardDateInput,
} from "@dark-horse-safety/ui";
import {
  operationsApi,
  type DispatchCard,
  type DispatchDeliveryPreview,
  type DispatchDeliveryResult,
  type DispatchEligibility,
  type DispatchOptions,
  type DispatchReassignData,
} from "@/lib/operations-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { formatYardDate } from "@/lib/yard-time";
import { useDebouncedValue } from "@/lib/use-url-search";
import { PayrollPrimaryButton } from "@/features/hr/payroll-resolve-modals";
import { trucksText } from "@/lib/job-trucks";
import { TruckSelect, useTruckChoices } from "./truck-select";

const fieldClass =
  "h-10 w-full appearance-none rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[13px] uppercase text-[#E4E4E7] outline-none placeholder:text-[#3F3F46]";

function GhostBtn({
  children,
  onClick,
  disabled,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="rounded-lg px-3 py-2 font-sans text-[13px] font-normal uppercase text-[#71717B] transition-colors hover:text-[#E4E4E7] disabled:opacity-50"
    >
      {children}
    </button>
  );
}

function SecondaryBtn({
  children,
  onClick,
  disabled,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
}) {
  return (
    <DashboardToolbarButton disabled={disabled} onClick={onClick}>
      {children}
    </DashboardToolbarButton>
  );
}

function gateTone(status: string) {
  const s = status.toUpperCase();
  if (s === "MET") return "text-[#ACEBCE]";
  if (s === "WARNING") return "text-[#CAC897]";
  if (s === "NOT_CHECKED") return "text-[#71717B]";
  return "text-[#E8A0A0]";
}

/** Pill colours by dispatch status: accepted green, posted amber, declined / no response / conflict red. */
export function dispatchStatusTone(status: string) {
  const s = status.toUpperCase();
  if (s === "ACCEPTED") return "bg-[#203B2C] text-[#ACEBCE]";
  if (s === "POSTED") return "bg-[#2A2618] text-[#CAC897]";
  if (s === "DECLINED" || s === "NO_RESPONSE" || s === "CONFLICT") return "bg-[#3B2020] text-[#E8A0A0]";
  return "bg-[#27272A] text-[#A1A1AA]";
}

/** Someone can be taken off any unfinished job, also a held one. */
export function isDispatchRemovable(card: DispatchCard) {
  return card.workOrderStatus !== "COMPLETE" && card.status !== "CANCELLED" && card.status !== "REASSIGNED";
}

/** Assigning and moving are refused on held, cancelled, finished and client jobs (the API says which and why). */
export function isDispatchEditable(card: DispatchCard) {
  return isDispatchRemovable(card) && !card.dispatchBlocked;
}

function ReasonField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="flex flex-col gap-2">
      <span className="font-sans text-[12px] uppercase text-[#71717B]">{label} *</span>
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={3}
        className={cn(fieldClass, "h-auto min-h-[72px] py-2")}
      />
    </label>
  );
}

/** Work-order detail card from schedule cell click. */
export function DispatchWorkOrderCardModal({
  open,
  card,
  canEdit,
  canRemove,
  onClose,
  onOpenWorkOrder,
  onReassign,
  onReschedule,
  onTruck,
  onCancel,
}: {
  open: boolean;
  card: DispatchCard | null;
  /** Manager role, and the job is still open. */
  canEdit: boolean;
  /** Manager role, and the job is not finished: also on a held job. */
  canRemove: boolean;
  onClose: () => void;
  onOpenWorkOrder?: (workOrderId: string) => void;
  onReassign?: (card: DispatchCard) => void;
  onReschedule?: (card: DispatchCard) => void;
  /** Null takes the truck off. */
  onTruck?: (card: DispatchCard, truck: string | null) => Promise<void>;
  onCancel?: (card: DispatchCard, reason: string) => Promise<void>;
}) {
  const [confirmCancel, setConfirmCancel] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [truck, setTruck] = React.useState("");
  const truckChoices = useTruckChoices(open && canEdit);
  // Reset the confirm step for each card shown (state adjusted during render, not in an effect).
  const shownFor = open ? card?.id : undefined;
  const [stateFor, setStateFor] = React.useState(shownFor);
  if (stateFor !== shownFor) {
    setStateFor(shownFor);
    setConfirmCancel(false);
    setReason("");
    setTruck(card?.truck ?? "");
  }

  if (!card) return null;
  const schedule = [
    formatYardDate(card.scheduledDate),
    card.startTime && card.endTime
      ? `${card.startTime}–${card.endTime}`
      : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const location = [card.locationName, card.locationMeta]
    .filter(Boolean)
    .join(" · ");

  async function saveTruck(next: string | null) {
    if (!card || !onTruck) return;
    setBusy(true);
    try {
      await onTruck(card, next);
      setTruck(next ?? "");
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  async function cancelAssignment() {
    if (!card || !onCancel) return;
    if (!reason.trim()) {
      toastApiError(new Error("Reason is required"));
      return;
    }
    setBusy(true);
    try {
      await onCancel(card, reason.trim());
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title={card.workOrderCode || "Work Order"}
      widthClassName="max-w-lg"
      footer={
        confirmCancel ? (
          <div className="flex flex-wrap justify-end gap-2">
            <SecondaryBtn disabled={busy} onClick={() => setConfirmCancel(false)}>
              Keep Assignment
            </SecondaryBtn>
            <button
              type="button"
              disabled={busy}
              onClick={() => void cancelAssignment()}
              className="btn-base inline-flex h-8 items-center justify-center rounded-lg bg-[#FF4D4D] px-3 font-sans text-[12px] font-normal uppercase text-white disabled:opacity-50"
            >
              Cancel Assignment
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap justify-end gap-2">
            <SecondaryBtn onClick={onClose}>Close</SecondaryBtn>
            {card.workOrderId ? (
              <SecondaryBtn onClick={() => onOpenWorkOrder?.(card.workOrderId!)}>
                Open Work Order
              </SecondaryBtn>
            ) : null}
            {canEdit ? (
              <>
                <SecondaryBtn onClick={() => onReassign?.(card)}>Reassign</SecondaryBtn>
                <PayrollPrimaryButton onClick={() => onReschedule?.(card)}>
                  Reschedule
                </PayrollPrimaryButton>
              </>
            ) : null}
          </div>
        )
      }
    >
      <div className="space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="font-sans text-[13px] font-[590] uppercase text-[#E4E4E7]">
              {card.customerName || "—"}
            </p>
            <p className="mt-2 font-sans text-[12px] uppercase text-[#C8C8C8]">
              {schedule || "—"}
            </p>
            <p className="mt-1 font-sans text-[12px] uppercase text-[#C8C8C8]">
              {location || "—"}
            </p>
          </div>
          <span className={cn("inline-flex rounded-full px-2.5 py-1 font-sans text-[12px] font-normal uppercase", dispatchStatusTone(card.status))}>
            {card.status.replace(/_/g, " ")}
          </span>
        </div>
        <div className="flex flex-wrap gap-3 border-t-[0.5px] border-[#18181B] pt-3">
          <span className="inline-flex items-center gap-1.5 font-sans text-[12px] uppercase text-[#E4E4E7]">
            {card.employeeName}
            {card.status === "ACCEPTED" ? <span className="text-[#22C55E]">✓</span> : null}
          </span>
        </div>
        {canEdit && onTruck ? (
          <div className="space-y-2">
            <TruckSelect value={truck} onChange={setTruck} trucks={truckChoices} />
            {!card.truck && card.trucks?.length ? (
              <p className="font-sans text-[12px] text-[#A1A1AA]">The job itself names {trucksText(card.trucks)}.</p>
            ) : null}
            {truck !== (card.truck ?? "") ? (
              <SecondaryBtn disabled={busy} onClick={() => void saveTruck(truck || null)}>
                Save Truck
              </SecondaryBtn>
            ) : null}
          </div>
        ) : card.trucks?.length ? (
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-sans text-[12px] uppercase text-[#C8C8C8]">Truck {trucksText(card.trucks)}</p>
            {canRemove && onTruck && card.truck ? (
              <GhostBtn disabled={busy} onClick={() => void saveTruck(null)}>
                Take Truck Off
              </GhostBtn>
            ) : null}
          </div>
        ) : null}
        {card.conflictLabel ? (
          <p className="font-sans text-[12px] uppercase text-[#E8A0A0]">
            {card.conflictLabel}
          </p>
        ) : null}
        {card.workOrderStatus === "COMPLETE" ? (
          <p className="font-sans text-[12px] uppercase text-[#71717B]">
            This job is complete. Its dispatch history is read-only.
          </p>
        ) : card.dispatchBlocked ? (
          <p className="font-sans text-[12px] text-[#FFB900]">{card.dispatchBlocked}</p>
        ) : null}
        {confirmCancel ? (
          <ReasonField label="Why cancel this assignment?" value={reason} onChange={setReason} />
        ) : canRemove && onCancel ? (
          <GhostBtn onClick={() => setConfirmCancel(true)}>Cancel Assignment</GhostBtn>
        ) : null}
      </div>
    </DashboardModal>
  );
}

export function EligibilityCheckModal({
  open,
  workOrderId,
  canOverride,
  onClose,
  onResolve,
  onDispatchAnyway,
}: {
  open: boolean;
  workOrderId: string | null;
  /** Manager role; the override is offered only on an open job with a blocked tech. */
  canOverride: boolean;
  onClose: () => void;
  onResolve?: (data: DispatchEligibility) => void;
  onDispatchAnyway?: (data: DispatchEligibility) => void;
}) {
  const [data, setData] = React.useState<DispatchEligibility | null>(null);
  const [loading, setLoading] = React.useState(false);

  React.useEffect(() => {
    if (!open || !workOrderId) return;
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const res = await operationsApi.dispatchEligibility(workOrderId);
        if (!cancelled) setData(res.data);
      } catch (err) {
        toastApiError(err);
        if (!cancelled) setData(null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, workOrderId]);

  const overridable =
    canOverride &&
    data?.workOrderStatus !== "COMPLETE" &&
    !data?.dispatchBlocked &&
    Boolean(data?.technicians.some((t) => !t.eligible && t.assignmentId));

  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title="Eligibility Check"
      widthClassName="max-w-xl"
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <SecondaryBtn onClick={onClose}>Close</SecondaryBtn>
          {overridable ? (
            <SecondaryBtn onClick={() => data && onDispatchAnyway?.(data)}>
              Dispatch Anyway
            </SecondaryBtn>
          ) : null}
          <PayrollPrimaryButton
            disabled={!data}
            onClick={() => data && onResolve?.(data)}
          >
            Open Work Order
          </PayrollPrimaryButton>
        </div>
      }
    >
      {loading || !data ? (
        <p className="font-sans text-[13px] uppercase text-[#71717B]">
          {loading ? "Loading…" : "No eligibility data"}
        </p>
      ) : (
        <div className="space-y-4">
          <p className="font-sans text-[12px] uppercase text-[#71717B]">
            {data.workOrderCode} · {data.customerName} · {data.locationName}
          </p>
          <div className="rounded-lg bg-[#18181B] px-3 py-2.5 font-sans text-[12px] uppercase text-[#E4E4E7]">
            {data.banner}
          </div>
          <div>
            <p className="mb-2 font-sans text-[12px] font-normal uppercase text-[#71717B]">
              Gates
            </p>
            <ul className="space-y-2">
              {data.gates.map((g) => (
                <li
                  key={g.key}
                  className="flex items-center justify-between gap-3 font-sans text-[13px] uppercase"
                >
                  <span className="text-[#C8C8C8]">{g.label}</span>
                  <span className={cn("font-normal", gateTone(g.status))}>
                    {g.detail}
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <p className="mb-2 font-sans text-[12px] font-normal uppercase text-[#71717B]">
              Technician Eligibility
            </p>
            <ul className="space-y-2">
              {data.technicians.length === 0 ? (
                <li className="font-sans text-[13px] uppercase text-[#71717B]">
                  No technicians assigned
                </li>
              ) : (
                data.technicians.map((t) => (
                  <li
                    key={t.employeeId}
                    className="flex items-center justify-between gap-3 font-sans text-[13px] uppercase"
                  >
                    <span className="text-[#E4E4E7]">{t.name}</span>
                    <span
                      className={cn(
                        "font-normal",
                        !t.eligible ? "text-[#E8A0A0]" : t.status === "WARNING" ? "text-[#CAC897]" : "text-[#ACEBCE]",
                      )}
                    >
                      {!t.eligible ? `Blocked · ${t.detail}` : t.status === "WARNING" ? `Eligible · ${t.detail}` : "Eligible"}
                    </span>
                  </li>
                ))
              )}
            </ul>
          </div>
        </div>
      )}
    </DashboardModal>
  );
}

export function HardGateOverrideModal({
  open,
  techName,
  requirement,
  onClose,
  onConfirm,
}: {
  open: boolean;
  techName: string;
  requirement: string;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<void> | void;
}) {
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (open) setReason("");
  }, [open]);

  async function submit() {
    if (!reason.trim()) {
      toastApiError(new Error("Reason is required"));
      return;
    }
    setBusy(true);
    try {
      await onConfirm(reason.trim());
      onClose();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title="Hard Gate Override"
      widthClassName="max-w-md"
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <SecondaryBtn onClick={onClose}>Cancel</SecondaryBtn>
          <button
            type="button"
            disabled={busy}
            onClick={() => void submit()}
            className="btn-base inline-flex h-8 items-center justify-center rounded-lg bg-[#FF4D4D] px-3 font-sans text-[12px] font-normal uppercase text-white disabled:opacity-50"
          >
            Override and Dispatch
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="rounded-lg border-[0.5px] border-[#7F1D1D] bg-[#3B2020] px-3 py-3 font-sans text-[12px] uppercase leading-relaxed text-[#E4E4E7]">
          Overriding dispatches <strong>{techName}</strong> without the{" "}
          <strong>{requirement}</strong>. This override is recorded against
          your name with your reason.
        </div>
        <label className="flex flex-col gap-2">
          <span className="font-sans text-[12px] uppercase text-[#71717B]">
            Reason *
          </span>
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={3}
            placeholder="Explain why this override is necessary"
            className={cn(fieldClass, "h-auto min-h-[80px] py-2")}
          />
        </label>
      </div>
    </DashboardModal>
  );
}

/** Pick the new day (and tech), see any conflict, give a reason, then confirm. Nothing is written before Confirm. */
export function ConfirmRescheduleModal({
  card,
  technicians,
  onClose,
  onDone,
}: {
  card: DispatchCard | null;
  technicians: DispatchOptions["technicians"];
  onClose: () => void;
  onDone: () => void;
}) {
  const [date, setDate] = React.useState("");
  const [employeeId, setEmployeeId] = React.useState("");
  const [reason, setReason] = React.useState("");
  const [preview, setPreview] = React.useState<{
    jobLabel?: string;
    fromLabel?: string;
    toLabel?: string;
    conflict?: { message: string } | null;
    warning?: string | null;
  } | null>(null);
  const [busy, setBusy] = React.useState(false);
  // Prefill from the card each time one opens (state adjusted during render, not in an effect).
  const [stateFor, setStateFor] = React.useState<DispatchCard | null>(null);
  if (stateFor !== card) {
    setStateFor(card);
    setDate(card?.scheduledDate ?? "");
    setEmployeeId(card?.employeeId ?? "");
    setReason("");
    setPreview(null);
  }

  React.useEffect(() => {
    if (!card || !date) return;
    let cancelled = false;
    void operationsApi
      .rescheduleDispatch(card.id, { scheduledDate: date, employeeId: employeeId || undefined, force: false })
      .then((res) => !cancelled && setPreview(res.data))
      .catch((err) => !cancelled && toastApiError(err));
    return () => {
      cancelled = true;
    };
  }, [card, date, employeeId]);

  const unchanged = date === card?.scheduledDate && employeeId === (card?.employeeId ?? "");

  async function confirm() {
    if (!card) return;
    if (!reason.trim()) {
      toastApiError(new Error("Reason is required"));
      return;
    }
    setBusy(true);
    try {
      await operationsApi.rescheduleDispatch(card.id, {
        scheduledDate: date,
        employeeId: employeeId || undefined,
        force: true,
        reason: reason.trim(),
      });
      toastSuccess("Reschedule confirmed");
      onDone();
      onClose();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <DashboardModal
      open={Boolean(card)}
      onClose={onClose}
      title="Reschedule Job"
      widthClassName="max-w-md"
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <SecondaryBtn onClick={onClose}>Cancel</SecondaryBtn>
          <PayrollPrimaryButton disabled={busy || !date || unchanged} onClick={() => void confirm()}>
            Confirm Reschedule
          </PayrollPrimaryButton>
        </div>
      }
    >
      <div className="space-y-3">
        <div>
          <p className="font-sans text-[12px] uppercase text-[#71717B]">Job</p>
          <p className="mt-1 font-sans text-[13px] uppercase text-[#E4E4E7]">
            {preview?.jobLabel || [card?.locationName, card?.workOrderCode].filter(Boolean).join(" · ") || "—"}
          </p>
        </div>
        <div>
          <p className="font-sans text-[12px] uppercase text-[#71717B]">From</p>
          <p className="mt-1 font-sans text-[13px] uppercase text-[#E4E4E7]">
            {preview?.fromLabel || "—"}
          </p>
        </div>
        <label className="flex flex-col gap-2">
          <span className="font-sans text-[12px] uppercase text-[#71717B]">New Date</span>
          <DashboardDateInput className={fieldClass} value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className="flex flex-col gap-2">
          <span className="font-sans text-[12px] uppercase text-[#71717B]">Technician</span>
          <DashboardSelect className={fieldClass} value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
            {card?.employeeId && !technicians.some((t) => t.value === card.employeeId) ? (
              <option value={card.employeeId}>{card.employeeName}</option>
            ) : null}
            {technicians.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </DashboardSelect>
        </label>
        {preview?.conflict?.message ? (
          <div className="rounded-lg border-[0.5px] border-[#7F1D1D]/50 bg-[#3B2020] px-3 py-2.5 font-sans text-[12px] uppercase text-[#E8A0A0]">
            {preview.conflict.message}
          </div>
        ) : preview?.warning ? (
          <div className="rounded-lg border-[0.5px] border-[#CAC897]/40 bg-[#2A2618] px-3 py-2.5 font-sans text-[12px] uppercase text-[#CAC897]">
            {preview.warning}
          </div>
        ) : null}
        <ReasonField label="Reason" value={reason} onChange={setReason} />
      </div>
    </DashboardModal>
  );
}

export function AssignJobModal({
  open,
  options,
  defaults,
  onClose,
  onAssigned,
}: {
  open: boolean;
  options: DispatchOptions | null;
  defaults?: {
    employeeId?: string;
    scheduledDate?: string;
  };
  onClose: () => void;
  onAssigned: () => void;
}) {
  const [employeeId, setEmployeeId] = React.useState("");
  const [scheduledDate, setScheduledDate] = React.useState("");
  const [jobType, setJobType] = React.useState("VISIT");
  const [workOrderId, setWorkOrderId] = React.useState("");
  const [woSearch, setWoSearch] = React.useState("");
  const woQ = useDebouncedValue(woSearch.trim());
  const [workOrders, setWorkOrders] = React.useState<DispatchOptions["workOrders"] | null>(null);
  const [notes, setNotes] = React.useState("");
  const [truck, setTruck] = React.useState("");
  const truckChoices = useTruckChoices(open);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setTruck("");
    setEmployeeId(defaults?.employeeId ?? "");
    setScheduledDate(defaults?.scheduledDate ?? "");
    setJobType("VISIT");
    setWorkOrderId("");
    setWoSearch("");
    setNotes("");
  }, [open, defaults?.employeeId, defaults?.scheduledDate]);

  // Open jobs, searched on the server (code, customer, location).
  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void operationsApi
      .dispatchOptions({ woQ: woQ || undefined })
      .then((res) => !cancelled && setWorkOrders(res.data.workOrders))
      .catch((err) => !cancelled && toastApiError(err));
    return () => {
      cancelled = true;
    };
  }, [open, woQ]);

  async function submit() {
    if (!employeeId || !workOrderId || !scheduledDate) {
      toastApiError(new Error("Technician, work order, and date are required"));
      return;
    }
    setBusy(true);
    try {
      await operationsApi.assignDispatchJob({
        employeeId,
        workOrderId,
        scheduledDate,
        jobType,
        notes: notes.trim() || undefined,
        truck: truck || undefined,
      });
      toastSuccess("Job assigned");
      onAssigned();
      onClose();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  const woList = workOrders ?? options?.workOrders ?? [];

  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title="Assign Job"
      widthClassName="max-w-md"
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <SecondaryBtn onClick={onClose}>Cancel</SecondaryBtn>
          <PayrollPrimaryButton
            disabled={busy || !employeeId || !workOrderId || !scheduledDate}
            onClick={() => void submit()}
          >
            Assign Job
          </PayrollPrimaryButton>
        </div>
      }
    >
      <div className="space-y-3">
        <label className="flex flex-col gap-2">
          <span className="font-sans text-[12px] uppercase text-[#71717B]">
            Technician
          </span>
          <DashboardSelect
            className={fieldClass}
            value={employeeId}
            onChange={(e) => setEmployeeId(e.target.value)}
          >
            <option value="">Select technician</option>
            {(options?.technicians ?? []).map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </DashboardSelect>
        </label>
        <TruckSelect value={truck} onChange={setTruck} trucks={truckChoices} />
        <label className="flex flex-col gap-2">
          <span className="font-sans text-[12px] uppercase text-[#71717B]">
            Date
          </span>
          <DashboardDateInput
            className={fieldClass}
            value={scheduledDate}
            onChange={(e) => setScheduledDate(e.target.value)}
          />
        </label>
        <div>
          <p className="mb-2 font-sans text-[12px] uppercase text-[#71717B]">
            Job Type
          </p>
          <div className="flex flex-wrap gap-2">
            {["VISIT", "CALL", "TASK"].map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setJobType(t)}
                className={cn(
                  "rounded-lg px-3 py-2 font-sans text-[12px] font-normal uppercase",
                  jobType === t
                    ? "bg-[#E4E4E7] text-[#111111]"
                    : "bg-[#18181B] text-[#E4E4E7]",
                )}
              >
                {t}
              </button>
            ))}
          </div>
        </div>
        <label className="flex flex-col gap-2">
          <span className="font-sans text-[12px] uppercase text-[#71717B]">
            Work Order
          </span>
          <input
            className={fieldClass}
            value={woSearch}
            onChange={(e) => setWoSearch(e.target.value)}
            placeholder="Search WO #, customer, location"
            aria-label="Search work orders"
          />
          <DashboardSelect
            aria-label="Work order"
            className={fieldClass}
            value={workOrderId}
            onChange={(e) => setWorkOrderId(e.target.value)}
          >
            <option value="">
              {woList.length ? "Select work order" : woQ ? "No open work orders match" : "No open work orders"}
            </option>
            {woList.map((w) => (
              <option key={w.value} value={w.value}>
                {w.label}
              </option>
            ))}
          </DashboardSelect>
        </label>
        <label className="flex flex-col gap-2">
          <span className="font-sans text-[12px] uppercase text-[#71717B]">
            Notes
          </span>
          <textarea
            rows={3}
            className={cn(fieldClass, "h-auto min-h-[72px] py-2")}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Optional notes"
          />
        </label>
      </div>
    </DashboardModal>
  );
}

export function ReassignAfterDeclineModal({
  open,
  assignmentId,
  onClose,
  onDone,
}: {
  open: boolean;
  assignmentId: string | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const router = useRouter();
  type Phase =
    | "form"
    | "noEligible"
    | "override"
    | "overrideRequested"
    | "success"
    | "failed";

  const [phase, setPhase] = React.useState<Phase>("form");
  const [data, setData] = React.useState<DispatchReassignData | null>(null);
  const [selected, setSelected] = React.useState("");
  const [notifyNew, setNotifyNew] = React.useState(true);
  const [note, setNote] = React.useState("");
  const [truck, setTruck] = React.useState("");
  const truckChoices = useTruckChoices(open);
  const [overrideTechId, setOverrideTechId] = React.useState("");
  const [justification, setJustification] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [result, setResult] = React.useState<{
    message: string;
    banner: string;
    workOrderId?: string;
    workOrderCode?: string;
  } | null>(null);

  const load = React.useCallback(async () => {
    if (!assignmentId) return;
    setLoading(true);
    try {
      const res = await operationsApi.reassignCandidates(assignmentId);
      setData(res.data);
      setTruck(res.data.truck ?? "");
      const first = res.data.candidates.find((c) => c.eligible);
      setSelected(first?.employeeId ?? "");
      setOverrideTechId(res.data.candidates.find((c) => !c.eligible)?.employeeId ?? "");
      setPhase((res.data.eligibleCount ?? 0) === 0 ? "noEligible" : "form");
    } catch (err) {
      toastApiError(err);
    } finally {
      setLoading(false);
    }
  }, [assignmentId]);

  React.useEffect(() => {
    if (!open || !assignmentId) return;
    setNote("");
    setNotifyNew(true);
    setJustification("");
    setResult(null);
    void load();
  }, [open, assignmentId, load]);

  function handleClose() {
    setPhase("form");
    setResult(null);
    onClose();
  }

  function viewWo() {
    const id = result?.workOrderId ?? data?.workOrderId;
    if (id) router.push(`/operations/work-orders/${id}`);
    handleClose();
  }

  async function reassign() {
    if (!assignmentId || !selected) {
      toastApiError(new Error("Select an eligible technician"));
      return;
    }
    setBusy(true);
    try {
      const res = await operationsApi.reassignDispatch(assignmentId, {
        employeeId: selected,
        notifyTechnician: notifyNew,
        note: note.trim() || undefined,
        truck: truck || null,
      });
      setResult({
        message: res.data.message,
        banner: res.data.banner,
        workOrderId: res.data.workOrderId,
        workOrderCode: res.data.workOrderCode,
      });
      if (res.data.ok === false) {
        setPhase("failed");
      } else {
        setPhase("success");
        onDone();
      }
    } catch (err) {
      toastApiError(err);
      setResult({
        message: "NO TECHNICIAN WAS REASSIGNED.",
        banner: "RECHECK CANDIDATES",
        workOrderId: data?.workOrderId,
        workOrderCode: data?.workOrderCode,
      });
      setPhase("failed");
    } finally {
      setBusy(false);
    }
  }

  async function submitOverride() {
    if (!assignmentId || !overrideTechId) {
      toastApiError(new Error("Select a blocked technician"));
      return;
    }
    if (!justification.trim()) {
      toastApiError(new Error("Justification is required"));
      return;
    }
    setBusy(true);
    try {
      const res = await operationsApi.requestDispatchOverride(assignmentId, {
        employeeId: overrideTechId,
        justification: justification.trim(),
      });
      setResult({
        message: res.data.message,
        banner: res.data.banner,
        workOrderId: res.data.workOrderId,
        workOrderCode: res.data.workOrderCode,
      });
      setPhase("overrideRequested");
      onDone();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  const eligible = data?.candidates.filter((c) => c.eligible) ?? [];
  const blocked = data?.candidates.filter((c) => !c.eligible) ?? [];
  const countsLabel = `${data?.eligibleCount ?? eligible.length} ELIGIBLE · ${data?.blockedCount ?? blocked.length} BLOCKED`;

  if (phase === "success" && result) {
    return (
      <DashboardModal
        open={open}
        onClose={handleClose}
        title="Technician Reassigned"
        titleLeading={<span className="text-[#5ECF8E]">✓</span>}
        widthClassName="max-w-[480px]"
        footer={
          <div className="flex w-full flex-wrap items-center justify-end gap-2">
            <SecondaryBtn onClick={viewWo}>View Work Order</SecondaryBtn>
            <PayrollPrimaryButton onClick={handleClose}>Done</PayrollPrimaryButton>
          </div>
        }
      >
        <p className="font-sans text-[13px] uppercase leading-relaxed text-[#71717B]">
          {result.message}
        </p>
        <div className="mt-4 rounded-lg border-[0.5px] border-[#18181B] bg-[#18181B] px-4 py-3 text-center">
          <p className="font-sans text-[12px] uppercase text-[#5ECF8E]">
            {result.banner}
          </p>
        </div>
      </DashboardModal>
    );
  }

  if (phase === "failed" && result) {
    return (
      <DashboardModal
        open={open}
        onClose={handleClose}
        title="Reassignment Failed"
        titleLeading={<span className="text-[#E86A6A]">✕</span>}
        widthClassName="max-w-[480px]"
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <GhostBtn onClick={handleClose}>Cancel</GhostBtn>
            <div className="flex flex-wrap gap-2">
              <SecondaryBtn onClick={viewWo}>View Work Order</SecondaryBtn>
              <PayrollPrimaryButton
                disabled={busy}
                onClick={() => {
                  setPhase(
                    (data?.eligibleCount ?? 0) === 0 ? "noEligible" : "form",
                  );
                }}
              >
                Retry
              </PayrollPrimaryButton>
            </div>
          </div>
        }
      >
        <p className="font-sans text-[13px] uppercase leading-relaxed text-[#71717B]">
          {result.message}
        </p>
        <div className="mt-4 rounded-lg border-[0.5px] border-[#3A1C1C] bg-[#18181B] px-4 py-3 text-center">
          <p className="font-sans text-[12px] uppercase text-[#E86A6A]">
            {result.banner}
          </p>
        </div>
      </DashboardModal>
    );
  }

  if (phase === "overrideRequested" && result) {
    return (
      <DashboardModal
        open={open}
        onClose={handleClose}
        title="Override Requested"
        titleLeading={<span className="text-[#E8C547]">!</span>}
        widthClassName="max-w-[480px]"
        footer={
          <div className="flex w-full flex-wrap items-center justify-end gap-2">
            <SecondaryBtn onClick={viewWo}>View Work Order</SecondaryBtn>
            <PayrollPrimaryButton onClick={handleClose}>Done</PayrollPrimaryButton>
          </div>
        }
      >
        <p className="font-sans text-[13px] uppercase leading-relaxed text-[#71717B]">
          {result.message}
        </p>
        <div className="mt-4 rounded-lg border-[0.5px] border-[#5A4A1A] bg-[#2A2410] px-4 py-3 text-center">
          <p className="font-sans text-[12px] uppercase text-[#E8C547]">
            {result.banner}
          </p>
        </div>
      </DashboardModal>
    );
  }

  if (phase === "override") {
    return (
      <DashboardModal
        open={open}
        onClose={handleClose}
        title="Eligibility Override"
        widthClassName="max-w-[480px]"
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <GhostBtn
              disabled={busy}
              onClick={() =>
                setPhase(
                  (data?.eligibleCount ?? 0) === 0 ? "noEligible" : "form",
                )
              }
            >
              Cancel
            </GhostBtn>
            <PayrollPrimaryButton
              disabled={busy}
              onClick={() => void submitOverride()}
            >
              Request Override
            </PayrollPrimaryButton>
          </div>
        }
      >
        <p className="mb-4 font-sans text-[13px] uppercase leading-relaxed text-[#71717B]">
          Admin or supervisor only. Select a blocked technician and document the
          exception for approval.
        </p>
        <div className="space-y-3">
          <label className="block space-y-1.5">
            <span className="font-sans text-[12px] uppercase text-[#71717B]">
              Technician
            </span>
            <DashboardSelect
              className={fieldClass}
              value={overrideTechId}
              onChange={(e) => setOverrideTechId(e.target.value)}
            >
              <option value="">Select blocked technician</option>
              {blocked.map((c) => (
                <option key={c.employeeId} value={c.employeeId}>
                  {c.name.toUpperCase()} — {c.detail}
                </option>
              ))}
            </DashboardSelect>
          </label>
          <label className="block space-y-1.5">
            <span className="font-sans text-[12px] uppercase text-[#71717B]">
              Justification <span className="text-[#E86A6A]">*</span>
            </span>
            <textarea
              rows={3}
              className={cn(fieldClass, "h-auto min-h-[80px] py-2")}
              placeholder="Document override reason"
              value={justification}
              onChange={(e) => setJustification(e.target.value)}
            />
          </label>
          <p className="font-sans text-[12px] uppercase text-[#E8C547]">
            No assignment changes until override is approved.
          </p>
        </div>
      </DashboardModal>
    );
  }

  if (phase === "noEligible") {
    return (
      <DashboardModal
        open={open}
        onClose={handleClose}
        title="Reassign Technician"
        widthClassName="max-w-[560px]"
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <GhostBtn onClick={handleClose}>Cancel</GhostBtn>
            <button
              type="button"
              disabled={busy || loading}
              onClick={() => setPhase("override")}
              className="inline-flex h-8 items-center justify-center rounded-lg border-[0.5px] border-[#CAC897] px-3 font-sans text-[12px] font-normal uppercase text-[#CAC897] disabled:opacity-50"
            >
              Override · Admin
            </button>
          </div>
        }
      >
        {loading || !data ? (
          <p className="font-sans text-[13px] uppercase text-[#71717B]">
            Loading…
          </p>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">
                  {data.summaryLine}
                </p>
                <p className="mt-1 font-sans text-[12px] uppercase text-[#71717B]">
                  {data.scheduleLine}
                </p>
              </div>
              <p className="font-sans text-[12px] uppercase text-[#71717B]">
                {countsLabel}
              </p>
            </div>

            <div className="rounded-lg border-[0.5px] border-[#7F1D1D]/40 bg-[#3B2020] px-3 py-2.5">
              <p className="font-sans text-[12px] uppercase text-[#E8A0A0]">
                {data.currentBanner}
              </p>
              <p className="mt-1 font-sans text-[12px] uppercase text-[#E8A0A0]/80">
                Reason: &apos;{data.declineReason}&apos;
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-sans text-[12px] uppercase text-[#71717B]">
                Eligibility Result
              </p>
              <p className="font-sans text-[12px] uppercase text-[#71717B]">
                Recheck Or Request Override
              </p>
            </div>
            <div className="rounded-lg border-[0.5px] border-[#5A4A1A] bg-[#2A2410] px-3 py-3">
              <p className="font-sans text-[12px] uppercase text-[#E8C547]">
                No technician meets the requirements for this job.
              </p>
              <p className="mt-1 font-sans text-[12px] uppercase text-[#CAC897]">
                Review blocking reasons below. Override requires admin
                permission.
              </p>
            </div>

            <div>
              <p className="mb-2 font-sans text-[12px] uppercase text-[#71717B]">
                Not Eligible · Shown With Blocking Reason
              </p>
              <ul className="space-y-1">
                {blocked.map((c) => (
                  <li
                    key={c.employeeId}
                    className="flex items-start gap-2 rounded-lg bg-[#161616] px-3 py-2.5"
                  >
                    <span className="text-[#E86A6A]">✕</span>
                    <div>
                      <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">
                        {c.name}
                      </p>
                      <p className="mt-0.5 font-sans text-[12px] uppercase text-[#E86A6A]">
                        {c.meta ?? c.detail}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </DashboardModal>
    );
  }

  return (
    <DashboardModal
      open={open}
      onClose={handleClose}
      title="Reassign Technician"
      widthClassName="max-w-[560px]"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <GhostBtn onClick={handleClose}>Cancel</GhostBtn>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy || loading}
              onClick={() => setPhase("override")}
              className="inline-flex h-8 items-center justify-center rounded-lg border-[0.5px] border-[#CAC897] px-3 font-sans text-[12px] font-normal uppercase text-[#CAC897] disabled:opacity-50"
            >
              Override · Admin
            </button>
            <PayrollPrimaryButton
              disabled={busy || !selected}
              onClick={() => void reassign()}
            >
              Reassign
            </PayrollPrimaryButton>
          </div>
        </div>
      }
    >
      {loading || !data ? (
        <p className="font-sans text-[13px] uppercase text-[#71717B]">
          Loading…
        </p>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">
                {data.summaryLine}
              </p>
              <p className="mt-1 font-sans text-[12px] uppercase text-[#71717B]">
                {data.scheduleLine}
              </p>
            </div>
            <p className="font-sans text-[12px] uppercase text-[#71717B]">
              {countsLabel}
            </p>
          </div>

          <div className="rounded-lg border-[0.5px] border-[#7F1D1D]/40 bg-[#3B2020] px-3 py-2.5">
            <p className="font-sans text-[12px] uppercase text-[#E8A0A0]">
              {data.currentBanner}
            </p>
            <p className="mt-1 font-sans text-[12px] uppercase text-[#E8A0A0]/80">
              Reason: &apos;{data.declineReason}&apos;
            </p>
          </div>

          <div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <p className="font-sans text-[12px] uppercase text-[#71717B]">
                Eligible
              </p>
              <p className="font-sans text-[12px] uppercase text-[#71717B]">
                Certified · Available
              </p>
            </div>
            <ul className="space-y-1">
              {eligible.map((c) => {
                const active = selected === c.employeeId;
                return (
                  <li key={c.employeeId}>
                    <button
                      type="button"
                      onClick={() => setSelected(c.employeeId)}
                      className={cn(
                        "flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition-colors",
                        active
                          ? "bg-[#1C3A2A]"
                          : "bg-[#161616] hover:bg-[#18181B]",
                      )}
                    >
                      <span
                        className={cn(
                          "inline-flex h-4 w-4 items-center justify-center rounded-full border-[0.5px]",
                          active
                            ? "border-[#5ECF8E] bg-[#5ECF8E]"
                            : "border-[#71717B]",
                        )}
                      >
                        {active ? (
                          <span className="h-1.5 w-1.5 rounded-full bg-[#111]" />
                        ) : null}
                      </span>
                      <div>
                        <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">
                          {c.name}
                        </p>
                        <p
                          className={cn(
                            "mt-0.5 font-sans text-[12px] uppercase",
                            active ? "text-[#5ECF8E]" : "text-[#71717B]",
                          )}
                        >
                          {c.meta ?? c.detail}
                        </p>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>

          <div>
            <p className="mb-2 font-sans text-[12px] uppercase text-[#71717B]">
              Not Eligible · Shown With Blocking Reason
            </p>
            <ul className="space-y-1">
              {blocked.map((c) => (
                <li
                  key={c.employeeId}
                  className="flex items-start gap-2 rounded-lg bg-[#161616] px-3 py-2.5 opacity-80"
                >
                  <span className="text-[#E86A6A]">✕</span>
                  <div>
                    <p className="font-sans text-[13px] uppercase text-[#71717B]">
                      {c.name}
                    </p>
                    <p className="mt-0.5 font-sans text-[12px] uppercase text-[#E86A6A]">
                      {c.meta ?? c.detail}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          </div>

          <TruckSelect value={truck} onChange={setTruck} trucks={truckChoices} />

          <div className="flex flex-wrap gap-4">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={notifyNew}
                onChange={(e) => setNotifyNew(e.target.checked)}
                className="accent-[#5ECF8E]"
              />
              <span className="font-sans text-[12px] uppercase text-[#C8C8C8]">
                Post To The New Technician&apos;s Mobile App
              </span>
            </label>
          </div>

          <label className="block space-y-1.5">
            <span className="font-sans text-[12px] uppercase text-[#71717B]">
              Note To New Technician
            </span>
            <input
              className={fieldClass}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Add note..."
            />
          </label>
        </div>
      )}
    </DashboardModal>
  );
}

function PostedTechList({ technicians }: { technicians: Array<{ name: string }> }) {
  return (
    <ul className="divide-y divide-[#18181B]">
      {technicians.map((t) => (
        <li key={t.name} className="flex items-center justify-between gap-3 py-2.5">
          <span className="font-sans text-[13px] uppercase text-[#E4E4E7]">{t.name}</span>
          <span className="rounded-full bg-[#2A2618] px-2.5 py-0.5 font-sans text-[12px] uppercase text-[#CAC897]">
            Posted
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Post one day's assigned jobs to the mobile app (status POSTED). No push or text is sent. */
export function PostScheduleModal({
  open,
  scheduleDate,
  onClose,
  onDone,
}: {
  open: boolean;
  scheduleDate: string;
  onClose: () => void;
  onDone?: () => void;
}) {
  const [date, setDate] = React.useState(scheduleDate);
  const [preview, setPreview] = React.useState<DispatchDeliveryPreview | null>(null);
  const [result, setResult] = React.useState<DispatchDeliveryResult | null>(null);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setDate(scheduleDate);
    setResult(null);
  }, [open, scheduleDate]);

  React.useEffect(() => {
    if (!open || !date) return;
    let cancelled = false;
    void operationsApi
      .postDispatchPreview(date)
      .then((res) => !cancelled && setPreview(res.data))
      .catch((err) => !cancelled && toastApiError(err));
    return () => {
      cancelled = true;
    };
  }, [open, date]);

  // Only the chosen day's preview counts (an older one may still be showing while the new day loads).
  const current = preview?.scheduleDate === date ? preview : null;

  async function submit() {
    if (!current) return;
    setBusy(true);
    try {
      const res = await operationsApi.postDispatchToMobile({ ids: current.assignmentIds, date: current.scheduleDate });
      setResult(res.data);
      onDone?.();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  if (result) {
    return (
      <DashboardModal
        open={open}
        onClose={onClose}
        title={result.title ?? "Schedule Posted"}
        titleLeading={<span className="text-[#5ECF8E]">✓</span>}
        widthClassName="max-w-[520px]"
        footer={
          <div className="flex justify-end">
            <PayrollPrimaryButton onClick={onClose}>View Dispatch</PayrollPrimaryButton>
          </div>
        }
      >
        <p className="font-sans text-[13px] uppercase text-[#71717B]">{result.message}</p>
        <div className="mt-4 rounded-lg border-[0.5px] border-[#1C3A2A] bg-[#14241C] px-3 py-2.5">
          <p className="font-sans text-[12px] uppercase text-[#5ECF8E]">{result.banner}</p>
        </div>
        <div className="mt-3">
          <PostedTechList technicians={result.technicians} />
        </div>
      </DashboardModal>
    );
  }

  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title="Post Schedule To Mobile?"
      widthClassName="max-w-[480px]"
      footer={
        <div className="flex w-full flex-wrap items-center justify-end gap-2">
          <GhostBtn disabled={busy} onClick={onClose}>
            Cancel
          </GhostBtn>
          <PayrollPrimaryButton
            disabled={busy || !current || current.jobs === 0}
            onClick={() => void submit()}
          >
            Post Schedule
          </PayrollPrimaryButton>
        </div>
      }
    >
      <p className="font-sans text-[13px] uppercase leading-relaxed text-[#71717B]">
        This posts the day&apos;s assigned jobs to the technicians&apos; mobile app job list. Techs can then accept or
        decline. No push notification or text is sent.
      </p>
      <label className="mt-4 flex flex-col gap-2">
        <span className="font-sans text-[12px] uppercase text-[#71717B]">Day</span>
        <DashboardDateInput className={fieldClass} value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
      <div className="mt-4 rounded-lg border-[0.5px] border-[#18181B] bg-[#18181B] px-4 py-3 text-center">
        <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">
          {current ? (current.jobs ? current.summaryLine : `No assigned jobs waiting to post on ${current.dateLabel}`) : "Loading…"}
        </p>
      </div>
    </DashboardModal>
  );
}
