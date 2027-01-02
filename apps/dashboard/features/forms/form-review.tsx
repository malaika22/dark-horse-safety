"use client";

import * as React from "react";
import { ApiError } from "@dark-horse-safety/api-client";
import { DashboardModal, DashboardPanel, DashboardToolbarButton, personCase, type DashboardBadgeVariant } from "@dark-horse-safety/ui";
import { formsApi, type FiledForm, type FormReview, type FormRoundDecision } from "@/lib/forms-api";
import { refreshReviewCount } from "@/lib/review-count";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { formatYardDateTime } from "@/lib/yard-time";
import { useCanManage } from "@/features/app-shell/managers-only";
import { EmptyLine, RecordLink, RecordPanel, RecordRows, RelatedRow } from "@/features/records/record-parts";
import { Answer, isBlank } from "./form-parts";

// What the office decides on a form filed in the app. The client's forms and drafts have no review, so all of this is empty on them.

export const REVIEW_STATE: Record<FormReview["state"], { label: string; variant: DashboardBadgeVariant }> = {
  WAITING: { label: "Waiting for review", variant: "warning" },
  APPROVED: { label: "Approved", variant: "success" },
  RETURNED: { label: "Returned", variant: "operations" },
};

/** Where it stands. One that needs no approval waits for nobody. */
export const reviewBadge = ({ state, needed }: FormReview): (typeof REVIEW_STATE)[keyof typeof REVIEW_STATE] =>
  state === "WAITING" && needed === false ? { label: "Filed, no approval needed", variant: "neutral" } : REVIEW_STATE[state];

const roundHref = (form: FiledForm, round: number) =>
  `/forms/${encodeURIComponent(form.id)}${form.review && round < form.review.round ? `?round=${round}` : ""}`;
const said = ({ decision, decidedBy, decidedAt, reason, sections }: FormRoundDecision) =>
  `${decision === "APPROVED" ? "Approved" : "Returned"} by ${personCase(decidedBy)}, ${formatYardDateTime(decidedAt)}${reason ? `: ${reason}` : ""}${sections.length ? ` (${sections.join(", ")})` : ""}`;
const returnOf = (review: FormReview, round: number) => review.rounds.find((one) => one.round === round)?.decisions.find((one) => one.decision === "RETURNED");

