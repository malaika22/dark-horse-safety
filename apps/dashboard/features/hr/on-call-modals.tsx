"use client";

import * as React from "react";
import {
  DashboardModal,
  DashboardSelectField,
  DashboardTextField,
  cn,
} from "@dark-horse-safety/ui";
import {
  hrApi,
  type HrOnCallAssignment,
  type HrOnCallGenerateBody,
  type HrOnCallJob,
} from "@/lib/hr-api";
import { settingsApi, type OnCallRules } from "@/lib/settings-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { PayrollPrimaryButton } from "@/features/hr/payroll-resolve-modals";

function ChipToggle({
  options,
  value,
  onChange,
}: {
  options: Array<{ value: string; label: string }>;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((o) => {
        const active = value === o.value;
        return (
          <button
            key={o.value}
            type="button"
            onClick={() => onChange(o.value)}
            className={cn(
              "rounded-full border-[0.5px] px-3 py-1.5 font-sans text-[12px] font-normal uppercase tracking-[-0.01em]",
              active
                ? "border-[#E4E4E7] bg-[#E4E4E7] text-[#0B0B0C]"
                : "border-[#27272A] bg-transparent text-[#A1A1AA]",
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

function ToggleSwitch({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative h-6 w-11 shrink-0 rounded-full transition-colors",
        checked ? "bg-[#34C759]" : "bg-[#27272A]",
      )}
    >
      <span
        className={cn(
          "absolute top-0.5 h-5 w-5 rounded-full bg-white transition-transform",
          checked ? "left-[22px]" : "left-0.5",
        )}
      />
    </button>
  );
}

function FieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <span className="mb-1.5 block font-sans text-[12px] uppercase text-[#A1A1AA]">
      {children}
    </span>
  );
}

const STEPS = [
  "Period",
  "Pool",
  "Pattern",
  "Constraints",
  "Preview",
  "Confirm",
] as const;

const PATTERN_NOTES: Record<string, string> = {
  ROUND_ROBIN:
    "Round robin cycles technicians in order, starting after the last person on call before this period.",
  MANUAL_ORDER:
    "Manual order starts with the first technician you picked in the pool step and follows your picking order.",
};

export function SwapRequestModal({
  open,
  onClose,
  assignment,
  technicians,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  assignment: HrOnCallAssignment | null;
  technicians: Array<{ id: string; name: string }>;
  onSaved: () => void;
}) {
  const [toEmployeeId, setToEmployeeId] = React.useState("");
  const [swapType, setSwapType] = React.useState("FULL_SHIFT");
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setToEmployeeId("");
    setSwapType("FULL_SHIFT");
    setReason("");
  }, [open]);

  async function submit() {
    if (!assignment) return;
    if (!toEmployeeId) {
      toastApiError(new Error("Select a technician to swap with"));
      return;
    }
    setBusy(true);
    try {
      await hrApi.createOnCallSwap({
        assignmentId: assignment.id,
        toEmployeeId,
        swapType: swapType || undefined,
        reason: reason.trim() || undefined,
      });
      toastSuccess("Swap request submitted");
      onSaved();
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
      title="Swap Request"
      widthClassName="max-w-lg"
      footer={
        <div className="flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="font-sans text-[12px] uppercase text-[#A1A1AA]"
          >
            Cancel
          </button>
          <PayrollPrimaryButton disabled={busy} onClick={() => void submit()}>
            Submit Swap Request
          </PayrollPrimaryButton>
        </div>
      }
    >
      <div className="space-y-4">
        <DashboardTextField
          label="Current Assignee"
          value={assignment?.employeeName || "Unassigned"}
          readOnly
        />
        <DashboardTextField
          label="Shift Date"
          value={assignment?.dateLabel || "—"}
          readOnly
        />
        <div>
          <FieldLabel>Swap Type</FieldLabel>
          <ChipToggle
            value={swapType}
            onChange={setSwapType}
            options={[
              { value: "FULL_SHIFT", label: "Full Shift" },
              { value: "PARTIAL_SHIFT", label: "Partial Shift" },
            ]}
          />
          <p className="mt-1.5 font-sans text-[12px] text-[#A1A1AA]">
            {swapType === "PARTIAL_SHIFT"
              ? "Once approved, both are on the shift: the other technician becomes the backup. Write the hours in the reason."
              : "Once approved, the other technician takes the whole shift."}
          </p>
        </div>
        <DashboardSelectField
          label="Swap With"
          value={toEmployeeId}
          onChange={(e) => setToEmployeeId(e.target.value)}
          placeholder="Select technician"
          options={technicians
            .filter((t) => t.id !== assignment?.employeeId)
            .map((t) => ({
              value: t.id,
              label: t.name,
            }))}
        />
        <DashboardTextField
          label="Reason for Swap"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="E.g. medical appointment, family conflict"
        />
      </div>
    </DashboardModal>
  );
}

export function AssignmentDetailModal({
  open,
  onClose,
  assignment,
  technicians,
  onRequestSwap,
  onSaved,
  canEdit,
}: {
  open: boolean;
  onClose: () => void;
  assignment: HrOnCallAssignment | null;
  technicians: Array<{ id: string; name: string }>;
  onRequestSwap: () => void;
  onSaved: () => void;
  /** Admins and supervisors; others see the assignment read-only. */
  canEdit: boolean;
}) {
  const [employeeId, setEmployeeId] = React.useState("");
  const [zone, setZone] = React.useState("");
  const [status, setStatus] = React.useState("");
  const [backupId, setBackupId] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [startTime, setStartTime] = React.useState("");
  const [endTime, setEndTime] = React.useState("");
  const [minutes, setMinutes] = React.useState("");
  const [jobId, setJobId] = React.useState("");
  const [loaded, setLoaded] = React.useState<{ id: string; jobs: HrOnCallJob[] } | null>(null);
  const [rules, setRules] = React.useState<OnCallRules | null>(null);
  const [busy, setBusy] = React.useState(false);

  // The form starts from the saved assignment.
  React.useEffect(() => {
    if (!open || !assignment) return;
    setEmployeeId(assignment.employeeId ?? "");
    setZone(assignment.zone ?? "");
    setStatus(assignment.unassigned ? "" : assignment.status);
    setBackupId(assignment.backupId ?? "");
    setNotes(assignment.notes ?? "");
    setStartTime(assignment.startTime ?? "");
    setEndTime(assignment.endTime ?? "");
    setMinutes(assignment.responseMinutes == null ? "" : String(assignment.responseMinutes));
    setJobId(assignment.dispatchAssignmentId ?? "");
  }, [open, assignment]);

  const assignmentId = assignment?.id;
  React.useEffect(() => {
    if (!open || !assignmentId) return;
    let alive = true;
    void Promise.all([hrApi.onCallJobs(assignmentId), settingsApi.onCallRules()])
      .then(([found, saved]) => {
        if (!alive) return;
        setLoaded({ id: assignmentId, jobs: found.data.jobs });
        setRules(saved.data);
      })
      .catch((err) => alive && toastApiError(err));
    return () => {
      alive = false;
    };
  }, [open, assignmentId]);

  // The phone opens the linked job, so only the jobs of the people on this shift are offered.
  const jobs = loaded?.id === assignmentId ? loaded?.jobs : undefined;
  const crewJobs = (jobs ?? []).filter((job) => job.employeeId && [employeeId, backupId].includes(job.employeeId));
  // Until the list is in, the saved link stays as it is.
  const linkedJob = !jobs || crewJobs.some((job) => job.id === jobId) ? jobId : "";
  const wrongMinutes = Boolean(minutes) && !(Number.isInteger(Number(minutes)) && Number(minutes) >= 1 && Number(minutes) <= 1440);
  const usual = [
    rules?.shiftStart && rules.shiftEnd ? `${rules.shiftStart} to ${rules.shiftEnd}` : null,
    rules?.responseMinutes ? `${rules.responseMinutes} minutes to respond` : null,
  ].filter(Boolean);

  async function save() {
    if (!assignment) return;
    if (wrongMinutes) {
      toastApiError(new Error("Response time must be 1 to 1440 minutes"));
      return;
    }
    // Only what changed is sent.
    const body = {
      ...(employeeId !== (assignment.employeeId ?? "") ? { employeeId: employeeId || null } : {}),
      ...(backupId !== (assignment.backupId ?? "") ? { backupId: backupId || null } : {}),
      ...(zone !== (assignment.zone ?? "") ? { zone: zone || null } : {}),
      ...(status && status !== assignment.status ? { status } : {}),
      ...(notes.trim() !== (assignment.notes ?? "") ? { notes: notes.trim() || null } : {}),
      ...(startTime !== (assignment.startTime ?? "") ? { startTime: startTime || null } : {}),
      ...(endTime !== (assignment.endTime ?? "") ? { endTime: endTime || null } : {}),
      ...(minutes !== (assignment.responseMinutes == null ? "" : String(assignment.responseMinutes)) ? { responseMinutes: minutes ? Number(minutes) : null } : {}),
      ...(linkedJob !== (assignment.dispatchAssignmentId ?? "") ? { dispatchAssignmentId: linkedJob || null } : {}),
    };
    if (!Object.keys(body).length) {
      onClose();
      return;
    }
    setBusy(true);
    try {
      await hrApi.updateOnCallAssignment(assignment.id, body);
      toastSuccess("Assignment updated");
      onSaved();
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
      title={
        assignment
          ? `On-Call — ${assignment.dateLabel}`
          : "On-Call Assignment"
      }
      widthClassName="max-w-lg"
      footer={
        <div className="flex items-center justify-end gap-3">
          {canEdit && assignment?.employeeId ? (
            <button
              type="button"
              onClick={onRequestSwap}
              className="font-sans text-[12px] uppercase text-[#A1A1AA]"
            >
              Request Swap
            </button>
          ) : null}
          <button
            type="button"
            onClick={onClose}
            className="font-sans text-[12px] uppercase text-[#A1A1AA]"
          >
            Close
          </button>
          {canEdit ? (
            <PayrollPrimaryButton disabled={busy} onClick={() => void save()}>
              Save
            </PayrollPrimaryButton>
          ) : null}
        </div>
      }
    >
      <div className="space-y-4">
        <DashboardSelectField
          label="Assigned Technician"
          value={employeeId}
          onChange={(e) => setEmployeeId(e.target.value)}
          disabled={!canEdit}
          placeholder="Unassigned"
          options={technicians.map((t) => ({
            value: t.id,
            label: t.name,
          }))}
        />
        <DashboardSelectField
          label="Zone"
          value={zone}
          onChange={(e) => setZone(e.target.value)}
          disabled={!canEdit}
          placeholder="No zone"
          options={[
            { value: "NORTH", label: "North" },
            { value: "SOUTH", label: "South" },
            { value: "CENTRAL", label: "Central" },
          ]}
        />
        <div>
          <FieldLabel>Status</FieldLabel>
          <ChipToggle
            value={status}
            onChange={setStatus}
            options={[
              { value: "CONFIRMED", label: "Confirmed" },
              { value: "PENDING_SWAP", label: "Pending Swap" },
            ]}
          />
        </div>
        <DashboardSelectField
          label="Backup Technician"
          value={backupId}
          onChange={(e) => setBackupId(e.target.value)}
          disabled={!canEdit}
          placeholder="No backup"
          options={technicians.map((t) => ({
            value: t.id,
            label: t.name,
          }))}
        />
        <div>
          <div className="grid gap-3 sm:grid-cols-3">
            <DashboardTextField label="Start (CT)" type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} readOnly={!canEdit} />
            <DashboardTextField label="End (CT)" type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} readOnly={!canEdit} />
            <DashboardTextField
              label="Respond in (min)"
              type="number"
              min={1}
              max={1440}
              value={minutes}
              onChange={(e) => setMinutes(e.target.value)}
              readOnly={!canEdit}
              error={wrongMinutes ? "1 to 1440" : null}
            />
          </div>
          <p className="mt-1.5 font-sans text-[12px] text-[#A1A1AA]">
            {usual.length
              ? `Empty uses the on-call rules: ${usual.join(", ")}.`
              : "Empty shows no time on the phone: the on-call rules have none yet."}
          </p>
        </div>
        <DashboardSelectField
          label="Job for this shift"
          value={linkedJob}
          onChange={(e) => setJobId(e.target.value)}
          disabled={!canEdit}
          placeholder="No job"
          emptyMessage="No jobs that day for these technicians"
          options={crewJobs.map((job) => ({
            value: job.id,
            label: [job.code, job.customer, job.startTime].filter(Boolean).join(" · "),
          }))}
        />
        <DashboardTextField
          label="Notes"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          readOnly={!canEdit}
          placeholder="No notes for this shift"
        />
      </div>
    </DashboardModal>
  );
}

export function GenerateRotationModal({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: () => void;
}) {
  const [step, setStep] = React.useState(0);
  const [fromDate, setFromDate] = React.useState("");
  const [toDate, setToDate] = React.useState("");
  const [coverage, setCoverage] = React.useState("");
  const [technicians, setTechnicians] = React.useState<
    Array<{ id: string; name: string }>
  >([]);
  const [selectedTechs, setSelectedTechs] = React.useState<string[]>([]);
  const [pattern, setPattern] = React.useState("");
  const [maxConsecutive, setMaxConsecutive] = React.useState("");
  const [minGap, setMinGap] = React.useState("");
  const [respectTimeOff, setRespectTimeOff] = React.useState(true);
  const [rules, setRules] = React.useState<OnCallRules | null>(null);
  const [preview, setPreview] = React.useState<
    Awaited<ReturnType<typeof hrApi.previewOnCallGenerate>>["data"] | null
  >(null);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setStep(0);
    setFromDate("");
    setToDate("");
    // On-Call Rules have no coverage setting; every day is what the generator does without one.
    setCoverage("BOTH");
    setSelectedTechs([]);
    setPattern("");
    setMaxConsecutive("");
    setMinGap("");
    setRespectTimeOff(true);
    setPreview(null);
    void (async () => {
      try {
        const pool = await hrApi.onCallPool();
        setTechnicians(pool.data.technicians);
      } catch (err) {
        toastApiError(err);
      }
    })();
    // Only for the placeholders: blank constraints use these saved rules on the server.
    void settingsApi
      .onCallRules()
      .then((res) => setRules(res.data))
      .catch(() => setRules(null));
  }, [open]);

  function toggleId(list: string[], id: string) {
    return list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
  }

  // Blank constraints use the saved On-Call Rules; nothing else has a default.
  function buildBody(): HrOnCallGenerateBody {
    return {
      fromDate,
      toDate,
      coverage,
      technicianIds: selectedTechs,
      pattern,
      maxConsecutive: maxConsecutive ? Number(maxConsecutive) : undefined,
      minGap: minGap ? Number(minGap) : undefined,
      respectTimeOff,
      replaceExisting: Boolean(preview?.summary.existing),
    };
  }

  const isCount = (v: string, min: number) => v === "" || (/^\d+$/.test(v) && Number(v) >= min);
  const stepError =
    step === 0
      ? !fromDate || !toDate
        ? "Choose a From and To date"
        : toDate < fromDate
          ? "To date must be on or after From date"
          : !coverage
            ? "Choose the coverage"
            : null
      : step === 1
        ? selectedTechs.length === 0
          ? "Select at least one technician"
          : null
        : step === 2
          ? !pattern
            ? "Choose a rotation pattern"
            : null
          : step === 3
            ? !isCount(maxConsecutive, 1) || !isCount(minGap, 0)
              ? "Enter whole numbers (max consecutive at least 1)"
              : null
            : null;

  async function goNext() {
    if (stepError) {
      toastApiError(new Error(stepError));
      return;
    }
    if (step === 4 && !preview) {
      setBusy(true);
      try {
        const res = await hrApi.previewOnCallGenerate(buildBody());
        setPreview(res.data);
        setStep(4);
      } catch (err) {
        toastApiError(err);
      } finally {
        setBusy(false);
      }
      return;
    }
    if (step === 3) {
      setBusy(true);
      try {
        const res = await hrApi.previewOnCallGenerate(buildBody());
        setPreview(res.data);
        setStep(4);
      } catch (err) {
        toastApiError(err);
      } finally {
        setBusy(false);
      }
      return;
    }
    if (step >= 5) {
      setBusy(true);
      try {
        const res = await hrApi.generateOnCall(buildBody());
        toastSuccess(
          `Rotation created: ${res.data.created} assignments${res.data.replaced ? `, ${res.data.replaced} replaced` : ""}`,
        );
        onCreated();
        onClose();
      } catch (err) {
        toastApiError(err);
      } finally {
        setBusy(false);
      }
      return;
    }
    setStep((s) => Math.min(5, s + 1));
  }

  const stepLabel = `Step ${step + 1} of 6 — ${STEPS[step]}`;

  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title="Generate Rotation"
      widthClassName="max-w-xl"
      footer={
        <div className="flex items-center justify-end gap-3">
          {step === 0 ? (
            <button
              type="button"
              onClick={onClose}
              className="font-sans text-[12px] uppercase text-[#A1A1AA]"
            >
              Cancel
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                // Changing an earlier step needs a fresh preview.
                if (step <= 4) setPreview(null);
                setStep((s) => Math.max(0, s - 1));
              }}
              className="font-sans text-[12px] uppercase text-[#A1A1AA]"
            >
              Back
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className={cn("font-sans text-[12px] uppercase text-[#A1A1AA]", step === 0 && "hidden")}
          >
            Cancel
          </button>
          <PayrollPrimaryButton disabled={busy || Boolean(stepError)} onClick={() => void goNext()}>
            {step >= 5
              ? preview?.summary.existing
                ? `Replace ${preview.summary.existing} & Create`
                : "Create Assignments"
              : "Next"}
          </PayrollPrimaryButton>
        </div>
      }
    >
      <div className="space-y-4">
        <div>
          <p className="mb-2 font-sans text-[12px] uppercase text-[#A1A1AA]">
            {stepLabel}
          </p>
          <div className="flex gap-1">
            {STEPS.map((_, i) => (
              <div
                key={STEPS[i]}
                className={cn(
                  "h-1 flex-1 rounded-full",
                  i <= step ? "bg-[#E4E4E7]" : "bg-[#18181B]",
                )}
              />
            ))}
          </div>
        </div>

        {step === 0 ? (
          <div className="space-y-4">
            <DashboardTextField
              label="From Date"
              type="date"
              value={fromDate}
              onChange={(e) => {
                setFromDate(e.target.value);
                setPreview(null);
              }}
            />
            <DashboardTextField
              label="To Date"
              type="date"
              value={toDate}
              onChange={(e) => {
                setToDate(e.target.value);
                setPreview(null);
              }}
            />
            <div>
              <FieldLabel>Coverage</FieldLabel>
              <ChipToggle
                value={coverage}
                onChange={setCoverage}
                options={[
                  { value: "WEEKENDS", label: "Weekends" },
                  { value: "WEEKNIGHTS", label: "Weeknights" },
                  { value: "BOTH", label: "Both (every day)" },
                ]}
              />
            </div>
          </div>
        ) : null}

        {step === 1 ? (
          <div className="space-y-4">
            <div>
              <FieldLabel>Eligible Technicians</FieldLabel>
              <div className="flex flex-wrap gap-2">
                {technicians.map((t) => {
                  const on = selectedTechs.includes(t.id);
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() =>
                        setSelectedTechs((list) => toggleId(list, t.id))
                      }
                      className={cn(
                        "rounded-full px-3 py-1.5 font-sans text-[12px] font-normal uppercase",
                        on
                          ? "bg-[#E4E4E7] text-[#0B0B0C] ring-1 ring-[#E4E4E7]"
                          : "bg-[#18181B] text-[#C8C8C8]",
                      )}
                    >
                      {t.name}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        ) : null}

        {step === 2 ? (
          <div className="space-y-4">
            <div>
              <FieldLabel>Rotation Pattern</FieldLabel>
              <ChipToggle
                value={pattern}
                onChange={setPattern}
                options={[
                  { value: "ROUND_ROBIN", label: "Round Robin" },
                  { value: "MANUAL_ORDER", label: "Manual Order" },
                ]}
              />
            </div>
            <div>
              <FieldLabel>Notes</FieldLabel>
              <div className="rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-3 font-sans text-[12px] uppercase leading-relaxed text-[#A1A1AA]">
                {PATTERN_NOTES[pattern] ||
                  "Select a rotation pattern to see how assignments will be generated."}
              </div>
            </div>
          </div>
        ) : null}

        {step === 3 ? (
          <div className="space-y-4">
            <DashboardTextField
              label="Max Consecutive Days"
              type="number"
              min={1}
              value={maxConsecutive}
              onChange={(e) => setMaxConsecutive(e.target.value)}
              placeholder={`Blank: On-Call Rules setting${rules ? ` (${rules.maxConsecutiveDays})` : ""}`}
            />
            <DashboardTextField
              label="Minimum Rest Days Between Stretches"
              type="number"
              min={0}
              value={minGap}
              onChange={(e) => setMinGap(e.target.value)}
              placeholder={`Blank: On-Call Rules setting${rules ? ` (${rules.minRestDays})` : ""}`}
            />
            <div className="flex items-center justify-between gap-4">
              <FieldLabel>Respect Time Off</FieldLabel>
              <ToggleSwitch
                checked={respectTimeOff}
                onChange={setRespectTimeOff}
              />
            </div>
          </div>
        ) : null}

        {step === 4 ? (
          <div className="space-y-3">
            {preview ? (
              <>
                <p className="font-sans text-[12px] uppercase text-[#D88C51]">
                  {preview.summary.label}
                </p>
                <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">
                  Rules: max {preview.rules.maxConsecutive ?? "no limit"} days in a row · {preview.rules.minGap} rest day
                  {preview.rules.minGap === 1 ? "" : "s"} between stretches ·{" "}
                  {preview.rules.requireBackup ? "backup required" : "no backup"}
                </p>
                <div className="max-h-64 overflow-auto rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B]">
                  {preview.assignments.map((row) => (
                    <div
                      key={row.date}
                      className="flex items-center gap-3 border-b-[0.5px] border-[#27272A] px-3 py-2.5 last:border-b-0"
                    >
                      <span className="w-14 shrink-0 font-sans text-[12px] uppercase text-[#C8C8C8]">
                        {row.dateLabel}
                      </span>
                      <span
                        className={cn(
                          "min-w-0 flex-1 truncate font-sans text-[12px] uppercase",
                          row.status === "CONFLICT"
                            ? "text-[#71717B]"
                            : "text-[#E4E4E7]",
                        )}
                      >
                        {row.name || "—"}
                      </span>
                      <span className="w-24 shrink-0 truncate font-sans text-[12px] uppercase text-[#A1A1AA]">
                        {row.backupName ? `Backup ${row.backupName}` : "—"}
                      </span>
                      <span
                        className={cn(
                          "shrink-0 rounded-full px-2.5 py-1 font-sans text-[12px] font-normal uppercase",
                          row.status === "OK"
                            ? "bg-[#203B2C] text-[#ACEBCE]"
                            : "bg-[#3B2020] text-[#E8A0A0]",
                        )}
                      >
                        {row.status}
                      </span>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">
                Loading preview…
              </p>
            )}
          </div>
        ) : null}

        {step === 5 ? (
          <div className="space-y-4">
            <div className="space-y-3 rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-4 py-3">
              {[
                {
                  label: "Period",
                  value: `${fromDate} – ${toDate} · ${coverage.replace(/_/g, " ")}`,
                },
                {
                  label: "Technicians",
                  value: selectedTechs
                    .map((id) => technicians.find((t) => t.id === id)?.name)
                    .filter(Boolean)
                    .join(", "),
                },
                {
                  label: "Pattern",
                  value: pattern.replace(/_/g, " "),
                },
                {
                  label: "Assignments",
                  value: preview
                    ? `${preview.summary.generated} created · ${preview.summary.conflicts} unassigned days to fill before publish`
                    : "—",
                },
              ].map((row) => (
                <div
                  key={row.label}
                  className="flex items-start justify-between gap-4"
                >
                  <span className="shrink-0 font-sans text-[12px] uppercase text-[#A1A1AA]">
                    {row.label}
                  </span>
                  <span className="min-w-0 text-right font-sans text-[12px] uppercase text-[#E4E4E7]">
                    {row.value}
                  </span>
                </div>
              ))}
            </div>
            {preview?.summary.existing ? (
              <p className="rounded-lg border-[0.5px] border-[#7F1D1D] bg-[#2A1212] px-3 py-3 font-sans text-[12px] uppercase text-[#F87171]" role="alert">
                {preview.summary.existing} existing assignment{preview.summary.existing === 1 ? "" : "s"} from {fromDate} to {toDate}{" "}
                (and their swap requests) will be replaced.
              </p>
            ) : null}
            <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">
              Assignments are saved as drafts. Technicians see them after Publish to Mobile.
            </p>
          </div>
        ) : null}
        {/* Why Next is disabled. */}
        {stepError ? (
          <p className="font-sans text-[12px] uppercase text-[#D88C51]" role="status">
            {stepError}
          </p>
        ) : null}
      </div>
    </DashboardModal>
  );
}
