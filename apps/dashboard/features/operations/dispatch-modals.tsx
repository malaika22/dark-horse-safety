"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { DashboardDateInput, DashboardFormGrid, DashboardModal, DashboardSelect, DashboardTextField, DashboardToolbarButton, cn, nameCase, personCase, sentenceCase } from "@dark-horse-safety/ui";
import {
  operationsApi,
  type DispatchCard,
  type DispatchDeliveryPreview,
  type DispatchDeliveryResult,
  type DispatchEligibility,
  type DispatchLeftOut,
  type DispatchOptions,
  type DispatchReady,
  type DispatchReassignData,
  type DispatchReassignResult,
} from "@/lib/operations-api";
import { canOverride, isBlocked, notAboutJob, type DispatchCheck } from "@/lib/dispatch-checks";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { formatYardDate, formatYardDateTime, yardTodayYmd } from "@/lib/yard-time";
import { answerLine, cardHours, dateForJob, hoursForJob, jobDateQuestion, otherDayNote, plainNotes, type AssignDate, type AssignHours, type DispatchJobDates } from "@/lib/dispatch-calendar";
import { useDebouncedValue } from "@/lib/use-url-search";
import { PayrollPrimaryButton } from "@/features/hr/payroll-resolve-modals";
import { Facts, RecordLink, type Fact } from "@/features/records/record-parts";
import { NOT_LISTED, truckHref, trucksText } from "@/lib/job-trucks";
import { DispatchChecks, OverrideReason, useDispatchChecks } from "./dispatch-checks";
import { StateBadge, jobStepWords } from "./dispatch-list";
import { PeopleNote, TechnicianPicker } from "./technician-picker";
import { TruckSelect, useTruckChoices } from "./truck-select";

const fieldClass =
  "h-10 w-full appearance-none rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[13px] text-[#E4E4E7] outline-none placeholder:text-[#A1A1AA]";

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
      className="rounded-lg px-3 py-2 font-sans text-[13px] font-normal text-[#A1A1AA] transition-colors hover:text-[#E4E4E7] disabled:opacity-50"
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

const say = "font-sans text-[13px] leading-5";
const VISITS = [["VISIT", "Visit"], ["CALL", "Call"], ["TASK", "Task"]] as const;

/** The two times of one technician. */
function HoursFields({ hours, onChange, hint }: { hours: { startTime: string; endTime: string }; onChange: (hours: { startTime: string; endTime: string }) => void; hint?: string | null }) {
  return (
    <div className="space-y-2">
      <DashboardFormGrid className="grid-cols-2 gap-3">
        <DashboardTextField label="Start" type="time" value={hours.startTime} onChange={(event) => onChange({ ...hours, startTime: event.target.value })} />
        <DashboardTextField label="End" type="time" value={hours.endTime} onChange={(event) => onChange({ ...hours, endTime: event.target.value })} />
      </DashboardFormGrid>
      {hint ? <p className="font-sans text-[12px] text-[#A1A1AA]">{hint}</p> : null}
    </div>
  );
}

/** Something a dialog needs could not be read. What was typed stays. */
function ReadFailed({ children, onRetry }: { children: React.ReactNode; onRetry: () => void }) {
  return (
    <p role="alert" className="flex flex-wrap items-center gap-3 font-sans text-[13px] text-[#FF6467]">
      {children}
      <button type="button" className="text-[#E4E4E7] underline" onClick={onRetry}>
        Try again
      </button>
    </p>
  );
}

