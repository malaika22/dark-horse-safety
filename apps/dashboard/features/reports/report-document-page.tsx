"use client";

import * as React from "react";
import { useParams, useRouter } from "next/navigation";
import { DashboardBadge, DashboardToolbarButton, type DashboardBadgeVariant } from "@dark-horse-safety/ui";
import { safetyRecordsApi, type ReportDocument } from "@/lib/safety-records-api";
import { toastApiError } from "@/lib/toast";
import { downloadCsv } from "@/features/fleet/fleet-ui";

function tone(value?: string): DashboardBadgeVariant {
  if (value === "bad") return "error";
  if (value === "warn") return "warning";
  if (value === "good") return "success";
  return "review";
}

export function ReportDocumentPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const [doc, setDoc] = React.useState<ReportDocument | null>(null);
  const [scope, setScope] = React.useState("");
  const [failed, setFailed] = React.useState(false);

  React.useEffect(() => {
    if (!params.id) return;
    safetyRecordsApi.hubReport(params.id, scope || undefined).then((res) => setDoc(res.data)).catch((error) => { setFailed(true); toastApiError(error); });
  }, [params.id, scope]);

  if (!doc) {
    return (
      <div className="space-y-3 overflow-x-hidden bg-[#09090B] p-5">
        <p className="font-sans text-[13px] uppercase text-[#71717B]">{failed ? "This report couldn't be loaded." : "Loading report..."}</p>
        {failed ? <DashboardToolbarButton onClick={() => router.push("/reports/catalogue")}>Open report catalogue</DashboardToolbarButton> : null}
      </div>
    );
  }

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <div className="flex flex-wrap items-center gap-2">
        <DashboardToolbarButton onClick={() => router.push("/reports")}>Back</DashboardToolbarButton>
        <div className="ml-auto flex gap-2">
          <DashboardToolbarButton variant="primary" onClick={() => window.print()}>Download PDF</DashboardToolbarButton>
          <DashboardToolbarButton onClick={() => downloadCsv(`${doc.code || doc.id}.csv`, doc.columns, doc.rows.map((line) => line.cells.map((cell) => cell.text)))}>Download CSV</DashboardToolbarButton>
          <DashboardToolbarButton onClick={() => window.print()}>Print</DashboardToolbarButton>
        </div>
      </div>
      <section className="rounded-lg border-[0.5px] border-[#18181B] bg-[#141416] p-5">
        <p className="text-[12px] uppercase text-[#71717B]">Dark Horse Display</p>
        <h1 className="mt-2 font-sans text-[18px] font-[590] uppercase leading-none text-[#E4E4E7] md:text-[22px]">{doc.title}</h1>
        <p className="text-xs uppercase text-[#71717B]">{doc.kicker}</p>
        <p className="text-[12px] uppercase text-[#71717B]">{doc.period} · {doc.generated} · {doc.code}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {doc.scopes.map((item) => (
            <span key={item} className="rounded-full bg-[#18181B] px-3 py-1 text-[12px] uppercase text-white">{item}</span>
          ))}
          {doc.id === "RPT-13" ? <button type="button" className="rounded-full bg-[#18181B] px-3 py-1 text-[12px] uppercase text-white" onClick={() => setScope(scope === "customer" ? "" : "customer")}>{scope === "customer" ? "Internal · with owners" : "Customer copy"}</button> : null}
        </div>
        <div className="mt-4 flex flex-wrap items-end gap-8">
          {doc.kpis.map((item) => (
            <div key={item.label}>
              <p className={`text-2xl font-semibold ${item.tone === "bad" ? "text-[#E07A7A]" : item.tone === "good" ? "text-[#7DCEA0]" : "text-white"}`}>{item.value}</p>
              <p className="text-[12px] uppercase text-[#71717B]">{item.label}</p>
            </div>
          ))}
          {doc.aside ? <p className="ml-auto max-w-xs rounded-md border-[0.5px] border-[#6B5520] bg-[#3A3018] px-3 py-2 text-[12px] uppercase text-[#E6D7A2]">{doc.aside}</p> : null}
        </div>
        {doc.notice ? <p className="mt-4 rounded-md border-[0.5px] border-[#6B5520] bg-[#3A3018] px-3 py-2 text-[12px] uppercase text-[#E6D7A2]">{doc.notice}</p> : null}
        {doc.layout === "osha300" ? <Osha300 empty={doc.kpis[0]?.value === "0"} /> : null}
        {doc.layout === "osha300a" ? <Osha300A /> : null}
        {doc.columns.length ? (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs uppercase">
              <thead><tr>{doc.columns.map((column) => <th key={column} className="border-b-[0.5px] border-[#18181B] py-2 pr-3 text-[#71717B]">{column}</th>)}</tr></thead>
              <tbody>
                {doc.rows.map((line, index) => (
                  <tr key={index} className={line.tone === "bad" ? "bg-[#3A1C1C]" : line.tone === "warn" ? "bg-[#2A2618]" : line.tone === "sub" ? "bg-[#18181B]" : ""}>
                    {line.cells.map((cell, cellIndex) => (
                      <td key={cellIndex} className="border-b-[0.5px] border-[#18181B] py-2 pr-3 text-white">
                        {cell.tone ? <DashboardBadge variant={tone(cell.tone)}>{cell.text}</DashboardBadge> : cell.text}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
        {doc.footnote ? <p className="mt-3 text-[12px] uppercase text-[#71717B]">{doc.footnote}</p> : null}
        <p className="mt-4 text-[12px] uppercase text-[#71717B]">{doc.source}</p>
        <p className="text-[12px] uppercase text-[#71717B]">Confidential · Dark Horse Display · page 1 of 1</p>
      </section>
    </div>
  );
}

function Osha300({ empty }: { empty: boolean }) {
  const rows = empty ? [] : [
    ["2026-001", "K. Osei", "Field technician", "01/22", "Wolfcamp 9-7H", "Forearm laceration from a strapping band; 4 stitches", "", "", "", "✓", "0", "0", "1"],
    ["2026-002", "A. Cook", "Field technician", "03/18", "Avalon 3-3H", "Back strain lifting a 90 lb valve", "", "", "", "✓", "0", "0", "1"],
    ["2026-003", "E. Watson", "Field technician", "06/06", "Leonard 2-8H", "Fingertip amputation, right index finger", "✓", "", "", "", "5", "0", "1"],
    ["2026-004", "R. Salinas", "Field technician", "06/10", "Bone Spring 8-2H", "Left hand crushed between flange and chain sling", "✓", "", "", "", "2", "3", "1"],
  ];
  return (
    <div className="mt-4 overflow-x-auto text-[12px] uppercase text-white">
      <p className="mb-2 text-sm">OSHA's Form 300 · Log of Work-Related Injuries and Illnesses · 2026 · Dark Horse Display · Midland, TX</p>
      <table className="w-full border-[0.5px] border-[#18181B]">
        <tbody>
          {rows.map((line) => <tr key={line[0]}>{line.map((cell, index) => <td key={index} className="border-[0.5px] border-[#18181B] px-2 py-1">{cell}</td>)}</tr>)}
          {empty ? <tr><td colSpan={8} className="px-2 py-3 text-[#E6D7A2]">No recordable incidents for this establishment this year.</td></tr> : null}
        </tbody>
      </table>
    </div>
  );
}

function Osha300A() {
  return (
    <div className="mt-4 space-y-3 text-xs uppercase text-white">
      <p>Posted Feb 1 – Apr 30, 2026 · OSHA's Form 300A</p>
      <div className="grid gap-3 md:grid-cols-3">
        <p>Total number of deaths · 0<br />Cases with days away · 1<br />Cases with job transfer · 0<br />Other recordable cases · 2</p>
        <p>Total days away from work · 4<br />Total days of job transfer or restriction · 0</p>
        <p>Injuries · 3<br />Skin disorders · 0<br />Respiratory · 0<br />Poisonings · 0<br />Hearing loss · 0<br />All other illnesses · 0</p>
      </div>
      <p>Establishment · Dark Horse Display · 2901 W Industrial Ave · Midland, TX 79701 · NAICS 213112</p>
      <p>Annual average employees · 14 · Total hours worked · 19,240 · from payroll</p>
      <p>Certified by R. Crowford · CEO · (432) 555-0100 · Jan 30, 2026</p>
    </div>
  );
}
