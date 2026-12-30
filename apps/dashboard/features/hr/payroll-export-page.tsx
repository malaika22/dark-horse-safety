"use client";

import * as React from "react";
import { DashboardExportMenu, DashboardToolbarButton } from "@dark-horse-safety/ui";
import { downloadCsv, hrApi } from "@/lib/hr-api";
import { toastSuccess } from "@/lib/toast";
import { ConfirmPayrollExportModal, ExportCreatedModal, ExportFailedModal } from "@/features/hr/payroll-export-modals";
import { LockCycleDialog } from "./cycle-lock-dialogs";
import { PayrollStep, type Payroll } from "./payroll-parts";

type Preview = Awaited<ReturnType<typeof hrApi.adpExportConfirm>>["data"];
type Answer = Awaited<ReturnType<typeof hrApi.adpExportNow>>["data"];

/** Payroll, step 2: the file for ADP. */
export function PayrollExport({ payroll }: { payroll: Payroll }) {
  const { busy, run, reload, filter, kpi } = payroll;
  const cycleId = kpi?.cycleId;
  const [preview, setPreview] = React.useState<Preview | null>(null);
  const [answer, setAnswer] = React.useState<Answer | null>(null);
  const [locking, setLocking] = React.useState<string | null>(null);
  const created = answer?.ok ? answer : null;
  const refused = answer && !answer.ok ? answer : null;

  const openPreview = () => void run(async () => setPreview((await hrApi.adpExportConfirm(cycleId)).data));

  return (
    <PayrollStep
      what="Step 2: download the reviewed hours and gross pay of this cycle as a file and upload it to ADP yourself. Nothing is sent to ADP from here."
      payroll={payroll}
      actions={(cycle) => (
        <>
          <DashboardExportMenu
            items={[
              {
                id: "list",
                label: "This list (CSV)",
                onSelect: () =>
                  void run(async () => {
                    const { data } = await hrApi.adpExportTable(payroll.query);
                    downloadCsv(data.csv, data.filename);
                    return `${data.rows} ${data.rows === 1 ? "row" : "rows"} downloaded`;
                  }),
              },
            ]}
          />
          {/* A paid cycle has nothing left to export; the API refuses it too. */}
          {!cycle.paidOn && cycle.people ? (
            <DashboardToolbarButton variant="primary" disabled={busy} onClick={openPreview}>
              Export to ADP
            </DashboardToolbarButton>
          ) : null}
        </>
      )}
    >
      <ConfirmPayrollExportModal
        open={Boolean(preview)}
        busy={busy}
        payCycle={preview?.payCycle ?? ""}
        employeeCount={preview?.employeeCount ?? ""}
        exportableCount={preview?.exportableCount ?? 0}
        totalHours={preview?.totalHours ?? ""}
        grossTotal={preview?.grossTotal ?? ""}
        fileFormat={preview?.fileFormat ?? ""}
        destination={preview?.destination ?? ""}
        warning={preview?.warning}
        onClose={() => setPreview(null)}
        onReviewExceptions={() => filter({ tab: "", q: "", status: "", hasExceptions: "YES" })}
        onExportNow={() =>
          void run(async () => {
            const { data } = await hrApi.adpExportNow(preview?.cycleId ?? cycleId);
            setPreview(null);
            setAnswer(data);
            if (data.ok) reload();
          })
        }
      />
      <ExportCreatedModal
        open={Boolean(created)}
        busy={busy}
        file={created?.file ?? ""}
        payCycle={created?.payCycle ?? ""}
        employees={created?.employees ?? ""}
        grossTotal={created?.grossTotal ?? ""}
        timestamp={created?.timestamp ?? ""}
        warning={created?.warning}
        cycleLocked={created?.cycleLocked}
        onClose={() => setAnswer(null)}
        onViewHistory={() => {
          setAnswer(null);
          filter({ status: "EXPORTED" });
        }}
        onLockCycle={() => {
          setLocking(created?.cycleId ?? null);
          setAnswer(null);
        }}
        onDownload={() => {
          if (!created) return;
          downloadCsv(created.csv, created.filename);
          toastSuccess("Download started");
        }}
      />
      <ExportFailedModal
        open={Boolean(refused)}
        busy={busy}
        errorReason={refused?.errorReason ?? ""}
        log={refused?.log}
        onClose={() => setAnswer(null)}
        onRetry={() => {
          setAnswer(null);
          openPreview();
        }}
      />
      {locking ? (
        <LockCycleDialog
          cycleId={locking}
          onClose={() => setLocking(null)}
          onDone={() => {
            setLocking(null);
            reload();
          }}
        />
      ) : null}
    </PayrollStep>
  );
}