/** What an assignment is about: the job, where, who, when and with which truck. Every name opens its record. */
function cardFacts(card: DispatchCard): Fact[] {
  return [
    { label: "Customer", value: <RecordLink href={`/crm/accounts/${card.customerId}`}>{nameCase(card.customerName)}</RecordLink> },
    {
      label: "Site",
      value: card.locationName !== "—" && (
        <>
          <RecordLink href={card.locationId && `/crm/locations/${card.locationId}`}>{nameCase(card.locationName)}</RecordLink>
          {card.locationMeta ? `, ${nameCase(card.locationMeta)}` : ""}
        </>
      ),
    },
    { label: "Day", value: [formatYardDate(card.scheduledDate, { weekday: "short", month: "short", day: "numeric", year: "numeric" }), cardHours(card)].filter(Boolean).join(", ") },
    { label: "Technician", value: card.employeeId ? <RecordLink href={`/hr/employees/${card.employeeId}`}>{personCase(card.employeeName)}</RecordLink> : "Nobody yet" },
    {
      label: "Truck",
      value: Boolean(card.trucks?.length) && card.trucks!.map((truck, index) => (
        <React.Fragment key={truck.name}>
          {index ? ", " : ""}
          <RecordLink href={truckHref(truck)}>{truck.name}</RecordLink>
          {truck.old ? ` (${NOT_LISTED.toLowerCase()})` : ""}
        </React.Fragment>
      )),
    },
    { label: "Job type", value: sentenceCase(card.jobTypes.join(", ")) },
  ];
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
      <span className="font-sans text-[12px] text-[#A1A1AA]">{label} *</span>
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
  onPostAnyway,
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
  /** Sends it in spite of what stopped it, with a written reason. */
  onPostAnyway?: (card: DispatchCard, reason: string) => Promise<void>;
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
  const visit = VISITS.find(([id]) => id === card.visitType && id !== "VISIT");
  const answer = answerLine(card);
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
      title={`${card.workOrderCode}, assignment`}
      widthClassName="max-w-lg"
      footer={
        confirmCancel ? (
          <div className="flex flex-wrap justify-end gap-2">
            <SecondaryBtn disabled={busy} onClick={() => setConfirmCancel(false)}>
              Keep the assignment
            </SecondaryBtn>
            <button
              type="button"
              disabled={busy || !reason.trim()}
              onClick={() => void cancelAssignment()}
              className="btn-base inline-flex h-8 items-center justify-center rounded-lg bg-[#FF4D4D] px-3 font-sans text-[12px] font-normal text-white disabled:opacity-50"
            >
              Cancel the assignment
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap justify-end gap-2">
            <SecondaryBtn onClick={onClose}>Close</SecondaryBtn>
            <SecondaryBtn onClick={() => onOpenWorkOrder?.(card.workOrderId)}>Open job</SecondaryBtn>
            {canEdit ? (
              <>
                <SecondaryBtn onClick={() => onChecks?.(card)}>Checks</SecondaryBtn>
                <SecondaryBtn onClick={() => onReassign?.(card)}>{card.employeeId ? "Reassign…" : "Give it to somebody…"}</SecondaryBtn>
                {!card.employeeId ? null : canPost || canPostAgain ? (
                  <>
                    <SecondaryBtn onClick={() => onReschedule?.(card)}>Reschedule…</SecondaryBtn>
                    <PayrollPrimaryButton disabled={busy} onClick={() => void (canPost ? post() : postAgain())}>
                      {canPost ? "Post to phone" : "Post again"}
                    </PayrollPrimaryButton>
                  </>
                ) : (
                  <PayrollPrimaryButton onClick={() => onReschedule?.(card)}>Reschedule…</PayrollPrimaryButton>
                )}
              </>
            ) : null}
          </div>
        )
      }
    >
      <div className="space-y-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <StateBadge card={card} />
            {card.highPriority ? <span className={cn(say, "text-[#FFB900]")}>High priority</span> : null}
            {jobStepWords(card) ? <span className={cn(say, "text-[#A1A1AA]")}>{jobStepWords(card)}</span> : null}
          </div>
          {answer ? <p className={cn(say, "break-words", card.state === "DECLINED" || card.state === "NO_RESPONSE" ? "text-[#E8A0A0]" : "text-[#A1A1AA]")}>{answer}</p> : null}
          {card.state === "NO_RESPONSE" ? <p className={cn(say, "text-[#A1A1AA]")}>Post it again or give it to somebody else.</p> : null}
          {card.postedAt ? <p className={cn(say, "text-[#A1A1AA]")}>Posted to the phone {formatYardDateTime(card.postedAt)}</p> : null}
        </div>
        {card.problems?.length ? <Reasons title="What stops it today" reasons={card.problems} /> : null}
        <Facts
          items={[
            ...cardFacts(card),
            { label: "Kind of visit", value: visit?.[1] },
            { label: "Allowed in spite of a check", value: card.overrideReason && `${card.overrideByName ?? "A manager"}: ${card.overrideReason}` },
            // The notes of the client's records are names, not notes.
            { label: "Notes", value: !card.clientRecord && card.notes && <span className="whitespace-pre-line">{plainNotes(card.notes)}</span> },
          ]}
        />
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
                {truckBlocked ? "Save the truck anyway" : "Save the truck"}
              </SecondaryBtn>
            ) : null}
          </div>
        ) : canRemove && onTruck && card.truck ? (
          <GhostBtn disabled={busy} onClick={() => void saveTruck(null)}>
            Take the truck off
          </GhostBtn>
        ) : null}
        {card.conflictLabel && card.shownStatus === card.status && !card.problems?.length ? <p className={cn(say, "text-[#E8A0A0]")}>{sentenceCase(card.conflictLabel)}</p> : null}
        {card.clientRecord ? (
          <p className={cn(say, "text-[#A1A1AA]")}>From the client&apos;s records, so nothing here can be changed.</p>
        ) : card.workOrderStatus === "COMPLETE" ? (
          <p className={cn(say, "text-[#A1A1AA]")}>This job is finished, so who was on it can&apos;t be changed.</p>
        ) : card.dispatchBlocked ? (
          <p className="font-sans text-[12px] text-[#FFB900]">{card.dispatchBlocked}</p>
        ) : null}
        <LeftOutList rows={notPosted} onPostAnyway={onPostAnyway && ((_row, why) => onPostAnyway(card, why))} />
        {confirmCancel ? (
          <ReasonField label="Why cancel this assignment?" value={reason} onChange={setReason} />
        ) : canRemove && onCancel ? (
          <GhostBtn onClick={() => setConfirmCancel(true)}>Cancel this assignment…</GhostBtn>
        ) : null}
      </div>
    </DashboardModal>
  );
}

