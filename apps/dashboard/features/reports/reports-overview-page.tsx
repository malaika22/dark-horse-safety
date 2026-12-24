"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { DashboardPanel, DashboardToolbarButton, rowLinkProps } from "@dark-horse-safety/ui";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { safetyRecordsApi, type ReportCatalogue } from "@/lib/safety-records-api";
import { toastApiError } from "@/lib/toast";
import { AMBER, GREEN, Icon, Pill, RED, SectionHead, StatCard } from "@/features/dashboard/cockpit-ui";
import { Alert02Icon, Calendar03Icon, CheckmarkCircle02Icon, Clock01Icon, File02Icon, LockIcon } from "@hugeicons/core-free-icons";

/** Reports → Reports Overview (Figma "Reports · Dashboard", 98038:113127). */

function tone(status: string): "green" | "amber" | "red" | "grey" {
  if (status === "FAILED" || status === "NOT BUILT") return "red";
  if (status.startsWith("DUE")) return "amber";
  if (status === "DELIVERED" || status === "READY") return "green";
  return "grey";
}

export function ReportsOverviewPage() {
  const router = useRouter();
  const [data, setData] = React.useState<ReportCatalogue | null>(null);
  const load = React.useCallback(() => {
    safetyRecordsApi.reportCatalogue().then((res) => setData(res.data)).catch((error) => toastApiError(error));
  }, []);
  React.useEffect(() => {
    load();
  }, [load]);

  const firstAttention = data?.groups.flatMap((g) => g.rows).find((r) => r.status === "FAILED" || r.status.startsWith("DUE"));
  const [syncedAt] = React.useState(() => new Date());
  useSetHeaderActions(
    <>
    <span className="order-0 hidden whitespace-nowrap font-sans text-[13px] uppercase leading-5 text-[#E4E4E7] md:inline">
      Last synced {syncedAt.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}
    </span>
    <div className="order-2 flex gap-2">
      <DashboardToolbarButton onClick={() => router.push("/reports/build")}>New report</DashboardToolbarButton>
      <DashboardToolbarButton
        variant="primary"
        onClick={() => {
          if (!firstAttention) return router.push("/reports/catalogue");
          safetyRecordsApi.runReport(firstAttention.id).then((res) => setData(res.data)).catch((error) => toastApiError(error));
        }}
      >
        Run now
      </DashboardToolbarButton>
    </div>
    </>,
    [firstAttention, router, syncedAt],
  );

  if (!data) {
    return (
      <div className="bg-[#09090B] p-5">
        <p className="font-sans text-[13px] uppercase text-[#71717B]">Loading reports...</p>
      </div>
    );
  }
  const s = data.summary;

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <section>
        <SectionHead title="This cycle" href="/reports/runs" action="Run history" />
        <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard icon={File02Icon} title="In catalogue" value={s.catalogue} meta={`${s.groups} groups`} />
          <StatCard icon={CheckmarkCircle02Icon} title="Delivered" value={s.delivered} tone={GREEN} />
          <StatCard icon={Calendar03Icon} title="Due" value={s.due} tone={AMBER} />
          <StatCard icon={LockIcon} title="Failed" value={s.failed} tone={RED} />
        </div>
      </section>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)]">
        <section>
          <SectionHead title="Report catalogue · grouped by purpose" href="/reports/catalogue" action="Open catalogue" />
          <DashboardPanel className="overflow-x-auto">
            <table className="w-full min-w-[620px] border-collapse text-left font-sans text-[12px] uppercase">
              <thead>
                <tr className="text-[#E4E4E7]">
                  {["Report", "Cadence", "Last run", "Goes to", "Status"].map((h, i) => (
                    <th key={h} className={`px-4 py-3 font-normal ${i === 1 || i === 2 || i === 3 ? "text-right" : ""}`}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.groups.map((g) => (
                  <React.Fragment key={g.name}>
                    <tr className="bg-[#27272A]/30">
                      <td colSpan={5} className="px-4 py-2 text-[11px] text-[#71717B]">{g.name}</td>
                    </tr>
                    {g.rows.map((r) => (
                      <tr key={r.id} className="cursor-pointer border-b-[0.5px] border-[#27272A] hover:bg-[#27272A]/40" {...rowLinkProps(() => router.push(`/reports/r/${r.id}`), `/reports/r/${r.id}`)}>
                        <td className="px-4 py-2.5 text-[#E4E4E7]">{r.name}</td>
                        <td className="px-4 py-2.5 text-right text-[#71717B]">{r.cadence}</td>
                        <td className="px-4 py-2.5 text-right" style={{ color: r.lastRun === "NEVER" ? RED : "#71717B" }}>{r.lastRun}</td>
                        <td className="px-4 py-2.5 text-right text-[#71717B]">{r.to}</td>
                        <td className="px-4 py-2.5"><Pill tone={tone(r.status)}>{r.status}</Pill></td>
                      </tr>
                    ))}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          </DashboardPanel>
        </section>

        <div className="space-y-5">
          <section>
            <SectionHead title={`Needs attention · ${data.attention.length} reports`} href="/reports/catalogue" action="Run now" />
            <DashboardPanel className="divide-y-[0.5px] divide-[#27272A]">
              {data.attention.length === 0 ? <p className="p-4 font-sans text-[12px] uppercase text-[#71717B]">No failed or due reports.</p> : null}
              {data.attention.map((a) => (
                <div key={a.name} className="flex items-center justify-between gap-3 p-4">
                  <div className="flex min-w-0 items-center gap-3">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-[#09090B] text-[#71717B] shadow-[inset_0_0_0_0.5px_#3F3F46]"><Icon icon={a.status === "FAILED" ? Alert02Icon : Clock01Icon} /></span>
                  <div className="min-w-0">
                    <p className="font-sans text-[13px] uppercase leading-5 text-[#E4E4E7]">{a.name}</p>
                    <p className="font-sans text-[12px] uppercase leading-4 text-[#71717B]">{a.meta}</p>
                  </div>
                  </div>
                  <Pill tone={tone(a.status)}>{a.status}</Pill>
                </div>
              ))}
            </DashboardPanel>
          </section>
          <section>
            <SectionHead title="Next scheduled runs" href="/reports/runs" action="Scheduled runs" />
            <DashboardPanel className="divide-y-[0.5px] divide-[#27272A]">
              {data.scheduled.length === 0 ? <p className="p-4 font-sans text-[12px] uppercase text-[#71717B]">No schedules set. Set one from the catalogue.</p> : null}
              {data.scheduled.map((a) => (
                <div key={a.name} className="flex items-center gap-3 p-4">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-[#09090B] text-[#71717B] shadow-[inset_0_0_0_0.5px_#3F3F46]"><Icon icon={Calendar03Icon} /></span>
                  <div className="min-w-0">
                    <p className="font-sans text-[13px] uppercase leading-5 text-[#E4E4E7]">{a.name}</p>
                    <p className="font-sans text-[12px] uppercase leading-4 text-[#71717B]">{a.meta}</p>
                  </div>
                </div>
              ))}
            </DashboardPanel>
          </section>
        </div>
      </div>
    </div>
  );
}
