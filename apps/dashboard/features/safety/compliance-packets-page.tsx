"use client";

import * as React from "react";
import {
  DashboardBadge,
  DashboardPanel,
  DashboardSearchInput,
  DashboardStatCell,
  DashboardStatGrid,
  DashboardStatRow,
  type DashboardBadgeVariant,
} from "@dark-horse-safety/ui";
import {
  safetyRecordsApi,
  type CompliancePacket,
  type CompliancePacketsResponse,
} from "@/lib/safety-records-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { useUrlSearch } from "@/lib/use-url-search";

const STATUS_VARIANT: Record<CompliancePacket["status"], DashboardBadgeVariant> = {
  READY: "success",
  SENT: "info",
  PENDING: "warning",
  OVERDUE: "error",
};

function fmtDate(iso: string | null) {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "2-digit" });
}

/** Safety → Customer Compliance Packets (Figma 914:43180). */
export function CompliancePacketsPage() {
  const [data, setData] = React.useState<CompliancePacketsResponse | null>(null);
  const [query, setQuery] = useUrlSearch();
  const [busyId, setBusyId] = React.useState<string | null>(null);

  const load = React.useCallback(() => {
    safetyRecordsApi
      .compliancePackets({ q: query.trim() || undefined })
      .then((res) => setData(res.data))
      .catch(toastApiError);
  }, [query]);

  React.useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [load]);

  async function run(id: string, action: "generate" | "send") {
    setBusyId(id);
    try {
      if (action === "generate") {
        await safetyRecordsApi.generateCompliancePacket(id);
        toastSuccess("Packet generated");
      } else {
        await safetyRecordsApi.markCompliancePacketSent(id);
        toastSuccess("Packet marked as sent");
      }
      load();
    } catch (e) {
      toastApiError(e);
    } finally {
      setBusyId(null);
    }
  }

  const k = data?.kpi;
  const syncedAt = data ? new Date(data.syncedAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) : "";

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-sans text-[20px] uppercase leading-7 text-[#E4E4E7]">Customer Compliance Packets</h1>
        {data ? (
          <span className="font-sans text-[12px] uppercase leading-4 text-[#71717B]">Last sync update {syncedAt}</span>
        ) : null}
      </div>

      <DashboardStatGrid>
        <DashboardStatRow columns={5}>
          <DashboardStatCell title="Packets" value={String(k?.packets ?? "—")} meta={`Across ${k?.customers ?? 0} customers`} icon="document" />
          <DashboardStatCell title="Ready" value={String(k?.ready ?? "—")} meta="Generated, not sent" icon="lightning" />
          <DashboardStatCell title="Pending" value={String(k?.pending ?? "—")} meta="Not generated yet" icon="time" />
          <DashboardStatCell title="Sent" value={String(k?.sent ?? "—")} meta="Delivered to customer" icon="folder" />
          <DashboardStatCell title="Overdue" value={String(k?.overdue ?? "—")} meta="Past period end, not generated" icon="alert" />
        </DashboardStatRow>
      </DashboardStatGrid>

      <div className="w-full sm:w-[320px]">
        <DashboardSearchInput placeholder="Search customer" value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>

      {data && data.items.length === 0 ? (
        <DashboardPanel className="p-5">
          <p className="font-sans text-[13px] uppercase text-[#71717B]">No compliance packets found.</p>
        </DashboardPanel>
      ) : (
        <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
          {(data?.items ?? []).map((p) => (
            <DashboardPanel key={p.id} className="flex flex-col gap-3 p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate font-sans text-[13px] uppercase leading-5 text-[#E4E4E7]">{p.customerName}</p>
                  <p className="font-sans text-[12px] uppercase leading-4 text-[#71717B]">
                    {p.packetType} · {p.periodLabel}
                  </p>
                </div>
                <DashboardBadge variant={STATUS_VARIANT[p.status]} pill>
                  {p.status === "READY" ? "Ready" : p.status === "SENT" ? "Sent" : p.status === "OVERDUE" ? "Overdue" : "Pending"}
                </DashboardBadge>
              </div>
              <div className="space-y-0.5 font-sans text-[12px] uppercase leading-4 text-[#71717B]">
                <p>
                  {p.itemCount} items · {p.format}
                </p>
                <p>Generated: {fmtDate(p.generatedAt)}</p>
                <p className="truncate normal-case">{p.recipientEmail ?? "—"}</p>
              </div>
              <div className="mt-auto flex gap-2 pt-1">
                <button
                  type="button"
                  disabled={busyId === p.id}
                  onClick={() => void run(p.id, "generate")}
                  className="btn-glass-surface h-8 rounded-[8px] px-3 font-sans text-[12px] uppercase"
                >
                  {p.generatedAt ? "Regenerate" : "Generate"}
                </button>
                <button
                  type="button"
                  disabled={busyId === p.id || (p.status !== "READY" && p.status !== "SENT")}
                  onClick={() => void run(p.id, "send")}
                  className="btn-glass-surface h-8 rounded-[8px] px-3 font-sans text-[12px] uppercase disabled:opacity-40"
                >
                  Mark sent
                </button>
              </div>
            </DashboardPanel>
          ))}
        </div>
      )}
    </div>
  );
}
