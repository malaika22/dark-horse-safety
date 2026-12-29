"use client";

import * as React from "react";
import { DashboardDateInput, DashboardSelect, DashboardModal, DashboardToolbarButton } from "@dark-horse-safety/ui";
import { fleetApi, type FleetInspection } from "@/lib/fleet-api";
import { toastApiError, toastSuccess } from "@/lib/toast";

/** Raise a corrective action from an inspection. Mount with key={inspection.id} so each one starts blank. */
export function CorrectiveActionModal({
  inspection,
  onClose,
  onCreated,
}: {
  inspection: FleetInspection | null;
  onClose: () => void;
  onCreated: () => void;
}) {
  const [busy, setBusy] = React.useState(false);
  const [rootCause, setRootCause] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [assignedTo, setAssignedTo] = React.useState("");
  const [dueDate, setDueDate] = React.useState("");
  const [priority, setPriority] = React.useState("HIGH");
  const [findings, setFindings] = React.useState<string[]>(
    () => inspection?.findings.filter((f) => f.failed).map((f) => f.label) ?? [],
  );

  async function submit() {
    if (!inspection) return;
    if (!rootCause.trim() || !description.trim() || !assignedTo.trim()) {
      toastApiError(new Error("Root cause, description, and assignee required"));
      return;
    }
    setBusy(true);
    try {
      await fleetApi.createCorrectiveAction(inspection.id, {
        rootCause: rootCause.trim(),
        description: description.trim(),
        assignedTo: assignedTo.trim(),
        dueAt: dueDate || undefined,
        priority,
        findings: findings.length ? findings : undefined,
      });
      toastSuccess("Corrective action created");
      onCreated();
      onClose();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <DashboardModal
      open={inspection !== null}
      onClose={onClose}
      title="Add a corrective action"
      footer={
        <>
          <DashboardToolbarButton onClick={onClose}>
            Cancel
          </DashboardToolbarButton>
          <DashboardToolbarButton
            variant="primary"
            disabled={busy}
            onClick={() => void submit()}
          >
            Add
          </DashboardToolbarButton>
        </>
      }
    >
      {inspection ? (
        <div className="space-y-4">
          <p className="font-sans text-[12px] uppercase readable:normal-case text-[#71717B]">
            For {inspection.assetCode} · {inspection.assetLabel}
          </p>
          {inspection.findings.filter((f) => f.failed).length ? (
            <div>
              <p className="mb-2 font-sans text-[12px] uppercase readable:normal-case text-[#71717B]">
                Findings
              </p>
              <div className="space-y-2">
                {inspection.findings
                  .filter((f) => f.failed)
                  .map((f) => (
                    <label key={f.label} className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={findings.includes(f.label)}
                        onChange={(e) => {
                          setFindings((prev) =>
                            e.target.checked
                              ? [...prev, f.label]
                              : prev.filter((x) => x !== f.label),
                          );
                        }}
                        className="h-4 w-4"
                      />
                      <span className="font-sans text-[12px] uppercase readable:normal-case text-[#E4E4E7]">
                        {f.label}
                      </span>
                    </label>
                  ))}
              </div>
            </div>
          ) : null}
          {(
            [
              ["Root Cause", rootCause, setRootCause],
              ["Description", description, setDescription],
              ["Assigned To", assignedTo, setAssignedTo],
            ] as const
          ).map(([label, value, setter]) => (
            <label key={label} className="block">
              <span className="mb-1.5 block font-sans text-[12px] uppercase readable:normal-case text-[#71717B]">
                {label} *
              </span>
              <input
                value={value}
                onChange={(e) => setter(e.target.value)}
                className="h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[12px] uppercase readable:normal-case text-[#E4E4E7] outline-none"
              />
            </label>
          ))}
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1.5 block font-sans text-[12px] uppercase readable:normal-case text-[#71717B]">
                Due Date
              </span>
              <DashboardDateInput
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[12px] text-[#E4E4E7] outline-none"
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block font-sans text-[12px] uppercase readable:normal-case text-[#71717B]">
                Priority
              </span>
              <DashboardSelect
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
                className="h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[12px] uppercase readable:normal-case text-[#E4E4E7] outline-none"
              >
                {["URGENT", "HIGH", "MEDIUM", "LOW"].map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </DashboardSelect>
            </label>
          </div>
        </div>
      ) : null}
    </DashboardModal>
  );
}
