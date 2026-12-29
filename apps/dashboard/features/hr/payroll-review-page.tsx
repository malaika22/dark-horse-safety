"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { DashboardExportMenu, DashboardToolbarButton } from "@dark-horse-safety/ui";
import { downloadCsv, hrApi, type HrPayrollException, type HrPayrollKpi } from "@/lib/hr-api";
import { useCrmDialogs } from "@/features/crm/use-crm-dialogs";
import { cycleDates } from "@/features/dashboard/cycle-heading";
import {
  LockPayCycleModal,
  RequestCycleUnlockModal,
  ResolveClockOutModal,
  ResolveDocsModal,
  ResolveEditRequestModal,
  ResolveFormModal,
  ResolveGpsModal,
  ResolveLockedEntryModal,
  type ResolveKind,
} from "@/features/hr/payroll-resolve-modals";
import { PayrollReady, PayrollScreen, usePayroll } from "./payroll-parts";
import { hours } from "./time-words";

const SOURCE = { kpi: hrApi.payrollReviewKpi, rows: hrApi.listPayrollReview };
type LockPreview = Awaited<ReturnType<typeof hrApi.payrollLockPreview>>["data"];
type UnlockPreview = Awaited<ReturnType<typeof hrApi.payrollUnlockPreview>>["data"];
/** The exception being resolved, with what its dialog shows. */
type Resolving = { kind: ResolveKind; id: string; meta: string; entry: Record<string, string> };

export function PayrollReviewPage() {
  return (
    <PayrollReady>
      <Review />
    </PayrollReady>
  );
}

