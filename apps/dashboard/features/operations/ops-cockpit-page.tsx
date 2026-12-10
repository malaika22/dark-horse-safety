"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { DashboardPanel, DashboardToolbarButton } from "@dark-horse-safety/ui";
import { operationsApi, type OpsCockpit } from "@/lib/operations-api";
import { toastApiError } from "@/lib/toast";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { BrandLoader } from "@/features/loading/brand-loader";

/** Operations → Dashboard (Figma "Operations · Dashboard", node 98013:84481). */

const GREEN = "#05DF72";
const RED = "#FB2C36";
const AMBER = "#FF8904";
const GREY = "#3F3F46";

const money = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

function SectionHead({ title, href, action }: { title: string; href?: string; action?: string }) {
  return (
    <div className="mb-2 flex items-center justify-between">
      <h2 className="font-sans text-[12px] uppercase leading-4 text-[#71717B]">{title}</h2>
      {href && action ? (
        <Link href={href} className="font-sans text-[12px] uppercase leading-4 text-[#E4E4E7] hover:text-white">
          {action} ↗
        </Link>
      ) : null}
    </div>
  );
}

function Dot({ color }: { color: string }) {
  return <span className="inline-block size-1.5 rounded-full" style={{ background: color }} />;
}

function Legend({ items }: { items: Array<{ color: string; label: string }> }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      {items.map((i) => (
        <span key={i.label} className="flex items-center gap-1.5 font-sans text-[12px] uppercase leading-4 text-[#71717B]">
          <Dot color={i.color} />
          {i.label}
        </span>
      ))}
    </div>
  );
}

function SegBar({ parts, height = 6 }: { parts: Array<{ value: number; color: string }>; height?: number }) {
  const total = parts.reduce((a, p) => a + p.value, 0);
  return (
    <div className="flex w-full gap-0.5 overflow-hidden rounded-full" style={{ height }}>
      {total === 0 ? (
        <div className="w-full" style={{ background: GREY }} />
      ) : (
        parts
          .filter((p) => p.value > 0)
          .map((p, i) => <div key={i} style={{ width: `${(p.value / total) * 100}%`, background: p.color }} />)
      )}
    </div>
  );
}

function Ticks({ approved, notReady, blocked }: { approved: number; notReady: number; blocked: number }) {
  const total = approved + notReady + blocked;
  const N = 80;
  const a = total ? Math.round((approved / total) * N) : 0;
  const b = total ? Math.round((blocked / total) * N) : 0;
  const n = total ? Math.max(0, N - a - b) : 0;
  const cells = [
    ...Array<string>(a).fill(GREEN),
    ...Array<string>(n).fill(AMBER),
    ...Array<string>(b).fill(RED),
  ];
  while (cells.length < N) cells.push(GREY);
  return (
    <div className="flex h-4 w-full gap-[2px]">
      {cells.slice(0, N).map((c, i) => (
        <span key={i} className="h-full flex-1 rounded-[1px]" style={{ background: c }} />
      ))}
    </div>
  );
}

function Row({ icon, label, value, tone }: { icon?: string; label: string; value: React.ReactNode; tone?: string }) {
  return (
    <div className="flex items-center justify-between py-1.5">
      <span className="flex items-center gap-2 font-sans text-[12px] uppercase leading-4 text-[#71717B]">
        {icon ? <span aria-hidden>{icon}</span> : null}
        {label}
      </span>
      <span className="font-sans text-[13px] uppercase leading-5" style={{ color: tone ?? "#E4E4E7" }}>
        {value}
      </span>
    </div>
  );
}

function BlockerCard({ title, count, meta, red = true }: { title: string; count: number; meta: string; red?: boolean }) {
  return (
    <DashboardPanel className="p-4">
      <p className="font-sans text-[12px] uppercase leading-4 text-[#E4E4E7]">{title}</p>
      <p className="mt-1 font-sans text-[20px] leading-7" style={{ color: count > 0 && red ? RED : "#E4E4E7" }}>
        {count}
      </p>
      <p className="mt-1 font-sans text-[12px] uppercase leading-4 text-[#71717B]">{meta}</p>
    </DashboardPanel>
  );
}

