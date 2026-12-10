"use client";

import * as React from "react";
import { useParams, useRouter } from "next/navigation";
import { DashboardToolbarButton } from "@dark-horse-safety/ui";
import { safetyRecordsApi, type ReportFailure } from "@/lib/safety-records-api";
import { toastApiError, toastSuccess } from "@/lib/toast";

export function ReportFailurePage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const [row, setRow] = React.useState<ReportFailure | null>(null);
  React.useEffect(() => {
    if (!params.id) return;
    safetyRecordsApi.reportRun(params.id).then((res) => setRow(res.data)).catch((error) => toastApiError(error));
  }, [params.id]);
  if (!row) {
    return (
      <div className="overflow-x-hidden bg-[#09090B] p-5">
        <p className="font-sans text-[13px] uppercase text-[#71717B]">Loading failure...</p>
      </div>
    );
  }
  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-sans text-[18px] font-[590] uppercase leading-none text-[#E4E4E7] md:text-[22px]">{row.title}</h1>
          <p className="text-[12px] uppercase text-[#E07A7A]">{row.meta}</p>
        </div>
        <div className="flex gap-2">
          <DashboardToolbarButton onClick={() => toastSuccess("Recipients notified of the delay")}>Notify recipients of delay</DashboardToolbarButton>
          <DashboardToolbarButton variant="primary" onClick={() => safetyRecordsApi.generateHubReport("RPT-07").then(() => router.push("/reports/runs")).catch((error) => toastApiError(error))}>Retry</DashboardToolbarButton>
        </div>
      </div>
      <section className="rounded-lg border-[0.5px] border-[#6B3030] bg-[#241616] p-4">
        <p className="text-[12px] uppercase text-[#E07A7A]">{row.code}</p>
        <p className="mt-2 text-sm text-white">{row.message}</p>
        <p className="mt-2 text-[12px] uppercase text-[#71717B]">{row.report} · {row.period} · {row.triggeredBy}</p>
        <p className="mt-2 text-[12px] uppercase text-[#E6D7A2]">{row.affected.join(" · ")}</p>
      </section>
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-lg border-[0.5px] border-[#18181B] p-4">
          <h2 className="text-xs uppercase text-white">Resolution steps</h2>
          <ol className="mt-3 space-y-2 text-sm text-white">
            {row.steps.map((step, index) => <li key={step}>{index + 1}. {step}</li>)}
          </ol>
        </section>
        <section className="rounded-lg border-[0.5px] border-[#18181B] p-4">
          <h2 className="text-xs uppercase text-white">Attempt log</h2>
          {row.attempts.map((item) => <p key={item} className="mt-2 text-sm text-[#E4E4E7]">{item}</p>)}
        </section>
      </div>
      <section className="rounded-lg border-[0.5px] border-[#18181B] p-4">
        <h2 className="text-xs uppercase text-white">Error cases · reports</h2>
        {row.cases.map((item) => (
          <div key={item.code} className="mt-3 flex justify-between gap-3 border-t-[0.5px] border-[#18181B] pt-2 text-sm">
            <span className="text-white">{item.code} · {item.title}</span>
            <span className="text-[#71717B]">{item.note}</span>
          </div>
        ))}
      </section>
    </div>
  );
}
