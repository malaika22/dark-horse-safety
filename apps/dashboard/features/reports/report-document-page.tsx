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