/** The checks of a job and of everybody on it, as they are now. */
export function EligibilityCheckModal({
  open,
  workOrderId,
  manager,
  onClose,
  onResolve,
  onDispatchAnyway,
}: {
  open: boolean;
  workOrderId: string | null;
  /** Manager role; the override is offered only on an open job, next to somebody who is blocked. */
  manager: boolean;
  onClose: () => void;
  onResolve?: (data: DispatchEligibility) => void;
  onDispatchAnyway?: (person: DispatchEligibility["technicians"][number]) => void;
}) {
  const [data, setData] = React.useState<DispatchEligibility | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [attempt, setAttempt] = React.useState(0);

  React.useEffect(() => {
    if (!open || !workOrderId) return;
    let cancelled = false;
    setData(null);
    setFailed(false);
    void operationsApi
      .dispatchEligibility(workOrderId)
      .then((res) => !cancelled && setData(res.data))
      .catch((err) => {
        if (cancelled) return;
        toastApiError(err);
        setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [open, workOrderId, attempt]);

  // A row saved with a conflict, before the checks refused one, also waits for an override.
  const mayGo = (person: DispatchEligibility["technicians"][number]) => canOverride(person.checks) || (person.assignmentStatus === "CONFLICT" && !isBlocked(person.checks));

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
            Open job
          </PayrollPrimaryButton>
        </div>
      }
    >
      {!data ? (
        failed ? <ReadFailed onRetry={() => setAttempt((n) => n + 1)}>The checks could not be read.</ReadFailed> : <p className={cn(say, "text-[#A1A1AA]")}>Checking…</p>
      ) : (
        <div className="space-y-4">
          <p className="font-sans text-[12px] text-[#A1A1AA]">
            {[data.workOrderCode, nameCase(data.customerName), nameCase(data.locationName)].filter((part) => part && part !== "—").join(", ")}
          </p>
          {data.dispatchBlocked ? (
            <p className="font-sans text-[13px] text-[#CAC897]">{data.dispatchBlocked}</p>
          ) : data.workOrderStatus === "COMPLETE" ? (
            <p className="font-sans text-[13px] text-[#A1A1AA]">This job is finished, so nothing is checked any more.</p>
          ) : (
            <>
              <DispatchChecks checks={data.checks} />
              {data.technicians.map((person) => (
                <section key={person.assignmentId} className="space-y-2 border-t-[0.5px] border-[#18181B] pt-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-sans text-[13px] text-[#E4E4E7]">
                      <RecordLink href={`/hr/employees/${person.employeeId}`}>{personCase(person.name)}</RecordLink>
                      {[" on " + formatYardDate(person.scheduledDate), person.truck && `truck ${person.truck}`].filter(Boolean).join(", ")}
                    </h3>
                    {manager && mayGo(person) ? <SecondaryBtn onClick={() => onDispatchAnyway?.(person)}>Go ahead anyway…</SecondaryBtn> : null}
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
      title="Go ahead anyway?"
      widthClassName="max-w-md"
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <SecondaryBtn onClick={onClose}>Cancel</SecondaryBtn>
          <button
            type="button"
            disabled={busy || !reason.trim()}
            onClick={() => void submit()}
            className="btn-base inline-flex h-8 items-center justify-center rounded-lg bg-[#FF4D4D] px-3 font-sans text-[12px] font-normal text-white disabled:opacity-50"
          >
            Go ahead anyway
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="rounded-lg border-[0.5px] border-[#7F1D1D] bg-[#3B2020] px-3 py-3 font-sans text-[13px] leading-relaxed text-[#E4E4E7]">
          <p>{requirement}</p>
          <p className="mt-2">{techName} can still go. If the job is not on the phone yet, it is posted now.</p>
        </div>
        <OverrideReason value={reason} onChange={setReason} />
      </div>
    </DashboardModal>
  );
}

/** Pick the new day, hours and technician, see the checks, give a reason, then confirm. Nothing is written before Confirm. */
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
  const [hours, setHours] = React.useState({ startTime: "", endTime: "" });
  const [employeeId, setEmployeeId] = React.useState("");
  const [reason, setReason] = React.useState("");
  /** What moves, once the card leaves the job's own date. Null: not answered yet. */
  const [moves, setMoves] = React.useState<"JOB" | "TECHNICIAN" | null>(null);
  const [preview, setPreview] = React.useState<{
    key: string;
    job?: DispatchJobDates | null;
    checks?: DispatchCheck[];
  } | null>(null);
  const [attempt, setAttempt] = React.useState(0);
  const [failed, setFailed] = React.useState(false);
  const { startTime, endTime } = hours;
  const own = { startTime: card?.startTime ?? "", endTime: card?.endTime ?? "" };
  // Only what was changed is sent: an old time that is not a plain "07:00" stays as it is.
  const newStart = startTime === own.startTime ? undefined : startTime;
  const newEnd = endTime === own.endTime ? undefined : endTime;
  const key = [date, startTime, endTime, employeeId, moves].join(" ");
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
    setHours({ startTime: card?.startTime ?? "", endTime: card?.endTime ?? "" });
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
      .rescheduleDispatch(card.id, { scheduledDate: date, startTime: newStart, endTime: newEnd, employeeId: employeeId || undefined, force: false, moveJob: moves === "JOB" || undefined })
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
  }, [card, date, newStart, newEnd, employeeId, moves, key, attempt]);

  const samePerson = employeeId === (card?.employeeId ?? "");
  const unchanged = date === card?.scheduledDate && samePerson && newStart === undefined && newEnd === undefined;
  const onPhone = card?.status === "POSTED" || card?.status === "ACCEPTED";

  async function confirm() {
    if (!card) return;
    setBusy(true);
    try {
      const { data } = await operationsApi.rescheduleDispatch(card.id, {
        scheduledDate: date,
        startTime: newStart,
        endTime: newEnd,
        employeeId: employeeId || undefined,
        force: true,
        moveJob: question ? moves === "JOB" : undefined,
        reason: reason.trim(),
        // One reason says both why it moves and why it moves in spite of what stops it.
        overrideReason: blocked ? reason.trim() : undefined,
      });
      toastSuccess(data.movedJob ? `Job moved to ${formatYardDate(data.movedJob.start)}` : "Rescheduled");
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
      title="Reschedule"
      widthClassName="max-w-md"
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <SecondaryBtn onClick={onClose}>Cancel</SecondaryBtn>
          <PayrollPrimaryButton disabled={busy || !date || unchanged || !ready || !reason.trim() || (Boolean(question) && !moves) || (blocked && !canOverride(preview?.checks ?? []))} onClick={() => void confirm()}>
            {blocked ? "Reschedule anyway" : "Reschedule"}
          </PayrollPrimaryButton>
        </div>
      }
    >
      <div className="space-y-3">
        {card ? <Facts items={[{ label: "Job", value: <RecordLink href={`/operations/work-orders/${card.workOrderId}`}>{card.workOrderCode}</RecordLink> }, ...cardFacts(card)]} /> : null}
        <label className="flex flex-col gap-2">
          <span className="font-sans text-[12px] text-[#A1A1AA]">New day</span>
          <DashboardDateInput
            className={fieldClass}
            value={date}
            onChange={(e) => {
              setDate(e.target.value);
              setMoves(null);
            }}
          />
        </label>
        <HoursFields hours={hours} onChange={setHours} hint="The hours of this technician. The job keeps its own." />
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
        <TechnicianPicker open={Boolean(card)} value={employeeId} name={employeeId === card?.employeeId && card?.employeeName ? personCase(card.employeeName) : null} onChange={setEmployeeId} />
        {onPhone && !unchanged ? <p className={cn(say, "text-[#A1A1AA]")}>{samePerson ? "The technician gets a notice about the change." : "It goes to the new technician's phone, who has to accept it. The other one gets a notice."}</p> : null}
        {failed ? (
          <ReadFailed onRetry={() => setAttempt((n) => n + 1)}>This choice could not be checked.</ReadFailed>
        ) : (
          <DispatchChecks checks={date && employeeId ? preview?.checks : undefined} ready={ready || !date || !employeeId} />
        )}
        <ReasonField label={blocked ? "Why move it anyway?" : "Reason"} value={reason} onChange={setReason} />
      </div>
    </DashboardModal>
  );
}

/** "WO-1 · CUSTOMER · SITE" in normal letters. */
const jobChoice = (label: string) => label.split(" · ").map((part, index) => (index ? nameCase(part) : part)).join(", ");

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
  const [hours, setHours] = React.useState<AssignHours>({ startTime: "", endTime: "", typed: false });
  const { startTime, endTime } = hours;
  const [postNow, setPostNow] = React.useState(false);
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
    open && workOrderId ? [{ workOrderId, employeeId: employeeId || undefined, date: scheduledDate || undefined, startTime: startTime || undefined, endTime: endTime || undefined, truck: truck || undefined }] : [],
  );
  const blocked = isBlocked(results[0] ?? []);

  React.useEffect(() => {
    if (!open) return;
    setOverrideReason("");
    setTruck("");
    setEmployeeId(defaults?.employeeId ?? "");
    setWhen({ date: defaults?.scheduledDate ?? "", fromJob: false });
    setHours({ startTime: "", endTime: "", typed: false });
    setPostNow(false);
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
    setHours((now) => hoursForJob(now, next));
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
    setBusy(true);
    try {
      await operationsApi.assignDispatchJob({
        employeeId,
        workOrderId,
        scheduledDate,
        startTime: startTime || undefined,
        endTime: endTime || undefined,
        jobType,
        postToMobile: postNow || undefined,
        notes: notes.trim() || undefined,
        truck: truck || undefined,
        overrideReason: blocked ? overrideReason.trim() : undefined,
      });
      toastSuccess(postNow ? "Assigned and posted to the phone" : "Assigned. Not on the phone until it is posted");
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
      title="Assign a job"
      widthClassName="max-w-md"
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <SecondaryBtn onClick={onClose}>Cancel</SecondaryBtn>
          <PayrollPrimaryButton
            disabled={busy || !employeeId || !workOrderId || !scheduledDate || !ready || (blocked && !overrideReason.trim())}
            onClick={() => void submit()}
          >
            {blocked ? "Assign anyway" : "Assign"}
          </PayrollPrimaryButton>
        </div>
      }
    >
      <div className="space-y-3">
        <label className="flex flex-col gap-2">
          <span className="font-sans text-[12px] text-[#A1A1AA]">
            Job
          </span>
          <DashboardSelect
            aria-label="Job"
            className={fieldClass}
            value={workOrderId}
            onSearch={setWoSearch}
            loading={workOrders?.q !== woSearch.trim()}
            emptyMessage="No open job matches"
            onChange={(e) => choose(woList.find((row) => row.value === e.target.value) ?? null)}
          >
            <option value="">
              {woList.length || workOrders?.q !== "" ? "Select job" : "No open jobs"}
            </option>
            {woList.map((w) => (
              <option key={w.value} value={w.value}>
                {jobChoice(w.label)}
              </option>
            ))}
          </DashboardSelect>
          {notOpen ? <span className="font-sans text-[13px] text-[#CAC897]">This job can&apos;t be given to a technician right now. <RecordLink href={`/operations/work-orders/${defaults?.workOrderId}`}>Its page says why.</RecordLink></span> : null}
        </label>
        <TechnicianPicker open={open} value={employeeId} name={employeeId === defaults?.employeeId ? defaults?.employeeName : null} onChange={setEmployeeId} />
        <label className="flex flex-col gap-2">
          <span className="font-sans text-[12px] text-[#A1A1AA]">
            Day
          </span>
          <DashboardDateInput
            className={fieldClass}
            value={scheduledDate}
            onChange={(e) => setWhen({ date: e.target.value, fromJob: false })}
          />
          {dateNote ? <span className="font-sans text-[13px] text-[#CAC897]">{dateNote}</span> : null}
        </label>
        <HoursFields
          hours={hours}
          onChange={(next) => setHours({ ...next, typed: true })}
          hint={job && cardHours(job) && (!startTime || !endTime) ? `Left empty, the job's own hours count: ${cardHours(job)}.` : null}
        />
        <TruckSelect value={truck} onChange={setTruck} trucks={truckChoices} />
        <div role="group" aria-label="Kind of visit">
          <p className="mb-2 font-sans text-[12px] text-[#A1A1AA]">Kind of visit, shown on the phone</p>
          <div className="flex flex-wrap gap-2">
            {VISITS.map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={jobType === id}
                onClick={() => setJobType(id)}
                className={cn("rounded-lg px-3 py-2 font-sans text-[13px]", jobType === id ? "bg-[#E4E4E7] text-[#111111]" : "bg-[#18181B] text-[#E4E4E7]")}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <label className="flex flex-col gap-2">
          <span className="font-sans text-[12px] text-[#A1A1AA]">
            Notes for the technician
          </span>
          <textarea
            rows={3}
            className={cn(fieldClass, "h-auto min-h-[72px] py-2")}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={postNow} onChange={(e) => setPostNow(e.target.checked)} className="accent-[#5ECF8E]" />
          <span className={cn(say, "text-[#E4E4E7]")}>Post it to the technician&apos;s phone now</span>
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
      <legend className="mb-2 font-sans text-[12px] text-[#A1A1AA]">{title}</legend>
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
                <span className="block text-[#E4E4E7]">{personCase(person.name)}</span>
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
  card,
  onClose,
  onDone,
}: {
  /** Null: closed. */
  card: DispatchCard | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const router = useRouter();
  const open = Boolean(card);
  const assignmentId = card?.id;
  const [data, setData] = React.useState<DispatchReassignData | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [attempt, setAttempt] = React.useState(0);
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
  const [result, setResult] = React.useState<DispatchReassignResult | null>(null);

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
    setTruck(card?.truck ?? "");
    // The card is the one the dialog was opened with; a refresh of the page behind it must not clear what was typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, assignmentId]);

  React.useEffect(() => {
    if (!open || !assignmentId) return;
    let cancelled = false;
    setFailed(false);
    void operationsApi
      .reassignCandidates(assignmentId, q || undefined)
      .then((res) => !cancelled && setData(res.data))
      .catch((err) => {
        if (cancelled) return;
        toastApiError(err);
        setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [open, assignmentId, q, attempt]);

  const people = picked && data && !data.candidates.some((person) => person.employeeId === picked.employeeId) ? [picked, ...data.candidates] : (data?.candidates ?? []);
  function select(employeeId: string) {
    setSelected(employeeId);
    setPicked(people.find((person) => person.employeeId === employeeId) ?? null);
  }

  const { ready, results } = useDispatchChecks(
    card && selected ? [{ workOrderId: card.workOrderId, employeeId: selected, date: card.scheduledDate, truck: truck || undefined, assignmentId: card.id }] : [],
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

  if (result && card) {
    const [to, from] = [personCase(result.to), result.from && personCase(result.from)];
    return (
      <DashboardModal
        open={open}
        onClose={onClose}
        title={`${to} has the job`}
        widthClassName="max-w-[480px]"
        footer={
          <div className="flex w-full flex-wrap items-center justify-end gap-2">
            <SecondaryBtn onClick={() => router.push(`/operations/work-orders/${card.workOrderId}`)}>Open job</SecondaryBtn>
            <PayrollPrimaryButton onClick={onClose}>Done</PayrollPrimaryButton>
          </div>
        }
      >
        <p className={cn(say, "text-[#E4E4E7]")}>
          {to} is on {card.workOrderCode} on {formatYardDate(card.scheduledDate)}{from ? `, and ${from} no longer is` : ""}.{" "}
          {result.posted ? "It is on the new technician's phone and waits for an answer." : "It is not on the phone yet. Post it when the day is ready."}
          {result.overridden ? " Your reason is kept in the job's history." : ""}
        </p>
      </DashboardModal>
    );
  }

  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title={card?.employeeId ? "Reassign" : "Give it to somebody"}
      widthClassName="max-w-[560px]"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <GhostBtn onClick={onClose}>Cancel</GhostBtn>
          <PayrollPrimaryButton disabled={busy || !selected || !ready || (blocked && !reason.trim())} onClick={() => void reassign()}>
            {blocked ? "Reassign anyway" : card?.employeeId ? "Reassign" : "Assign"}
          </PayrollPrimaryButton>
        </div>
      }
    >
      {card ? <Facts className="mb-4" items={[{ label: "Job", value: <RecordLink href={`/operations/work-orders/${card.workOrderId}`}>{card.workOrderCode}</RecordLink> }, ...cardFacts(card)]} /> : null}
      {card?.state === "DECLINED" ? <p className={cn(say, "mb-4 break-words text-[#E8A0A0]")}>Declined: {data?.declineReason ?? card.declineReason ?? "No reason given"}</p> : null}
      {failed ? <div className="mb-4"><ReadFailed onRetry={() => setAttempt((n) => n + 1)}>The list of people could not be read.</ReadFailed></div> : null}
      {!data ? (
        failed ? null : <p className={cn(say, "text-[#A1A1AA]")}>Checking who can take it…</p>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-col gap-2">
            <input className={fieldClass} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name" aria-label="Search people" autoComplete="off" />
            <PeopleNote q={q} shown={data.candidates.length} total={data.total} />
          </div>
          <div className="max-h-72 space-y-4 overflow-y-auto">
            <CandidateList title="Can take it" people={people.filter((person) => person.eligible)} selected={selected} onSelect={select} />
            <CandidateList title="Blocked, needs a reason" people={people.filter((person) => !person.eligible)} selected={selected} onSelect={select} />
            {data.candidates.length ? null : <p className="font-sans text-[13px] text-[#A1A1AA]">{q ? "Nobody else who works here has that name." : "There is no other active technician."}</p>}
          </div>

          <TruckSelect value={truck} onChange={setTruck} trucks={truckChoices} />

          <label className="flex items-center gap-2">
            <input type="checkbox" checked={notifyNew} onChange={(e) => setNotifyNew(e.target.checked)} className="accent-[#5ECF8E]" />
            <span className="font-sans text-[12px] text-[#C8C8C8]">Post it to the new technician&apos;s phone now</span>
          </label>

          <label className="block space-y-1.5">
            <span className="font-sans text-[12px] text-[#A1A1AA]">Note for the new technician</span>
            <input className={fieldClass} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <DispatchChecks checks={results[0]} ready={ready} />
          {canOverride(results[0] ?? []) ? <OverrideReason value={reason} onChange={setReason} /> : null}
        </div>
      )}
    </DashboardModal>
  );
}

type Reason = { text: string; href: string | null };

function Reasons({ title, reasons, tone = "text-[#E8A0A0]" }: { title?: string; reasons: Reason[]; tone?: string }) {
  return (
    <div className={cn(say, tone)}>
      {title ? <p className="font-[510]">{title}</p> : null}
      {reasons.map((reason) => (
        <p key={reason.text}>
          <RecordLink href={reason.href}>{reason.text}</RecordLink>
        </p>
      ))}
    </div>
  );
}

function LeftOutRow({ row, onPostAnyway }: { row: DispatchLeftOut; onPostAnyway?: (row: DispatchLeftOut, reason: string) => Promise<void> }) {
  const [asking, setAsking] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  // A held job, or somebody who no longer works here: no reason gets past that.
  const possible = onPostAnyway && row.checks.length > 0 && !row.checks.some((check) => check.final);

  async function post() {
    if (!onPostAnyway) return;
    setBusy(true);
    try {
      await onPostAnyway(row, reason.trim());
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="space-y-1.5 py-2.5 font-sans text-[13px]">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="text-[#E4E4E7]">
          <RecordLink href={`/operations/work-orders/${row.workOrderId}`}>{row.workOrderCode}</RecordLink>, {row.technician}
        </p>
        {possible && !asking ? <SecondaryBtn onClick={() => setAsking(true)}>Post anyway…</SecondaryBtn> : null}
      </div>
      <Reasons reasons={row.reasons} />
      {asking ? (
        <>
          <OverrideReason value={reason} onChange={setReason} />
          <div className="flex flex-wrap justify-end gap-2">
            <SecondaryBtn disabled={busy} onClick={() => setAsking(false)}>Back</SecondaryBtn>
            <PayrollPrimaryButton disabled={busy || !reason.trim()} onClick={() => void post()}>Post anyway</PayrollPrimaryButton>
          </div>
        </>
      ) : null}
    </li>
  );
}

const jobsWords = (n: number) => (n === 1 ? "1 job" : `${n} jobs`);

/** The jobs of the day that stay behind, and why. With `onPostAnyway` a manager can send one with a written reason. */
function LeftOutList({ rows, onPostAnyway }: { rows: DispatchLeftOut[]; onPostAnyway?: (row: DispatchLeftOut, reason: string) => Promise<void> }) {
  if (!rows.length) return null;
  return (
    <section className="mt-4">
      <h3 className="font-sans text-[13px] font-[510] text-[#E8A0A0]">{jobsWords(rows.length)} can&apos;t be posted yet</h3>
      <ul className="mt-1 divide-y divide-[#27272A]">
        {rows.map((row) => (
          <LeftOutRow key={row.assignmentId} row={row} onPostAnyway={onPostAnyway} />
        ))}
      </ul>
    </section>
  );
}

/** Who gets what. */
function ReadyList({ title, rows }: { title: string; rows: DispatchReady[] }) {
  return (
    <section className="mt-4">
      <h3 className="font-sans text-[13px] font-[510] text-[#E4E4E7]">{title}</h3>
      <ul className="mt-1 divide-y divide-[#27272A]">
        {rows.map((row) => (
          <li key={row.assignmentId} className="space-y-0.5 py-2.5 font-sans text-[13px] text-[#A1A1AA]">
            <p className="text-[#E4E4E7]">
              <RecordLink href={`/hr/employees/${row.employeeId}`}>{row.technician}</RecordLink>,{" "}
              <RecordLink href={`/operations/work-orders/${row.workOrderId}`}>{row.workOrderCode}</RecordLink>
              {row.highPriority ? <span className="text-[#FFB900]">, high priority</span> : null}
            </p>
            <p>{[nameCase(row.place), cardHours(row) ?? "no hours set", row.truck && `truck ${row.truck}`].filter(Boolean).join(", ")}</p>
            {row.warnings.length ? <Reasons reasons={row.warnings} tone="text-[#CAC897]" /> : null}
          </li>
        ))}
      </ul>
    </section>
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
  const [failed, setFailed] = React.useState(false);
  const [attempt, setAttempt] = React.useState(0);
  const [result, setResult] = React.useState<DispatchDeliveryResult | null>(null);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setDate(scheduleDate);
    setResult(null);
    setPreview(null);
  }, [open, scheduleDate]);

  React.useEffect(() => {
    if (!open || !date) return;
    let cancelled = false;
    setFailed(false);
    void operationsApi
      .postDispatchPreview(date)
      .then((res) => !cancelled && setPreview(res.data))
      .catch((err) => {
        if (cancelled) return;
        toastApiError(err);
        setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [open, date, attempt]);

  // Only the chosen day's preview counts (an older one may still be showing while the new day loads).
  const current = preview?.scheduleDate === date ? preview : null;
  const day = date && formatYardDate(date, { weekday: "short", month: "short", day: "numeric" });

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

  async function postAnyway(row: DispatchLeftOut, reason: string) {
    await operationsApi.overrideDispatch(row.assignmentId, { reason });
    toastSuccess(`${row.workOrderCode} is posted, with your reason in its history`);
    setAttempt((n) => n + 1);
    onDone?.();
  }

  if (result) {
    return (
      <DashboardModal
        open={open}
        onClose={onClose}
        title={`${jobsWords(result.jobs)} posted`}
        widthClassName="max-w-[520px]"
        footer={
          <div className="flex justify-end">
            <PayrollPrimaryButton onClick={onClose}>Done</PayrollPrimaryButton>
          </div>
        }
      >
        <p className={cn(say, "text-[#A1A1AA]")}>The technicians see them in the mobile app and can accept or decline.</p>
        <ReadyList title="Now on the phone" rows={result.posted} />
        <LeftOutList rows={result.leftOut} />
      </DashboardModal>
    );
  }

  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title="Post to phones"
      widthClassName="max-w-[520px]"
      footer={
        <div className="flex w-full flex-wrap items-center justify-end gap-2">
          <GhostBtn disabled={busy} onClick={onClose}>
            Cancel
          </GhostBtn>
          <PayrollPrimaryButton disabled={busy || !current?.ready.length} onClick={() => void submit()}>
            {current?.ready.length ? `Post ${jobsWords(current.ready.length)}` : "Post"}
          </PayrollPrimaryButton>
        </div>
      }
    >
      <p className={cn(say, "text-[#A1A1AA]")}>
        The assigned jobs of one day go to the technicians&apos; mobile app, where they accept or decline. No push notification or text is sent.
      </p>
      <label className="mt-4 flex flex-col gap-2">
        <span className="font-sans text-[12px] text-[#A1A1AA]">Day</span>
        <DashboardDateInput className={fieldClass} value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
      {failed ? (
        <div className="mt-4">
          <ReadFailed onRetry={() => setAttempt((n) => n + 1)}>The jobs of this day could not be read.</ReadFailed>
        </div>
      ) : !date ? null : !current ? (
        <p className={cn(say, "mt-4 text-[#A1A1AA]")}>Checking the jobs of {day}…</p>
      ) : current.ready.length ? (
        <ReadyList title={`${jobsWords(current.ready.length)} to post on ${day}`} rows={current.ready} />
      ) : (
        <p className={cn(say, "mt-4 text-[#E4E4E7]")}>{current.leftOut.length ? `Nothing can be posted on ${day} yet.` : `No assigned job is waiting to be posted on ${day}. Assign somebody first, or pick another day.`}</p>
      )}
      <LeftOutList rows={current?.leftOut ?? []} onPostAnyway={postAnyway} />
    </DashboardModal>
  );
}
