"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { DashboardPanel, DashboardToolbarButton } from "@dark-horse-safety/ui";
import {
  Alert02Icon,
  ArrowRight01Icon,
  Audit02Icon,
  Calendar03Icon,
  Cancel01Icon,
  ChampionIcon,
  CheckmarkCircle02Icon,
  Clock04Icon,
  FilterIcon,
  HelpCircleIcon,
  InvoiceIcon,
  LicenseDraftIcon,
  Loading03Icon,
  Mailbox01Icon,
  MinusSignCircleIcon,
  SentIcon,
  Shield01Icon,
  SmartPhone01Icon,
  TruckDeliveryIcon,
  TruckIcon,
  ViewIcon,
  Wallet01Icon,
  WifiOff01Icon,
  Wrench01Icon,
} from "@hugeicons/core-free-icons";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { PageLoader } from "@/features/loading/brand-loader";
import { crmApi, type CrmDashboardOverview } from "@/lib/crm-api";
import { fleetApi, type FleetDashboardOverview } from "@/lib/fleet-api";
import { hrApi, type HrCockpit } from "@/lib/hr-api";
import { operationsApi, type OpsCockpit } from "@/lib/operations-api";
import { safetyRecordsApi, type SafetyDashboard } from "@/lib/safety-records-api";
import { toastApiError } from "@/lib/toast";
import {
  AMBER,
  BLUE,
  BarRow,
  GREEN,
  Icon,
  Legend,
  Pill,
  RED,
  RingBadge,
  Row,
  SectionHead,
  StatCard,
  TickBar,
  money,
} from "./cockpit-ui";

/** Main Dashboard (Figma 1765:60229). Aggregates the module cockpits. */

type All = {
  ops: OpsCockpit | null;
  hr: HrCockpit | null;
  safety: SafetyDashboard | null;
  crm: CrmDashboardOverview | null;
  fleet: FleetDashboardOverview | null;
};

