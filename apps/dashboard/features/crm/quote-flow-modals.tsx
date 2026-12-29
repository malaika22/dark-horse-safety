"use client";

import * as React from "react";
import Link from "next/link";
import {
  DashboardBadge,
  Dialog,
  DialogContent,
  DashboardField,
  DashboardModal,
  DashboardSelectField,
  DashboardTextField,
  DashboardToggle,
  DashboardToolbarButton,
  type DashboardSelectOption,
} from "@dark-horse-safety/ui";
import type {
  CrmQuote,
  CrmQuoteConvertEligibility,
  CrmQuoteConvertEligibilityCheck,
  CrmQuoteConvertResult,
} from "@/lib/crm-api";
import { formatAddress } from "@/lib/crm-ui";
import { formatYardDate, formatYardDateTime, yardTodayYmd } from "@/lib/yard-time";

const textareaClass =
  "min-h-[96px] w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2.5 font-sans text-[13px] font-normal uppercase readable:normal-case leading-normal text-[#E4E4E7] outline-none transition-colors placeholder:text-[#71717B] focus:border-[#3F3F46] md:text-[13px]";

function money(n: number) {
  return n.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/** Yard date; valid-until is date-only and keeps its own day. */
function fmtShort(iso?: string | Date | null) {
  return formatYardDate(iso instanceof Date ? iso.toISOString() : iso).toUpperCase();
}

/** The tax the quote form saved in the notes ("Tax: 8.25%"); quotes without one (all imported ones) have none. */
export function quoteTaxRate(notes?: string | null) {
  const pct = Number(notes?.match(/Tax:\s*([\d.]+)%/i)?.[1]);
  return Number.isFinite(pct) ? pct / 100 : 0;
}

/** Notes meant for the customer: without the form's "[INTERNAL]" part and the office's own "[ACCEPTED]" lines. */
export function splitQuoteNotes(notes?: string | null) {
  const lines = notes?.split("\n") ?? [];
  const accepted = lines.filter((line) => /^\s*\[ACCEPTED\]/i.test(line)).map((line) => line.replace(/^\s*\[ACCEPTED\]\s*/i, "Accepted: "));
  const text = lines.filter((line) => !/^\s*\[ACCEPTED\]/i.test(line)).join("\n").trim();
  const at = text.search(/\[INTERNAL\]/i);
  const internal = at < 0 ? "" : text.slice(at).replace(/^\[INTERNAL\]\s*/i, "").trim();
  return { customer: (at < 0 ? text : text.slice(0, at)).trim(), internal: [internal, ...accepted].filter(Boolean).join("\n") };
}

/** The customer's copy of a quote: nothing the office wrote for itself, no suggestions, no dashes. */
export function previewOf(quote: Omit<CrmQuote, "workOrders">) {
  const form = quote.clientForm;
  // The create form's date and tax lines have their own place on the copy.
  const own = splitQuoteNotes((form ? quote.ownNotes : quote.notes)?.replace(/^(Quote date|Tax):.*(\n|$)/gim, "")).customer;
  const yard = quote.companyYard;
  return {
    quoteNumber: quote.quoteNumber,
    createdAt: quote.createdAt,
    expiresAt: quote.expiresAt,
    terms: quote.terms || quote.customer?.paymentTerms,
    amount: quote.amount,
    customerName: quote.customer?.name,
    contactName: quote.contact?.fullName ?? quote.sourceContact?.name,
    contactRole: quote.contact?.roleTitle,
    billingAddress: quote.customer?.billingAddress,
    companyAddress: yard ? [yard.address, yard.city, yard.state].filter(Boolean).join(", ") : "",
    // The client's form answers were copied into the notes; the copy shows them in their own places.
    notes: form ? [form.jobInformation, form.comments, own].filter(Boolean).join("\n") : own,
    taxRate: quoteTaxRate(quote.notes),
    lineItems: quote.lineItems ?? [],
  };
}

function fmtConvertedOn(iso?: string | Date | null) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const date = d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "America/Chicago",
  });
  const time = d.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/Chicago",
    timeZoneName: "short",
  });
  return `${date} · ${time}`;
}

function CloseTextBtn({ onClick, label = "Close" }: { onClick: () => void; label?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="font-sans text-[13px] font-normal uppercase readable:normal-case text-[#71717B] readable:text-[#A1A1AA] hover:text-[#E4E4E7] readable:hover:text-[#E4E4E7]"
    >
      {label}
    </button>
  );
}

function WarningTriangleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 16 16" fill="none" aria-hidden>
      <path
        d="M8 1.5 14.5 13.5h-13L8 1.5Z"
        stroke="#E8C07A"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
      <path
        d="M8 6v3.5M8 11.5h.01"
        stroke="#E8C07A"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
    </svg>
  );
}

function SuccessCheckIcon() {
  return (
    <span
      className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#203B2C] text-[13px] text-[#4ADE80]"
      aria-hidden
    >
      ✓
    </span>
  );
}

function ErrorXIcon() {
  return (
    <span
      className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#3A1515] text-[14px] leading-none text-[#FF6B6B]"
      aria-hidden
    >
      ×
    </span>
  );
}

export type ResendQuotePayload = {
  recipient: string;
  versionLabel: string;
  message: string;
  attachPdf: boolean;
};

