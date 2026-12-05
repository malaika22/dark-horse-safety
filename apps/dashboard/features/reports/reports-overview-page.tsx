"use client";

import * as React from "react";
import { DashboardBadge, DashboardPanel, DashboardStatCell, DashboardStatGrid, DashboardStatRow, DashboardToolbarButton, type DashboardBadgeVariant } from "@dark-horse-safety/ui";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { safetyRecordsApi, type ReportCatalogue } from "@/lib/safety-records-api";
import { toastApiError } from "@/lib/toast";

function tone(status: string): DashboardBadgeVariant {
  if (status === "FAILED" || status === "NOT BUILT") return "error";
  if (status.startsWith("DUE")) return "warning";
  return "success";
}

export function ReportsOverviewPage() {
  const [data, setData] = React.useState<ReportCatalogue | null>(null);
  const load = React.useCallback(() => {
    safetyRecordsApi.reportCatalogue().then((res) => setData(res.data)).catch((error) => toastApiError(error));
  }, []);
  React.useEffect(() => { load(); }, [load]);
  useSetHeaderActions(
    <div className="flex gap-2">
      <DashboardToolbarButton>New report</DashboardToolbarButton>
      <DashboardToolbarButton variant="primary" onClick={() => data && safetyRecordsApi.runReport(data.groups[2]?.rows[0]?.id ?? "ops").then((res) => setData(res.data)).catch((error) => toastApiError(error))}>Run now</DashboardToolbarButton>
    </div>,
    [data],
  );
  if (!data) return <p className="text-sm text-[#959597]">Loading reports...</p>;

  return (
    <div className="space-y-4">
      <p className="text-[11px] uppercase text-[#959597]">This cycle · 02 of 15</p>
      <DashboardStatGrid>
        <DashboardStatRow columns={4}>
          <DashboardStatCell title="In catalogue" value={String(data.summary.catalogue)} meta={`${data.summary.groups} groups`} />
          <DashboardStatCell title="Delivered" value={String(data.summary.delivered)} meta="On schedule" />
          <DashboardStatCell title="Due" value={String(data.summary.due)} meta="Jul 5 · Jul 10" />
          <DashboardStatCell title="Failed" value={String(data.summary.failed)} meta="Compliance docs · May" />
        </DashboardStatRow>
      </DashboardStatGrid>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-4">
          {data.groups.map((group) => (
            <DashboardPanel key={group.name} className="p-4">
              <h3 className="mb-3 text-xs uppercase text-white">{group.name}</h3>
              {group.rows.map((row) => (
                <div key={row.id} className="grid grid-cols-5 gap-2 border-t border-[#2A2A2A] py-2 text-xs uppercase">
                  <span className="text-white">{row.name}</span>
                  <span className="text-[#959597]">{row.cadence}</span>
                  <span className={row.lastRun === "NEVER" ? "text-[#D45B5B]" : "text-[#959597]"}>{row.lastRun}</span>
                  <span className="text-[#959597]">{row.to}</span>
                  <DashboardBadge variant={tone(row.status)}>{row.status}</DashboardBadge>
                </div>
              ))}
            </DashboardPanel>
          ))}
        </div>
        <div className="space-y-4">
          <DashboardPanel className="space-y-3 p-4">
            <h3 className="text-xs uppercase text-white">Needs attention · {data.attention.length} reports</h3>
            {data.attention.map((item) => (
              <div key={item.name}>
                <div className="flex items-center justify-between"><span className="text-sm text-white">{item.name}</span><DashboardBadge variant={tone(item.status)}>{item.status}</DashboardBadge></div>
                <p className="text-[11px] text-[#959597]">{item.meta}</p>
              </div>
            ))}
          </DashboardPanel>
          <DashboardPanel className="space-y-3 p-4">
            <h3 className="text-xs uppercase text-white">Next scheduled runs</h3>
            {data.scheduled.map((item) => <div key={item.name}><p className="text-sm text-white">{item.name}</p><p className="text-[11px] text-[#959597]">{item.meta}</p></div>)}
          </DashboardPanel>
        </div>
      </div>
    </div>
  );
}
