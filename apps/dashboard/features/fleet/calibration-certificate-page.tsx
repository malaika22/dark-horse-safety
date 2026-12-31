"use client";

import { useRouter } from "next/navigation";
import { BrandMark, DashboardToolbarButton, nameCase, personCase, sentenceCase } from "@dark-horse-safety/ui";
import { fleetApi, type FleetCalibrationDetail } from "@/lib/fleet-api";
import { formatYardDate } from "@/lib/yard-time";
import { useSetHeaderBreadcrumb } from "@/features/app-shell/header-actions-context";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { useRecordData } from "@/features/records/record-list";
import { Facts } from "@/features/records/record-parts";
import { FactBones, PanelBones, Skeleton } from "@/features/loading/skeletons";
import { itemName } from "./asset-form";
import { calibrationResult } from "./asset-tabs";
import { gasValue, serialOf } from "./calibration-detail-page";

/** One calibration on one page, to print or save as a PDF. It says what the record says and nothing more. */
export function CalibrationCertificatePage({ code }: { code: string }) {
  const router = useRouter();
  const { data, error, busy, reload } = useRecordData(code, () => fleetApi.getCalibration(code));
  useSetHeaderBreadcrumb(`Fleet / Calibration${data ? ` / ${data.assetCode}` : ""} / Certificate`);
  return (
    <OpsDetailStateGate
      loading={busy}
      skeleton={
        <Skeleton what="the certificate" look="records">
          <PanelBones className="mx-auto max-w-[720px] px-5 py-7">
            <FactBones count={9} />
          </PanelBones>
        </Skeleton>
      }
      error={error} onRetry={reload}>
      {data ? (
        <div data-readable data-print-root className="space-y-4 bg-shell p-3 sm:p-5">
          <div className="mx-auto flex max-w-[720px] flex-wrap justify-end gap-2" data-print-hide>
            <DashboardToolbarButton onClick={() => router.push(`/fleet/calibration/${encodeURIComponent(data.code)}`)}>Back to the calibration</DashboardToolbarButton>
            <DashboardToolbarButton variant="primary" onClick={() => window.print()}>
              Print or save as PDF
            </DashboardToolbarButton>
          </div>
          <Certificate row={data} />
        </div>
      ) : null}
    </OpsDetailStateGate>
  );
}

const cell = "border-b-[0.5px] border-[#27272A] py-2 pr-4 text-left font-normal last:pr-0";

export function Certificate({ row }: { row: FleetCalibrationDetail }) {
  const { name, kind } = itemName(row.assetLabel, row.assetCode);
  const result = calibrationResult(row.result);
  const read = row.readings.some(({ reading }) => reading);
  return (
    <article className="mx-auto w-full max-w-[720px] rounded-lg border-[0.5px] border-[#27272A] bg-[#161616] px-5 py-7 font-sans text-[14px] leading-5 text-[#E4E4E7] sm:px-10 sm:py-10 print:border-0 print:p-0">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <BrandMark />
          <p className="font-[590]">Dark Horse Safety</p>
        </div>
        <div className="sm:text-right">
          {/* A certificate says that something passed. */}
          <h1 className="text-[22px] font-[590] leading-7 sm:text-[26px]">{result.state === "pass" ? "Calibration certificate" : "Calibration record"}</h1>
          <p className="mt-1">{row.submissionNumber ? `Form ${row.submissionNumber}` : row.code}</p>
        </div>
      </header>

      <div className="mt-7 border-y-[0.5px] border-[#27272A] py-4">
        <p className="text-[18px] font-[590] leading-6">{sentenceCase(name)}</p>
        <p className="mt-1">
          Result: <strong className="font-[590]">{result.label}</strong>
        </p>
      </div>

      <Facts
        className="mt-6 grid-cols-2 sm:grid-cols-3 print:grid-cols-3"
        items={[
          { label: "Asset number", value: row.assetCode },
          { label: "Serial number", value: serialOf(row) },
          { label: "Kind", value: kind ? sentenceCase(kind) : null },
          { label: "Calibrated on", value: row.lastCalAt ? formatYardDate(row.lastCalAt) : null },
          { label: "Next due", value: row.nextDueAt ? formatYardDate(row.nextDueAt) : null },
          { label: "Calibrated by", value: row.technician ? personCase(row.technician) : null },
          { label: "Customer", value: row.customer ? nameCase(row.customer) : null },
          { label: "Job", value: row.woNumber },
          { label: "Kind of calibration", value: row.calType ? sentenceCase(row.calType) : null },
          { label: "How", value: row.method ? sentenceCase(row.method) : null },
        ]}
      />

      {row.readings.length || row.lot ? (
        <section className="mt-8" data-print-keep>
          <h2 className="text-[16px] font-[590]">Calibration gas</h2>
          <Facts
            className="mt-3 grid-cols-2 sm:grid-cols-3 print:grid-cols-3"
            items={[
              { label: "Bottle lot", value: row.lot },
              { label: "Bottle expires", value: row.lotExpiry ? formatYardDate(row.lotExpiry) : null },
            ]}
          />
          {row.readings.length ? (
            <table className="mt-4 w-full border-collapse">
              <thead>
                <tr className="text-[13px] text-[#A1A1AA]">
                  <th scope="col" className={cell}>Gas</th>
                  <th scope="col" className={cell}>In the bottle</th>
                  {read ? <th scope="col" className={cell}>The device read</th> : null}
                </tr>
              </thead>
              <tbody>
                {row.readings.map((line) => (
                  <tr key={line.gas}>
                    <th scope="row" className={cell}>{line.gas}</th>
                    <td className={cell}>{line.expected ? gasValue(line.expected) : null}</td>
                    {read ? <td className={cell}>{[line.reading && gasValue(line.reading), line.result && sentenceCase(line.result)].filter(Boolean).join(", ")}</td> : null}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </section>
      ) : null}

      <footer className="mt-8 space-y-1 text-[13px] text-[#A1A1AA]" data-print-keep>
        {row.readings.length && !read ? <p>The values are those of the calibration gas bottle. The form does not record what the device itself read.</p> : null}
        {row.nextDueAt && row.frequencyDays ? <p>The next due date is {row.frequencyDays} days after the calibration.</p> : null}
        {row.submissionNumber ? <p>Recorded on {sentenceCase(row.sourceForm || "calibration").toLowerCase()} form {row.submissionNumber}.</p> : null}
      </footer>
    </article>
  );
}