export function ResendQuoteModal({
  open,
  onClose,
  onSend,
  onPreview,
  defaultRecipient = "",
  versionLabel = "Quote V1",
  warning,
  defaultMessage = "",
}: {
  open: boolean;
  onClose: () => void;
  onSend?: (payload: ResendQuotePayload) => void | Promise<void>;
  onPreview?: () => void;
  defaultRecipient?: string;
  versionLabel?: string;
  warning?: string | null;
  defaultMessage?: string;
}) {
  const [recipient, setRecipient] = React.useState(defaultRecipient);
  const [version, setVersion] = React.useState(versionLabel);
  const [message, setMessage] = React.useState(defaultMessage);
  const [attachPdf, setAttachPdf] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setRecipient(defaultRecipient);
    setVersion(versionLabel);
    setMessage(defaultMessage);
    setAttachPdf(false);
    setSubmitting(false);
  }, [open, defaultRecipient, versionLabel, defaultMessage]);

  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title="Re-Send Quote"
      widthClassName="max-w-lg"
      footer={
        <>
          <CloseTextBtn onClick={onClose} label="Cancel" />
          <DashboardToolbarButton onClick={() => onPreview?.()}>
            Preview
          </DashboardToolbarButton>
          <DashboardToolbarButton
            variant="primary"
            disabled={submitting || !recipient.trim()}
            onClick={() => {
              void (async () => {
                setSubmitting(true);
                try {
                  await onSend?.({
                    recipient: recipient.trim(),
                    versionLabel: version.trim(),
                    message,
                    attachPdf,
                  });
                  onClose();
                } finally {
                  setSubmitting(false);
                }
              })();
            }}
          >
            Send Now
          </DashboardToolbarButton>
        </>
      }
    >
      <div className="space-y-4">
        {warning ? (
          <div className="flex items-start gap-2.5 rounded-lg border-[0.5px] border-[#8B6914]/60 bg-[#1C160C] px-3 py-2.5">
            <span className="mt-0.5 text-[#E8C07A]" aria-hidden>
              ⚠
            </span>
            <p className="font-sans text-[12px] uppercase readable:normal-case leading-relaxed text-[#E8C07A]">
              {warning}
            </p>
          </div>
        ) : null}
        <DashboardTextField
          label="Recipient"
          value={recipient}
          onChange={(e) => setRecipient(e.target.value)}
          placeholder="email@company.com"
        />
        <DashboardTextField
          label="Version"
          value={version}
          onChange={(e) => setVersion(e.target.value)}
        />
        <DashboardField label="Message">
          <textarea
            className={textareaClass}
            rows={4}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
          />
        </DashboardField>
        <DashboardToggle
          label="Attach PDF Copy"
          checked={attachPdf}
          onCheckedChange={setAttachPdf}
        />
      </div>
    </DashboardModal>
  );
}

export type QuoteVersionListItem = {
  id: string;
  revision: number;
  label: string;
  badge: "CURRENT" | "SUPERSEDED" | "DRAFT";
  amount: number;
  sentAt?: string | null;
  createdAt: string;
  author: string;
  status: string;
  isCurrent?: boolean;
};

export function QuoteVersionHistoryModal({
  open,
  onClose,
  quoteNumber,
  customer,
  versions,
  onCompare,
  onOpenCurrent,
}: {
  open: boolean;
  onClose: () => void;
  quoteNumber: string;
  customer: string;
  versions: QuoteVersionListItem[];
  onCompare?: () => void;
  onOpenCurrent?: () => void;
}) {
  const current = versions.find((v) => v.badge === "CURRENT") ?? versions[0];
  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title="Quote Version History"
      widthClassName="max-w-lg"
      footer={
        <>
          <CloseTextBtn onClick={onClose} />
          <DashboardToolbarButton
            disabled={versions.length < 2}
            title={versions.length < 2 ? "Only one version so far" : undefined}
            onClick={() => onCompare?.()}
          >
            Compare Versions
          </DashboardToolbarButton>
          <DashboardToolbarButton variant="primary" onClick={() => onOpenCurrent?.()}>
            Open {current?.label ?? "Current"}
          </DashboardToolbarButton>
        </>
      }
    >
      <p className="-mt-2 mb-4 font-sans text-[12px] uppercase readable:normal-case text-[#71717B] readable:text-[#A1A1AA]">
        Quote {quoteNumber} · {customer}
      </p>
      <ul className="space-y-2">
        {versions.map((v) => (
          <li
            key={v.id}
            className="flex items-center justify-between gap-3 rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3.5 py-3"
          >
            <div className="min-w-0">
              <p className="font-sans text-[13px] font-normal uppercase readable:normal-case text-[#E4E4E7]">
                {v.label}
              </p>
              <p className="mt-1 font-sans text-[12px] uppercase readable:normal-case text-[#71717B] readable:text-[#A1A1AA]">
                {v.status === "DRAFT" ? "Draft" : "Sent"}{" "}
                {fmtShort(v.sentAt ?? v.createdAt)} · {v.author}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <span className="font-sans text-[13px] font-normal uppercase readable:normal-case text-[#E4E4E7]">
                {money(v.amount)}
              </span>
              <DashboardBadge
                variant={
                  v.badge === "CURRENT"
                    ? "success"
                    : v.badge === "DRAFT"
                      ? "warning"
                      : "neutral"
                }
                pill
              >
                {v.badge === "CURRENT"
                  ? "Current"
                  : v.badge === "DRAFT"
                    ? "Draft"
                    : "Superseded"}
              </DashboardBadge>
            </div>
          </li>
        ))}
      </ul>
    </DashboardModal>
  );
}

export type CompareVersionRow = {
  field: string;
  left: string | null;
  right: string | null;
  change: "same" | "changed" | "added" | "removed";
};

