"use client";

import * as React from "react";
import { DashboardExportMenu, DashboardToolbarButton } from "@dark-horse-safety/ui";
import { downloadCsv, hrApi, type HrPayrollException, type HrPayrollKpi } from "@/lib/hr-api";
import { useCrmDialogs } from "@/features/crm/use-crm-dialogs";
import { cycleDates } from "@/features/dashboard/cycle-heading";
import { ResolveClockOutModal } from "@/features/hr/payroll-resolve-modals";
import { LockCycleDialog, UnlockCycleDialog } from "./cycle-lock-dialogs";
import { people } from "./payroll-left";
import { PayrollStep, type Payroll } from "./payroll-parts";
import { hours } from "./time-words";

/** The forgotten clock-out being entered, with what its dialog shows. */
type Resolving = { id: string; meta: string; entry: Record<string, string> };

/** Payroll, step 1: check, approve and lock a pay cycle. */
export function PayrollReview({ payroll }: { payroll: Payroll }) {
  const { busy, run, reload } = payroll;
  const { askConfirm, dialogs } = useCrmDialogs();
  const [resolving, setResolving] = React.useState<Resolving | null>(null);
  const [lock, setLock] = React.useState<{ Dialog: typeof LockCycleDialog; cycleId: string } | null>(null);

  const openException = (exception: HrPayrollException) =>
    void run(async () => {
      if (!exception.targetId) throw new Error("This exception has nothing to open");
      const { data } = await hrApi.payrollResolveContext("clock-out", exception.targetId);
      setResolving({ id: exception.targetId, meta: String(data.metaLine ?? ""), entry: (data.entry as Record<string, string> | undefined) ?? {} });
    });
  /** One answer to the open exception; the figures follow. */
  const resolve = (work: (id: string) => Promise<string>) => {
    if (!resolving) return;
    void run(async () => {
      const done = await work(resolving.id);
      setResolving(null);
      reload();
      return done;
    });
  };
  const message = (res: { data: { message: string } }) => res.data.message;

  const approve = async (cycle: HrPayrollKpi) => {
    const notReady = (cycle.statuses.BLOCK ?? 0) + (cycle.statuses.REVIEW ?? 0);
    const ok = await askConfirm({
      title: "Approve payroll total",
      description: `Cycle ${cycle.cycleCode} (${cycleDates(cycle)}): ${people(cycle.people)}, ${hours(cycle.checks ? cycle.hours.paid : cycle.basisHours)}. Gross: ${cycle.gross}${cycle.withoutPay ? `, not known for ${people(cycle.withoutPay)}` : ""}. ${notReady ? `${people(notReady)} ${notReady === 1 ? "is" : "are"} not ready yet: blocked or still to review. ` : ""}This is recorded with the time and cannot be undone here.`,
      confirmLabel: "Approve",
    });
    if (ok)
      await run(async () => {
        const done = message(await hrApi.approvePayrollReview(cycle.cycleId));
        reload();
        return done;
      });
  };
  const download = (load: () => Promise<{ data: { csv: string; filename: string } }>) =>
    void run(async () => {
      const { data } = await load();
      downloadCsv(data.csv, data.filename);
      return "Downloaded";
    });

  const entry = resolving?.entry ?? {};

  return (
    <PayrollStep
      what="Step 1: check everybody's hours and pay, solve the problems, approve the total, then lock the cycle so its time can't change any more."
      payroll={payroll}
      detailed
      onException={openException}
      actions={(cycle) => (
        <>
          <DashboardExportMenu
            items={[
              { id: "list", label: "This list (CSV)", onSelect: () => download(() => hrApi.exportPayrollReview(payroll.query)) },
              { id: "report", label: "Payroll report of the cycle (CSV)", onSelect: () => download(() => hrApi.generatePayrollReport(cycle.cycleId)) },
            ]}
          />
          {/* A paid cycle has nothing left to approve, lock or unlock; the API refuses it too. */}
          {!cycle.paidOn && cycle.canLock ? (
            <DashboardToolbarButton disabled={busy} onClick={() => setLock({ Dialog: LockCycleDialog, cycleId: cycle.cycleId })}>
              Lock cycle
            </DashboardToolbarButton>
          ) : null}
          {!cycle.paidOn && cycle.locked ? (
            <DashboardToolbarButton disabled={busy} onClick={() => setLock({ Dialog: UnlockCycleDialog, cycleId: cycle.cycleId })}>
              Unlock cycle
            </DashboardToolbarButton>
          ) : null}
          {!cycle.paidOn && !cycle.locked && !cycle.payrollApprovedAt && cycle.people ? (
            <DashboardToolbarButton variant="primary" disabled={busy} onClick={() => void approve(cycle)}>
              Approve payroll total
            </DashboardToolbarButton>
          ) : null}
        </>
      )}
    >
      {dialogs}
      <ResolveClockOutModal
        open={Boolean(resolving)}
        busy={busy}
        metaLine={resolving?.meta ?? ""}
        onClose={() => setResolving(null)}
        issue={entry.issue ?? ""}
        clockIn={entry.clockIn ?? ""}
        clockOutDisplay={entry.clockOut ?? ""}
        onAskEmployee={() => resolve((id) => hrApi.payrollAskEmployee(id).then(message))}
        onEnterClockOut={(clockOut) => resolve((id) => hrApi.payrollResolveClockOut(id, clockOut).then(message))}
      />
      {lock ? (
        <lock.Dialog
          cycleId={lock.cycleId}
          onClose={() => setLock(null)}
          onDone={() => {
            setLock(null);
            reload();
          }}
        />
      ) : null}
    </PayrollStep>
  );
}
