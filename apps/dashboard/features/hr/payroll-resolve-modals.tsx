"use client";

import * as React from "react";
import {
  DashboardModal,
  DashboardToolbarButton,
  cn,
} from "@dark-horse-safety/ui";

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
      <span className="shrink-0 font-sans text-[12px] uppercase readable:normal-case tracking-[-0.01em] text-[#A1A1AA]">
        {label}
      </span>
      <span
        className={cn(
          "min-w-0 text-right font-sans text-[12px] font-normal uppercase readable:normal-case",
          muted ? "text-[#A1A1AA]" : "text-[#E4E4E7]",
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
    <p className="mb-4 font-sans text-[12px] uppercase readable:normal-case text-[#A1A1AA]">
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
            Return to Review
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
          <span className="mb-1.5 block font-sans text-[12px] uppercase readable:normal-case text-[#A1A1AA]">
            Clock-out time (CT)
          </span>
          <input
            type="time"
            value={clockOut}
            onChange={(e) => setClockOut(e.target.value)}
            className="h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[12px] uppercase readable:normal-case text-[#E4E4E7] outline-none placeholder:text-[#A1A1AA]"
          />
        </label>
      ) : null}
    </DashboardModal>
  );
}