export function QuoteCompareVersionsModal({
  open,
  onClose,
  leftLabel,
  rightLabel,
  rows,
  onKeepLeft,
  onSendRight,
}: {
  open: boolean;
  onClose: () => void;
  leftLabel: string;
  rightLabel: string;
  rows: CompareVersionRow[];
  onKeepLeft?: () => void;
  onSendRight?: () => void;
}) {
  // With one version both sides are the same (V1 → V1): nothing to keep or send.
  const single = leftLabel.split("·")[0]?.trim() === rightLabel.split("·")[0]?.trim();
  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title="Compare Versions"
      widthClassName="max-w-xl"
      footer={
        <>
          <CloseTextBtn onClick={onClose} />
          {single ? null : (
            <>
              <DashboardToolbarButton onClick={() => onKeepLeft?.()}>
                Keep {leftLabel.split("·")[0]?.trim() || "V2"}
              </DashboardToolbarButton>
              <DashboardToolbarButton variant="primary" onClick={() => onSendRight?.()}>
                Send {rightLabel.split("·")[0]?.trim() || "V3"}
              </DashboardToolbarButton>
            </>
          )}
        </>
      }
    >
      {single ? (
        <p className="-mt-2 mb-4 font-sans text-[12px] uppercase readable:normal-case text-[#71717B] readable:text-[#A1A1AA]">
          This quote has one version so far.
        </p>
      ) : null}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <span className="rounded-full bg-[#18181B] px-2.5 py-1 font-sans text-[12px] font-normal uppercase readable:normal-case text-[#C8C8C8]">
          {leftLabel}
        </span>
        <span className="text-[#71717B] readable:text-[#A1A1AA]" aria-hidden>
          →
        </span>
        <span className="rounded-full bg-[#203B2C] px-2.5 py-1 font-sans text-[12px] font-normal uppercase readable:normal-case text-[#ACEBCE]">
          {rightLabel}
        </span>
      </div>
      <div className="overflow-hidden rounded-lg border-[0.5px] border-[#27272A]">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b-[0.5px] border-[#27272A]">
              {["Field", leftLabel.split("·")[0]?.trim() || "V2", rightLabel.split("·")[0]?.trim() || "V3"].map(
                (h) => (
                  <th
                    key={h}
                    className="px-3 py-2 font-sans text-[12px] font-normal uppercase text-[#71717B] readable:text-[#A1A1AA]"
                  >
                    {h}
                  </th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const isTotal = /total/i.test(row.field);
              const rightClass =
                row.change === "added"
                  ? "text-[#4ADE80]"
                  : row.change === "changed"
                    ? "text-[#E8C07A]"
                    : isTotal
                      ? "text-[#E4E4E7]"
                      : "text-[#C8C8C8]";
              return (
                <tr key={row.field} className="border-b-[0.5px] border-[#27272A] last:border-b-0">
                  <td
                    className={`px-3 py-2.5 font-sans text-[12px] uppercase readable:normal-case ${
                      isTotal ? "font-normal text-[#E4E4E7]" : "text-[#71717B] readable:text-[#A1A1AA]"
                    }`}
                  >
                    {row.field}
                  </td>
                  <td className="px-3 py-2.5 font-sans text-[12px] uppercase readable:normal-case text-[#71717B] readable:text-[#A1A1AA]">
                    {row.left ?? "—"}
                  </td>
                  <td
                    className={`px-3 py-2.5 font-sans text-[12px] uppercase readable:normal-case ${rightClass} ${
                      isTotal ? "font-normal" : ""
                    }`}
                  >
                    {row.right ?? "—"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </DashboardModal>
  );
}

export type ConvertQuotePayload = {
  jobType: string;
  locationId: string;
  serviceDate: string;
  overrideReason?: string;
};

export function ConvertQuoteToWorkOrderModal({
  open,
  onClose,
  onConvert,
  quoteNumber,
  customerName,
  amount,
  jobTypeOptions,
  siteOptions,
  sitesLoading,
  defaultJobType = "",
  defaultSiteId = "",
  defaultServiceDate = "",
}: {
  open: boolean;
  onClose: () => void;
  onConvert: (payload: ConvertQuotePayload) => void | Promise<void>;
  quoteNumber: string;
  customerName: string;
  amount: number;
  jobTypeOptions: DashboardSelectOption[];
  siteOptions: DashboardSelectOption[];
  sitesLoading?: boolean;
  defaultJobType?: string;
  defaultSiteId?: string;
  defaultServiceDate?: string;
}) {
  const [jobType, setJobType] = React.useState(defaultJobType);
  const [siteId, setSiteId] = React.useState(defaultSiteId);
  const [serviceDate, setServiceDate] = React.useState(defaultServiceDate);
  const [submitting, setSubmitting] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setJobType(defaultJobType);
    setSiteId(defaultSiteId);
    setServiceDate(defaultServiceDate);
    setSubmitting(false);
  }, [open, defaultJobType, defaultSiteId, defaultServiceDate]);

  const canSubmit =
    Boolean(jobType.trim()) &&
    Boolean(siteId.trim()) &&
    Boolean(serviceDate.trim()) &&
    !submitting;

  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title="Convert Quote to Work Order?"
      widthClassName="max-w-lg"
      footer={
        <>
          <CloseTextBtn onClick={onClose} label="Cancel" />
          <DashboardToolbarButton
            variant="primary"
            disabled={!canSubmit}
            onClick={() => {
              void (async () => {
                setSubmitting(true);
                try {
                  await onConvert({
                    jobType: jobType.trim(),
                    locationId: siteId.trim(),
                    serviceDate,
                  });
                } finally {
                  setSubmitting(false);
                }
              })();
            }}
          >
            {submitting ? "Converting…" : "Convert to Work Order"}
          </DashboardToolbarButton>
        </>
      }
    >
      <p className="mb-4 font-sans text-[12px] uppercase readable:normal-case leading-relaxed text-[#71717B] readable:text-[#A1A1AA]">
        This creates a work order from the approved quote and carries over the
        customer, location, line items, and pricing. The quote is marked
        converted.
      </p>
      <div className="mb-4 rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3.5 py-2.5 font-sans text-[12px] uppercase readable:normal-case text-[#C8C8CA]">
        {quoteNumber} → New Work Order · {customerName || "—"} ·{" "}
        {money(amount)}
      </div>
      <div className="space-y-3">
        <DashboardSelectField
          label="Job Type *"
          value={jobType}
          onChange={(e) => setJobType(e.target.value)}
          options={jobTypeOptions}
          placeholder="Select job type"
          emptyMessage="No job types found"
        />
        <div>
          <DashboardSelectField
            label="Site *"
            value={siteId}
            onChange={(e) => setSiteId(e.target.value)}
            options={siteOptions}
            placeholder="Select site"
            loading={sitesLoading}
            emptyMessage="No sites for this customer"
          />
          <p className="mt-1.5 font-sans text-[12px] uppercase readable:normal-case text-[#707074] readable:text-[#A1A1AA]">
            This customer&apos;s locations only.
          </p>
        </div>
        <DashboardTextField
          label="Service Date *"
          required
          type="date"
          value={serviceDate}
          onChange={(e) => setServiceDate(e.target.value)}
        />
      </div>
      <p className="mt-4 font-sans text-[12px] uppercase readable:normal-case leading-relaxed text-[#707074] readable:text-[#A1A1AA]">
        Carried over: customer · line items · pricing. Once converted, this
        quote becomes read-only.
      </p>
    </DashboardModal>
  );
}

export function CannotConvertQuoteModal({
  open,
  onClose,
  onViewCustomer,
  onOverride,
  eligibility,
}: {
  open: boolean;
  onClose: () => void;
  onViewCustomer?: () => void;
  onOverride?: (reason: string) => void | Promise<void>;
  eligibility: CrmQuoteConvertEligibility | null;
}) {
  const [overrideOpen, setOverrideOpen] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setOverrideOpen(false);
    setReason("");
    setSubmitting(false);
  }, [open]);

  const checks: CrmQuoteConvertEligibilityCheck[] =
    eligibility?.checks ?? [];
  const canOverride = Boolean(eligibility?.canOverride && onOverride);

  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title="Cannot Convert"
      titleLeading={<WarningTriangleIcon />}
      widthClassName="max-w-lg"
      footer={
        <>
          <CloseTextBtn onClick={onClose} label="Cancel" />
          <DashboardToolbarButton onClick={() => onViewCustomer?.()}>
            View Customer
          </DashboardToolbarButton>
          {canOverride ? (
            <DashboardToolbarButton
              variant="primary"
              disabled={submitting}
              onClick={() => {
                if (!overrideOpen) {
                  setOverrideOpen(true);
                  return;
                }
                if (!reason.trim()) return;
                void (async () => {
                  setSubmitting(true);
                  try {
                    await onOverride?.(reason.trim());
                  } finally {
                    setSubmitting(false);
                  }
                })();
              }}
            >
              {overrideOpen
                ? submitting
                  ? "Overriding…"
                  : "Confirm Override"
                : "Override"}
            </DashboardToolbarButton>
          ) : null}
        </>
      }
    >
      <p className="mb-4 font-sans text-[12px] uppercase readable:normal-case leading-relaxed text-[#E8C07A]">
        {eligibility?.blockerMessage ??
          "Resolve eligibility issues before converting, or override with a reason."}
      </p>
      <div className="space-y-2.5 rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3.5 py-3">
        {checks.map((c) => (
          <div
            key={c.key}
            className="flex items-start justify-between gap-3"
          >
            <span className="font-sans text-[12px] uppercase readable:normal-case text-[#71717B] readable:text-[#A1A1AA]">
              {c.label}
            </span>
            <span
              className={`text-right font-sans text-[12px] font-normal uppercase readable:normal-case ${
                c.ok ? "text-[#E4E4E7]" : "text-[#E8C07A]"
              }`}
            >
              {c.detail}
            </span>
          </div>
        ))}
      </div>
      {overrideOpen ? (
        <div className="mt-4">
          <DashboardField label="Override Reason *">
            <textarea
              className={textareaClass}
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Required. Logged with the conversion."
            />
          </DashboardField>
        </div>
      ) : null}
      <p className="mt-4 font-sans text-[12px] uppercase readable:normal-case leading-relaxed text-[#707074] readable:text-[#A1A1AA]">
        Override is shown only to permitted roles. A reason is required and is
        logged.
      </p>
    </DashboardModal>
  );
}

