"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { DashboardPanel, DashboardToolbarButton } from "@dark-horse-safety/ui";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { BrandLoader } from "@/features/loading/brand-loader";
import { crmApi, type CrmDashboardOverview } from "@/lib/crm-api";
import { fleetApi, type FleetDashboardOverview } from "@/lib/fleet-api";
import { hrApi, type HrCockpit } from "@/lib/hr-api";
import { operationsApi, type OpsCockpit } from "@/lib/operations-api";
import { safetyRecordsApi, type SafetyDashboard } from "@/lib/safety-records-api";
import { toastApiError } from "@/lib/toast";
import { AMBER, BLUE, GREEN, GREY, Legend, Pill, RED, Row, SectionHead, SegBar, StatCard, money } from "./cockpit-ui";

/** Main Dashboard (Figma 1765:60229). Aggregates the module cockpits. */

type All = {
  ops: OpsCockpit | null;
  hr: HrCockpit | null;
  safety: SafetyDashboard | null;
  crm: CrmDashboardOverview | null;
  fleet: FleetDashboardOverview | null;
};

const k = (n: number) => (n >= 1_000_000 ? `$${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `$${Math.round(n / 1000)}K` : money(n));

function Bar({ label, value, max, color }: { label: string; value: number; max: number; color: string }) {
  return (
    <div className="flex items-center gap-3 py-1.5">
      <span className="w-[34%] font-sans text-[12px] uppercase leading-4 text-[#71717B]">{label}</span>
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#27272A]">
        <div className="h-full rounded-full" style={{ width: `${max ? Math.max(value ? 4 : 0, (value / max) * 100) : 0}%`, background: color }} />
      </div>
      <span className="w-8 text-right font-sans text-[13px] leading-5" style={{ color: label.includes("NO ") || label === "EXPIRED" ? RED : "#E4E4E7" }}>{value}</span>
    </div>
  );
}

export function MainDashboardPage() {
  const router = useRouter();
  const [d, setD] = React.useState<All | null>(null);
  const [syncing, setSyncing] = React.useState(false);

  const load = React.useCallback(async () => {
    const pick = async <T,>(p: Promise<unknown>): Promise<T | null> => {
      try {
        return ((await p) as { data: T }).data;
      } catch (e) {
        toastApiError(e);
        return null;
      }
    };
    const [ops, hr, safety, crm, fleet] = await Promise.all([
      pick<OpsCockpit>(operationsApi.dashboardCockpit()),
      pick<HrCockpit>(hrApi.dashboardCockpit()),
      pick<SafetyDashboard>(safetyRecordsApi.dashboard()),
      pick<CrmDashboardOverview>(crmApi.dashboardOverview()),
      pick<FleetDashboardOverview>(fleetApi.dashboardOverview()),
    ]);
    setD({ ops, hr, safety, crm, fleet });
  }, []);
  React.useEffect(() => {
    void load();
  }, [load]);

  useSetHeaderActions(
    <div className="flex gap-2">
      <DashboardToolbarButton
        onClick={() => {
          setSyncing(true);
          operationsApi.dashboardSync().then(() => load()).catch(toastApiError).finally(() => setSyncing(false));
        }}
      >
        {syncing ? "Syncing…" : "Run sync"}
      </DashboardToolbarButton>
      <DashboardToolbarButton variant="primary" onClick={() => router.push("/hr/payroll-review")}>
        Generate payroll
      </DashboardToolbarButton>
    </div>,
    [syncing, load, router],
  );

  if (!d) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center bg-[#09090B]">
        <BrandLoader label="Loading dashboard" />
      </div>
    );
  }
  const { ops, hr, safety, crm, fleet } = d;

  const exceptions: Array<{ text: string; tag: string; tone: "red" | "amber" | "grey"; href: string }> = [];
  if (ops) {
    if (ops.blockers.missingRequiredDocs.count) exceptions.push({ text: `${ops.blockers.missingRequiredDocs.count} work orders missing required docs · blocks payroll`, tag: "Safety", tone: "red", href: "/safety/compliance-documents" });
    if (ops.ticketMatch.under) exceptions.push({ text: `${ops.ticketMatch.under} tickets under-billed · site hours not billed`, tag: "Billing", tone: "red", href: "/operations/work-orders" });
    if (ops.blockers.missingSalesTicket.workOrders) exceptions.push({ text: `${ops.blockers.missingSalesTicket.workOrders} work orders missing ticket`, tag: "Operations", tone: "grey", href: "/operations/work-orders" });
  }
  if (fleet) {
    const cal = fleet.calibrationExpiring.length;
    if (cal) exceptions.push({ text: `${cal} equipment need calibration`, tag: "Fleet", tone: "grey", href: "/fleet/calibration" });
  }
  if (safety?.blocked.length) exceptions.unshift({ text: `${safety.blocked.length} technicians blocked at the gate · JSA or permit incomplete`, tag: "Safety", tone: "red", href: "/safety/permits" });

  const cyc = ops?.cycle;
  const crmQ = crm?.quotes;
  const qMax = Math.max(1, crmQ?.draft ?? 0, crmQ?.sent ?? 0, crmQ?.approved ?? 0, crmQ?.converted ?? 0, crmQ?.expired ?? 0);
  const flow = ops ? [
    ["To dispatch", ops.dispatch.toDispatch, "#A1A1AA"],
    ["Posted", ops.dispatch.posted, "#A1A1AA"],
    ["Declined", ops.dispatch.declined, "#A1A1AA"],
    ["Ready to start", ops.dispatch.readyToStart, "#A1A1AA"],
    ["No ticket", ops.blockers.missingSalesTicket.workOrders, RED],
  ] as const : [];
  const fMax = Math.max(1, ...flow.map((f) => f[1]));
  const sync = ops?.mobileSync;
  const crew = ops?.liveCrew;

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <section>
        <SectionHead title="This cycle" href="/operations/billing" action="View full financials" />
        <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard title="Unbilled" value={ops ? money(ops.unbilled.value) : "—"} meta={ops ? `${ops.unbilled.unbilledHours.toFixed(1)}h · ${ops.unbilled.unbilledPct}% of worked${ops.unbilled.valueIsEstimate ? " (est.)" : ""}` : undefined} />
          <StatCard title="Approved billing" value={ops ? money(ops.netsuite.value) : "—"} meta={ops ? `${ops.unbilled.billedHours.toFixed(0)}h · ${ops.ticketMatch.matchedPct}% matched` : undefined} />
          <StatCard title="Gross payroll" value={hr ? money(hr.gross.total) : "—"} meta={hr ? `${hr.gross.hours.toFixed(1)}h · ${hr.gross.techs} techs` : undefined} />
          <StatCard title="Open pipeline" value={crm ? k(crm.quotes.openPipeline) : "—"} meta={crm ? `${crm.quotes.draft + crm.quotes.sent + crm.quotes.approved} quotes · ${crm.sales.thisWeek} sales this week` : undefined} />
        </div>
      </section>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)]">
        <div className="space-y-5">
          {cyc ? (
            <section>
              <SectionHead title="Payroll" href="/hr/payroll-review" action="Manage payroll" />
              <DashboardPanel className="space-y-3 p-4">
                <div className="flex items-end justify-between">
                  <div>
                    <p className="font-sans text-[12px] uppercase text-[#71717B]">Locks in</p>
                    <p className="font-sans text-[20px] uppercase leading-7 text-[#E4E4E7]">{cyc.lockIn}</p>
                  </div>
                  <p className="font-sans text-[12px] uppercase text-[#71717B]">Day {cyc.day}/{cyc.totalDays}</p>
                </div>
                <SegBar height={14} parts={[{ value: cyc.approved, color: GREEN }, { value: cyc.notReady, color: AMBER }, { value: cyc.blocked, color: RED }]} />
                <div className="flex items-center justify-between">
                  <Legend items={[{ color: GREEN, label: `${cyc.approved} approved` }, { color: AMBER, label: `${cyc.notReady} WOs not ready` }, { color: RED, label: `${cyc.blocked} blocked` }]} />
                  <span className="font-sans text-[12px] uppercase text-[#71717B]">{cyc.total} total</span>
                </div>
              </DashboardPanel>
            </section>
          ) : null}

          {ops ? (
            <section>
              <SectionHead title="Unbilled hours" href="/operations/billing" action="View billing" />
              <DashboardPanel className="space-y-3 p-4">
                {[
                  ["Worked", ops.unbilled.workedHours, GREEN],
                  ["Billed", ops.unbilled.billedHours, AMBER],
                  ["Unbilled", ops.unbilled.unbilledHours, RED],
                ].map(([label, v, c]) => (
                  <Bar key={label as string} label={label as string} value={Math.round((v as number) * 10) / 10} max={Math.max(1, ops.unbilled.workedHours)} color={c as string} />
                ))}
                <p className="font-sans text-[11px] uppercase text-[#71717B]">Current cycle only · per-cycle history not stored yet</p>
              </DashboardPanel>
            </section>
          ) : null}

          <section>
            <SectionHead title="Exception queue" href="/operations/work-orders" action="View all" />
            <DashboardPanel className="divide-y-[0.5px] divide-[#27272A]">
              {exceptions.length === 0 ? (
                <p className="p-4 font-sans text-[12px] uppercase text-[#71717B]">No open exceptions.</p>
              ) : (
                exceptions.map((e) => (
                  <Link key={e.text} href={e.href} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-[#27272A]/40">
                    <span className="flex min-w-0 items-center gap-2 font-sans text-[12px] uppercase text-[#71717B]">
                      <span className="truncate">{e.text}</span>
                      <Pill tone={e.tone}>{e.tag}</Pill>
                    </span>
                    <span className="text-[#71717B]">›</span>
                  </Link>
                ))
              )}
            </DashboardPanel>
          </section>

          {crew ? (
            <section>
              <SectionHead title="Live crew" href="/operations/dispatch" action="View crew" />
              <DashboardPanel className="space-y-3 p-4">
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                  {[["Clocked in", crew.clockedIn, GREEN], ["Blocked", crew.blocked, RED], ["Unsynced", crew.unsynced, AMBER], ["On call", crew.onCall, BLUE], ["Standby", crew.standby, GREY]].map(([l, v, c]) => (
                    <div key={l as string} className="rounded-[8px] border-[0.5px] border-[#27272A] p-3 text-center">
                      <p className="font-sans text-[20px] leading-7" style={{ color: c as string }}>{v as number}</p>
                      <p className="font-sans text-[11px] uppercase text-[#71717B]">{l as string}</p>
                    </div>
                  ))}
                </div>
                {crew.blockedNames.length ? <p className="font-sans text-[12px] uppercase text-[#71717B]">Blocked: <span className="text-[#E4E4E7]">{crew.blockedNames.join(" · ")}</span></p> : null}
              </DashboardPanel>
            </section>
          ) : null}

          {safety ? (
            <section>
              <SectionHead title="Reports due" href="/reports" action="View reports" />
              <DashboardPanel className="divide-y-[0.5px] divide-[#27272A]">
                {safety.reports.map((r) => (
                  <div key={r.name} className="flex items-center justify-between gap-3 px-4 py-3 font-sans text-[12px] uppercase">
                    <span className="flex items-center gap-2 text-[#71717B]">{r.name} <Pill tone={r.status.includes("FAILED") || r.status.includes("NOT") ? "red" : "grey"}>{r.status}</Pill></span>
                    <span className="text-[#71717B]">{r.to} · Due {r.due}</span>
                  </div>
                ))}
              </DashboardPanel>
            </section>
          ) : null}
        </div>

        <div className="space-y-5">
          {safety ? (
            <section>
              <SectionHead title="Safety record" href="/safety" action="View safety" />
              <DashboardPanel className="px-4 py-2">
                <Row label="Days · no recordable" value={safety.record.daysSince} />
                <Row label="TRIR" value={safety.record.trir} />
                <Row label="Blocked now" value={safety.blocked.length} tone={safety.blocked.length ? RED : undefined} />
              </DashboardPanel>
            </section>
          ) : null}

          {fleet ? (
            <section>
              <SectionHead title="Fleet" href="/fleet" action="View fleet dash" />
              <DashboardPanel className="px-4 py-2">
                {fleet.stats.slice(0, 5).map((s) => (
                  <Row key={s.title} label={s.title} value={s.value} />
                ))}
              </DashboardPanel>
            </section>
          ) : null}

          {sync ? (
            <section>
              <SectionHead title="Mobile sync" href="/operations/mobile-sync" action="Sync details" />
              <DashboardPanel className="space-y-2 p-4">
                <div className="grid grid-cols-4 gap-2 text-center">
                  {[["Up to date", sync.upToDate, GREEN], ["Failed", sync.failed, RED], ["Queued", sync.queued, AMBER], ["Offline", sync.offline, "#A1A1AA"]].map(([l, v, c]) => (
                    <div key={l as string}>
                      <p className="font-sans text-[20px] leading-7" style={{ color: c as string }}>{v as number}</p>
                      <p className="font-sans text-[11px] uppercase text-[#71717B]">{l as string}</p>
                    </div>
                  ))}
                </div>
                {sync.attention.map((a) => <Row key={a.who} label={a.who} value={a.detail} />)}
              </DashboardPanel>
            </section>
          ) : null}

          {ops ? (
            <section>
              <SectionHead title="Job flow" href="/operations/work-orders" action="View operations" />
              <DashboardPanel className="px-4 py-2">
                {flow.map(([l, v, c]) => <Bar key={l} label={l} value={v} max={fMax} color={c} />)}
              </DashboardPanel>
            </section>
          ) : null}

          {crmQ ? (
            <section>
              <SectionHead title="Quote pipeline" href="/crm/quotes" action="View CRM" />
              <DashboardPanel className="px-4 py-2">
                <Bar label="Draft" value={crmQ.draft} max={qMax} color="#A1A1AA" />
                <Bar label="Sent" value={crmQ.sent} max={qMax} color="#A1A1AA" />
                <Bar label="Approved" value={crmQ.approved} max={qMax} color="#A1A1AA" />
                <Bar label="Won" value={crmQ.converted} max={qMax} color="#A1A1AA" />
                <Bar label="Expired" value={crmQ.expired} max={qMax} color={RED} />
              </DashboardPanel>
            </section>
          ) : null}
        </div>
      </div>
    </div>
  );
}
