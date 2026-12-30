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
  type DispatchLeftOut,
  type DispatchOptions,
  type DispatchReassignData,
} from "@/lib/operations-api";
import { canOverride, isBlocked, notAboutJob, type DispatchCheck } from "@/lib/dispatch-checks";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { formatYardDate, formatYardDateTime, yardTodayYmd } from "@/lib/yard-time";
import { dateForJob, jobDateQuestion, otherDayNote, type AssignDate, type DispatchJobDates } from "@/lib/dispatch-calendar";
import { useDebouncedValue } from "@/lib/use-url-search";
import { PayrollPrimaryButton } from "@/features/hr/payroll-resolve-modals";
import { RecordLink } from "@/features/records/record-parts";
import { trucksText } from "@/lib/job-trucks";
import { DispatchChecks, OverrideReason, useDispatchChecks } from "./dispatch-checks";
import { PeopleNote, TechnicianPicker } from "./technician-picker";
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
  onChecks,
  onPost,
  onPostAgain,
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
  /** The checks of the whole job, where a blocked person can be overridden. */
  onChecks?: (card: DispatchCard) => void;
  /** Sends this one assignment to the phone; answers with what stopped it, nothing when it was posted. */
  onPost?: (card: DispatchCard) => Promise<DispatchLeftOut[]>;
  /** Asks the same technician again after the time to answer has passed. */
  onPostAgain?: (card: DispatchCard) => Promise<void>;
  /** Null takes the truck off. */
  onTruck?: (card: DispatchCard, truck: string | null, overrideReason?: string) => Promise<void>;
  onCancel?: (card: DispatchCard, reason: string) => Promise<void>;
}) {
  const [confirmCancel, setConfirmCancel] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [truck, setTruck] = React.useState("");
  const [truckReason, setTruckReason] = React.useState("");
  const [notPosted, setNotPosted] = React.useState<DispatchLeftOut[]>([]);
  const truckChoices = useTruckChoices(open && canEdit);
  // Reset the confirm step for each card shown (state adjusted during render, not in an effect).
  const shownFor = open ? card?.id : undefined;
  const [stateFor, setStateFor] = React.useState(shownFor);
  if (stateFor !== shownFor) {
    setStateFor(shownFor);
    setConfirmCancel(false);
    setReason("");
    setTruck(card?.truck ?? "");
    setTruckReason("");
    setNotPosted([]);
  }
  const changed = truck !== (card?.truck ?? "");
  const { ready, results } = useDispatchChecks(open && canEdit && card?.workOrderId && truck ? [{ workOrderId: card.workOrderId, truck }] : []);
  const truckChecks = notAboutJob(results[0] ?? []);
  const truckBlocked = changed && isBlocked(truckChecks);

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

  const canPost = canEdit && Boolean(onPost) && card.status === "TO_DISPATCH" && Boolean(card.employeeId);

  async function post() {
    if (!card || !onPost) return;
    setBusy(true);
    try {
      setNotPosted(await onPost(card));
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  const canPostAgain = canEdit && Boolean(onPostAgain) && card.shownStatus === "NO_RESPONSE" && card.scheduledDate.slice(0, 10) >= yardTodayYmd();

  async function postAgain() {
    if (!card || !onPostAgain) return;
    setBusy(true);
    try {
      await onPostAgain(card);
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  async function saveTruck(next: string | null) {
    if (!card || !onTruck) return;
    setBusy(true);
    try {
      await onTruck(card, next, truckReason.trim() || undefined);
      setTruck(next ?? "");
      setTruckReason("");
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
                <SecondaryBtn onClick={() => onChecks?.(card)}>Checks</SecondaryBtn>
                <SecondaryBtn onClick={() => onReassign?.(card)}>Reassign</SecondaryBtn>
                {canPost || canPostAgain ? (
                  <>
                    <SecondaryBtn onClick={() => onReschedule?.(card)}>Reschedule</SecondaryBtn>
                    <PayrollPrimaryButton disabled={busy} onClick={() => void (canPost ? post() : postAgain())}>
                      {canPost ? "Post to phone" : "Post again"}
                    </PayrollPrimaryButton>
                  </>
                ) : (
                  <PayrollPrimaryButton onClick={() => onReschedule?.(card)}>Reschedule</PayrollPrimaryButton>
                )}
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
          <span className={cn("inline-flex rounded-full px-2.5 py-1 font-sans text-[12px] font-normal uppercase", dispatchStatusTone(card.shownStatus))}>
            {card.shownStatus.replace(/_/g, " ")}
          </span>
        </div>
        <div className="flex flex-wrap gap-3 border-t-[0.5px] border-[#18181B] pt-3">
          <span className="inline-flex items-center gap-1.5 font-sans text-[12px] uppercase text-[#E4E4E7]">
            {card.employeeName}
            {card.shownStatus === "ACCEPTED" ? <span className="text-[#22C55E]">✓</span> : null}
          </span>
          {card.postedAt ? <span className="font-sans text-[12px] text-[#A1A1AA]">Posted to the phone {formatYardDateTime(card.postedAt)}</span> : null}
          {card.shownStatus === "POSTED" && card.respondBy ? <span className="font-sans text-[12px] text-[#A1A1AA]">Answer due by {formatYardDateTime(card.respondBy)}</span> : null}
          {card.acceptedAt ? <span className="font-sans text-[12px] text-[#A1A1AA]">Accepted {formatYardDateTime(card.acceptedAt)}</span> : null}
        </div>
        {card.highPriority ? <p className="font-sans text-[12px] text-[#FFB900]">High priority</p> : null}
        {card.shownStatus === "DECLINED" ? <p className="break-words font-sans text-[13px] text-[#E8A0A0]">Declined: {card.declineReason ?? "no reason given"}</p> : null}
        {card.shownStatus === "NO_RESPONSE" ? (
          <p className="font-sans text-[13px] text-[#E8A0A0]">{card.respondBy ? `Not answered by ${formatYardDateTime(card.respondBy)}` : "Not answered before the day of the job"}. Post it again or assign someone else.</p>
        ) : null}
        {canEdit && onTruck ? (
          <div className="space-y-2">
            <TruckSelect value={truck} onChange={setTruck} trucks={truckChoices} />
            {!card.truck && card.trucks?.length ? (
              <p className="font-sans text-[12px] text-[#A1A1AA]">The job itself names {trucksText(card.trucks)}.</p>
            ) : null}
            <DispatchChecks checks={truckChecks} ready={ready} />
            {truckBlocked ? <OverrideReason value={truckReason} onChange={setTruckReason} /> : null}
            {changed ? (
              <SecondaryBtn disabled={busy || !ready || (truckBlocked && !truckReason.trim())} onClick={() => void saveTruck(truck || null)}>
                {truckBlocked ? "Save Truck Anyway" : "Save Truck"}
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
        {card.conflictLabel && card.shownStatus === card.status ? (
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
        <LeftOutList rows={notPosted} />
        {confirmCancel ? (
          <ReasonField label="Why cancel this assignment?" value={reason} onChange={setReason} />
        ) : canRemove && onCancel ? (
          <GhostBtn onClick={() => setConfirmCancel(true)}>Cancel Assignment</GhostBtn>
        ) : null}
      </div>
    </DashboardModal>
  );
}

/** The checks of a job and of everybody on it, as they are now. */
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
  /** Manager role; the override is offered only on an open job, next to somebody who is blocked. */
  canOverride: boolean;
  onClose: () => void;
  onResolve?: (data: DispatchEligibility) => void;
  onDispatchAnyway?: (person: DispatchEligibility["technicians"][number]) => void;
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

  // A row saved with a conflict, before the checks refused one, also waits for an override.
  const stopped = (person: DispatchEligibility["technicians"][number]) => person.blocked || person.assignmentStatus === "CONFLICT";

  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title="Checks"
      widthClassName="max-w-xl"
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <SecondaryBtn onClick={onClose}>Close</SecondaryBtn>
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
            {[data.workOrderCode, data.customerName, data.locationName].filter((part) => part && part !== "—").join(" · ")}
          </p>
          {data.dispatchBlocked ? (
            <p className="font-sans text-[13px] text-[#CAC897]">{data.dispatchBlocked}</p>
          ) : data.workOrderStatus === "COMPLETE" ? (
            <p className="font-sans text-[13px] text-[#A1A1AA]">This job is complete, so nothing is checked any more.</p>
          ) : (
            <>
              <DispatchChecks checks={data.checks} />
              {data.technicians.map((person) => (
                <section key={person.assignmentId} className="space-y-2 border-t-[0.5px] border-[#18181B] pt-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-sans text-[13px] text-[#E4E4E7]">
                      {[person.name, formatYardDate(person.scheduledDate), person.truck].filter(Boolean).join(" · ")}
                    </h3>
                    {canOverride && stopped(person) ? <SecondaryBtn onClick={() => onDispatchAnyway?.(person)}>Dispatch Anyway</SecondaryBtn> : null}
                  </div>
                  <DispatchChecks checks={person.checks} />
                </section>
              ))}
              {data.technicians.length ? null : <p className="font-sans text-[13px] text-[#A1A1AA]">No technician is on this job yet.</p>}
            </>
          )}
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
      title="Dispatch Anyway"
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
        <div className="rounded-lg border-[0.5px] border-[#7F1D1D] bg-[#3B2020] px-3 py-3 font-sans text-[13px] leading-relaxed text-[#E4E4E7]">
          <p>{requirement}</p>
          <p className="mt-2">
            You can still dispatch {techName}. It is kept in the job&apos;s history with your name and your reason.
          </p>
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

/** Pick the new day (and tech), see its checks, give a reason, then confirm. Nothing is written before Confirm. */
export function ConfirmRescheduleModal({
  card,
  onClose,
  onDone,
}: {
  card: DispatchCard | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const [date, setDate] = React.useState("");
  const [employeeId, setEmployeeId] = React.useState("");
  const [reason, setReason] = React.useState("");
  /** What moves, once the card leaves the job's own date. Null: not answered yet. */
  const [moves, setMoves] = React.useState<"JOB" | "TECHNICIAN" | null>(null);
  const [preview, setPreview] = React.useState<{
    key: string;
    jobLabel?: string;
    fromLabel?: string;
    toLabel?: string;
    job?: DispatchJobDates | null;
    checks?: DispatchCheck[];
  } | null>(null);
  const [attempt, setAttempt] = React.useState(0);
  const [failed, setFailed] = React.useState(false);
  const key = [date, employeeId, moves].join(" ");
  // The answer on screen is about the choice before this one.
  const ready = preview?.key === key;
  const question = date ? jobDateQuestion(preview?.job) : null;
  const blocked = isBlocked(preview?.checks ?? []);
  const [busy, setBusy] = React.useState(false);
  // Prefill from the card each time one opens (state adjusted during render, not in an effect).
  const [stateFor, setStateFor] = React.useState<DispatchCard | null>(null);
  if (stateFor !== card) {
    setStateFor(card);
    setDate(card?.scheduledDate ?? "");
    setEmployeeId(card?.employeeId ?? "");
    setReason("");
    setMoves(null);
    setPreview(null);
  }

  React.useEffect(() => {
    if (!card || !date || !employeeId) return;
    let cancelled = false;
    setFailed(false);
    void operationsApi
      .rescheduleDispatch(card.id, { scheduledDate: date, employeeId: employeeId || undefined, force: false, moveJob: moves === "JOB" || undefined })
      .then((res) => {
        if (cancelled) return;
        setPreview({ ...res.data, key });
        // Alone on a job of one day: the job goes along, unless they say otherwise.
        if (!moves && res.data.job?.suggested) setMoves(res.data.job.suggested);
      })
      .catch((err) => {
        if (cancelled) return;
        toastApiError(err);
        // Not confirmed without it: whether the job moves too has to be asked first.
        setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [card, date, employeeId, moves, key, attempt]);

  const unchanged = date === card?.scheduledDate && employeeId === (card?.employeeId ?? "");

  async function confirm() {
    if (!card) return;
    if (!reason.trim()) {
      toastApiError(new Error("Reason is required"));
      return;
    }
    setBusy(true);
    try {
      const { data } = await operationsApi.rescheduleDispatch(card.id, {
        scheduledDate: date,
        employeeId: employeeId || undefined,
        force: true,
        moveJob: question ? moves === "JOB" : undefined,
        reason: reason.trim(),
        // One reason says both why it moves and why it moves in spite of what stops it.
        overrideReason: blocked ? reason.trim() : undefined,
      });
      toastSuccess(data.movedJob ? `Job moved to ${formatYardDate(data.movedJob.start)}` : "Reschedule confirmed");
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
          <PayrollPrimaryButton disabled={busy || !date || unchanged || !ready || (Boolean(question) && !moves) || (blocked && !canOverride(preview?.checks ?? []))} onClick={() => void confirm()}>
            {blocked ? "Reschedule Anyway" : "Confirm Reschedule"}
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
          <DashboardDateInput
            className={fieldClass}
            value={date}
            onChange={(e) => {
              setDate(e.target.value);
              setMoves(null);
            }}
          />
        </label>
        {question ? (
          <fieldset className="space-y-1">
            <legend className="mb-2 font-sans text-[13px] text-[#E4E4E7]">{question.planned}</legend>
            {([["JOB", "Move the whole job", question.whole], ["TECHNICIAN", "Only this technician", question.alone]] as const).map(([id, label, text]) => (
              <label key={id} className={cn("flex cursor-pointer items-start gap-3 rounded-lg px-3 py-2.5", moves === id ? "bg-[#27272A]" : "bg-[#161616] hover:bg-[#18181B]")}>
                <input type="radio" name="what-moves" className="mt-0.5 accent-[#E4E4E7]" checked={moves === id} onChange={() => setMoves(id)} />
                <span className="font-sans text-[13px]">
                  <span className="block text-[#E4E4E7]">{label}</span>
                  <span className="mt-0.5 block text-[12px] text-[#A1A1AA]">{text}</span>
                </span>
              </label>
            ))}
          </fieldset>
        ) : preview?.job?.why ? (
          <p className="font-sans text-[13px] text-[#CAC897]">{preview.job.why}</p>
        ) : null}
        <TechnicianPicker open={Boolean(card)} value={employeeId} name={employeeId === card?.employeeId ? card?.employeeName : null} onChange={setEmployeeId} />
        {failed ? (
          <p role="alert" className="flex flex-wrap items-center gap-3 font-sans text-[13px] text-[#FF6467]">
            This day could not be checked.
            <button type="button" className="text-[#E4E4E7] underline" onClick={() => setAttempt((n) => n + 1)}>
              Try again
            </button>
          </p>
        ) : (
          <DispatchChecks checks={date && employeeId ? preview?.checks : undefined} ready={ready || !date || !employeeId} />
        )}
        <ReasonField label={blocked ? "Why move it anyway?" : "Reason"} value={reason} onChange={setReason} />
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
    /** Somebody on the board may not be in the list of the field staff. */
    employeeName?: string;
    scheduledDate?: string;
    /** Opened for this job: it is chosen, with its own date. */
    workOrderId?: string;
  };
  onClose: () => void;
  onAssigned: () => void;
}) {
  const [employeeId, setEmployeeId] = React.useState("");
  const [when, setWhen] = React.useState<AssignDate>({ date: "", fromJob: false });
  const scheduledDate = when.date;
  const [jobType, setJobType] = React.useState("VISIT");
  const [job, setJob] = React.useState<DispatchOptions["workOrders"][number] | null>(null);
  const workOrderId = job?.value ?? "";
  // The job the dialog was opened for takes nobody any more.
  const [notOpen, setNotOpen] = React.useState(false);
  const [woSearch, setWoSearch] = React.useState("");
  const woQ = useDebouncedValue(woSearch.trim());
  const [workOrders, setWorkOrders] = React.useState<{ q: string; rows: DispatchOptions["workOrders"] } | null>(null);
  const [notes, setNotes] = React.useState("");
  const [truck, setTruck] = React.useState("");
  const truckChoices = useTruckChoices(open);
  const [overrideReason, setOverrideReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  // Checked as soon as there is a job; the person and the truck join in as they are picked.
  const { ready, results } = useDispatchChecks(
    open && workOrderId ? [{ workOrderId, employeeId: employeeId || undefined, date: scheduledDate || undefined, truck: truck || undefined }] : [],
  );
  const blocked = isBlocked(results[0] ?? []);

  React.useEffect(() => {
    if (!open) return;
    setOverrideReason("");
    setTruck("");
    setEmployeeId(defaults?.employeeId ?? "");
    setWhen({ date: defaults?.scheduledDate ?? "", fromJob: false });
    setJobType("VISIT");
    setJob(null);
    setNotOpen(false);
    setWoSearch("");
    setNotes("");
    if (!defaults?.workOrderId) return;
    let cancelled = false;
    void operationsApi
      .dispatchOptions({ jobId: defaults.workOrderId })
      .then((res) => {
        if (cancelled) return;
        const asked = res.data.workOrders.find((row) => row.value === defaults.workOrderId);
        if (asked) choose(asked);
        else setNotOpen(true);
      })
      .catch((err) => !cancelled && toastApiError(err));
    return () => {
      cancelled = true;
    };
  }, [open, defaults?.employeeId, defaults?.scheduledDate, defaults?.workOrderId]);

  function choose(next: DispatchOptions["workOrders"][number] | null) {
    setJob(next);
    setNotOpen(false);
    setWhen((now) => dateForJob(now, next));
  }

  // Open jobs, searched on the server (code, customer, location).
  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void operationsApi
      .dispatchOptions({ woQ: woQ || undefined })
      .then((res) => !cancelled && setWorkOrders({ q: woQ, rows: res.data.workOrders }))
      .catch((err) => {
        if (cancelled) return;
        // The last list stays, and is no longer "searching".
        setWorkOrders((last) => ({ q: woQ, rows: last?.rows ?? [] }));
        toastApiError(err);
      });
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
        overrideReason: blocked ? overrideReason.trim() : undefined,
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

  const found = workOrders?.rows ?? options?.workOrders ?? [];
  // The chosen job stays in the list while another one is searched.
  const woList = job && !found.some((row) => row.value === job.value) ? [job, ...found] : found;
  const dateNote = otherDayNote(scheduledDate, job);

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
            disabled={busy || !employeeId || !workOrderId || !scheduledDate || !ready || (blocked && !overrideReason.trim())}
            onClick={() => void submit()}
          >
            {blocked ? "Assign Anyway" : "Assign Job"}
          </PayrollPrimaryButton>
        </div>
      }
    >
      <div className="space-y-3">
        <TechnicianPicker open={open} value={employeeId} name={employeeId === defaults?.employeeId ? defaults?.employeeName : null} onChange={setEmployeeId} />
        <TruckSelect value={truck} onChange={setTruck} trucks={truckChoices} />
        <label className="flex flex-col gap-2">
          <span className="font-sans text-[12px] uppercase text-[#71717B]">
            Date
          </span>
          <DashboardDateInput
            className={fieldClass}
            value={scheduledDate}
            onChange={(e) => setWhen({ date: e.target.value, fromJob: false })}
          />
          {dateNote ? <span className="font-sans text-[13px] text-[#CAC897]">{dateNote}</span> : null}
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
          <DashboardSelect
            aria-label="Work order"
            className={fieldClass}
            value={workOrderId}
            onSearch={setWoSearch}
            loading={workOrders?.q !== woSearch.trim()}
            emptyMessage="No open work orders match"
            onChange={(e) => choose(woList.find((row) => row.value === e.target.value) ?? null)}
          >
            <option value="">
              {woList.length || workOrders?.q !== "" ? "Select work order" : "No open work orders"}
            </option>
            {woList.map((w) => (
              <option key={w.value} value={w.value}>
                {w.label}
              </option>
            ))}
          </DashboardSelect>
          {notOpen ? <span className="font-sans text-[13px] text-[#CAC897]">This job can’t be given to a technician right now. Its page says why.</span> : null}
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
        <DispatchChecks checks={results[0]} ready={ready} />
        {canOverride(results[0] ?? []) ? <OverrideReason value={overrideReason} onChange={setOverrideReason} /> : null}
      </div>
    </DashboardModal>
  );
}

function CandidateList({ title, people, selected, onSelect }: { title: string; people: DispatchReassignData["candidates"]; selected: string; onSelect: (employeeId: string) => void }) {
  if (!people.length) return null;
  return (
    <fieldset>
      <legend className="mb-2 font-sans text-[12px] uppercase text-[#A1A1AA]">{title}</legend>
      <ul className="space-y-1">
        {people.map((person) => (
          <li key={person.employeeId}>
            <label className={cn("flex cursor-pointer items-start gap-3 rounded-lg px-3 py-2.5", selected === person.employeeId ? "bg-[#27272A]" : "bg-[#161616] hover:bg-[#18181B]")}>
              <input
                type="radio"
                name="reassign-to"
                className="mt-0.5 accent-[#E4E4E7]"
                checked={selected === person.employeeId}
                onChange={() => onSelect(person.employeeId)}
              />
              <span className="font-sans text-[13px]">
                <span className="block text-[#E4E4E7]">{person.name}</span>
                <span className={cn("mt-0.5 block text-[12px]", person.eligible ? "text-[#A1A1AA]" : "text-[#E8A0A0]")}>{person.detail}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
    </fieldset>
  );
}

/** Gives the job to somebody else. Somebody who is blocked can be picked too, with a written reason. */
export function ReassignModal({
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
  const [data, setData] = React.useState<DispatchReassignData | null>(null);
  const [selected, setSelected] = React.useState("");
  const [search, setSearch] = React.useState("");
  const q = useDebouncedValue(search.trim());
  /** The chosen person, who stays on screen while another name is searched. */
  const [picked, setPicked] = React.useState<DispatchReassignData["candidates"][number] | null>(null);
  const [notifyNew, setNotifyNew] = React.useState(true);
  const [note, setNote] = React.useState("");
  const [truck, setTruck] = React.useState("");
  const truckChoices = useTruckChoices(open);
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [result, setResult] = React.useState<{ message: string; banner: string } | null>(null);

  React.useEffect(() => {
    if (!open || !assignmentId) return;
    setData(null);
    setSelected("");
    setPicked(null);
    setSearch("");
    setNote("");
    setNotifyNew(true);
    setReason("");
    setResult(null);
  }, [open, assignmentId]);

  React.useEffect(() => {
    if (!open || !assignmentId) return;
    let cancelled = false;
    void operationsApi
      .reassignCandidates(assignmentId, q || undefined)
      .then((res) => {
        if (cancelled) return;
        setData((shown) => {
          // Only the first answer fills the truck in: later ones are searches.
          if (!shown) setTruck(res.data.truck ?? "");
          return res.data;
        });
      })
      .catch((err) => !cancelled && toastApiError(err));
    return () => {
      cancelled = true;
    };
  }, [open, assignmentId, q]);

  const people = picked && data && !data.candidates.some((person) => person.employeeId === picked.employeeId) ? [picked, ...data.candidates] : (data?.candidates ?? []);
  function select(employeeId: string) {
    setSelected(employeeId);
    setPicked(people.find((person) => person.employeeId === employeeId) ?? null);
  }

  const { ready, results } = useDispatchChecks(
    open && data && selected ? [{ workOrderId: data.workOrderId, employeeId: selected, date: data.scheduledDate, truck: truck || undefined, assignmentId: data.assignmentId }] : [],
  );
  const blocked = isBlocked(results[0] ?? []);

  async function reassign() {
    if (!assignmentId) return;
    setBusy(true);
    try {
      const res = await operationsApi.reassignDispatch(assignmentId, {
        employeeId: selected,
        notifyTechnician: notifyNew,
        note: note.trim() || undefined,
        truck: truck || null,
        overrideReason: blocked ? reason.trim() : undefined,
      });
      setResult(res.data);
      onDone();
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
        title="Technician Reassigned"
        titleLeading={<span className="text-[#5ECF8E]">✓</span>}
        widthClassName="max-w-[480px]"
        footer={
          <div className="flex w-full flex-wrap items-center justify-end gap-2">
            <SecondaryBtn
              onClick={() => {
                if (data) router.push(`/operations/work-orders/${data.workOrderId}`);
                onClose();
              }}
            >
              View Work Order
            </SecondaryBtn>
            <PayrollPrimaryButton onClick={onClose}>Done</PayrollPrimaryButton>
          </div>
        }
      >
        <p className="font-sans text-[13px] uppercase leading-relaxed text-[#71717B]">{result.message}</p>
        <div className="mt-4 rounded-lg border-[0.5px] border-[#18181B] bg-[#18181B] px-4 py-3 text-center">
          <p className="font-sans text-[12px] uppercase text-[#5ECF8E]">{result.banner}</p>
        </div>
      </DashboardModal>
    );
  }

  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title="Reassign Technician"
      widthClassName="max-w-[560px]"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <GhostBtn onClick={onClose}>Cancel</GhostBtn>
          <PayrollPrimaryButton disabled={busy || !selected || !ready || (blocked && !reason.trim())} onClick={() => void reassign()}>
            {blocked ? "Reassign Anyway" : "Reassign"}
          </PayrollPrimaryButton>
        </div>
      }
    >
      {!data ? (
        <p className="font-sans text-[13px] uppercase text-[#71717B]">Loading…</p>
      ) : (
        <div className="space-y-4">
          <div>
            <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">{data.summaryLine}</p>
            <p className="mt-1 font-sans text-[12px] uppercase text-[#71717B]">{data.scheduleLine}</p>
            <p className="mt-1 font-sans text-[12px] uppercase text-[#C8C8C8]">{data.currentBanner}</p>
            {data.declineReason ? <p className="mt-1 font-sans text-[12px] text-[#E8A0A0]">Declined: {data.declineReason}</p> : null}
          </div>
          <div className="flex flex-col gap-2">
            <input className={fieldClass} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name" aria-label="Search people" autoComplete="off" />
            <PeopleNote q={q} shown={data.candidates.length} total={data.total} />
          </div>
          <div className="max-h-72 space-y-4 overflow-y-auto">
            <CandidateList title="Can take it" people={people.filter((person) => person.eligible)} selected={selected} onSelect={select} />
            <CandidateList title="Blocked · needs a reason" people={people.filter((person) => !person.eligible)} selected={selected} onSelect={select} />
            {data.candidates.length ? null : <p className="font-sans text-[13px] text-[#A1A1AA]">{q ? "Nobody else who works here has that name." : "There is no other active technician."}</p>}
          </div>

          <TruckSelect value={truck} onChange={setTruck} trucks={truckChoices} />

          <label className="flex items-center gap-2">
            <input type="checkbox" checked={notifyNew} onChange={(e) => setNotifyNew(e.target.checked)} className="accent-[#5ECF8E]" />
            <span className="font-sans text-[12px] uppercase text-[#C8C8C8]">Post To The New Technician&apos;s Mobile App</span>
          </label>

          <label className="block space-y-1.5">
            <span className="font-sans text-[12px] uppercase text-[#71717B]">Note To New Technician</span>
            <input className={fieldClass} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add note..." />
          </label>
          <DispatchChecks checks={results[0]} ready={ready} />
          {canOverride(results[0] ?? []) ? <OverrideReason value={reason} onChange={setReason} /> : null}
        </div>
      )}
    </DashboardModal>
  );
}

/** The jobs of the day that stay behind, and why. */
function LeftOutList({ rows }: { rows: DispatchLeftOut[] }) {
  if (!rows.length) return null;
  return (
    <section className="mt-4">
      <h3 className="font-sans text-[13px] text-[#E8A0A0]">{rows.length === 1 ? "1 job is not posted" : `${rows.length} jobs are not posted`}</h3>
      <ul className="mt-1 max-h-60 divide-y divide-[#18181B] overflow-y-auto">
        {rows.map((row) => (
          <li key={row.assignmentId} className="py-2.5 font-sans text-[13px] text-[#C8C8C8]">
            <p className="text-[#E4E4E7]">
              <RecordLink href={`/operations/work-orders/${row.workOrderId}`}>{row.workOrderCode}</RecordLink> · {row.technician}
            </p>
            {row.reasons.map((reason) => (
              <p key={reason.text}>
                <RecordLink href={reason.href}>{reason.text}</RecordLink>
              </p>
            ))}
          </li>
        ))}
      </ul>
    </section>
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
        <LeftOutList rows={result.leftOut} />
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
          {current ? (current.jobs ? current.summaryLine : current.leftOut.length ? `Nothing can be posted on ${current.dateLabel}` : `No assigned jobs waiting to post on ${current.dateLabel}`) : "Loading…"}
        </p>
      </div>
      <LeftOutList rows={current?.leftOut ?? []} />
    </DashboardModal>
  );
}
