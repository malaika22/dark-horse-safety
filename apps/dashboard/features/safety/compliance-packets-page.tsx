"use client";

import * as React from "react";
import {
  DashboardBadge,
  DashboardFilterTabs,
  DashboardPagination,
  DashboardPanel,
  DashboardSearchInput,
  DashboardStatCell,
  DashboardStatGrid,
  DashboardStatRow,
  DashboardTextField,
  type DashboardBadgeVariant,
} from "@dark-horse-safety/ui";
import { safetyRecordsApi, type CompliancePacket, type CompliancePacketsResponse } from "@/lib/safety-records-api";
import { downloadCsv } from "@/lib/hr-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { RecordLoad } from "@/features/records/record-list";
import { formatYardDate, formatYardTime, yardTodayYmd } from "@/lib/yard-time";
import { useDebouncedValue, useUrlParams, useUrlReady, useUrlSearch } from "@/lib/use-url-search";
import { useSession } from "@/features/app-shell/session-context";
import { CardBones, Skeleton, TileBones } from "@/features/loading/skeletons";

const STATUS: Record<CompliancePacket["status"], { label: string; variant: DashboardBadgeVariant }> = {
  NOT_GENERATED: { label: "Not generated", variant: "warning" },
  READY: { label: "Generated", variant: "success" },
  SENT: { label: "Marked sent", variant: "info" },
};
const STATUS_TABS = [
  { id: "all", label: "All" },
  { id: "not_generated", label: "Not generated" },
  { id: "ready", label: "Generated" },
  { id: "sent", label: "Marked sent" },
];
/** Month, status tab and page as they sit in the URL ("" month = the last month with work orders). */
const URL_DEFAULTS = { period: "", status: "all", page: "1", pageSize: "24" };

const meta = "font-sans text-[12px] uppercase leading-4 text-[#A1A1AA]";

function contentsLine(p: CompliancePacket) {
  const c = p.contents;
  if (!c) return null;
  const parts = [
    [c.jsas, "JSA"],
    [c.permits, "permit"],
    [c.otherForms, "other form"],
    [c.airQualityReports, "air quality report"],
    [c.siteEquipmentInspections, "site equipment inspection"],
  ]
    .filter(([n]) => Number(n) > 0)
    .map(([n, label]) => `${n} ${label}${n === 1 ? "" : "s"}`);
  return `${c.workOrders} work order${c.workOrders === 1 ? "" : "s"} · ${parts.length ? parts.join(", ") : "no forms filed"}`;
}

