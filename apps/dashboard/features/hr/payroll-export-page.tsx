"use client";

import * as React from "react";
import { DashboardExportMenu, DashboardToolbarButton, personCase } from "@dark-horse-safety/ui";
import { downloadCsv, hrApi } from "@/lib/hr-api";
import { toastSuccess } from "@/lib/toast";
import { ConfirmPayrollExportModal, ExportCreatedModal } from "@/features/hr/payroll-export-modals";
import { formatYardDateTime } from "@/lib/yard-time";
import { useRecordData } from "@/features/records/record-list";
import { RecordLink, RecordPanel } from "@/features/records/record-parts";
import { LockCycleDialog } from "./cycle-lock-dialogs";
import { people } from "./payroll-left";
import { PayrollStep, type Payroll } from "./payroll-parts";
import { hours } from "./time-words";

type Preview = Awaited<ReturnType<typeof hrApi.adpExportConfirm>>["data"];
type Answer = Awaited<ReturnType<typeof hrApi.adpExportNow>>["data"];

/** Payroll, step 2: the file for ADP. */
export function PayrollExport({ payroll }: { payroll: Payroll }) {
  const { busy, run, reload, filter, kpi } = payroll;
  const cycleId = kpi?.cycleId;
  const [preview, setPreview] = React.useState<Preview | null>(null);
  const [created, setCreated] = React.useState<Answer | null>(null);
  const [locking, setLocking] = React.useState<string | null>(null);
  const exports = useRecordData(`exports ${cycleId ?? ""}`, () => (cycleId ? hrApi.adpExports(cycleId) : Promise.resolve({ data: [] })));

  const openPreview = () => void run(async () => setPreview((await hrApi.adpExportConfirm(cycleId)).data));

  return (
    <PayrollStep
      what="Step 2: download the approved hours and gross pay of the people who are ready as a file and upload it to ADP yourself. Each person is exported once per cycle. Nothing is sent to ADP from here."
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
      {exports.data?.length ? (
        <RecordPanel title="Files made for ADP in this cycle" icon="document">
          <ul className="divide-y-[0.5px] divide-[#27272A] font-sans text-[14px] leading-5 text-[#E4E4E7]">
            {exports.data.map((file) => (
              <li key={file.id} className="space-y-1 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    <span className="font-[510]">Export {file.number}</span>, {formatYardDateTime(file.at)}
                    {file.exportedByName ? ` by ${personCase(file.exportedByName)}` : ""}, {people(file.people.length)}
                  </span>
                  {file.kept ? (
                    <DashboardToolbarButton disabled={busy} onClick={() => void run(async () => {
                      const { data } = await hrApi.adpExportFile(file.id);
                      downloadCsv(data.csv, data.filename);
                      return "Downloaded";
                    })}>
                      Download again
                    </DashboardToolbarButton>
                  ) : null}
                </div>
                <p className="text-[13px] text-[#A1A1AA]">
                  {file.people.map((person, index) => (
                    <React.Fragment key={person.employeeId}>
                      {index ? ", " : ""}
                      <RecordLink href={`/hr/employees/${person.employeeId}`}>{personCase(person.name)}</RecordLink> {hours(person.hours)}
                    </React.Fragment>
                  ))}
                </p>
              </li>
            ))}
          </ul>
        </RecordPanel>
      ) : exports.error ? (
        <p role="alert" className="font-sans text-[14px] text-[#FFB900]">Could not load the earlier exports of this cycle: {exports.error}</p>
      ) : null}
      <ConfirmPayrollExportModal
        open={Boolean(preview)}
        busy={busy}
        payCycle={preview?.payCycle ?? ""}
        cyclePeople={preview?.cyclePeople ?? 0}
        employeeCount={preview?.employeeCount ?? ""}
        exportableCount={preview?.exportableCount ?? 0}
        already={preview?.already ?? []}
        leftOut={preview?.leftOut ?? []}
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
            setCreated(data);
            reload();
            exports.reload();
          })
        }
      />
      <ExportCreatedModal
        open={Boolean(created)}
        busy={busy}
        file={created?.file ?? ""}
        payCycle={created?.payCycle ?? ""}
        employees={created?.employees ?? 0}
        others={created?.others ?? 0}
        grossTotal={created?.grossTotal ?? ""}
        timestamp={created?.timestamp ?? ""}
        warning={created?.warning}
        cycleLocked={created?.cycleLocked}
        onClose={() => setCreated(null)}
        onLockCycle={() => {
          setLocking(created?.cycleId ?? null);
          setCreated(null);
        }}
        onDownload={() => {
          if (!created) return;
          downloadCsv(created.csv, created.filename);
          toastSuccess("Download started");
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
