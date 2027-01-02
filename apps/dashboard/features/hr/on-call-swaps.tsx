"use client";

import * as React from "react";
import { DashboardBadge, DashboardModal, DashboardTextField, DashboardToolbarButton } from "@dark-horse-safety/ui";
import { hrApi, type HrOnCallSwap } from "@/lib/hr-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { formatYardDate } from "@/lib/yard-time";
import { RecordLoad, useRecordData } from "@/features/records/record-list";
import { RecordPanel, RecordRows, RelatedRow } from "@/features/records/record-parts";

const who = (person: HrOnCallSwap["from"]) => person?.name ?? "Nobody named";

/** What approving does, in words: a partial swap names no hours, so both people stay on the shift. */
const effect = (swap: HrOnCallSwap) =>
  swap.swapType === "FULL_SHIFT"
    ? `${who(swap.to)} takes the shift from ${who(swap.from)}.`
    : `${who(swap.from)} keeps the shift and ${who(swap.to)} becomes the backup, so both see it on the phone.`;

/** The swap requests that wait for a manager, and the last ones decided. Nothing is shown while there are none. */
export function OnCallSwaps({ version, canDecide, onDecided }: { /** Changes when the rotation is loaded again. */ version: number; canDecide: boolean; onDecided: () => void }) {
  const { data, error, reload } = useRecordData(`swaps ${version}`, hrApi.onCallSwaps);
  const [asked, setAsked] = React.useState<{ swap: HrOnCallSwap; decision: "approve" | "decline" } | null>(null);
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  function ask(swap: HrOnCallSwap, decision: "approve" | "decline") {
    setNote("");
    setAsked({ swap, decision });
  }

  async function decide() {
    if (!asked) return;
    setBusy(true);
    try {
      await hrApi.decideOnCallSwap(asked.swap.id, asked.decision, note.trim() || undefined);
      toastSuccess(asked.decision === "approve" ? "Swap approved" : "Swap declined");
      setAsked(null);
      onDecided();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  if (!data) return error ? <RecordPanel title="Swap requests" icon="cycle"><RecordLoad what="the swap requests" error={error} onRetry={reload} /></RecordPanel> : null;
  const { pending, decided } = data;
  if (!pending.length && !decided.length) return null;

  const row = (swap: HrOnCallSwap, trailing: React.ReactNode) => (
    <RelatedRow
      title={`${formatYardDate(swap.date)}: ${who(swap.from)} to ${who(swap.to)}`}
      meta={[
        swap.swapType === "FULL_SHIFT" ? "Full shift" : "Partial shift",
        swap.reason,
        swap.decidedAt ? `${swap.status === "APPROVED" ? "Approved" : "Declined"} by ${swap.decidedByName ?? "a manager"} on ${formatYardDate(swap.decidedAt)}` : `Asked on ${formatYardDate(swap.requestedAt)}`,
        swap.decisionNote,
      ]}
      trailing={trailing}
    />
  );

  return (
    <>
      <RecordPanel title={pending.length ? `Swap requests · ${pending.length} waiting` : "Swap requests"} icon="cycle">
        {pending.length ? (
          <RecordRows
            items={pending}
            getKey={(swap) => swap.id}
            render={(swap) =>
              row(
                swap,
                canDecide ? (
                  <span className="flex shrink-0 items-center gap-2">
                    <DashboardToolbarButton aria-label={`Decline the swap of ${formatYardDate(swap.date)}`} onClick={() => ask(swap, "decline")}>Decline</DashboardToolbarButton>
                    <DashboardToolbarButton variant="primary" aria-label={`Approve the swap of ${formatYardDate(swap.date)}`} onClick={() => ask(swap, "approve")}>Approve</DashboardToolbarButton>
                  </span>
                ) : (
                  <DashboardBadge variant="warning">Waiting</DashboardBadge>
                ),
              )
            }
          />
        ) : null}
        {decided.length ? (
          <details className={pending.length ? "mt-4 border-t-[0.5px] border-[#27272A] pt-3" : undefined} open={!pending.length}>
            <summary className="cursor-pointer font-sans text-[13px] text-[#A1A1AA]">Decided before ({decided.length})</summary>
            <div className="mt-3">
              <RecordRows
                items={decided}
                getKey={(swap) => swap.id}
                render={(swap) => row(swap, <DashboardBadge variant={swap.status === "APPROVED" ? "success" : "neutral"}>{swap.status === "APPROVED" ? "Approved" : "Declined"}</DashboardBadge>)}
              />
            </div>
          </details>
        ) : null}
      </RecordPanel>
      <DashboardModal
        open={Boolean(asked)}
        onClose={() => setAsked(null)}
        title={asked?.decision === "decline" ? "Decline swap" : "Approve swap"}
        widthClassName="max-w-md"
        footer={
          <div className="flex items-center justify-end gap-3">
            <button type="button" onClick={() => setAsked(null)} className="font-sans text-[12px] uppercase text-[#A1A1AA]">
              Cancel
            </button>
            <DashboardToolbarButton variant="primary" disabled={busy} onClick={() => void decide()}>
              {asked?.decision === "decline" ? "Decline swap" : "Approve swap"}
            </DashboardToolbarButton>
          </div>
        }
      >
        {asked ? (
          <div className="space-y-4">
            <p className="font-sans text-[14px] leading-5 text-[#E4E4E7]">
              {formatYardDate(asked.swap.date)}. {asked.decision === "approve" ? effect(asked.swap) : `${who(asked.swap.from)} keeps the shift.`}
            </p>
            <DashboardTextField label="Note (optional)" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
          </div>
        ) : null}
      </DashboardModal>
    </>
  );
}