const k = (n: number) => (n >= 1_000_000 ? `$${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `$${Math.round(n / 1000)}K` : money(n));

const OFF = "#71717B";

/** Figma fleet / sync rows sit in a card with 8px between rows. */
function RowsCard({ children }: { children: React.ReactNode }) {
  return <DashboardPanel className="flex flex-col px-4 py-2.5">{children}</DashboardPanel>;
}

function Avatar({ name, color }: { name: string; color: string }) {
  const initials = name
    .replace(/[^A-Za-z .]/g, "")
    .split(/[ .]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0])
    .join("")
    .toUpperCase();
  return (
    <div className="flex min-w-0 flex-1 flex-col items-center gap-2">
      <span className="relative flex size-10 items-center justify-center rounded-full border-[0.5px] border-[#27272A] bg-[#27272A] font-sans text-[12px] uppercase text-[#E4E4E7]">
        {initials}
        <span
          className="absolute right-1 top-[31px] size-2 rounded-full border border-[#18181B]"
          style={{ background: color }}
        />
      </span>
      <span className="w-[61px] truncate text-center font-sans text-[13px] uppercase leading-5 text-[#E4E4E7]">{name}</span>
    </div>
  );
}

export function MainDashboardPage() {
  const router = useRouter();
  const [d, setD] = React.useState<All | null>(null);
  const [syncing, setSyncing] = React.useState(false);
  const [lastSync, setLastSync] = React.useState<string | null>(null);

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
    operationsApi.dashboardOverview().then((r) => setLastSync(r.data.lastSyncLabel)).catch(() => undefined);
  }, []);
  React.useEffect(() => {
    void load();
  }, [load]);

  // Figma header: "Last synced …" · bell (order-1, from the shell) · Run sync · Generate payroll
  useSetHeaderActions(
    <>
      {lastSync ? (
        <span className="order-0 hidden whitespace-nowrap font-sans text-[13px] uppercase leading-5 text-[#E4E4E7] md:inline">
          Last synced {lastSync.replace(/^last sync(ed)?( update)?\s*/i, "")}
        </span>
      ) : null}
      <div className="order-2 flex gap-2">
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
      </div>
    </>,
    [syncing, load, router, lastSync],
  );

  if (!d) {
    return (
      <PageLoader label="Loading dashboard" />
    );
  }
  const { ops, hr, safety, crm, fleet } = d;

  const exceptions: Array<{ text: string; tag: string; tone: "red" | "amber" | "grey"; href: string }> = [];
  if (ops) {
    if (ops.blockers.missingRequiredDocs.count) exceptions.push({ text: `${ops.blockers.missingRequiredDocs.count} work orders this cycle with no forms • blocks payroll`, tag: "Safety", tone: "red", href: "/safety/compliance-documents" });
    if (ops.ticketMatch.under) exceptions.push({ text: `${ops.ticketMatch.under} tickets under-billed • site hours not billed`, tag: "Billing", tone: "red", href: "/operations/billing" });
    if (ops.blockers.missingSalesTicket.workOrders) exceptions.push({ text: `${ops.blockers.missingSalesTicket.workOrders} work orders missing ticket`, tag: "Operations", tone: "grey", href: "/operations/work-orders" });
  }
  if (fleet) {
    // Same count as the Assets screen (expired, failed or due soon), not the first 5 listed.
    const cal = fleet.calibrationDueCount ?? fleet.calibrationExpiring.length;
    if (cal) exceptions.push({ text: `${cal} equipment need calibration`, tag: "Fleet", tone: "grey", href: "/fleet/calibration" });
  }
  if (safety?.blocked.length) exceptions.unshift({ text: `${safety.blocked.length} technicians blocked at the gate • JSA or permit incomplete`, tag: "Safety", tone: "red", href: "/safety/permits" });

  const cyc = ops?.cycle;
  const crmQ = crm?.quotes;
  const qMax = Math.max(1, crmQ?.draft ?? 0, crmQ?.sent ?? 0, crmQ?.approved ?? 0, crmQ?.converted ?? 0, crmQ?.expired ?? 0);
  const flow = ops
    ? ([
        ["To dispatch", ops.dispatch.toDispatch, TruckDeliveryIcon, false],
        ["Posted", ops.dispatch.posted, Mailbox01Icon, false],
        ["Ready to start", ops.dispatch.readyToStart, Loading03Icon, false],
        ["Declined", ops.dispatch.declined, ViewIcon, false],
        ["No ticket", ops.blockers.missingSalesTicket.workOrders, Cancel01Icon, true],
      ] as const)
    : [];
  const fMax = Math.max(1, ...flow.map((f) => f[1]));
  const sync = ops?.mobileSync;
  const crew = ops?.liveCrew;
  const crewPeople = crew
    ? [
        ...crew.blockedNames.map((n) => ({ name: n, color: RED })),
        ...crew.unsyncedNames.filter((n) => !crew.blockedNames.includes(n)).map((n) => ({ name: n, color: AMBER })),
      ].slice(0, 8)
    : [];
  const crewMore = crew ? crew.blockedNames.length + crew.unsyncedNames.length - crewPeople.length : 0;

  // Ring colour is the truck's readiness score; the caption says the score, not a guessed reason.
  const truckTone = { success: GREEN, warning: AMBER, error: RED } as const;
  const fleetIcon = (title: string) =>
    /truck/i.test(title) ? TruckIcon : /equip|asset/i.test(title) ? Wrench01Icon : /audit|review/i.test(title) ? Audit02Icon : HelpCircleIcon;

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <section>
        <SectionHead title="This cycle" href="/operations/billing" action="View full financials" />
        <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard
            title="Unbilled"
            icon={InvoiceIcon}
            value={ops && ops.unbilled.workedHours > 0 ? money(ops.unbilled.value) : "—"}
            meta={ops ? (ops.unbilled.workedHours > 0 ? `${ops.unbilled.unbilledHours.toFixed(1)}h • ${ops.unbilled.unbilledPct}% of worked${ops.unbilled.valueIsEstimate ? " (est.)" : ""}` : "No timesheet hours this cycle") : undefined}
          />
          <StatCard
            title="Approved billing"
            icon={CheckmarkCircle02Icon}
            value={ops ? money(ops.netsuite.value) : "—"}
            meta={ops ? `${ops.unbilled.billedHours.toFixed(0)}h • ${ops.ticketMatch.matchedPct}% of WOs have a ticket` : undefined}
          />
          <StatCard
            title="Gross payroll"
            icon={Wallet01Icon}
            value={hr?.gross ? money(hr.gross.total) : "—"}
            meta={hr?.gross ? `${hr.gross.hours.toFixed(1)}h • ${hr.gross.techs} techs${hr.gross.cycleCode ? ` • cycle ${hr.gross.cycleCode}${hr.gross.source === "PAY_CHECKS" ? " pay checks" : ""}` : ""}` : hr ? "Admins only" : undefined}
          />
          <StatCard
            title="Open pipeline"
            icon={FilterIcon}
            value={crm ? k(crm.quotes.openPipeline) : "—"}
            meta={crm ? `${crm.quotes.draft + crm.quotes.sent + crm.quotes.approved} quotes • ${crm.sales.thisWeek} sales this week` : undefined}
          />
        </div>
      </section>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,744fr)_minmax(0,380fr)]">
        <div className="space-y-5">
          {cyc ? (
            <section>
              <SectionHead title="Payroll" href="/hr/payroll-review" action="Manage payroll" />
              <DashboardPanel className="flex flex-col gap-3 px-4 py-3.5">
                <div className="flex items-end justify-between">
                  <div>
                    <p className="font-sans text-[13px] uppercase leading-5 text-[#71717B]">Locks in</p>
                    <p className="font-sans text-[20px] font-[450] uppercase leading-7 tracking-[-0.01em] text-[#E4E4E7]">{cyc.lockIn}</p>
                  </div>
                  <p className="font-sans text-[13px] uppercase leading-5 text-[#E4E4E7]">
                    Day {cyc.day}
                    <span className="text-[#71717B]">/{cyc.totalDays}</span>
                  </p>
                </div>
                <TickBar parts={[{ value: cyc.approved, color: GREEN }, { value: cyc.notReady, color: AMBER }, { value: cyc.blocked, color: RED }]} />
                <div className="flex items-center justify-between">
                  <Legend items={[{ color: GREEN, label: `${cyc.approved} approved` }, { color: AMBER, label: `${cyc.notReady} WOs not ready` }, { color: RED, label: `${cyc.blocked} blocked` }]} />
                  <span className="font-sans text-[12px] uppercase leading-4 text-[#71717B]">{cyc.total} total</span>
                </div>
              </DashboardPanel>
            </section>
          ) : null}

          {ops ? (
            <section>
              <SectionHead title="Unbilled hours" href="/operations/billing" action="View billing" />
              <DashboardPanel className="flex flex-col gap-2 px-4 py-3.5">
                {/* No timesheet hours in the cycle: worked and unbilled are unknown, not 0. */}
                <BarRow label="Worked" value={ops.unbilled.workedHours > 0 ? Math.round(ops.unbilled.workedHours * 10) / 10 : "—"} max={Math.max(1, ops.unbilled.workedHours, ops.unbilled.billedHours)} />
                <BarRow label="Billed" value={Math.round(ops.unbilled.billedHours * 10) / 10} max={Math.max(1, ops.unbilled.workedHours, ops.unbilled.billedHours)} />
                <BarRow label="Unbilled" value={ops.unbilled.workedHours > 0 ? Math.round(ops.unbilled.unbilledHours * 10) / 10 : "—"} max={Math.max(1, ops.unbilled.workedHours, ops.unbilled.billedHours)} danger />
                <div className="mt-1 flex items-center justify-between border-t-[0.5px] border-[#27272A] pt-3">
                  {ops.unbilled.workedHours > 0 ? (
                    <Legend items={[{ color: RED, label: `${ops.ticketMatch.under} underbilled` }, { color: AMBER, label: `${ops.ticketMatch.over} overbilled` }]} />
                  ) : (
                    <span className="font-sans text-[12px] uppercase leading-4 text-[#71717B]">No timesheet hours this cycle</span>
                  )}
                  <span className="font-sans text-[12px] uppercase leading-4 text-[#71717B]">Current cycle</span>
                </div>
              </DashboardPanel>
            </section>
          ) : null}

          <section>
            <SectionHead title="Exception queue" href="/operations/work-orders" action="View all" />
            <DashboardPanel className="overflow-hidden">
              {exceptions.length === 0 ? (
                <p className="px-4 py-3 font-sans text-[13px] uppercase leading-5 text-[#71717B]">No open exceptions.</p>
              ) : (
                exceptions.map((e) => (
                  <Link
                    key={e.text}
                    href={e.href}
                    className="flex items-center gap-2.5 border-b-[0.5px] border-[#27272A] px-4 py-3 last:border-b-0 hover:bg-[#27272A]/40"
                  >
                    <span className="flex min-w-0 flex-1 items-center gap-2 font-sans text-[13px] uppercase leading-5 text-[#71717B]">
                      <span className="truncate">{e.text}</span>
                      <Pill tone={e.tone}>{e.tag}</Pill>
                    </span>
                    <Icon icon={ArrowRight01Icon} color="#71717B" />
                  </Link>
                ))
              )}
            </DashboardPanel>
          </section>

          {crew ? (
            <section>
              <SectionHead title="Live crew" href="/operations/dispatch" action={crewMore > 0 ? `View +${crewMore} more` : "View crew"} />
              <DashboardPanel className="overflow-hidden">
                <div className="flex gap-3.5 px-4 py-3.5">
                  {crewPeople.length ? (
                    crewPeople.map((p) => <Avatar key={p.name} name={p.name} color={p.color} />)
                  ) : (
                    <p className="font-sans text-[13px] uppercase leading-5 text-[#71717B]">
                      {crew.clockedIn} clocked in • {crew.onCall} on call • {crew.standby} off
                    </p>
                  )}
                </div>
                <div className="border-t-[0.5px] border-[#27272A] px-4 py-3">
                  <Legend
                    items={[
                      { color: GREEN, label: `${crew.clockedIn} clocked in` },
                      { color: RED, label: `${crew.blocked} blocked` },
                      { color: AMBER, label: `${crew.unsynced} offline` },
                      { color: BLUE, label: `${crew.onCall} on call` },
                      { color: OFF, label: `${crew.standby} off` },
                    ]}
                  />
                </div>
              </DashboardPanel>
            </section>
          ) : null}

          {safety ? (
            <section>
              <SectionHead title="Reports due" href="/reports" action="View reports" />
              <DashboardPanel className="overflow-hidden">
                {safety.reports.map((r) => (
                  <div
                    key={r.name}
                    className="flex items-center justify-between gap-3 border-b-[0.5px] border-[#27272A] px-4 py-3 font-sans text-[13px] uppercase leading-5 last:border-b-0"
                  >
                    <span className="flex min-w-0 items-center gap-2 text-[#71717B]">
                      <span className="truncate">{r.name}</span>
                      <Pill tone={r.status.includes("FAILED") ? "red" : "grey"}>{r.status}</Pill>
                    </span>
                    <span className="shrink-0 text-[#E4E4E7]">
                      {r.to} • Due {r.due}
                    </span>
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
              <RowsCard>
                <Row icon={Calendar03Icon} label="Days • no recordable" value={safety.record.daysSince ?? "—"} />
                <Row icon={Shield01Icon} label="TRIR" value={safety.record.trir} />
                <Row icon={MinusSignCircleIcon} label="Blocked now" value={safety.blocked.length} tone={safety.blocked.length ? RED : undefined} />
              </RowsCard>
            </section>
          ) : null}

          {fleet ? (
            <section>
              <SectionHead title="Fleet" href="/fleet" action="View fleet dash" />
              <DashboardPanel className="overflow-hidden">
                {fleet.truckReadiness.length ? (
                  <div className="flex justify-center gap-3.5 border-b-[0.5px] border-[#27272A] px-4 py-3.5">
                    {fleet.truckReadiness.slice(0, 4).map((t) => {
                      return <RingBadge key={t.truck} icon={TruckIcon} color={truckTone[t.tone]} title={t.truck} caption={`${t.percent}% ready`} />;
                    })}
                  </div>
                ) : null}
                <div className="flex flex-col px-4 py-2.5">
                  {fleet.stats.slice(0, 4).map((s) => (
                    <Row key={s.title} icon={fleetIcon(s.title)} label={s.title} value={s.value} />
                  ))}
                </div>
              </DashboardPanel>
            </section>
          ) : null}

          {sync ? (
            <section>
              <SectionHead title="Mobile sync" href="/settings/mobile-sync" action="Sync details" />
              <DashboardPanel className="overflow-hidden">
                <div className="flex justify-center gap-3.5 px-4 py-3.5">
                  <RingBadge icon={CheckmarkCircle02Icon} color={GREEN} title={sync.upToDate} caption="Up to date" />
                  <RingBadge icon={Alert02Icon} color={RED} title={sync.failed} caption="Failed" />
                  <RingBadge icon={Clock04Icon} color={AMBER} title={sync.queued} caption="Queued" />
                  <RingBadge icon={WifiOff01Icon} color={OFF} title={sync.offline} caption="Offline" />
                </div>
                {sync.attention.length ? (
                  <div className="flex flex-col border-t-[0.5px] border-[#27272A] px-4 py-2.5">
                    {sync.attention.map((a) => (
                      <Row key={a.who} icon={SmartPhone01Icon} label={a.who} value={a.detail} />
                    ))}
                  </div>
                ) : null}
              </DashboardPanel>
            </section>
          ) : null}

          {ops ? (
            <section>
              <SectionHead title="Job flow" href="/operations/work-orders" action="View operations" />
              <DashboardPanel className="flex flex-col gap-2 px-4 py-3.5">
                {flow.map(([l, v, icon, danger]) => (
                  <BarRow key={l} label={l} value={v} max={fMax} icon={icon} danger={danger} />
                ))}
              </DashboardPanel>
            </section>
          ) : null}

          {crmQ ? (
            <section>
              <SectionHead title="Quote pipeline" href="/crm/quotes" action="View CRM" />
              <DashboardPanel className="flex flex-col gap-2 px-4 py-3.5">
                <BarRow label="Draft" value={crmQ.draft} max={qMax} icon={LicenseDraftIcon} />
                <BarRow label="Sent" value={crmQ.sent} max={qMax} icon={SentIcon} />
                <BarRow label="Approved" value={crmQ.approved} max={qMax} icon={CheckmarkCircle02Icon} />
                <BarRow label="Won" value={crmQ.converted} max={qMax} icon={ChampionIcon} />
                <BarRow label="Expired" value={crmQ.expired} max={qMax} icon={Cancel01Icon} danger />
              </DashboardPanel>
            </section>
          ) : null}
        </div>
      </div>
    </div>
  );
}