/** Safety → Customer Compliance Packets: the forms filed on each customer's work orders in a yard month. */
export function CompliancePacketsPage() {
  const { user } = useSession();
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  const urlReady = useUrlReady();
  const [query, setQuery] = useUrlSearch();
  const q = useDebouncedValue(query.trim(), 250);
    const page = Math.max(1, Number(url.page) || 1);
  const pageSize = Number(url.pageSize) || 24;
  const [data, setData] = React.useState<CompliancePacketsResponse | null>(null);
  const period = url.period || data?.period || "";
  const [busy, setBusy] = React.useState<string | null>(null);
  const [reload, setReload] = React.useState(0);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  // Loading until the response for the current month, filters and page is in (no setState in the effect body).
  const key = JSON.stringify([url.period, q, url.status, page, pageSize, reload]);
  const [loadedKey, setLoadedKey] = React.useState<string | null>(null);
  const loading = loadedKey !== key;

  React.useEffect(() => {
    if (!urlReady) return;
    let cancelled = false;
    safetyRecordsApi
      .compliancePackets({
        period: url.period || undefined,
        q: q || undefined,
        status: url.status === "all" ? undefined : url.status,
        page: String(page),
        pageSize: String(pageSize),
      })
      .then((res) => {
        if (cancelled) return;
        setData(res.data);
        setLoadError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadError(err instanceof Error ? err.message : "Something went wrong");
        toastApiError(err);
      })
      .finally(() => {
        if (!cancelled) setLoadedKey(key);
      });
    // A newer month, search or page cancels this one, so the latest request wins.
    return () => {
      cancelled = true;
    };
  }, [urlReady, key, url.period, q, url.status, page, pageSize]);

  async function run(p: CompliancePacket, action: "generate" | "send" | "download") {
    setBusy(p.customerId);
    try {
      if (action === "generate") {
        await safetyRecordsApi.generateCompliancePacket({ customerId: p.customerId, period: p.period });
        toastSuccess("Packet generated from the records on file");
        setReload((n) => n + 1);
      } else if (action === "send" && p.id) {
        await safetyRecordsApi.markCompliancePacketSent(p.id);
        toastSuccess("Recorded as sent (the app sends no email)");
        setReload((n) => n + 1);
      } else if (p.id) {
        const res = await safetyRecordsApi.exportCompliancePacket(p.id);
        downloadCsv(res.data.csv, res.data.filename);
      }
    } catch (e) {
      toastApiError(e);
    } finally {
      setBusy(null);
    }
  }

  const k = data?.kpi;
  const filtered = Boolean(q) || url.status !== "all";
  const label = data?.periodLabel ?? period;

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-sans text-[20px] uppercase leading-7 text-[#E4E4E7]">Customer Compliance Packets</h1>
        {data ? <span className={meta}>Loaded {formatYardTime(data.syncedAt)} CT</span> : null}
      </div>
      <p className={meta}>
        A packet lists the safety forms, permits, JSAs, air quality reports and site equipment inspections filed on the
        customer&apos;s work orders in the month, as a CSV. Crew training records are not included.
      </p>

      {k ? (
        <DashboardStatGrid>
          <DashboardStatRow columns={4}>
            <DashboardStatCell title="Customers" value={String(k.customers)} meta={`With work orders in ${label}`} icon="document" />
            <DashboardStatCell title="Not generated" value={String(k.notGenerated)} meta="No packet built yet" icon="time" />
            <DashboardStatCell title="Generated" value={String(k.ready)} meta="Built, not marked sent" icon="lightning" />
            <DashboardStatCell title="Marked sent" value={String(k.sent)} meta="Sent outside the app" icon="folder" />
          </DashboardStatRow>
        </DashboardStatGrid>
      ) : loadError && !loading ? null : (
        <TileBones kind="list" count={4} icons />
      )}

      <div className="flex flex-col gap-3 md:flex-row md:flex-wrap md:items-end">
        <DashboardTextField
          label="Month"
          type="month"
          containerClassName="w-full sm:w-[200px]"
          value={period}
          max={yardTodayYmd().slice(0, 7)}
          onChange={(e) => setUrl({ period: e.target.value, page: "1" })}
        />
        <div className="w-full min-w-0 sm:w-[320px]">
          <DashboardSearchInput
            placeholder="Search customer"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              if (page !== 1) setUrl({ page: "1" });
            }}
          />
        </div>
        <DashboardFilterTabs className="md:w-auto" tabs={STATUS_TABS} value={url.status} onChange={(status) => setUrl({ status, page: "1" })} />
      </div>

      {!data ? (
        <RecordLoad
          what="packets"
          error={loading ? null : loadError}
          onRetry={() => setReload((n) => n + 1)}
          skeleton={
            <Skeleton what="packets">
              <CardBones className="gap-5" />
            </Skeleton>
          }
        />
      ) : data.items.length === 0 ? (
        <DashboardPanel className="flex flex-wrap items-center gap-3 p-5">
          <p className="font-sans text-[13px] uppercase text-[#A1A1AA]">
            {filtered ? "No customers match these filters." : `No customer has work orders in ${label}.`}
          </p>
          {!filtered && data.latestPeriod && data.latestPeriod !== data.period ? (
            <button
              type="button"
              onClick={() => setUrl({ period: data.latestPeriod!, page: "1" })}
              className="btn-glass-surface h-8 rounded-[8px] px-3 font-sans text-[12px] uppercase"
            >
              Go to {formatYardDate(`${data.latestPeriod}-01`, { month: "short", year: "numeric" })}, the latest month with work
              orders
            </button>
          ) : null}
        </DashboardPanel>
      ) : (
        <div className={`grid gap-5 md:grid-cols-2 xl:grid-cols-3 ${loading ? "opacity-60" : ""}`} aria-busy={loading}>
          {data.items.map((p) => {
            const s = STATUS[p.status];
            return (
              <DashboardPanel key={p.customerId} className="flex min-w-0 flex-col gap-3 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate font-sans text-[13px] uppercase leading-5 text-[#E4E4E7]" title={p.customerName}>
                      {p.customerName}
                    </p>
                    <p className={meta}>
                      {p.packetType} · {p.periodLabel}
                    </p>
                  </div>
                  <DashboardBadge variant={s.variant} className="shrink-0">
                    {s.label}
                  </DashboardBadge>
                </div>
                <div className={`space-y-0.5 ${meta}`}>
                  <p>{p.contents ? contentsLine(p) : `${p.workOrders} work order${p.workOrders === 1 ? "" : "s"} this month`}</p>
                  {p.generatedAt ? (
                    <p>
                      Generated by {p.generatedBy ?? "—"} on {formatYardDate(p.generatedAt)} · {p.itemCount ?? 0} records · {p.format}
                    </p>
                  ) : null}
                  {p.sentAt ? (
                    <p>
                      Marked as sent by {p.sentBy ?? "—"} on {formatYardDate(p.sentAt)}
                    </p>
                  ) : null}
                  <p className="truncate normal-case" title={p.contactEmail ?? undefined}>
                    {p.contactEmail ?? "No contact email on file"}
                  </p>
                </div>
                <div className="mt-auto flex flex-wrap gap-2 pt-1">
                  {canManage ? (
                    <button
                      type="button"
                      disabled={busy === p.customerId || p.status === "SENT"}
                      title={p.status === "SENT" ? "A packet marked as sent is not regenerated" : undefined}
                      onClick={() => void run(p, "generate")}
                      className="btn-glass-surface h-8 rounded-[8px] px-3 font-sans text-[12px] uppercase disabled:opacity-40"
                    >
                      {p.generatedAt ? "Regenerate" : "Generate"}
                    </button>
                  ) : null}
                  {p.id ? (
                    <button
                      type="button"
                      disabled={busy === p.customerId}
                      onClick={() => void run(p, "download")}
                      className="btn-glass-surface h-8 rounded-[8px] px-3 font-sans text-[12px] uppercase disabled:opacity-40"
                    >
                      Download CSV
                    </button>
                  ) : null}
                  {canManage && p.id ? (
                    <button
                      type="button"
                      disabled={busy === p.customerId || p.status !== "READY"}
                      title={p.status === "SENT" ? "Already marked as sent" : "Records that you sent it outside the app; no email is sent"}
                      onClick={() => void run(p, "send")}
                      className="btn-glass-surface h-8 rounded-[8px] px-3 font-sans text-[12px] uppercase disabled:opacity-40"
                    >
                      Mark as sent
                    </button>
                  ) : null}
                </div>
              </DashboardPanel>
            );
          })}
        </div>
      )}

      {data && data.total > 0 ? (
        <DashboardPagination
          page={page}
          pageSize={pageSize}
          total={data.total}
          pageSizeOptions={[24, 48, 96]}
          onPageChange={(next) => setUrl({ page: String(next) })}
          onPageSizeChange={(size) => setUrl({ pageSize: String(size), page: "1" })}
        />
      ) : null}
    </div>
  );
}
