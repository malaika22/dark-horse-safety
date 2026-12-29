"use client";

import * as React from "react";
import { DashboardModal, DashboardToolbarButton } from "@dark-horse-safety/ui";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { fieldClass, labelClass } from "./asset-actions";

/** A note kept beside a record: the record itself does not change. Mount it to open it. */
export function NoteDialog({ about, save, onClose, onSaved }: { about: string; save: (note: string) => Promise<unknown>; onClose: () => void; onSaved: () => void }) {
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  async function submit() {
    setBusy(true);
    try {
      await save(note.trim());
      toastSuccess("Note saved");
      onSaved();
    } catch (err) {
      toastApiError(err);
      setBusy(false);
    }
  }
  return (
    <DashboardModal
      open
      onClose={onClose}
      title="Add a note"
      widthClassName="max-w-xl"
      footer={
        <div className="flex justify-end gap-2">
          <DashboardToolbarButton onClick={onClose}>Cancel</DashboardToolbarButton>
          <DashboardToolbarButton variant="primary" disabled={busy || !note.trim()} onClick={() => void submit()}>
            Save note
          </DashboardToolbarButton>
        </div>
      }
    >
      <label className={labelClass}>
        {about}
        <textarea className={`${fieldClass} h-auto py-2`} rows={4} value={note} onChange={(event) => setNote(event.target.value)} />
      </label>
    </DashboardModal>
  );
}
