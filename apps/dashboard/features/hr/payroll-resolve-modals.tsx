"use client";

import * as React from "react";
import {
  DashboardModal,
  DashboardToolbarButton,
  cn,
} from "@dark-horse-safety/ui";

export type ResolveKind =
  | "clock-out"
  | "edit"
  | "docs"
  | "form"
  | "gps";

function KvRow({
  label,
  value,
  placeholder,
}: {
  label: string;
  value?: string;
  placeholder?: string;
}) {
  const show = value?.trim() ? value : placeholder || "—";
  const muted = !value?.trim();
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5">
      <span className="shrink-0 font-sans text-[12px] uppercase readable:normal-case tracking-[-0.01em] text-[#71717B]">
        {label}
      </span>
      <span
        className={cn(
          "min-w-0 text-right font-sans text-[12px] font-normal uppercase readable:normal-case",
          muted ? "text-[#3F3F46]" : "text-[#E4E4E7]",
        )}
      >
        {show}
      </span>
    </div>
  );
}

function InfoBox({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-4 py-3">
      {children}
    </div>
  );
}

function MetaLine({ children }: { children: React.ReactNode }) {
  return (
    <p className="mb-4 font-sans text-[12px] uppercase readable:normal-case text-[#71717B]">
      {children || "—"}
    </p>
  );
}

function FooterRow({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">{children}</div>
  );
}

/** White primary CTA matching Figma payroll resolve modals. */
export function PayrollPrimaryButton({
  children,
  onClick,
  disabled,
  className,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "btn-base inline-flex h-8 items-center justify-center rounded-lg bg-[#E4E4E7] px-3 font-sans text-[12px] font-normal uppercase readable:normal-case text-[#111111] disabled:opacity-50",
        className,
      )}
    >
      {children}
    </button>
  );
}

export function PayrollWarnButton({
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
      className="btn-base inline-flex h-8 items-center justify-center rounded-lg bg-[#C9A227] px-3 font-sans text-[12px] font-normal uppercase readable:normal-case text-[#111111] disabled:opacity-50"
    >
      {children}
    </button>
  );
}

export function ResolveClockOutModal({
  open,
  busy,
  metaLine,
  issue,
  clockIn,
  clockOutDisplay,
  onClose,
  onAskEmployee,
  onEnterClockOut,
}: {
  open: boolean;
  busy?: boolean;
  metaLine: string;
  issue: string;
  clockIn: string;
  clockOutDisplay: string;
  onClose: () => void;
  onAskEmployee: () => void;
  onEnterClockOut: (clockOut: string) => void;
}) {
  const [clockOut, setClockOut] = React.useState("");
  const [entering, setEntering] = React.useState(false);

  React.useEffect(() => {
    if (open) {
      setClockOut("");
      setEntering(false);
    }
  }, [open]);

  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title="Resolve: Employee Time Issue"
      widthClassName="max-w-lg"
      footer={
        <FooterRow>
          <DashboardToolbarButton onClick={onClose} disabled={busy}>
            Return to Payroll Review
          </DashboardToolbarButton>
          <DashboardToolbarButton onClick={onAskEmployee} disabled={busy}>
            Ask Employee
          </DashboardToolbarButton>
          {entering ? (
            <PayrollPrimaryButton
              disabled={busy || !clockOut.trim()}
              onClick={() => onEnterClockOut(clockOut.trim())}
            >
              Save Clock-Out
            </PayrollPrimaryButton>
          ) : (
            <PayrollPrimaryButton
              disabled={busy}
              onClick={() => setEntering(true)}
            >
              Enter Clock-Out
            </PayrollPrimaryButton>
          )}
        </FooterRow>
      }
    >
      <MetaLine>{metaLine}</MetaLine>
      <InfoBox>
        <KvRow label="Issue" value={issue} placeholder="—" />
        <KvRow label="Clock-In" value={clockIn} placeholder="—" />
        <KvRow
          label="Clock-Out"
          value={clockOutDisplay}
          placeholder="— Not Recorded"
        />
      </InfoBox>
      {entering ? (
        <label className="mt-4 block">
          <span className="mb-1.5 block font-sans text-[12px] uppercase readable:normal-case text-[#71717B]">
            Enter Clock-Out
          </span>
          <input
            value={clockOut}
            onChange={(e) => setClockOut(e.target.value)}
            placeholder="05:00 PM CT"
            className="h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[12px] uppercase readable:normal-case text-[#E4E4E7] outline-none placeholder:text-[#3F3F46]"
          />
        </label>
      ) : null}
    </DashboardModal>
  );
}

