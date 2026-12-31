"use client";

import * as React from "react";
import {
  DashboardModal,
  DashboardToolbarButton,
  personCase,
} from "@dark-horse-safety/ui";
import type { HrExportPerson } from "@/lib/hr-api";
import { PayrollPrimaryButton } from "@/features/hr/payroll-resolve-modals";

function KvRow({ label, value }: { label: string; value?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5">
      <span className="shrink-0 font-sans text-[12px] uppercase readable:normal-case tracking-[-0.01em] text-[#71717B]">
        {label}
      </span>
      <span className="min-w-0 text-right font-sans text-[12px] font-normal uppercase readable:normal-case text-[#E4E4E7]">
        {value?.trim() ? value : "—"}
      </span>
    </div>
  );
}

function FooterCancel({
  onClick,
  disabled,
}: {
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="px-2 font-sans text-[12px] font-normal uppercase readable:normal-case text-[#71717B] hover:text-[#E4E4E7] disabled:opacity-50"
    >
      Cancel
    </button>
  );
}

function SuccessIcon() {
  return (
    <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[#22C55E] text-white">
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden>
        <path
          d="M6 12.5l4 4 8-9"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}

function ExportIcon() {
  return (
    <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[#3B82F6] text-white">
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden>
        <path
          d="M12 16V4M8 8l4-4 4 4M5 20h14"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}

function WarnTriangle() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M12 4l10 17H2L12 4z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path
        d="M12 10v5M12 17.5h.01"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** By name, so nobody is dropped without the office knowing it. */
function NotInFile({ title, rows }: { title: string; rows: HrExportPerson[] }) {
  if (!rows.length) return null;
  return (
    <div className="mt-4">
      <h3 className="mb-1 font-sans text-[12px] uppercase readable:normal-case text-[#71717B]">
        {title} ({rows.length})
      </h3>
      <ul className="max-h-48 divide-y-[0.5px] divide-[#27272A] overflow-y-auto rounded-lg border-[0.5px] border-[#27272A] px-4 font-sans text-[12px] uppercase readable:normal-case text-[#E4E4E7]">
        {rows.map((row) => (
          <li key={row.employeeId} className="py-2">
            {personCase(row.name)} ({row.code})
            <span className="block text-[#A1A1AA]">{row.reason}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ConfirmPayrollExportModal({
  open,
  busy,
  payCycle,
  cyclePeople,
  employeeCount,
  exportableCount,
  already,
  leftOut,
  totalHours,
  grossTotal,
  fileFormat,
  destination,
  warning,
  onClose,
  onReviewExceptions,
  onExportNow,
}: {
  open: boolean;
  busy?: boolean;
  payCycle: string;
  cyclePeople: number;
  employeeCount: string;
  /** Rows the file would hold; Export Now is off at 0. */
  exportableCount: number;
  /** In an earlier file: not paid again. */
  already: HrExportPerson[];
  leftOut: HrExportPerson[];
  totalHours: string;
  grossTotal: string;
  fileFormat: string;
  destination: string;
  warning?: string | null;
  onClose: () => void;
  onReviewExceptions: () => void;
  onExportNow: () => void;
}) {
  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title="Confirm Payroll Export"
      titleLeading={<ExportIcon />}
      widthClassName="max-w-lg"
      footer={
        <div className="flex w-full flex-wrap items-center justify-end gap-2">
          <FooterCancel onClick={onClose} disabled={busy} />
          <DashboardToolbarButton
            onClick={onReviewExceptions}
            disabled={busy}
          >
            Review Exceptions
          </DashboardToolbarButton>
          <PayrollPrimaryButton
            disabled={busy || exportableCount === 0}
            onClick={onExportNow}
          >
            Export Now
          </PayrollPrimaryButton>
        </div>
      }
    >
      {warning ? (
        <div className="mb-4 flex items-start gap-2 rounded-lg border-[0.5px] border-[#5C4A1F] bg-[#2A2210] px-3 py-3 text-[#E8C47C]">
          <span className="mt-0.5 shrink-0">
            <WarnTriangle />
          </span>
          <p className="font-sans text-[12px] uppercase readable:normal-case leading-relaxed">
            {warning}
          </p>
        </div>
      ) : null}
      <div className="rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-4 py-3">
        <KvRow label="Pay Cycle" value={payCycle} />
        <KvRow label="People in the cycle" value={String(cyclePeople)} />
        <KvRow label="In this file" value={employeeCount} />
        <KvRow label="In an earlier file" value={String(already.length)} />
        <KvRow label="Left out" value={String(leftOut.length)} />
        <KvRow label="Total Hours" value={totalHours} />
        <KvRow label="Gross Total" value={grossTotal} />
        <KvRow label="File Format" value={fileFormat} />
        <KvRow label="Destination" value={destination} />
      </div>
      <NotInFile title="Left out of this file" rows={leftOut} />
      <NotInFile title="Already exported, not paid again" rows={already} />
    </DashboardModal>
  );
}

export function ExportCreatedModal({
  open,
  busy,
  file,
  payCycle,
  employees,
  others,
  grossTotal,
  timestamp,
  warning,
  cycleLocked,
  onClose,
  onLockCycle,
  onDownload,
}: {
  open: boolean;
  busy?: boolean;
  file: string;
  payCycle: string;
  employees: number;
  others: number;
  grossTotal: string;
  timestamp: string;
  warning?: string | null;
  cycleLocked?: boolean;
  onClose: () => void;
  onLockCycle: () => void;
  onDownload: () => void;
}) {
  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title="Export Created"
      titleLeading={<SuccessIcon />}
      widthClassName="max-w-lg"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-3">
          <FooterCancel onClick={onClose} disabled={busy} />
          <div className="flex flex-wrap items-center justify-end gap-2">
            <DashboardToolbarButton onClick={onLockCycle} disabled={busy || cycleLocked}>
              {cycleLocked ? "Cycle Locked" : "Lock Cycle"}
            </DashboardToolbarButton>
            <PayrollPrimaryButton disabled={busy} onClick={onDownload}>
              Download File
            </PayrollPrimaryButton>
          </div>
        </div>
      }
    >
      {warning ? (
        <div className="mb-4 flex items-start gap-2 rounded-lg border-[0.5px] border-[#5C4A1F] bg-[#2A2210] px-3 py-3 text-[#E8C47C]">
          <span className="mt-0.5 shrink-0">
            <WarnTriangle />
          </span>
          <p className="font-sans text-[12px] uppercase readable:normal-case leading-relaxed">
            {warning}
          </p>
        </div>
      ) : null}
      <div className="rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-4 py-3">
        <KvRow label="File" value={file} />
        <KvRow label="Pay Cycle" value={payCycle} />
        <KvRow label="People in this file" value={String(employees)} />
        <KvRow label="Not in it" value={String(others)} />
        <KvRow label="Gross Total" value={grossTotal} />
        <KvRow label="Timestamp" value={timestamp} />
      </div>
    </DashboardModal>
  );
}
