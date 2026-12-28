"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { DashboardModal, cn } from "@dark-horse-safety/ui";
import {
  operationsApi,
  type FormCorrectionDetail,
  type FormCorrectionSource,
} from "@/lib/operations-api";
import { useDebouncedValue } from "@/lib/use-url-search";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { PayrollPrimaryButton } from "@/features/hr/payroll-resolve-modals";

const fieldClass =
  "w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2.5 font-sans text-[13px] uppercase text-[#E4E4E7] outline-none placeholder:text-[#3F3F46]";

const labelClass =
  "font-sans text-[12px] font-normal uppercase text-[#71717B]";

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

function FailCircle() {
  return (
    <span
      aria-hidden
      className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#B84A4A] font-sans text-[12px] font-bold text-white"
    >
      X
    </span>
  );
}

function ContextBar({ text }: { text: string }) {
  return (
    <div className="rounded-lg border-[0.5px] border-[#18181B] bg-[#141414] px-4 py-3">
      <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">
        {text}
      </p>
    </div>
  );
}

function ErrorBanner({
  message,
  savedNote,
}: {
  message: string;
  savedNote?: string | null;
}) {
  return (
    <div className="flex gap-3 rounded-lg border-[0.5px] border-[#B84A4A]/60 bg-[#2A1212] px-4 py-3">
      <FailCircle />
      <div className="min-w-0 space-y-1">
        <p className="font-sans text-[13px] font-normal uppercase text-[#E86A6A]">
          {message}
        </p>
        {savedNote ? (
          <p className="font-sans text-[12px] uppercase text-[#71717B]">
            {savedNote}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/** What the API said (e.g. "This correction is APPROVED, so it can't be rejected."), never a made-up cause. */
function errorText(err: unknown) {
  return err instanceof Error && err.message ? err.message : "Couldn't save. Try again.";
}

function approveContext(detail: FormCorrectionDetail) {
  const ver =
    detail.resubmission?.version ??
    `${detail.original.form} ${detail.version ?? ""}`.trim();
  const label = ver.toUpperCase().includes(detail.original.form.toUpperCase())
    ? ver
    : `${detail.original.form} ${ver}`;
  return `${label} → WO ${detail.workOrderCode ?? "—"}`;
}

function rejectContext(detail: FormCorrectionDetail) {
  const tech =
    detail.resubmission?.resubmittedBy || detail.original.submittedBy || "—";
  const ver =
    detail.resubmission?.version ??
    `${detail.original.form} ${detail.version ?? ""}`.trim();
  return `${ver} → ${tech}`;
}

function requestContext(detail: FormCorrectionDetail) {
  const tech = detail.original.submittedBy || "—";
  return `${detail.original.form} ${detail.version ?? ""} → ${tech}`;
}

function showActionToast(
  title: string | null,
  subtitle: string | null,
  dueBack?: string | null,
) {
  if (!title?.trim() && !dueBack?.trim()) return;
  const lines = [dueBack?.trim(), title?.trim(), subtitle?.trim()].filter(
    Boolean,
  );
  toastSuccess(lines.join("\n"));
}

type ActionPhase = "form" | "failed";

/** Approve form correction — confirm / failure+retry / success toast. */
export function ApproveFormCorrectionModal({
  open,
  detail,
  onClose,
  onDone,
}: {
  open: boolean;
  detail: FormCorrectionDetail | null;
  onClose: () => void;
  onDone?: () => void;
}) {
  const [phase, setPhase] = React.useState<ActionPhase>("form");
  const [busy, setBusy] = React.useState(false);
  const [failMessage, setFailMessage] = React.useState("");
  const [savedNote, setSavedNote] = React.useState<string | null>(null);

  const contextLine = detail ? approveContext(detail) : "";

  React.useEffect(() => {
    if (!open) return;
    setPhase("form");
    setFailMessage("");
    setSavedNote(null);
  }, [open, detail?.id]);

  function handleClose() {
    setPhase("form");
    onClose();
  }

  async function submit() {
    if (!detail) return;
    setBusy(true);
    try {
      const res = await operationsApi.approveFormCorrection(detail.id);
      showActionToast(res.data.toastTitle, res.data.toastSubtitle);
      onDone?.();
      handleClose();
    } catch (err) {
      toastApiError(err);
      setFailMessage(errorText(err));
      setSavedNote(null);
      setPhase("failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <DashboardModal
      open={open}
      onClose={handleClose}
      title="Approve Correction"
      widthClassName="max-w-[480px]"
      footer={
        <div className="flex w-full flex-wrap items-center justify-end gap-2">
          <GhostBtn disabled={busy} onClick={handleClose}>
            Cancel
          </GhostBtn>
          <PayrollPrimaryButton
            disabled={busy || !detail}
            onClick={() => void submit()}
          >
            {phase === "failed" ? "Retry" : "Approve Correction"}
          </PayrollPrimaryButton>
        </div>
      }
    >
      <div className="space-y-4">
        <p className="font-sans text-[13px] uppercase leading-relaxed text-[#71717B]">
          Accept the technician&apos;s corrected version. The original form stays
          locked and unchanged.
        </p>
        <ContextBar text={contextLine || "—"} />
        {phase === "failed" ? (
          <ErrorBanner message={failMessage} savedNote={savedNote} />
        ) : null}
      </div>
    </DashboardModal>
  );
}

/** Reject / request more info — reason / failure+retry / success toast. */
export function RejectFormCorrectionModal({
  open,
  detail,
  onClose,
  onDone,
}: {
  open: boolean;
  detail: FormCorrectionDetail | null;
  onClose: () => void;
  onDone?: () => void;
}) {
  const [phase, setPhase] = React.useState<ActionPhase>("form");
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [failMessage, setFailMessage] = React.useState("");
  const [savedNote, setSavedNote] = React.useState<string | null>(null);

  const contextLine = detail ? rejectContext(detail) : "";

  React.useEffect(() => {
    if (!open) return;
    setPhase("form");
    setReason("");
    setFailMessage("");
    setSavedNote(null);
  }, [open, detail?.id]);

  function handleClose() {
    setPhase("form");
    onClose();
  }

  async function submit() {
    if (!detail) return;
    if (!reason.trim()) {
      toastApiError(new Error("Reason is required"));
      return;
    }
    setBusy(true);
    try {
      const res = await operationsApi.denyFormCorrection(detail.id, {
        reason: reason.trim(),
      });
      showActionToast(res.data.toastTitle, res.data.toastSubtitle);
      onDone?.();
      handleClose();
    } catch (err) {
      toastApiError(err);
      setFailMessage(errorText(err));
      setSavedNote("YOUR REASON IS STILL HERE.");
      setPhase("failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <DashboardModal
      open={open}
      onClose={handleClose}
      title="Reject Correction"
      widthClassName="max-w-[480px]"
      footer={
        <div className="flex w-full flex-wrap items-center justify-end gap-2">
          <GhostBtn disabled={busy} onClick={handleClose}>
            Cancel
          </GhostBtn>
          <PayrollPrimaryButton
            disabled={busy || !detail}
            onClick={() => void submit()}
          >
            {phase === "failed" ? "Retry" : "Reject"}
          </PayrollPrimaryButton>
        </div>
      }
    >
      <div className="space-y-4">
        <p className="font-sans text-[13px] uppercase leading-relaxed text-[#71717B]">
          Reject the corrected version. Your reason is saved on the request.
        </p>
        {phase === "failed" ? (
          <>
            <ContextBar text={contextLine || "—"} />
            <ErrorBanner message={failMessage} savedNote={savedNote} />
          </>
        ) : (
          <>
            <label className="block space-y-2">
              <span className={labelClass}>Reason</span>
              <input
                className={fieldClass}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="WHY THE CORRECTION IS REJECTED"
              />
            </label>
          </>
        )}
      </div>
    </DashboardModal>
  );
}

/** Request form correction — form/issue/instructions / failure+retry / success toast. */
export function RequestFormCorrectionModal({
  open,
  detail,
  onClose,
  onDone,
}: {
  open: boolean;
  detail: FormCorrectionDetail | null;
  onClose: () => void;
  onDone?: () => void;
}) {
  const [phase, setPhase] = React.useState<ActionPhase>("form");
  const [issue, setIssue] = React.useState("");
  const [instructions, setInstructions] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [failMessage, setFailMessage] = React.useState("");
  const [savedNote, setSavedNote] = React.useState<string | null>(null);

  const contextLine = detail ? requestContext(detail) : "";

  React.useEffect(() => {
    if (!open || !detail) return;
    setPhase("form");
    setIssue(detail.issueFlagged ?? "");
    setInstructions(detail.correction.instruction ?? "");
    setFailMessage("");
    setSavedNote(null);
  }, [open, detail]);

  function handleClose() {
    setPhase("form");
    onClose();
  }

  async function submit() {
    if (!detail) return;
    if (!instructions.trim()) {
      toastApiError(new Error("Instructions are required"));
      return;
    }
    setBusy(true);
    try {
      const res = await operationsApi.moreInfoFormCorrection(detail.id, {
        issue: issue.trim() || undefined,
        instructions: instructions.trim(),
      });
      showActionToast(
        res.data.toastTitle,
        res.data.toastSubtitle,
        res.data.dueBackLabel,
      );
      onDone?.();
      handleClose();
    } catch (err) {
      toastApiError(err);
      setFailMessage(errorText(err));
      setSavedNote("YOUR ENTRIES ARE STILL HERE.");
      setPhase("failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <DashboardModal
      open={open}
      onClose={handleClose}
      title="Request Form Correction"
      widthClassName="max-w-[520px]"
      footer={
        <div className="flex w-full flex-wrap items-center justify-end gap-2">
          <GhostBtn disabled={busy} onClick={handleClose}>
            Cancel
          </GhostBtn>
          <PayrollPrimaryButton
            disabled={busy || !detail}
            onClick={() => void submit()}
          >
            {phase === "failed" ? "Retry" : "Send To Tech"}
          </PayrollPrimaryButton>
        </div>
      }
    >
      <div className="space-y-4">
        <p className="font-sans text-[13px] uppercase leading-relaxed text-[#71717B]">
          The original form stays locked. The technician resubmits or files an
          addendum, never edits the original.
        </p>
        {phase === "failed" ? (
          <>
            <ContextBar text={contextLine || "—"} />
            <ErrorBanner message={failMessage} savedNote={savedNote} />
          </>
        ) : (
          <>
            <ContextBar text={detail?.formDisplay || contextLine || "—"} />
            <label className="block space-y-2">
              <span className={labelClass}>Issue</span>
              <input
                className={fieldClass}
                value={issue}
                onChange={(e) => setIssue(e.target.value)}
                placeholder="WHAT IS WRONG WITH THE FORM"
              />
            </label>
            <label className="block space-y-2">
              <span className={labelClass}>Instructions</span>
              <input
                className={fieldClass}
                value={instructions}
                onChange={(e) => setInstructions(e.target.value)}
                placeholder="WHAT THE TECHNICIAN SHOULD FIX"
              />
            </label>
          </>
        )}
      </div>
    </DashboardModal>
  );
}

/** Raise a correction on a submitted form (any signed-in user); the tech sees it in the app. Mount it only while open. */
export function CreateFormCorrectionModal({
  open,
  initialSubmissionId,
  onClose,
}: {
  open: boolean;
  /** Preselects a form, e.g. from a link like /operations/form-corrections?submission=<id>. */
  initialSubmissionId?: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const [search, setSearch] = React.useState("");
  const q = useDebouncedValue(search);
  const [found, setFound] = React.useState<{ q: string; items: FormCorrectionSource[] }>({ q: "", items: [] });
  const [picked, setPicked] = React.useState<FormCorrectionSource | null>(null);
  const [issue, setIssue] = React.useState("");
  const [instructions, setInstructions] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [failMessage, setFailMessage] = React.useState("");

  React.useEffect(() => {
    if (!open || !initialSubmissionId) return;
    let live = true;
    operationsApi
      .listFormCorrectionSources({ id: initialSubmissionId })
      .then((res) => live && setPicked(res.data.items[0] ?? null))
      .catch(toastApiError);
    return () => {
      live = false;
    };
  }, [open, initialSubmissionId]);

  const term = q.trim();
  React.useEffect(() => {
    if (!open || picked || !term) return;
    let live = true;
    operationsApi
      .listFormCorrectionSources({ q: term })
      .then((res) => live && setFound({ q: term, items: res.data.items }))
      .catch(toastApiError);
    return () => {
      live = false;
    };
  }, [open, picked, term]);
  const searching = Boolean(term) && found.q !== term;
  const options = found.q === term ? found.items : [];

  async function submit() {
    if (!picked || !issue.trim() || !instructions.trim()) return;
    setBusy(true);
    setFailMessage("");
    try {
      const res = await operationsApi.createFormCorrection({
        submissionId: picked.id,
        issue: issue.trim(),
        instructions: instructions.trim(),
      });
      toastSuccess(`${res.data.code} SENT TO ${picked.submittedBy ?? "THE TECHNICIAN"}`);
      onClose();
      router.push(`/operations/form-corrections/${res.data.id}`);
    } catch (err) {
      toastApiError(err);
      setFailMessage(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title="Request Form Correction"
      widthClassName="max-w-[560px]"
      footer={
        <div className="flex w-full flex-wrap items-center justify-end gap-2">
          <GhostBtn disabled={busy} onClick={onClose}>
            Cancel
          </GhostBtn>
          <PayrollPrimaryButton
            disabled={busy || !picked || !issue.trim() || !instructions.trim()}
            onClick={() => void submit()}
          >
            Send To Tech
          </PayrollPrimaryButton>
        </div>
      }
    >
      <div className="space-y-4">
        <p className="font-sans text-[13px] uppercase leading-relaxed text-[#71717B]">
          Pick a submitted form. It stays locked; the technician who filed it
          resubmits a corrected version from the app.
        </p>
        {picked ? (
          <div className="flex items-start justify-between gap-3 rounded-lg border-[0.5px] border-[#27272A] bg-[#141414] px-4 py-3">
            <div className="min-w-0 space-y-0.5">
              <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">
                {picked.label}
              </p>
              <p className="font-sans text-[12px] uppercase text-[#71717B]">
                WO {picked.workOrderCode ?? "—"} · {picked.customerName ?? "—"} ·{" "}
                {picked.submittedBy ?? "—"} · {picked.submittedLabel}
              </p>
            </div>
            <GhostBtn disabled={busy} onClick={() => setPicked(null)}>
              Change
            </GhostBtn>
          </div>
        ) : (
          <div className="space-y-2">
            <label className="block space-y-2">
              <span className={labelClass}>Submitted form</span>
              <input
                className={fieldClass}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="SEARCH BY WO, FORM NUMBER, TECHNICIAN OR CUSTOMER"
                autoFocus
              />
            </label>
            {q.trim() ? (
              <ul className="max-h-56 overflow-y-auto rounded-lg border-[0.5px] border-[#27272A]">
                {options.map((o) => (
                  <li key={o.id}>
                    <button
                      type="button"
                      onClick={() => setPicked(o)}
                      className={cn(
                        "w-full px-3 py-2 text-left hover:bg-[#27272A]",
                        "font-sans text-[12px] uppercase text-[#E4E4E7]",
                      )}
                    >
                      {o.label}
                      <span className="block text-[#71717B]">
                        WO {o.workOrderCode ?? "—"} · {o.submittedBy ?? "—"} ·{" "}
                        {o.submittedLabel}
                      </span>
                    </button>
                  </li>
                ))}
                {!options.length ? (
                  <li className="px-3 py-2 font-sans text-[12px] uppercase text-[#71717B]">
                    {searching ? "Searching…" : "No submitted forms match"}
                  </li>
                ) : null}
              </ul>
            ) : null}
          </div>
        )}
        <label className="block space-y-2">
          <span className={labelClass}>Issue</span>
          <input
            className={fieldClass}
            value={issue}
            onChange={(e) => setIssue(e.target.value)}
            placeholder="WHAT IS WRONG WITH THE FORM"
          />
        </label>
        <label className="block space-y-2">
          <span className={labelClass}>Instructions</span>
          <input
            className={fieldClass}
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            placeholder="WHAT THE TECHNICIAN SHOULD FIX"
          />
        </label>
        {failMessage ? <ErrorBanner message={failMessage} /> : null}
      </div>
    </DashboardModal>
  );
}
