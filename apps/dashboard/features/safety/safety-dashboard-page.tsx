"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { DashboardStatCell, DashboardStatGrid, DashboardStatRow, DashboardToolbarButton } from "@dark-horse-safety/ui";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { safetyRecordsApi, type SafetyDashboard } from "@/lib/safety-records-api";
import { toastApiError } from "@/lib/toast";
import { LogIncidentDialog } from "./log-incident-dialog";

export function SafetyDashboardPage() {
  const router = useRouter();
  const [data, setData] = React.useState<SafetyDashboard | null>(null);
  const [logOpen, setLogOpen] = React.useState(false);
  const [formula, setFormula] = React.useState<"trir" | "dart" | null>(null);
  React.useEffect(() => {
    safetyRecordsApi.dashboard().then((res) => setData(res.data)).catch((error) => toastApiError(error));
  }, []);
  useSetHeaderActions(<DashboardToolbarButton variant="primary" showChevron onClick={() => setLogOpen(true)}>Log incident</DashboardToolbarButton>, []);
  if (!data) {
    return (
      <div className="overflow-x-hidden bg-shell p-3 sm:p-6">
        <p className="font-sans text-[12px] uppercase tracking-[-0.02em] text-[#959597]">Loading safety dashboard...</p>
      </div>
    );
  }
  const pending = data.actions.filter((row) => row.status.includes("PENDING")).length;

  return (
    <div className="space-y-4 overflow-x-hidden bg-shell p-3 sm:space-y-5 sm:p-6">
      <div className="flex flex-col gap-3 rounded-lg border border-[#6B3030] bg-[#3A1C1C] px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-sm font-semibold uppercase text-[#F3C7C7]">{data.blocked.length} technicians blocked at the gate right now</p>
          <p className="text-[11px] uppercase text-[#E7B4B4]">JSA or permit incomplete · cannot clock in · {data.blocked.map((person) => person.name).join(" · ")}</p>
        </div>
        <div className="flex gap-2">
          <DashboardToolbarButton onClick={() => router.push("/safety/permits/JSA-6611?override=1")}>Override gate</DashboardToolbarButton>
          <DashboardToolbarButton onClick={() => router.push("/safety/permits")}>Review</DashboardToolbarButton>
        </div>
      </div>
      <DashboardStatGrid>
        <DashboardStatRow columns={5}>
          <DashboardStatCell title="Open incidents" value="9" meta="38 logged YTD" action="View incidents" onAction={() => router.push("/safety/incidents")} />
          <DashboardStatCell title="BBS this week" value="8" meta="3 of 8 at-risk" action="View BBS" onAction={() => router.push("/safety/bbs")} />
          <DashboardStatCell title="JSA / PTW pending" value="6" meta="4 blocking the gate" action="Review" onAction={() => router.push("/safety/permits")} />
          <DashboardStatCell title="Docs expiring" value={String(data.documents.expiring)} meta="1 calibration · 2 permits" action="View docs" onAction={() => router.push("/safety/compliance-documents")} />
          <DashboardStatCell title="CST. packets due" value="4" meta="This cycle" action="Build packets" onAction={() => router.push("/safety/compliance-documents")} />
        </DashboardStatRow>
        <DashboardStatRow columns={4}>
          <DashboardStatCell title="Under investigation" value={String(data.incidents.investigating)} meta="In progress" action="View" onAction={() => router.push("/safety/incidents")} />
          <DashboardStatCell title="Training enrollment" value={data.leading.training} meta="Enrolled · 1 cert expired" action="View" onAction={() => router.push("/safety/policies")} />
          <DashboardStatCell title="Audit findings" value="3" meta="Open findings" action="Review" onAction={() => router.push("/safety/audits")} />
          <DashboardStatCell title="Corrective actions" value={String(pending || 1)} meta="Pending closure" action="Resolve" onAction={() => router.push("/safety/corrective-actions")} />
        </DashboardStatRow>
      </DashboardStatGrid>
      <div className="flex flex-col gap-3 rounded-lg border border-[#6B5520] bg-[#3A3018] px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-[11px] uppercase text-[#E6D7A2]">Compliance documents · toolbox talk missing 1 sign-in</p>
          <p className="text-[11px] uppercase text-[#C7B27A]">TT-2026-0041 · H2S emergency procedures · T. Whitlock · required for the Permian Basin June packet</p>
        </div>
        <DashboardToolbarButton onClick={() => router.push("/safety/toolbox-talks/TT-2026-0041")}>Open meeting</DashboardToolbarButton>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <button type="button" onMouseEnter={() => setFormula("trir")} onMouseLeave={() => setFormula(null)} className="rounded-lg border border-[#2A2A2A] bg-[#1A1A1A] p-4 text-left">
          <p className="text-[11px] uppercase text-[#959597]">TRIR</p>
          <p className="text-3xl text-white">{data.record.trir}</p>
          <p className="text-[11px] uppercase text-[#959597]">{data.record.recordables} recordables · {data.record.hours}</p>
          {formula === "trir" ? <p className="mt-3 text-[11px] uppercase text-[#FDFDFF]">TRIR = (recordables × 200,000) ÷ hours worked. {data.record.recordables} recordables · rolling 12 months · {data.record.hours} from timesheets</p> : null}
        </button>
        <button type="button" onMouseEnter={() => setFormula("dart")} onMouseLeave={() => setFormula(null)} className="rounded-lg border border-[#2A2A2A] bg-[#1A1A1A] p-4 text-left">
          <p className="text-[11px] uppercase text-[#959597]">DART</p>
          <p className="text-3xl text-white">{data.record.dart}</p>
          <p className="text-[11px] uppercase text-[#959597]">{data.record.dartCases} DART cases · {data.record.hours}</p>
          {formula === "dart" ? <p className="mt-3 text-[11px] uppercase text-[#FDFDFF]">DART = (days-away, restricted or transfer cases × 200,000) ÷ hours worked. {data.record.dartCases} DART cases · rolling 12 months · {data.record.hours} from timesheets</p> : null}
        </button>
      </div>
      <LogIncidentDialog open={logOpen} onClose={() => setLogOpen(false)} />
    </div>
  );
}