export function ResolveEditRequestModal({
  open,
  busy,
  metaLine,
  original,
  requested,
  difference,
  approveLabel,
  onClose,
  onClarify,
  onReject,
  onApprove,
}: {
  open: boolean;
  busy?: boolean;
  metaLine: string;
  original: string;
  requested: string;
  difference: string;
  approveLabel: string;
  onClose: () => void;
  onClarify: () => void;
  onReject: () => void;
  onApprove: () => void;
}) {
  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title="Resolve: Time Edit Request"
      widthClassName="max-w-xl"
      footer={
        <FooterRow>
          <DashboardToolbarButton onClick={onClose} disabled={busy}>
            Return to Payroll Review
          </DashboardToolbarButton>
          <DashboardToolbarButton onClick={onClarify} disabled={busy}>
            Ask for Clarification
          </DashboardToolbarButton>
          <DashboardToolbarButton onClick={onReject} disabled={busy}>
            Reject
          </DashboardToolbarButton>
          <PayrollPrimaryButton disabled={busy} onClick={onApprove}>
            {approveLabel || "Approve"}
          </PayrollPrimaryButton>
        </FooterRow>
      }
    >
      <MetaLine>{metaLine}</MetaLine>
      <InfoBox>
        <KvRow label="Original" value={original} placeholder="—" />
        <KvRow label="Requested" value={requested} placeholder="—" />
        <KvRow label="Difference" value={difference} placeholder="—" />
      </InfoBox>
    </DashboardModal>
  );
}

export function ResolveDocsModal({
  open,
  busy,
  metaLine,
  missingDocuments,
  outstanding,
  impact,
  onClose,
  onUpload,
  onMarkResolved,
}: {
  open: boolean;
  busy?: boolean;
  metaLine: string;
  missingDocuments: string;
  outstanding: string;
  impact: string;
  onClose: () => void;
  onUpload: () => void;
  onMarkResolved: () => void;
}) {
  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title="Resolve: Missing Document"
      widthClassName="max-w-lg"
      footer={
        <FooterRow>
          <DashboardToolbarButton onClick={onClose} disabled={busy}>
            Return to Payroll Review
          </DashboardToolbarButton>
          <PayrollPrimaryButton disabled={busy} onClick={onMarkResolved}>
            Mark Resolved
          </PayrollPrimaryButton>
        </FooterRow>
      }
    >
      <MetaLine>{metaLine}</MetaLine>
      <InfoBox>
        <KvRow
          label="Missing Documents"
          value={missingDocuments}
          placeholder="—"
        />
        <KvRow label="Outstanding" value={outstanding} placeholder="—" />
        <KvRow label="Impact" value={impact} placeholder="—" />
      </InfoBox>
      <button
        type="button"
        onClick={onUpload}
        className="mt-4 flex w-full items-center justify-between rounded-lg bg-[#18181B] px-4 py-3 font-sans text-[12px] uppercase readable:normal-case"
      >
        <span className="text-[#8BA3C7]">Upload Missing Documents</span>
        <span className="text-[#6B9EFF]">Upload →</span>
      </button>
    </DashboardModal>
  );
}

export function ResolveFormModal({
  open,
  busy,
  metaLine,
  form,
  status,
  impact,
  onClose,
  onNotify,
  onMarkComplete,
}: {
  open: boolean;
  busy?: boolean;
  metaLine: string;
  form: string;
  status: string;
  impact: string;
  onClose: () => void;
  onNotify: () => void;
  onMarkComplete: () => void;
}) {
  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title="Resolve: Required Form Issue"
      widthClassName="max-w-lg"
      footer={
        <FooterRow>
          <DashboardToolbarButton onClick={onClose} disabled={busy}>
            Return to Payroll Review
          </DashboardToolbarButton>
          <DashboardToolbarButton onClick={onNotify} disabled={busy}>
            Notify Employee
          </DashboardToolbarButton>
          <PayrollPrimaryButton disabled={busy} onClick={onMarkComplete}>
            Mark Complete
          </PayrollPrimaryButton>
        </FooterRow>
      }
    >
      <MetaLine>{metaLine}</MetaLine>
      <InfoBox>
        <KvRow label="Form" value={form} placeholder="—" />
        <KvRow label="Status" value={status} placeholder="—" />
        <KvRow label="Impact" value={impact} placeholder="—" />
      </InfoBox>
    </DashboardModal>
  );
}

export function ResolveGpsModal({
  open,
  busy,
  metaLine,
  location,
  jobSite,
  flagReason,
  onClose,
  onMarkError,
  onConfirm,
}: {
  open: boolean;
  busy?: boolean;
  metaLine: string;
  location: string;
  jobSite: string;
  flagReason: string;
  onClose: () => void;
  onMarkError: () => void;
  onConfirm: () => void;
}) {
  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title="Resolve: GPS Flag"
      widthClassName="max-w-lg"
      footer={
        <FooterRow>
          <DashboardToolbarButton onClick={onClose} disabled={busy}>
            Return to Payroll Review
          </DashboardToolbarButton>
          <DashboardToolbarButton onClick={onMarkError} disabled={busy}>
            Mark as GPS Error
          </DashboardToolbarButton>
          <PayrollWarnButton disabled={busy} onClick={onConfirm}>
            Confirm Flag
          </PayrollWarnButton>
        </FooterRow>
      }
    >
      <MetaLine>{metaLine}</MetaLine>
      <InfoBox>
        <KvRow label="Location" value={location} placeholder="—" />
        <KvRow label="Job Site" value={jobSite} placeholder="—" />
        <KvRow label="Flag Reason" value={flagReason} placeholder="—" />
      </InfoBox>
    </DashboardModal>
  );
}