export function ConversionFailedModal({
  open,
  onClose,
  onRetry,
  quoteNumber,
  customerName,
  reason,
}: {
  open: boolean;
  onClose: () => void;
  onRetry?: () => void;
  quoteNumber: string;
  customerName: string;
  reason: string;
}) {
  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title="Conversion Failed"
      titleLeading={<ErrorXIcon />}
      widthClassName="max-w-md"
      footer={
        <>
          <DashboardToolbarButton onClick={onClose}>Cancel</DashboardToolbarButton>
          <DashboardToolbarButton variant="primary" onClick={() => onRetry?.()}>
            Retry
          </DashboardToolbarButton>
        </>
      }
    >
      <p className="mb-4 font-sans text-[12px] uppercase readable:normal-case leading-relaxed text-[#71717B] readable:text-[#A1A1AA]">
        Something went wrong creating the work order. The quote is unchanged —
        nothing was lost.
      </p>
      <div className="space-y-2.5 rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3.5 py-3">
        {[
          ["Quote", `${quoteNumber} · unchanged`],
          ["Reason", reason || "Unknown error"],
          ["Customer", customerName || "—"],
        ].map(([label, valueText]) => (
          <div key={label} className="flex items-start justify-between gap-3">
            <span className="font-sans text-[12px] uppercase readable:normal-case text-[#71717B] readable:text-[#A1A1AA]">
              {label}
            </span>
            <span
              className={`max-w-[70%] text-right font-sans text-[12px] font-normal uppercase readable:normal-case ${
                label === "Reason" ? "text-[#E4E4E7]" : "text-[#C8C8CA]"
              }`}
            >
              {valueText}
            </span>
          </div>
        ))}
      </div>
    </DashboardModal>
  );
}

export function WorkOrderCreatedModal({
  open,
  onClose,
  result,
  quoteNumber,
  workOrderCode,
  customer,
  value,
  scheduled,
  createdBy,
  quoteId,
  workOrderId,
  locationLabel,
  lineItemsSummary,
  convertedBy,
  convertedOn,
  stillRequired,
}: {
  open: boolean;
  onClose: () => void;
  result?: CrmQuoteConvertResult | null;
  quoteNumber?: string;
  workOrderCode?: string;
  customer?: string;
  value?: string;
  scheduled?: string;
  createdBy?: string;
  quoteId?: string;
  workOrderId?: string;
  locationLabel?: string;
  lineItemsSummary?: string;
  convertedBy?: string;
  convertedOn?: string;
  stillRequired?: string[];
}) {
  const woCode =
    result?.code ?? result?.workOrderNumber ?? workOrderCode ?? "—";
  const woId = result?.id ?? workOrderId;
  const qId = result?.quoteId ?? quoteId;
  const qNum = result?.quoteNumber ?? quoteNumber ?? "—";
  const cust = result?.customer?.name ?? customer ?? "—";
  const loc =
    result?.locationLabel ??
    locationLabel ??
    result?.location?.name ??
    "—";
  const lines =
    result?.lineItemsSummary ??
    lineItemsSummary ??
    (value ? `Quoted · ${value}` : "—");
  const by =
    result?.convertedBy ?? result?.createdBy ?? convertedBy ?? createdBy ?? "—";
  const on =
    convertedOn ??
    (result?.convertedOn ? fmtConvertedOn(result.convertedOn) : null) ??
    scheduled ??
    "—";
  const required =
    result?.stillRequiredBeforeDispatch ??
    stillRequired ??
    [];
  const outcomeLabel = (result?.outcome ?? "WON").replace(/_/g, " ");
  const statusLabel = (result?.quoteStatus ?? "CONVERTED").replace(/_/g, " ");

  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title="Work Order Created"
      titleLeading={<SuccessCheckIcon />}
      widthClassName="max-w-lg"
      footer={
        <>
          <DashboardToolbarButton onClick={onClose}>
            Continue in CRM
          </DashboardToolbarButton>
          {woId ? (
            <Link href={`/operations/work-orders/${woId}`}>
              <DashboardToolbarButton variant="primary">
                Complete Work Order
              </DashboardToolbarButton>
            </Link>
          ) : (
            <DashboardToolbarButton variant="primary" disabled>
              Complete Work Order
            </DashboardToolbarButton>
          )}
        </>
      }
    >
      <p className="mb-3 font-sans text-[12px] uppercase readable:normal-case leading-relaxed text-[#71717B] readable:text-[#A1A1AA]">
        Carried over: customer · location · line items · pricing. Job type and
        service date were set during conversion.
      </p>
      <div className="mb-4 flex flex-wrap gap-2">
        <DashboardBadge variant="success">
          Outcome: {outcomeLabel}
        </DashboardBadge>
        <DashboardBadge variant="success">
          Status: {statusLabel}
        </DashboardBadge>
      </div>
      {required.length > 0 ? (
        <div className="mb-4 rounded-lg border-[0.5px] border-[#8B6914]/50 bg-[#1C160C] px-3.5 py-3">
          <p className="mb-1.5 font-sans text-[12px] font-normal uppercase readable:normal-case text-[#E8C07A]">
            Still Required Before Dispatch
          </p>
          <p className="font-sans text-[12px] uppercase readable:normal-case text-[#C8C8CA]">
            {required.join(" · ")}
          </p>
        </div>
      ) : null}
      <div className="space-y-2.5 rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3.5 py-3">
        {(
          [
            ["Work Order #", woCode],
            ["Customer", cust],
            ["Location", loc],
            [
              "Source Quote",
              qId ? (
                <Link
                  key="sq"
                  href={`/crm/quotes/${qId}`}
                  className="text-[#7EB6FF] hover:underline"
                >
                  {qNum}
                </Link>
              ) : (
                qNum
              ),
            ],
            ["Line Items & Pricing", lines],
            ["Converted By", by],
            ["Converted On", on],
          ] as [string, React.ReactNode][]
        ).map(([label, valueText]) => (
          <div key={label} className="flex items-start justify-between gap-3">
            <span className="font-sans text-[12px] uppercase readable:normal-case text-[#71717B] readable:text-[#A1A1AA]">
              {label}
            </span>
            <span className="max-w-[70%] text-right font-sans text-[12px] font-normal uppercase readable:normal-case text-[#E4E4E7]">
              {valueText}
            </span>
          </div>
        ))}
      </div>
    </DashboardModal>
  );
}