function Review() {
  const router = useRouter();
  const payroll = usePayroll(SOURCE);
  const { busy, run, reload, filter, kpi } = payroll;
  const cycleId = kpi?.cycleId;
  const { askConfirm, dialogs } = useCrmDialogs();
  const [resolving, setResolving] = React.useState<Resolving | null>(null);
  const [lock, setLock] = React.useState<LockPreview | null>(null);
  const [unlock, setUnlock] = React.useState<UnlockPreview | null>(null);

  const openException = (exception: HrPayrollException) =>
    void run(async () => {
      const kind = (exception.kind || exception.id) as ResolveKind;
      if (!exception.targetId) throw new Error("This exception has nothing to open");
      const { data } = await hrApi.payrollResolveContext(kind, exception.targetId);
      setResolving({ kind, id: exception.targetId, meta: String(data.metaLine ?? ""), entry: (data.entry as Record<string, string> | undefined) ?? {} });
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
    const ok = await askConfirm({
      title: "Approve payroll total",
      description: `Cycle ${cycle.cycleCode} (${cycleDates(cycle)}): ${cycle.people} people, ${hours(cycle.checks ? cycle.hours.paid : cycle.basisHours)} paid, gross ${cycle.gross}. This is recorded with the time and cannot be undone here.`,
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
  const dialog = (kind: ResolveKind) => ({ open: resolving?.kind === kind, busy, metaLine: resolving?.meta ?? "", onClose: () => setResolving(null) });

  return (
    <PayrollScreen
      title="Payroll review"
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
          <DashboardToolbarButton onClick={() => router.push(`/hr/payroll-export?cycle=${cycle.cycleId}`)}>Payroll export</DashboardToolbarButton>
          {/* A paid cycle has nothing left to approve or lock; the API refuses it too. */}
          {!cycle.paidOn && cycle.canLock ? (
            <DashboardToolbarButton disabled={busy} onClick={() => void run(async () => setLock((await hrApi.payrollLockPreview(cycle.cycleId)).data))}>
              Lock cycle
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
        {...dialog("clock-out")}
        issue={entry.issue ?? ""}
        clockIn={entry.clockIn ?? ""}
        clockOutDisplay={entry.clockOut ?? ""}
        onAskEmployee={() => resolve((id) => hrApi.payrollAskEmployee(id).then(message))}
        onEnterClockOut={(clockOut) => resolve((id) => hrApi.payrollResolveClockOut(id, clockOut).then(message))}
      />
      <ResolveEditRequestModal
        {...dialog("edit")}
        original={entry.original ?? ""}
        requested={entry.requested ?? ""}
        difference={entry.difference ?? ""}
        approveLabel={["Approve", entry.deltaLabel ?? entry.difference].filter(Boolean).join(" ")}
        onClarify={() => resolve((id) => hrApi.clarifyTimeEditRequest(id, "Please clarify this time edit for payroll.").then(() => "Clarification requested"))}
        onReject={() => resolve((id) => hrApi.rejectTimeEditRequest(id, "Rejected from payroll review").then(() => "Edit request rejected"))}
        onApprove={() => resolve((id) => hrApi.approveTimeEditRequest(id).then(() => "Edit request approved"))}
      />
      <ResolveDocsModal
        {...dialog("docs")}
        missingDocuments={entry.missingDocuments ?? ""}
        outstanding={entry.outstanding ?? ""}
        impact={entry.impact ?? ""}
        onUpload={() => resolving && router.push(`/hr/employees/${resolving.id}`)}
        onMarkResolved={() => resolve((id) => hrApi.payrollResolveDocs(id).then(message))}
      />
      <ResolveFormModal
        {...dialog("form")}
        form={entry.form ?? ""}
        status={entry.status ?? ""}
        impact={entry.impact ?? ""}
        onNotify={() => resolve((id) => hrApi.payrollAskEmployee(id, "Please complete the required form for payroll.").then(message))}
        onMarkComplete={() => resolve((id) => hrApi.payrollResolveForm(id).then(message))}
      />
      <ResolveGpsModal
        {...dialog("gps")}
        location={entry.location ?? ""}
        jobSite={entry.jobSite ?? ""}
        flagReason={entry.flagReason ?? ""}
        onMarkError={() => resolve((id) => hrApi.payrollResolveGps(id, "error").then(message))}
        onConfirm={() => resolve((id) => hrApi.payrollResolveGps(id, "confirm").then(message))}
      />
      <ResolveLockedEntryModal
        {...dialog("locked")}
        lockedOn={entry.lockedOn ?? ""}
        payrollExported={entry.payrollExported ?? ""}
        impact={entry.impact ?? ""}
        onRequestUnlock={() => {
          setResolving(null);
          void run(async () => setUnlock((await hrApi.payrollUnlockPreview(cycleId)).data));
        }}
      />
      <LockPayCycleModal
        open={Boolean(lock)}
        busy={busy}
        cycle={lock?.cycle ?? ""}
        dateRange={lock?.dateRange ?? ""}
        employees={lock?.employees ?? ""}
        totalHours={lock?.totalHours ?? ""}
        grossTotal={lock?.grossTotal ?? ""}
        unresolved={lock?.unresolved ?? []}
        warning={lock?.warning ?? ""}
        onClose={() => setLock(null)}
        onViewException={(id) => {
          setLock(null);
          if (id === "time-off") router.push("/hr/time-off?status=PENDING");
          else filter(id === "gps" ? { hasExceptions: "YES" } : { status: "BLOCK" });
        }}
        onLock={() =>
          void run(async () => {
            const done = message(await hrApi.payrollLockCycle(lock?.cycleId ?? cycleId));
            setLock(null);
            reload();
            return done;
          })
        }
      />
      <RequestCycleUnlockModal
        open={Boolean(unlock)}
        busy={busy}
        metaLine={unlock?.metaLine ?? ""}
        lockedOn={unlock?.entry.lockedOn ?? ""}
        lockedBy={unlock?.entry.lockedBy ?? ""}
        payrollExported={unlock?.entry.payrollExported ?? ""}
        exportedBadge={unlock?.exportedBadge ?? ""}
        onClose={() => setUnlock(null)}
        onSubmit={(reason) =>
          void run(async () => {
            const done = message(await hrApi.payrollUnlockRequest(reason, unlock?.cycleId ?? cycleId));
            setUnlock(null);
            return done;
          })
        }
      />
    </PayrollScreen>
  );
}
