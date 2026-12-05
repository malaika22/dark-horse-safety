"use client";

import * as React from "react";
import { useParams, useRouter } from "next/navigation";
import { DashboardPanel, DashboardToolbarButton } from "@dark-horse-safety/ui";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { safetyRecordsApi, type RootCause } from "@/lib/safety-records-api";
import { toastApiError } from "@/lib/toast";

const METHODS = ["5 WHYS", "FISHBONE", "TIMELINE"];

export function RootCausePage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const [row, setRow] = React.useState<RootCause | null>(null);
  const [method, setMethod] = React.useState("5 WHYS");
  const load = React.useCallback(() => {
    if (!params.id) return;
    safetyRecordsApi.rootCause(params.id).then((res) => setRow(res.data)).catch((error) => toastApiError(error));
  }, [params.id]);
  React.useEffect(() => { load(); }, [load]);
  useSetHeaderActions(
    row ? (
      <div className="flex gap-2">
        <DashboardToolbarButton onClick={() => router.push(`/safety/incidents/${params.id}`)}>Back to incident</DashboardToolbarButton>
        <DashboardToolbarButton onClick={() => safetyRecordsApi.saveRoot(params.id ?? "", { statement: row.statement, whys: row.whys }).then((res) => setRow(res.data)).catch((error) => toastApiError(error))}>Save draft</DashboardToolbarButton>
        <DashboardToolbarButton variant="primary" disabled={!row.statement.trim()} onClick={() => safetyRecordsApi.saveRoot(params.id ?? "", { statement: row.statement, whys: row.whys, complete: true }).then((res) => setRow(res.data)).catch((error) => toastApiError(error))}>Complete analysis</DashboardToolbarButton>
      </div>
    ) : null,
    [row, params.id],
  );
  if (!row) {
    return (
      <div className="overflow-x-hidden bg-shell p-3 sm:p-6">
        <p className="font-sans text-[12px] uppercase tracking-[-0.02em] text-[#959597]">Loading root cause analysis...</p>
      </div>
    );
  }
  return (
    <div className="space-y-4 overflow-x-hidden bg-shell p-3 sm:space-y-5 sm:p-6">
      <div>
        <h1 className="font-sans text-[18px] font-[590] uppercase leading-none tracking-[-0.02em] text-[#FDFDFF] md:text-[22px]">Root cause analysis</h1>
        <p className="text-xs uppercase text-[#959597]">{row.incidentId} · {row.investigator}</p>
      </div>
      <div className="flex gap-2">
        {METHODS.map((item) => (
          <button key={item} type="button" onClick={() => setMethod(item)} className={`rounded-md px-3 py-1.5 text-[11px] uppercase ${method === item ? "bg-white text-black" : "bg-[#2A2A2A] text-[#FDFDFF]"}`}>{item}</button>
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-4">
          <DashboardPanel className="space-y-3 p-4">
            <h3 className="text-xs uppercase text-white">{method}</h3>
            {method === "5 WHYS" ? row.whys.map((why, index) => (
              <label key={why.q} className="block">
                <span className="text-[11px] uppercase text-[#959597]">{why.q}</span>
                <input value={why.a} onChange={(event) => { const whys = row.whys.map((item, itemIndex) => itemIndex === index ? { ...item, a: event.target.value } : item); setRow({ ...row, whys }); }} className="mt-1 w-full rounded-md border border-[#3E3E3E] bg-[#1A1A1A] px-3 py-2 text-sm text-white" />
              </label>
            )) : <p className="text-sm text-[#959597]">{method === "FISHBONE" ? "People, equipment, process, environment and management are listed as contributing factors." : "Timeline starts at the rig-up and ends when the hand was caught on the flange."}</p>}
          </DashboardPanel>
          <DashboardPanel className="space-y-2 p-4">
            <h3 className="text-xs uppercase text-white">Root cause statement *</h3>
            <textarea value={row.statement} onChange={(event) => setRow({ ...row, statement: event.target.value })} className="w-full rounded-md border border-[#3E3E3E] bg-[#1A1A1A] px-3 py-2 text-sm text-white" />
            <p className="text-[11px] uppercase text-[#959597]">Required before the analysis can be completed</p>
            {row.complete ? <p className="text-xs uppercase text-[#3DDC97]">Analysis completed</p> : null}
          </DashboardPanel>
        </div>
        <div className="space-y-3">
          {row.factors.map((factor) => (
            <DashboardPanel key={factor.group} className="space-y-2 p-4">
              <h3 className="text-xs uppercase text-white">Contributing factors · {factor.group}</h3>
              <p className="text-sm text-[#FDFDFF]">{factor.text}</p>
              <DashboardToolbarButton onClick={() => safetyRecordsApi.createAction({ description: factor.text, owner: "S. NGUYEN", source: "INCIDENT", sourceRef: row.incidentId }).then(() => router.push("/safety/corrective-actions")).catch((error) => toastApiError(error))}>Create corrective action</DashboardToolbarButton>
            </DashboardPanel>
          ))}
        </div>
      </div>
    </div>
  );
}