/** Where the form stands and why, with the two decisions for managers. On an earlier round: what it is, and the way back. */
export function FormReviewBar({ form, onDecided }: { form: FiledForm; onDecided: () => void }) {
  const canManage = useCanManage();
  const [asking, setAsking] = React.useState<"return" | "approve" | null>(null);
  const [marked, setMarked] = React.useState<string[]>([]);
  const [busy, setBusy] = React.useState(false);
  const { review, round } = form;
  if (!review || !round) return null;

  if (round < review.round) {
    return (
      <ReviewPanel
        title={`You are reading round ${round}, not the newest answers`}
        lines={review.rounds.find((one) => one.round === round)?.decisions.map(said)}
        actions={<RecordLink href={roundHref(form, review.round)} className="text-[14px] text-[#E4E4E7]">Open round {review.round}, the newest</RecordLink>}
      />
    );
  }

  // The round on the screen goes with the decision: the server refuses it when the form was sent again since.
  const decide = async (send: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await send();
      toastSuccess(done);
    } catch (error) {
      toastApiError(error);
      // Someone else was first, or it was sent again: show what it is now. Anything else can be tried again.
      if (!(error instanceof ApiError && error.status === 409)) return;
    } finally {
      setBusy(false);
    }
    setAsking(null);
    void refreshReviewCount();
    onDecided();
  };
  const returned = review.state === "RETURNED";

  const { state, returnBlocked } = review;
  const which = review.round > 1 ? `, round ${review.round}` : "";
  const earlier = state === "WAITING" ? returnOf(review, review.round - 1) : undefined;
  const now = review.rounds.find((one) => one.round === review.round)?.decisions.at(-1);
  return (
    <>
      <ReviewPanel
        title={`${state === "RETURNED" ? "Returned to the technician" : reviewBadge(review).label}${which}`}
        lines={[
          state !== "WAITING" && now ? said(now) : null,
          earlier ? `Round ${review.round - 1} was ${said(earlier).replace(/^R/, "r")}` : null,
          state === "RETURNED" ? "It counts as not filed until the technician sends it again." : null,
          form.filledIn?.note ? `The technician wrote: ${form.filledIn.note}` : null,
          canManage ? returnBlocked : null,
        ]}
        actions={
          canManage && state !== "APPROVED" ? (
            <>
              {state === "WAITING" && !returnBlocked ? (
                <DashboardToolbarButton disabled={busy} onClick={() => { setMarked([]); setAsking("return"); }}>
                  Return form
                </DashboardToolbarButton>
              ) : null}
              <DashboardToolbarButton variant={state === "WAITING" && review.needed !== false ? "primary" : undefined} disabled={busy} onClick={() => setAsking("approve")}>
                {state === "WAITING" && review.needed !== false ? "Approve form" : "Approve form anyway"}
              </DashboardToolbarButton>
            </>
          ) : null
        }
      />
      {asking === "approve" ? (
        <ReasonDialog
          title="Approve this form"
          label="Note to the technician (optional)"
          hint={returned ? "The technician has not sent a correction yet, and will not be asked for one any more. The note shows on the phone." : "It can't be returned after that. The note shows on the phone."}
          confirm="Approve"
          optional
          busy={busy}
          onClose={() => setAsking(null)}
          onSend={(note) => void decide(() => formsApi.approve(form.id, review.round, note, returned ? "RETURNED" : undefined), "Form approved")}
        />
      ) : null}
      {asking === "return" ? (
        <ReasonDialog
          title="Return this form"
          label="What has to be corrected?"
          hint="The technician reads this on the phone, corrects the form and sends it again. Until then it counts as not filed."
          confirm="Return to the technician"
          busy={busy}
          onClose={() => setAsking(null)}
          onSend={(reason) => void decide(() => formsApi.returnForm(form.id, review.round, reason, marked), "Form returned to the technician")}
        >
          {review.parts.length > 1 ? (
            <fieldset className="mb-4 font-sans text-[14px] normal-case leading-5 text-[#E4E4E7]">
              <legend className="mb-2">Which sections? (optional, the phone marks them)</legend>
              <div className="grid max-h-[220px] grid-cols-1 gap-x-4 gap-y-2 overflow-y-auto sm:grid-cols-2">
                {review.parts.map((part) => (
                  <label key={part.key} className="flex min-w-0 items-start gap-2">
                    <input
                      type="checkbox"
                      className="mt-0.5 h-4 w-4 shrink-0"
                      checked={marked.includes(part.key)}
                      onChange={(event) => setMarked((now) => (event.target.checked ? [...now, part.key] : now.filter((key) => key !== part.key)))}
                    />
                    <span className="min-w-0 break-words">{part.title}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          ) : null}
        </ReasonDialog>
      ) : null}
    </>
  );
}

/** Where a record stands with the office, and what a manager can do about it. */
export function ReviewPanel({ title, lines = [], actions }: { title: string; lines?: Array<string | null>; actions: React.ReactNode }) {
  return (
    <DashboardPanel className="p-4">
      <section aria-label="Review" className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 font-sans">
        <div className="min-w-0 flex-1 basis-[260px]">
          <h2 className="text-[15px] font-[590] leading-6 text-[#E4E4E7]">{title}</h2>
          {lines.map((line) => (line ? <p key={line} className="whitespace-pre-line break-words text-[14px] leading-5 text-[#A1A1AA]">{line}</p> : null))}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2" data-print-hide>{actions}</div> : null}
      </section>
    </DashboardPanel>
  );
}

/** Asks for the words that go with a decision. `optional`: it can be sent without; `ready` false: something else on it is not filled in yet. */
export function ReasonDialog({ title, label, hint, confirm, busy, optional, ready = true, children, onClose, onSend }: { title: string; label: string; hint: string; confirm: string; busy: boolean; optional?: boolean; ready?: boolean; children?: React.ReactNode; onClose: () => void; onSend: (reason: string) => void }) {
  const [reason, setReason] = React.useState("");
  return (
    <DashboardModal
      open
      onClose={onClose}
      title={title}
      widthClassName="max-w-xl"
      footer={
        <div className="flex justify-end gap-2">
          <DashboardToolbarButton onClick={onClose}>Cancel</DashboardToolbarButton>
          <DashboardToolbarButton variant="primary" disabled={busy || !ready || (!optional && !reason.trim())} onClick={() => onSend(reason.trim())}>
            {confirm}
          </DashboardToolbarButton>
        </div>
      }
    >
      {children}
      <label className="block font-sans text-[14px] normal-case leading-5 text-[#E4E4E7]">
        {label}
        <textarea
          rows={4}
          maxLength={1000}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          className="mt-2 w-full rounded-md border-[0.5px] border-[#3F3F46] bg-[#18181B] px-3 py-2 text-[14px] leading-5 text-[#E4E4E7]"
        />
      </label>
      <p className="mt-2 font-sans text-[13px] normal-case leading-5 text-[#A1A1AA]">{hint}</p>
    </DashboardModal>
  );
}

/** On a form that was sent again: only the answers that are not the same as in the round before. */
export function FormChanges({ form }: { form: FiledForm }) {
  const { changes, round } = form;
  if (!changes || !round) return null;
  const versions = [`Round ${round - 1}`, `Round ${round}`];
  return (
    <RecordPanel title={`What changed since round ${round - 1}${changes.length ? ` · ${changes.length}` : ""}`} icon="sync">
      {changes.length ? (
        <ul className="divide-y-[0.5px] divide-[#27272A] font-sans text-[14px] leading-5">
          {changes.map((change, index) => (
            <li key={index} className="py-3 first:pt-0 last:pb-0" data-print-keep>
              <p className="break-words text-[13px] text-[#A1A1AA]">
                {change.section} · <span className="text-[#E4E4E7]">{change.question}</span>
              </p>
              <dl className="mt-1.5 grid grid-cols-1 gap-x-6 gap-y-2 @lg/form:grid-cols-2">
                {[change.before, change.after].map((answer, at) => (
                  <div key={at} className="min-w-0 break-words">
                    <dt className="text-[13px] text-[#A1A1AA]">{versions[at]}</dt>
                    <dd className={at ? "text-[#E4E4E7]" : "text-[#A1A1AA]"}>{isBlank(answer) ? "Not answered" : <Answer answer={answer} kind={change.kind} label={`${change.question}, ${versions[at]!.toLowerCase()}`} />}</dd>
                  </div>
                ))}
              </dl>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyLine>Every answer is the same as in round {round - 1}</EmptyLine>
      )}
    </RecordPanel>
  );
}

/** Every round of a form the office decided on, newest first; each opens with the answers it had. */
export function FormRounds({ form }: { form: FiledForm }) {
  const rounds = form.review?.rounds ?? [];
  if (!rounds.some((one) => one.decisions.length)) return null;
  return (
    <RecordPanel title="Review history" icon="activity">
      <RecordRows
        items={rounds}
        getKey={(one) => String(one.round)}
        render={(one) => (
          <RelatedRow
            title={one.round === form.round ? `Round ${one.round}, shown here` : <RecordLink href={roundHref(form, one.round)}>Round {one.round}</RecordLink>}
            meta={[
              one.sentAt ? `${one.round === 1 ? "Filed" : "Sent again"} ${formatYardDateTime(one.sentAt)}` : null,
              ...(one.decisions.length ? one.decisions.map(said) : [REVIEW_STATE.WAITING.label]),
            ]}
          />
        )}
      />
    </RecordPanel>
  );
}