function CrewStat({ n, label, color }: { n: number; label: string; color: string }) {
  return (
    <div className="flex flex-col items-center gap-1.5">
      <span className="flex size-10 items-center justify-center rounded-full border-[0.5px]" style={{ borderColor: color, color }}>
        ●
      </span>
      <span className="font-sans text-[13px] leading-5 text-[#E4E4E7]">{n}</span>
      <span className="font-sans text-[12px] uppercase leading-4 text-[#71717B]">{label}</span>
    </div>
  );
}

export function OpsCockpitPage() {
  const router = useRouter();
  const [d, setD] = React.useState<OpsCockpit | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [reload, setReload] = React.useState(0);

  useSetHeaderActions(
    <div className="flex flex-wrap items-center gap-2">
      <DashboardToolbarButton onClick={() => router.push("/operations/netsuite")}>Export to NetSuite</DashboardToolbarButton>
      <DashboardToolbarButton variant="primary" onClick={() => router.push("/operations/work-orders")}>
        Review Blockers
      </DashboardToolbarButton>
    </div>,
    [router],
  );

  React.useEffect(() => {
    let cancelled = false;
    setLoading(true);
    operationsApi
      .dashboardCockpit()
      .then((res) => !cancelled && setD(res.data))
      .catch((e) => {
        if (!cancelled) {
          toastApiError(e);
          setD(null);
        }
      })
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [reload]);

  if (loading && !d) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center bg-[#09090B]">
        <BrandLoader label="Loading operations dashboard" />
      </div>
    );
  }
  if (!d) {
    return (
      <div className="bg-[#09090B] p-5">
        <p className="mb-3 font-sans text-[13px] uppercase text-[#71717B]">Failed to load operations dashboard.</p>
        <DashboardToolbarButton onClick={() => setReload((k) => k + 1)}>Retry</DashboardToolbarButton>
      </div>
    );
  }

  const start = new Date(d.cycle.startDate).toLocaleDateString("en-US", { month: "short", day: "numeric" }).toUpperCase();
  const end = new Date(d.cycle.endDate).toLocaleDateString("en-US", { month: "short", day: "numeric" }).toUpperCase();
  const lockDate = new Date(d.cycle.endDate).toLocaleDateString("en-US", { month: "short", day: "numeric" }).toUpperCase();

  return (
    <div className="grid gap-5 overflow-x-hidden bg-[#09090B] p-5 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
      {/* ---------------- left column ---------------- */}
      <div className="space-y-5">
        <section>
          <SectionHead
            title={`Pay cycle ${String(d.cycle.cycleNumber).padStart(2, "0")} of ${d.cycle.cycleCount} · ${start} – ${end}`}
            href="/operations/work-orders"
            action="Review blockers"
          />
          <DashboardPanel className="space-y-3 p-4">
            <div className="flex items-end justify-between">
              <div>
                <p className="font-sans text-[12px] uppercase leading-4 text-[#71717B]">Locks in</p>
                <p className="font-sans text-[20px] uppercase leading-7 text-[#E4E4E7]">{d.cycle.lockIn}</p>
              </div>
              <p className="font-sans text-[12px] uppercase leading-4 text-[#E4E4E7]">
                Day {d.cycle.day}
                <span className="text-[#71717B]">/{d.cycle.totalDays}</span>
              </p>
            </div>
            <Ticks approved={d.cycle.approved} notReady={d.cycle.notReady} blocked={d.cycle.blocked} />
            <div className="flex items-center justify-between">
              <Legend
                items={[
                  { color: GREEN, label: `${d.cycle.approved} approved` },
                  { color: AMBER, label: `${d.cycle.notReady} WOs not ready` },
                  { color: RED, label: `${d.cycle.blocked} blocked` },
                ]}
              />
              <span className="font-sans text-[12px] uppercase text-[#71717B]">{d.cycle.total} total</span>
            </div>
          </DashboardPanel>
        </section>

        <section>
          <SectionHead title="Unbilled this cycle" href="/operations/billing" action="View billing" />
          <DashboardPanel className="space-y-3 p-4">
            <div className="flex items-center justify-between gap-3">
              <p className="font-sans text-[20px] leading-7 text-[#FB2C36]">
                {money(d.unbilled.value)}{" "}
                <span className="text-[12px] uppercase text-[#71717B]">
                  +{d.unbilled.unbilledHours.toFixed(1)}h unbilled{d.unbilled.valueIsEstimate ? " (est.)" : ""}
                </span>
              </p>
              {d.unbilled.ticketsNeedCorrection > 0 ? (
                <span className="rounded-[4px] bg-[#3B0A0D] px-2 py-0.5 font-sans text-[12px] uppercase text-[#FB2C36]">
                  {d.unbilled.ticketsNeedCorrection} tickets need correction
                </span>
              ) : null}
            </div>
            <SegBar parts={[{ value: d.unbilled.billedPct, color: GREEN }, { value: d.unbilled.unbilledPct, color: RED }]} />
            <div className="divide-y-[0.5px] divide-[#27272A]">
              <Row label={`Worked · ${d.unbilled.workedHours.toFixed(1)}h`} value={money(d.unbilled.workedValue)} />
              <Row label={`Billed · ${d.unbilled.billedHours.toFixed(1)}h`} value={money(d.unbilled.billedValue)} />
            </div>
            <Legend
              items={[
                { color: GREEN, label: `${d.unbilled.billedPct}% of worked hours billed` },
                { color: RED, label: `${d.unbilled.unbilledPct}% unbilled` },
              ]}
            />
          </DashboardPanel>
        </section>

        <section>
          <SectionHead title={`Payroll blockers · must clear before ${lockDate}`} href="/operations/work-orders" action="View all" />
          <div className="grid gap-5 sm:grid-cols-2">
            <BlockerCard title="Missing sales ticket" count={d.blockers.missingSalesTicket.count} meta={`Blocks payroll · ${d.blockers.missingSalesTicket.workOrders} work orders`} />
            <BlockerCard title="Missing required docs" count={d.blockers.missingRequiredDocs.count} meta="Blocks payroll · forms not completed" />
            <BlockerCard title="PO missing" count={d.blockers.poMissing.count} meta="Not ready · customer PO required" />
            <BlockerCard title="Time edits pending" count={d.blockers.timeEditsPending.count} meta="Not ready · supervisor approval" red={false} />
          </div>
        </section>

        <section>
          <SectionHead title={`Live crew · ${d.liveCrew.total} technicians`} href="/hr/time-entries" action="View crew" />
          <DashboardPanel>
            <div className="grid grid-cols-5 gap-2 p-4">
              <CrewStat n={d.liveCrew.clockedIn} label="Clocked in" color={GREEN} />
              <CrewStat n={d.liveCrew.standby} label="Standby" color="#71717B" />
              <CrewStat n={d.liveCrew.onCall} label="On call" color="#3B82F6" />
              <CrewStat n={d.liveCrew.blocked} label="Blocked" color={RED} />
              <CrewStat n={d.liveCrew.unsynced} label="Unsynced" color={AMBER} />
            </div>
            <div className="border-t-[0.5px] border-[#27272A] px-4 py-2">
              <Row label="Blocked · JSA or permit incomplete" value={d.liveCrew.blockedNames.join(" · ") || "—"} tone={RED} />
              <Row label="Unsynced devices" value={d.liveCrew.unsyncedNames.join(" · ") || "—"} tone={AMBER} />
            </div>
          </DashboardPanel>
        </section>

        <section>
          <SectionHead title="Tech request queues" href="/operations/additional-form-requests" action="View all requests" />
          <DashboardPanel className="divide-y-[0.5px] divide-[#27272A]">
            {[
              { t: "Additional form requests", s: `${d.techRequests.additionalForms} pending`, n: d.techRequests.additionalForms, href: "/operations/additional-form-requests", c: RED },
              { t: "Form correction requests", s: `${d.techRequests.formCorrections} awaiting review`, n: d.techRequests.formCorrections, href: "/operations/form-corrections", c: AMBER },
              { t: "GPS flag explanations", s: `${d.techRequests.gpsFlags} awaiting supervisor`, n: d.techRequests.gpsFlags, href: "/hr/gps-flag-review", c: "#71717B" },
            ].map((r) => (
              <Link key={r.t} href={r.href} className="flex items-center justify-between gap-3 p-4 hover:bg-[#27272A]/40">
                <div>
                  <p className="font-sans text-[13px] uppercase leading-5 text-[#E4E4E7]">{r.t}</p>
                  <p className="font-sans text-[12px] uppercase leading-4 text-[#71717B]">{r.s}</p>
                </div>
                <span className="flex size-5 items-center justify-center rounded-full font-sans text-[11px]" style={{ background: `${r.c}33`, color: r.c }}>
                  {r.n}
                </span>
              </Link>
            ))}
          </DashboardPanel>
        </section>
      </div>

      {/* ---------------- right column ---------------- */}
      <div className="space-y-5">
        <section>
          <SectionHead title="Sales ticket match" href="/operations/sales-tickets" action="View tickets" />
          <DashboardPanel className="space-y-3 p-4">
            <p className="font-sans text-[20px] leading-7 text-[#E4E4E7]">
              {d.ticketMatch.matchedPct}%{" "}
              <span className="text-[12px] uppercase text-[#71717B]">
                {d.ticketMatch.matched} of {d.ticketMatch.total} matched
              </span>
            </p>
            <SegBar parts={[{ value: d.ticketMatch.matched, color: GREEN }, { value: d.ticketMatch.under, color: RED }, { value: d.ticketMatch.over, color: AMBER }, { value: d.ticketMatch.missing, color: GREY }]} />
            <Legend items={[{ color: RED, label: `${d.ticketMatch.under} under` }, { color: AMBER, label: `${d.ticketMatch.over} over` }, { color: GREY, label: `${d.ticketMatch.missing} missing data` }]} />
          </DashboardPanel>
        </section>

        <section>
          <SectionHead title="Dispatch" href="/operations/dispatch" action="Open calendar" />
          <DashboardPanel className="divide-y-[0.5px] divide-[#27272A] px-4 py-1">
            <Row label="To dispatch" value={d.dispatch.toDispatch} />
            <Row label="Posted · awaiting response" value={d.dispatch.posted} tone={AMBER} />
            <Row label="Declined · needs reassign" value={d.dispatch.declined} tone={RED} />
            <Row label="Ready to start" value={d.dispatch.readyToStart} tone={GREEN} />
          </DashboardPanel>
        </section>

        <section>
          <SectionHead title="NetSuite handoff" href="/operations/netsuite" action="View handoff" />
          <DashboardPanel className="space-y-3 p-4">
            <p className="font-sans text-[20px] leading-7 text-[#E4E4E7]">
              {money(d.netsuite.value)}{" "}
              <span className="text-[12px] uppercase text-[#71717B]">{d.netsuite.tickets} tickets this cycle</span>
            </p>
            <SegBar parts={[{ value: d.netsuite.approved, color: GREEN }, { value: d.netsuite.pending, color: AMBER }, { value: d.netsuite.returned, color: RED }]} />
            <Legend items={[{ color: GREEN, label: `${d.netsuite.approved} approved` }, { color: AMBER, label: `${d.netsuite.pending} pending` }, { color: RED, label: `${d.netsuite.returned} returned` }]} />
            <div className="border-t-[0.5px] border-[#27272A] pt-2">
              <Row label="Held until corrections clear" value={`${d.netsuite.heldUntilCorrections} tickets`} tone={AMBER} />
            </div>
          </DashboardPanel>
        </section>

        <section>
          <SectionHead title="Mobile sync" href="/settings/mobile-sync" action="Sync details" />
          <DashboardPanel>
            <div className="grid grid-cols-4 gap-2 p-4">
              <CrewStat n={d.mobileSync.upToDate} label="Up to date" color={GREEN} />
              <CrewStat n={d.mobileSync.failed} label="Failed" color={RED} />
              <CrewStat n={d.mobileSync.queued} label="Queued" color={AMBER} />
              <CrewStat n={d.mobileSync.offline} label="Offline" color="#71717B" />
            </div>
            {d.mobileSync.attention.length > 0 ? (
              <div className="border-t-[0.5px] border-[#27272A] px-4 py-2">
                {d.mobileSync.attention.map((a) => (
                  <Row key={a.who} label={a.who} value={a.detail} />
                ))}
              </div>
            ) : null}
          </DashboardPanel>
        </section>
      </div>
    </div>
  );
}
