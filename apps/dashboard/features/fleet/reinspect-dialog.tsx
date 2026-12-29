"use client";

import * as React from "react";
import { DashboardDateInput, DashboardModal, DashboardToolbarButton, sentenceCase } from "@dark-horse-safety/ui";
import { fleetApi, type FleetInspectionDetail } from "@/lib/fleet-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { addDaysYmd, yardTodayYmd } from "@/lib/yard-time";
import { fieldClass, labelClass } from "./asset-actions";
import { itemName } from "./asset-form";

const checkClass = "flex items-center gap-2 font-sans text-[13px] text-[#E4E4E7]";

/** Plans a new inspection of a failed item. The failed one stays as it is and gets a link to the new one. Mount it to open it. */
export function ReinspectDialog({ data, onClose, onCreated }: { data: FleetInspectionDetail; onClose: () => void; onCreated: (id: string) => void }) {
  const checklist = data.checklistItems ?? [];
  const failed = checklist.filter((item) => item.result === "FAIL").map((item) => item.label);
  const [recheck, setRecheck] = React.useState(failed);
  const [includeAll, setIncludeAll] = React.useState(false);
  const [inspector, setInspector] = React.useState(data.inspectorName);
  const [dueAt, setDueAt] = React.useState(() => addDaysYmd(yardTodayYmd(), 7));
  const [notes, setNotes] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  async function submit() {
    setBusy(true);
    try {
      const res = await fleetApi.reinspect(data.id, {
        recheckLabels: includeAll ? undefined : recheck,
        includeAll,
        inspectorName: inspector.trim(),
        dueAt,
        source: "WEB",
        notes: notes.trim() || undefined,
      });
      toastSuccess(`Re-inspection ${res.data.code} created`);
      onCreated(res.data.id);
    } catch (err) {
      toastApiError(err);
      setBusy(false);
    }
  }

  return (
    <DashboardModal
      open
      onClose={onClose}
      title="Re-inspect this item"
      widthClassName="max-w-xl"
      footer={
        <div className="flex justify-end gap-2">
          <DashboardToolbarButton onClick={onClose}>Cancel</DashboardToolbarButton>
          <DashboardToolbarButton
            variant="primary"
            disabled={busy || !dueAt || !inspector.trim() || (checklist.length > 0 && !includeAll && !recheck.length)}
            onClick={() => void submit()}
          >
            Create re-inspection
          </DashboardToolbarButton>
        </div>
      }
    >
      <div className="space-y-3">
        <p className="font-sans text-[14px] leading-5 text-[#E4E4E7]">
          This plans a new inspection of {sentenceCase(itemName(data.assetLabel, data.assetCode).name)} ({data.assetCode}). The failed inspection stays as it is.
        </p>
        {checklist.length ? (
          <fieldset className="space-y-2">
            <legend className={labelClass}>Check again</legend>
            {failed.map((label) => (
              <label key={label} className={checkClass}>
                <input
                  type="checkbox"
                  checked={includeAll || recheck.includes(label)}
                  disabled={includeAll}
                  onChange={(event) => setRecheck((picked) => (event.target.checked ? [...picked, label] : picked.filter((other) => other !== label)))}
                />
                {sentenceCase(label)}
              </label>
            ))}
            <label className={checkClass}>
              <input type="checkbox" checked={includeAll} onChange={(event) => setIncludeAll(event.target.checked)} />
              Everything on the checklist
            </label>
          </fieldset>
        ) : null}
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={labelClass}>
            Who inspects it
            <input className={fieldClass} value={inspector} onChange={(event) => setInspector(event.target.value)} />
          </label>
          <label className={labelClass}>
            Due
            <DashboardDateInput className={fieldClass} value={dueAt} onChange={(event) => setDueAt(event.target.value)} />
          </label>
        </div>
        <label className={labelClass}>
          What to check (optional)
          <textarea className={`${fieldClass} h-auto py-2`} rows={3} value={notes} onChange={(event) => setNotes(event.target.value)} />
        </label>
      </div>
    </DashboardModal>
  );
}
