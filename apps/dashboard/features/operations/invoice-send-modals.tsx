"use client";

import * as React from "react";
import { DashboardModal, cn } from "@dark-horse-safety/ui";
import {
  operationsApi,
  type InvoicePreview,
  type InvoiceSendResult,
} from "@/lib/operations-api";
import { toastApiError } from "@/lib/toast";
import { PayrollPrimaryButton } from "@/features/hr/payroll-resolve-modals";

const fieldClass =
  "h-10 w-full appearance-none rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[13px] uppercase text-[#E4E4E7] outline-none placeholder:text-[#3F3F46]";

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

type Phase = "compose" | "sent";

export function SendInvoiceModal({
  open,
  preview,
  onClose,
  onSent,
}: {
  open: boolean;
  preview: InvoicePreview | null;
  onClose: () => void;
  onSent?: () => void;
}) {
  const [phase, setPhase] = React.useState<Phase>("compose");
  const [recipient, setRecipient] = React.useState("");
  const [cc, setCc] = React.useState("");
  const [subject, setSubject] = React.useState("");
  const [message, setMessage] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [result, setResult] = React.useState<InvoiceSendResult | null>(null);

  React.useEffect(() => {
    if (!open || !preview) return;
    setPhase("compose");
    setResult(null);
    setRecipient(preview.compose.recipient);
    setCc(preview.compose.cc);
    setSubject(preview.compose.subject);
    setMessage(`${preview.compose.message}\n\n${preview.compose.signature}`);
  }, [open, preview]);

  function handleClose() {
    setPhase("compose");
    setResult(null);
    onClose();
  }

  async function doSend() {
    if (!preview) return;
    if (!recipient.trim() || !subject.trim()) {
      toastApiError(new Error("Recipient and subject are required"));
      return;
    }
    setBusy(true);
    try {
      const res = await operationsApi.sendInvoice(preview.ticketId, {
        recipient: recipient.trim(),
        cc: cc.trim() || undefined,
        subject: subject.trim(),
        message: message.trim() || undefined,
      });
      setResult(res.data);
      setPhase("sent");
      onSent?.();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  if (!preview) return null;

  if (phase === "sent" && result) {
    return (
      <DashboardModal
        open={open}
        onClose={handleClose}
        title="Invoice Marked as Sent"
        titleLeading={
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#1C3A2A]">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
              <path
                d="M5 12.5l5 5L20 7"
                stroke="#5ECF8E"
                strokeWidth="2.25"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </span>
        }
        widthClassName="max-w-md"
      >
        <div className="space-y-2 rounded-lg border-[0.5px] border-[#18181B] bg-[#141414] p-4">
          <Row label="To" value={result.recipient} />
          <Row label="Cc" value={result.cc ?? "—"} />
          <Row label="Marked At" value={result.sentAtLabel ?? "—"} />
        </div>
        <button
          type="button"
          onClick={handleClose}
          className="mt-5 w-full rounded-lg bg-[#18181B] py-2.5 font-sans text-[13px] uppercase text-[#E4E4E7] hover:bg-[#333]"
        >
          Done
        </button>
      </DashboardModal>
    );
  }

  return (
    <DashboardModal
      open={open}
      onClose={handleClose}
      title="Mark Invoice as Sent"
      widthClassName="max-w-xl"
    >
      <div className="space-y-4">
        <p className="font-sans text-[12px] uppercase leading-relaxed text-[#71717B]">
          This app doesn&apos;t email invoices. Send it yourself, then record who it went to here.
        </p>
        <label className="block space-y-1.5">
          <span className={labelClass}>
            Recipient <span className="text-[#E86A6A]">*</span>
          </span>
          <input
            className={fieldClass}
            value={recipient}
            onChange={(e) => setRecipient(e.target.value)}
          />
        </label>
        <label className="block space-y-1.5">
          <span className={labelClass}>Cc</span>
          <input
            className={fieldClass}
            value={cc}
            onChange={(e) => setCc(e.target.value)}
          />
        </label>
        <label className="block space-y-1.5">
          <span className={labelClass}>
            Subject <span className="text-[#E86A6A]">*</span>
          </span>
          <input
            className={fieldClass}
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
          />
        </label>
        <label className="block space-y-1.5">
          <span className={labelClass}>Message</span>
          <textarea
            className={cn(fieldClass, "min-h-[120px] py-2.5")}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
          />
        </label>

        <div className="flex flex-wrap justify-end gap-2 border-t-[0.5px] border-[#18181B] pt-4">
          <GhostBtn onClick={handleClose} disabled={busy}>
            Cancel
          </GhostBtn>
          <button
            type="button"
            className="rounded-lg bg-[#18181B] px-3 py-2 font-sans text-[13px] uppercase text-[#E4E4E7]"
            onClick={() => {
              /* preview stays on page behind modal */
            }}
          >
            Preview
          </button>
          <PayrollPrimaryButton
            disabled={busy || !recipient.trim() || !subject.trim()}
            onClick={() => void doSend()}
          >
            {busy ? "Saving…" : "Mark as Sent"}
          </PayrollPrimaryButton>
        </div>
      </div>
    </DashboardModal>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex gap-2">
      <span className="w-24 shrink-0 font-sans text-[12px] uppercase text-[#71717B]">
        {label}:
      </span>
      <span className="font-sans text-[12px] uppercase text-[#E4E4E7]">
        {value}
      </span>
    </div>
  );
}
