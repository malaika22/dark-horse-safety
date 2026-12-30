"use client";

import * as React from "react";
import { DashboardModal, DashboardTextAreaField, DashboardToolbarButton, personCase } from "@dark-horse-safety/ui";
import { ApiError } from "@dark-horse-safety/api-client";
import { hrApi } from "@/lib/hr-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { formatYardDate, formatYardDateTime } from "@/lib/yard-time";
import { cycleDates } from "@/features/dashboard/cycle-heading";
import { RecordLoad, useRecordData } from "@/features/records/record-list";
import { Facts, RecordLink } from "@/features/records/record-parts";
import { PayrollPrimaryButton } from "./payroll-resolve-modals";

// Payroll Review, Payroll Export and the pay cycles in Payroll Rules lock and unlock a cycle here, so all three follow one rule.

type DialogProps = {
  cycleId: string;
  onClose: () => void;
  /** After the cycle was locked or unlocked. */
  onDone: () => void;
};

const text = "font-sans text-[14px] leading-5 text-[#E4E4E7]";
const quiet = "font-sans text-[14px] leading-5 text-[#A1A1AA]";
const entries = (n: number) => `${n.toLocaleString("en-US")} approved time ${n === 1 ? "entry" : "entries"}`;

/** Lists what still stops the lock, each with the page where it is solved; the Lock button only shows once nothing does. */
export function LockCycleDialog({ cycleId, onClose, onDone }: DialogProps) {
  const preview = useRecordData(cycleId, () => hrApi.payrollLockPreview(cycleId));
  const [busy, setBusy] = React.useState(false);
  const { data } = preview;
  const problems = data?.problems ?? [];
  const ready = Boolean(data?.canLock && !problems.length);

  const lock = async () => {
    setBusy(true);
    try {
      toastSuccess((await hrApi.payrollLockCycle(cycleId)).data.message);
      onDone();
    } catch (err) {
      // Something changed since the dialog opened: show what it is now.
      if (err instanceof ApiError && err.code === "CYCLE_NOT_READY") preview.reload();
      else toastApiError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <DashboardModal
      open
      onClose={onClose}
      title={data ? `Lock cycle ${data.cycle}` : "Lock cycle"}
      widthClassName="max-w-lg"
      footer={
        <>
          <DashboardToolbarButton onClick={onClose} disabled={busy}>
            {ready ? "Cancel" : "Close"}
          </DashboardToolbarButton>
          {problems.length ? (
            <DashboardToolbarButton onClick={preview.reload} disabled={preview.busy}>
              Check again
            </DashboardToolbarButton>
          ) : null}
          {ready ? (
            <PayrollPrimaryButton disabled={busy || preview.busy} onClick={() => void lock()}>
              Lock cycle
            </PayrollPrimaryButton>
          ) : null}
        </>
      }
    >
      {!data ? (
        <RecordLoad what="the cycle" error={preview.error} onRetry={preview.reload} />
      ) : (
        <div className="space-y-4" aria-busy={preview.busy}>
          <Facts
            items={[
              { label: "Dates", value: cycleDates(data) },
              { label: "People", value: data.employees },
              { label: "Hours", value: data.totalHours },
              { label: "Gross", value: data.grossTotal },
            ]}
          />
          {!data.canLock ? (
            <p className={text}>This cycle is already locked, or it has not started yet.</p>
          ) : problems.length ? (
            <section aria-label="What stops the lock" className="space-y-2">
              <p className={text}>This cycle can&apos;t be locked yet. Solve these first:</p>
              <ul className="divide-y-[0.5px] divide-[#27272A] rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-4">
                {problems.map((problem) => (
                  <li key={problem.id} className="flex items-center justify-between gap-4 py-2.5 font-sans text-[14px] leading-5 text-[#FFB900]">
                    {problem.label}
                    <RecordLink href={problem.href} onClick={onClose} className="shrink-0 text-[#E4E4E7]">
                      Open<span className="sr-only">: {problem.label}</span>
                    </RecordLink>
                  </li>
                ))}
              </ul>
            </section>
          ) : (
            <p className={text}>
              {data.toLock ? `This locks ${entries(data.toLock)}.` : "No time from the app is in this cycle, so only the cycle itself is locked."} The client&apos;s own timesheets do not change. After this, an admin has to unlock
              the cycle before its time can be changed.
            </p>
          )}
          {data.timeOffWaiting ? (
            <p className={quiet}>
              {data.timeOffWaiting === 1 ? "1 time off request is" : `${data.timeOffWaiting} time off requests are`} waiting for a decision. This does not stop the lock.{" "}
              <RecordLink href="/hr/time-off?status=PENDING">Open time off</RecordLink>
            </p>
          ) : null}
        </div>
      )}
    </DashboardModal>
  );
}

/** Opens a locked cycle again. The reason is kept in the cycle's history. */
export function UnlockCycleDialog({ cycleId, onClose, onDone }: DialogProps) {
  const preview = useRecordData(cycleId, () => hrApi.payrollUnlockPreview(cycleId));
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const { data } = preview;

  const unlock = async () => {
    setBusy(true);
    try {
      toastSuccess((await hrApi.payrollUnlockCycle(cycleId, reason.trim())).data.message);
      onDone();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <DashboardModal
      open
      onClose={onClose}
      title={data ? `Unlock cycle ${data.cycle}` : "Unlock cycle"}
      widthClassName="max-w-lg"
      footer={
        <>
          <DashboardToolbarButton onClick={onClose} disabled={busy}>
            Cancel
          </DashboardToolbarButton>
          {data ? (
            <PayrollPrimaryButton disabled={busy || !reason.trim()} onClick={() => void unlock()}>
              Unlock cycle
            </PayrollPrimaryButton>
          ) : null}
        </>
      }
    >
      {!data ? (
        <RecordLoad what="the cycle" error={preview.error} onRetry={preview.reload} />
      ) : (
        <div className="space-y-4">
          <Facts
            items={[
              { label: "Dates", value: cycleDates(data) },
              { label: "Locked", value: data.lockedAt ? formatYardDateTime(data.lockedAt) : "Closed in the client's files" },
              { label: "Locked by", value: data.lockedBy && personCase(data.lockedBy) },
              { label: "Exported", value: data.exportedAt && formatYardDateTime(data.exportedAt) },
            ]}
          />
          <p className={text}>
            The time in this cycle can be changed again after this.
            {data.exportedAt ? ` The file exported on ${formatYardDate(data.exportedAt)} will not have those changes.` : ""}
          </p>
          <DashboardTextAreaField
            label="Reason (required)"
            hint="Kept in the history with your name and the time."
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            maxLength={500}
            rows={3}
            required
          />
        </div>
      )}
    </DashboardModal>
  );
}