function StatusDot({ tone }: { tone: "success" | "error" }) {
  return tone === "success" ? <SuccessCheckIcon /> : <ErrorXIcon />;
}

function fmtStamp(iso?: string | Date | null) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return formatYardDateTime(d.toISOString()).toUpperCase();
}

export function QuoteSentSuccessModal({
  open,
  onClose,
  recipient,
  versionLabel,
  sentAt,
  supersedeWarning,
  quoteId,
  onLogFollowUp,
  onCopyLink,
  onViewQuote,
}: {
  open: boolean;
  onClose: () => void;
  recipient: string;
  versionLabel: string;
  sentAt?: string | Date | null;
  supersedeWarning?: string | null;
  quoteId?: string;
  onLogFollowUp?: () => void;
  onCopyLink?: () => void;
  onViewQuote?: () => void;
}) {
  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title="Quote Sent"
      titleLeading={<StatusDot tone="success" />}
      widthClassName="max-w-lg"
      footer={
        <>
          <CloseTextBtn onClick={onClose} label="Cancel" />
          <DashboardToolbarButton onClick={() => onLogFollowUp?.()}>
            Log Follow Up Task
          </DashboardToolbarButton>
          <DashboardToolbarButton onClick={() => onCopyLink?.()}>
            Copy Link
          </DashboardToolbarButton>
          {quoteId ? (
            <Link href={`/crm/quotes/${quoteId}`}>
              <DashboardToolbarButton variant="primary" onClick={onClose}>
                View Quote
              </DashboardToolbarButton>
            </Link>
          ) : (
            <DashboardToolbarButton
              variant="primary"
              onClick={() => {
                onViewQuote?.();
                onClose();
              }}
            >
              View Quote
            </DashboardToolbarButton>
          )}
        </>
      }
    >
      <div className="space-y-4">
        {supersedeWarning ? (
          <div className="flex items-start gap-2.5 rounded-lg border-[0.5px] border-[#8B6914]/60 bg-[#1C160C] px-3 py-2.5">
            <span className="mt-0.5 text-[#E8C07A]" aria-hidden>
              ⚠
            </span>
            <p className="font-sans text-[12px] uppercase readable:normal-case leading-relaxed text-[#E8C07A]">
              {supersedeWarning}
            </p>
          </div>
        ) : null}
        <div className="space-y-2.5 rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3.5 py-3">
          {[
            ["Recipient", recipient || "—"],
            ["Version Sent", versionLabel || "—"],
            ["Timestamp", fmtStamp(sentAt ?? new Date())],
          ].map(([label, valueText]) => (
            <div key={label} className="flex items-start justify-between gap-3">
              <span className="font-sans text-[12px] uppercase readable:normal-case text-[#71717B] readable:text-[#A1A1AA]">
                {label}
              </span>
              <span className="max-w-[65%] truncate text-right font-sans text-[12px] font-normal uppercase readable:normal-case text-[#E4E4E7]">
                {valueText}
              </span>
            </div>
          ))}
        </div>
      </div>
    </DashboardModal>
  );
}

export function QuoteSendFailedModal({
  open,
  onClose,
  errorReason,
  onDownloadManual,
  onEditRecipient,
  onRetry,
}: {
  open: boolean;
  onClose: () => void;
  errorReason: string;
  onDownloadManual?: () => void;
  onEditRecipient?: () => void;
  onRetry?: () => void;
}) {
  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title="Quote Failed To Send"
      titleLeading={<StatusDot tone="error" />}
      widthClassName="max-w-lg"
      footer={
        <>
          <CloseTextBtn onClick={onClose} label="Cancel" />
          <DashboardToolbarButton onClick={() => onDownloadManual?.()}>
            Download & Send Manually
          </DashboardToolbarButton>
          <DashboardToolbarButton onClick={() => onEditRecipient?.()}>
            Edit Recipient
          </DashboardToolbarButton>
          <DashboardToolbarButton variant="primary" onClick={() => onRetry?.()}>
            Retry
          </DashboardToolbarButton>
        </>
      }
    >
      <div className="space-y-2">
        <p className="font-sans text-[12px] uppercase readable:normal-case text-[#71717B] readable:text-[#A1A1AA]">
          Error Reason
        </p>
        <div className="rounded-lg border-[0.5px] border-[#5C1F1F] bg-[#1A1010] px-3.5 py-3">
          <p className="font-sans text-[13px] uppercase readable:normal-case leading-relaxed text-[#FF6B6B]">
            {errorReason ||
              "Delivery failed — the recipient's mail server rejected the message. Check the address and try again."}
          </p>
        </div>
      </div>
    </DashboardModal>
  );
}

export type MarkAcceptedPayload = {
  acceptedBy: string;
  dateAccepted: string;
  how: "EMAIL" | "VERBAL" | "SIGNED_PDF" | "CUSTOMER_PORTAL";
  reference: string;
  note: string;
};

