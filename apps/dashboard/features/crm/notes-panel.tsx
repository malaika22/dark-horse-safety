"use client";

import * as React from "react";
import { DashboardToolbarButton, plainText } from "@dark-horse-safety/ui";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { formatYardDateTime } from "@/lib/yard-time";
import { sessionDisplayName, useSession } from "@/features/app-shell/session-context";
import { EmptyLine, RecordPanel } from "@/features/records/record-parts";

/** The notes of a contact or site, and a box to add one: who wrote it and when goes under it. */
export function NotesPanel({ title, notes, empty, onSave }: { title: string; notes: string; empty: string; onSave: (entry: string) => Promise<unknown> }) {
  const { user } = useSession();
  // Null: the box is closed.
  const [draft, setDraft] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await onSave(`${draft?.trim()}\n— ${sessionDisplayName(user) || "Office"} · ${formatYardDateTime(new Date().toISOString())}`);
      setDraft(null);
      toastSuccess("Note added");
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <RecordPanel title={title} icon="document">
      {notes ? <p className="whitespace-pre-line break-words font-sans text-[14px] leading-6 text-[#E4E4E7]">{plainText(notes)}</p> : <EmptyLine>{empty}</EmptyLine>}
      {draft === null ? (
        <div className="mt-3">
          <DashboardToolbarButton onClick={() => setDraft("")}>Add note</DashboardToolbarButton>
        </div>
      ) : (
        <div className="mt-3 space-y-2">
          <textarea
            aria-label="New note"
            autoFocus
            rows={3}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            className="w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 font-sans text-[14px] text-[#E4E4E7]"
          />
          <div className="flex gap-2">
            <DashboardToolbarButton variant="primary" disabled={busy || !draft.trim()} onClick={() => void save()}>
              Save note
            </DashboardToolbarButton>
            <DashboardToolbarButton disabled={busy} onClick={() => setDraft(null)}>
              Cancel
            </DashboardToolbarButton>
          </div>
        </div>
      )}
    </RecordPanel>
  );
}