export function MarkAsAcceptedModal({
  open,
  onClose,
  onConfirm,
  defaultAcceptedBy = "",
}: {
  open: boolean;
  onClose: () => void;
  onConfirm?: (payload: MarkAcceptedPayload) => void | Promise<void>;
  defaultAcceptedBy?: string;
}) {
  const [acceptedBy, setAcceptedBy] = React.useState(defaultAcceptedBy);
  const [dateAccepted, setDateAccepted] = React.useState("");
  const [how, setHow] = React.useState<MarkAcceptedPayload["how"]>("EMAIL");
  const [reference, setReference] = React.useState("");
  const [note, setNote] = React.useState("");
  const [fileName, setFileName] = React.useState<string | null>(null);
  const [fileSize, setFileSize] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const fileRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (!open) return;
    setAcceptedBy(defaultAcceptedBy);
    setDateAccepted(yardTodayYmd());
    setHow("EMAIL");
    setReference("");
    setNote("");
    setFileName(null);
    setFileSize(null);
    setSubmitting(false);
  }, [open, defaultAcceptedBy]);

  const howOptions: { id: MarkAcceptedPayload["how"]; label: string }[] = [
    { id: "EMAIL", label: "Email" },
    { id: "VERBAL", label: "Verbal" },
    { id: "SIGNED_PDF", label: "Signed Pdf" },
    { id: "CUSTOMER_PORTAL", label: "Customer Portal" },
  ];

  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title="Mark As Accepted"
      widthClassName="max-w-lg"
      footer={
        <>
          <CloseTextBtn onClick={onClose} label="Cancel" />
          <DashboardToolbarButton
            variant="primary"
            disabled={submitting || !acceptedBy.trim()}
            onClick={() => {
              void (async () => {
                setSubmitting(true);
                try {
                  await onConfirm?.({
                    acceptedBy: acceptedBy.trim(),
                    // The quote's note keeps the day in words.
                    dateAccepted: dateAccepted && formatYardDate(dateAccepted).toUpperCase(),
                    how,
                    reference: reference.trim(),
                    note: note.trim(),
                  });
                  onClose();
                } finally {
                  setSubmitting(false);
                }
              })();
            }}
          >
            Mark As Accepted
          </DashboardToolbarButton>
        </>
      }
    >
      <div className="space-y-4">
        <DashboardTextField
          label="Accepted By"
          value={acceptedBy}
          onChange={(e) => setAcceptedBy(e.target.value)}
        />
        <DashboardTextField
          label="Date Accepted"
          type="date"
          required
          value={dateAccepted}
          onChange={(e) => setDateAccepted(e.target.value)}
        />
        <div className="space-y-2">
          <p className="font-sans text-[12px] uppercase readable:normal-case text-[#71717B] readable:text-[#A1A1AA]">
            How
          </p>
          <div className="flex flex-wrap gap-2">
            {howOptions.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setHow(opt.id)}
                className={`inline-flex h-8 items-center rounded-lg px-3 font-sans text-[12px] font-normal uppercase readable:normal-case transition-colors ${
                  how === opt.id
                    ? "bg-[#E4E4E7] text-[#09090B]"
                    : "border-[0.5px] border-[#27272A] bg-[#18181B] text-[#71717B] readable:text-[#A1A1AA] hover:text-[#E4E4E7] readable:hover:text-[#E4E4E7]"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
        <DashboardTextField
          label="Reference"
          value={reference}
          onChange={(e) => setReference(e.target.value)}
          placeholder="Optional — PO number or email subject"
        />
        <div className="space-y-2">
          <p className="font-sans text-[12px] uppercase readable:normal-case text-[#71717B] readable:text-[#A1A1AA]">
            Attachment (Optional)
          </p>
          {fileName ? (
            <div className="flex items-center gap-3 rounded-lg bg-[#18181B] px-3 py-2.5">
              <span className="text-[#71717B] readable:text-[#A1A1AA]" aria-hidden>
                ▣
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate font-sans text-[13px] uppercase readable:normal-case text-[#E4E4E7]">
                  {fileName}
                </p>
                {fileSize ? (
                  <p className="mt-0.5 font-sans text-[12px] uppercase readable:normal-case text-[#71717B] readable:text-[#A1A1AA]">
                    {fileSize}
                  </p>
                ) : null}
              </div>
              <button
                type="button"
                aria-label="Remove attachment"
                onClick={() => {
                  setFileName(null);
                  setFileSize(null);
                }}
                className="text-[#71717B] readable:text-[#A1A1AA] hover:text-[#E4E4E7] readable:hover:text-[#E4E4E7]"
              >
                ×
              </button>
            </div>
          ) : null}
          <input
            ref={fileRef}
            type="file"
            accept=".pdf,application/pdf"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              setFileName(f.name);
              setFileSize(
                f.size < 1024 * 1024
                  ? `${Math.round(f.size / 1024)} KB`
                  : `${(f.size / (1024 * 1024)).toFixed(1)} MB`,
              );
              e.target.value = "";
            }}
          />
          <DashboardToolbarButton onClick={() => fileRef.current?.click()}>
            + Add Signed Copy
          </DashboardToolbarButton>
        </div>
        <DashboardTextField
          label="Note"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Add a note (optional)"
        />
      </div>
    </DashboardModal>
  );
}

/** Fullscreen quote PDF-style preview overlay — matches Figma document layout. */
export function QuotePreviewOverlay({
  open,
  onClose,
  quoteNumber,
  createdAt,
  expiresAt,
  terms,
  amount,
  customerName,
  contactName,
  contactRole,
  billingAddress,
  companyAddress = "",
  companyPhone = "",
  notes,
  taxRate,
  lineItems,
  onPrint,
  onDownload,
}: {
  open: boolean;
  onClose: () => void;
  quoteNumber: string;
  createdAt?: string | null;
  expiresAt?: string | null;
  terms?: string | null;
  amount?: string | number | null;
  customerName?: string | null;
  contactName?: string | null;
  contactRole?: string | null;
  billingAddress?: string | null;
  companyAddress?: string;
  companyPhone?: string;
  /** Only what the customer may read. */
  notes?: string | null;
  taxRate: number;
  lineItems: NonNullable<CrmQuote["lineItems"]>;
  onPrint?: () => void;
  onDownload?: () => void;
}) {
  const [moreOpen, setMoreOpen] = React.useState(false);

  React.useEffect(() => {
    if (!open) setMoreOpen(false);
  }, [open]);

  if (!open || typeof document === "undefined") return null;

  const subtotal = lineItems.reduce((s, l) => s + Number(l.amount || 0), 0);
  const tax = subtotal * taxRate;
  // amount is the saved total before tax.
  const total = (Number(amount) || subtotal) + tax;
  // 5 client quotes have a saved total above their lines; show the gap as its own line, never silently.
  const otherCharges = Math.round(((Number(amount) || subtotal) - subtotal) * 100) / 100;
  const previewTitle = `Quote-${quoteNumber.replace(/^Q-?/i, "")} · Preview`;
  const billAddress = formatAddress(billingAddress);
  // Only real terms: no boilerplate validity text or default "Net 30".
  const termsBody =
    terms?.trim() && !/^net\s*\d+/i.test(terms.trim()) ? terms.trim() : null;
  const termsLabel = /^net\s*\d+/i.test(terms?.trim() ?? "")
    ? terms!.trim().toUpperCase()
    : null;

  const moneyFmt = (v: string | number | null | undefined) => {
    const n = typeof v === "number" ? v : Number(v);
    if (Number.isNaN(n)) return "—";
    return n.toLocaleString("en-US", {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: 2,
    });
  };

  const cleanItem = (item: string) =>
    item
      .replace(/\s*[·•|\-–—]?\s*manual\s*override\s*/gi, " ")
      .replace(/\s+/g, " ")
      .trim();

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
    <DialogContent
      label={previewTitle}
      overlayClassName="bg-[#0A0A0A]/95 backdrop-blur-[2px]"
      className="inset-0 flex max-h-none w-full translate-x-0 translate-y-0 flex-col overflow-hidden rounded-none border-0 bg-transparent"
    >
      <div className="flex shrink-0 items-center justify-between gap-3 border-b-[0.5px] border-[#27272A] bg-[#09090B] px-3 py-2.5 sm:px-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            aria-label="Close preview"
            onClick={onClose}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[#E4E4E7] hover:bg-[#27272A]"
          >
            <CloseXIcon />
          </button>
          <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[3px] bg-[#E5484D] text-[12px] font-[590] leading-none text-white">
            PDF
          </span>
          <p className="truncate font-sans text-[13px] font-normal uppercase readable:normal-case text-[#E4E4E7] sm:text-[13px]">
            {previewTitle}
          </p>
        </div>
        <div className="relative flex items-center gap-0.5">
          <button
            type="button"
            aria-label="Print"
            onClick={() => onPrint?.()}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#E4E4E7] hover:bg-[#27272A]"
          >
            <PrintIcon />
          </button>
          <button
            type="button"
            aria-label="Download"
            onClick={() => onDownload?.()}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#E4E4E7] hover:bg-[#27272A]"
          >
            <DownloadIcon />
          </button>
          <button
            type="button"
            aria-label="More"
            onClick={() => setMoreOpen((o) => !o)}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#E4E4E7] hover:bg-[#27272A]"
          >
            <MoreDotsIcon />
          </button>
          {moreOpen ? (
            <div className="absolute top-full right-0 z-10 mt-1 min-w-[160px] overflow-hidden rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] py-1 shadow-xl">
              <button
                type="button"
                className="block w-full px-3.5 py-2 text-left font-sans text-[12px] uppercase readable:normal-case text-[#E4E4E7] hover:bg-[#27272A]"
                onClick={() => {
                  setMoreOpen(false);
                  onPrint?.();
                }}
              >
                Print
              </button>
              <button
                type="button"
                className="block w-full px-3.5 py-2 text-left font-sans text-[12px] uppercase readable:normal-case text-[#E4E4E7] hover:bg-[#27272A]"
                onClick={() => {
                  setMoreOpen(false);
                  onDownload?.();
                }}
              >
                Download Pdf
              </button>
              <button
                type="button"
                className="block w-full px-3.5 py-2 text-left font-sans text-[12px] uppercase readable:normal-case text-[#E4E4E7] hover:bg-[#27272A]"
                onClick={() => {
                  setMoreOpen(false);
                  onClose();
                }}
              >
                Close
              </button>
            </div>
          ) : null}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-3 py-6 sm:px-6 sm:py-10">
        <article className="mx-auto w-full max-w-[720px] rounded-lg border-[0.5px] border-[#27272A] bg-[#161616] px-5 py-7 sm:px-10 sm:py-10">
          <div className="flex flex-wrap items-start justify-between gap-6">
            <div className="min-w-0 max-w-[280px]">
              <div className="flex items-center gap-2.5">
                <DarkHorseMark />
                <p className="font-sans text-[13px] font-[590] uppercase readable:normal-case text-[#E4E4E7]">
                  Dark Horse Safety
                </p>
              </div>
              <p className="mt-3 font-sans text-[12px] uppercase readable:normal-case leading-relaxed text-[#71717B] readable:text-[#A1A1AA]">
                {companyAddress}
              </p>
              <p className="mt-0.5 font-sans text-[12px] uppercase readable:normal-case text-[#71717B] readable:text-[#A1A1AA]">
                {companyPhone}
              </p>
            </div>
            <div className="text-right">
              <p className="font-sans text-[22px] font-[590] uppercase readable:normal-case leading-none tracking-[-0.03em] text-[#E4E4E7] sm:text-[26px]">
                Quote
              </p>
              <p className="mt-2 font-sans text-[13px] font-normal uppercase readable:normal-case text-[#E4E4E7]">
                {quoteNumber}
              </p>
              <p className="mt-1 font-sans text-[12px] uppercase readable:normal-case text-[#71717B] readable:text-[#A1A1AA]">
                {fmtShort(createdAt)}
              </p>
            </div>
          </div>

          <div className="mt-7 border-t-[0.5px] border-[#27272A] pt-6">
            <p className="font-sans text-[12px] font-normal uppercase readable:normal-case text-[#71717B] readable:text-[#A1A1AA]">
              Bill To
            </p>
            <p className="mt-2 font-sans text-[13px] font-[590] uppercase readable:normal-case text-[#E4E4E7]">
              {customerName ?? "—"}
            </p>
            {contactName ? (
              <p className="mt-1.5 font-sans text-[12px] uppercase readable:normal-case text-[#C8C8C8]">
                {[contactName, contactRole].filter(Boolean).join(" · ")}
              </p>
            ) : null}
            {billAddress !== "—" ? (
              <p className="mt-1 whitespace-pre-line font-sans text-[12px] uppercase readable:normal-case text-[#71717B] readable:text-[#A1A1AA]">
                {billAddress}
              </p>
            ) : null}
          </div>

          <div className="mt-6 grid grid-cols-2 gap-4 border-y-[0.5px] border-[#27272A] py-4 sm:grid-cols-4">
            {[
              ["Quote #", quoteNumber],
              ["Date", fmtShort(createdAt)],
              ["Valid Until", expiresAt ? fmtShort(expiresAt) : null],
              ["Terms", termsLabel],
            ].filter(([, value]) => value).map(([label, value]) => (
              <div key={label} className="min-w-0">
                <p className="font-sans text-[12px] uppercase readable:normal-case text-[#71717B] readable:text-[#A1A1AA]">
                  {label}
                </p>
                <p className="mt-1.5 truncate font-sans text-[13px] font-normal uppercase readable:normal-case text-[#E4E4E7]">
                  {value}
                </p>
              </div>
            ))}
          </div>

          <table className="mt-6 w-full border-collapse text-left">
            <thead>
              <tr className="border-b-[0.5px] border-[#27272A]">
                <th className="pb-2.5 pr-3 font-sans text-[12px] font-normal uppercase text-[#71717B] readable:text-[#A1A1AA]">
                  Item
                </th>
                <th className="w-14 pb-2.5 px-2 text-center font-sans text-[12px] font-normal uppercase text-[#71717B] readable:text-[#A1A1AA]">
                  Qty
                </th>
                <th className="w-[100px] pb-2.5 pl-2 text-right font-sans text-[12px] font-normal uppercase text-[#71717B] readable:text-[#A1A1AA]">
                  Rate
                </th>
                <th className="w-[110px] pb-2.5 pl-2 text-right font-sans text-[12px] font-normal uppercase text-[#71717B] readable:text-[#A1A1AA]">
                  Amount
                </th>
              </tr>
            </thead>
            <tbody>
              {lineItems.length === 0 ? (
                <tr>
                  <td
                    colSpan={4}
                    className="py-5 font-sans text-[13px] uppercase readable:normal-case text-[#71717B] readable:text-[#A1A1AA]"
                  >
                    No line items
                  </td>
                </tr>
              ) : (
                lineItems.map((line) => (
                  <tr
                    key={line.id}
                    className="border-b-[0.5px] border-[#27272A]/60 last:border-b-0"
                  >
                    <td className="py-3 pr-3 font-sans text-[13px] font-normal uppercase readable:normal-case text-[#E4E4E7]">
                      {cleanItem(line.item) || line.item}
                      {line.note ? <span className="mt-1 block whitespace-pre-line text-[12px] normal-case text-[#A1A1AA]">{line.note}</span> : null}
                    </td>
                    <td className="px-2 py-3 text-center font-sans text-[13px] uppercase readable:normal-case tabular-nums text-[#E4E4E7]">
                      {line.quantityTyped === false ? null : Number(line.quantity).toLocaleString("en-US")}
                    </td>
                    <td className="py-3 pl-2 text-right font-sans text-[13px] uppercase readable:normal-case tabular-nums text-[#E4E4E7]">
                      {line.priceTyped === false ? null : moneyFmt(line.rate)}
                    </td>
                    <td className="py-3 pl-2 text-right font-sans text-[13px] font-normal uppercase readable:normal-case tabular-nums text-[#E4E4E7]">
                      {moneyFmt(line.amount)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>

          <div className="mt-5 flex justify-end border-t-[0.5px] border-[#27272A] pt-4">
            <div className="w-full max-w-[280px] space-y-2">
              <div className="flex items-center justify-between gap-8 font-sans text-[12px] uppercase readable:normal-case">
                <span className="text-[#71717B] readable:text-[#A1A1AA]">Subtotal</span>
                <span className="tabular-nums text-[#E4E4E7]">
                  {moneyFmt(subtotal)}
                </span>
              </div>
              {otherCharges !== 0 ? (
                <div className="flex items-center justify-between gap-8 font-sans text-[12px] uppercase readable:normal-case">
                  <span className="text-[#71717B] readable:text-[#A1A1AA]">Other charges / adjustment</span>
                  <span className="tabular-nums text-[#E4E4E7]">{moneyFmt(otherCharges)}</span>
                </div>
              ) : null}
              {tax ? (
                <div className="flex items-center justify-between gap-8 font-sans text-[12px] uppercase readable:normal-case">
                  <span className="text-[#71717B] readable:text-[#A1A1AA]">Tax ({+(taxRate * 100).toFixed(3)}%)</span>
                  <span className="tabular-nums text-[#E4E4E7]">{moneyFmt(tax)}</span>
                </div>
              ) : null}
              <div className="flex items-center justify-between gap-8 font-sans text-[13px] font-[590] uppercase readable:normal-case text-[#E4E4E7]">
                <span>Total</span>
                <span className="tabular-nums">{moneyFmt(total)}</span>
              </div>
            </div>
          </div>

          <div className="mt-10 border-t-[0.5px] border-[#27272A] pt-5">
            {notes ? (
              <div className="mb-6">
                <p className="font-sans text-[12px] font-normal uppercase readable:normal-case text-[#71717B] readable:text-[#A1A1AA]">
                  Notes
                </p>
                <p className="mt-2.5 max-w-xl whitespace-pre-line break-words font-sans text-[12px] leading-relaxed text-[#C8C8C8]">
                  {notes}
                </p>
              </div>
            ) : null}
            {termsBody ? (
              <>
                <p className="font-sans text-[12px] font-normal uppercase readable:normal-case text-[#71717B] readable:text-[#A1A1AA]">
                  Terms
                </p>
                <p className="mt-2.5 max-w-xl font-sans text-[12px] uppercase readable:normal-case leading-relaxed text-[#C8C8C8]">
                  {termsBody}
                </p>
              </>
            ) : null}
            <p className="mt-8 font-sans text-[12px] font-normal uppercase readable:normal-case text-[#E4E4E7]">
              Thank you for the opportunity to serve {customerName ?? "you"}.
            </p>
          </div>
        </article>
      </div>
    </DialogContent>
    </Dialog>
  );
}


function CloseXIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M6 6l12 12M18 6L6 18"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
    </svg>
  );
}

function PrintIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M7 8V4h10v4M7 16H5a2 2 0 01-2-2v-4a2 2 0 012-2h14a2 2 0 012 2v4a2 2 0 01-2 2h-2"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M7 13h10v7H7v-7z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function DownloadIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M12 4v10m0 0l-4-4m4 4l4-4M5 18h14"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function MoreDotsIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <circle cx="6" cy="12" r="1.5" />
      <circle cx="12" cy="12" r="1.5" />
      <circle cx="18" cy="12" r="1.5" />
    </svg>
  );
}

function DarkHorseMark() {
  return (
    <span
      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-[#E5484D]"
      aria-hidden
    >
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
        <path
          d="M5 18c2-6 4.5-10 8.5-12 1.5 2.5 2 5 1.5 8 2-.5 3.5-1 5-2-.5 4-2.5 7-6 9H5z"
          fill="#0D0D0D"
        />
        <path
          d="M9 8c1.2-.8 2.2-1 3.2-1"
          stroke="#E4E4E7"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
      </svg>
    </span>
  );
}
