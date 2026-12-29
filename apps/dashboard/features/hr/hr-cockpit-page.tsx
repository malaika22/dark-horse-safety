"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { DashboardPanel, DashboardToolbarButton } from "@dark-horse-safety/ui";
import { hrApi, type HrCockpit } from "@/lib/hr-api";
import { toastApiError } from "@/lib/toast";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { Calendar03Icon, Clock01Icon, FileValidationIcon, Location01Icon, LockIcon, Time04Icon, UserAdd01Icon, UserGroupIcon } from "@hugeicons/core-free-icons";
import { PageLoader } from "@/features/loading/brand-loader";
import { AMBER, BLUE, GREEN, GREY, Legend, Pill, RED, Row, SectionHead, SegBar, StatCard, money, payLabel } from "@/features/dashboard/cockpit-ui";
import { CYCLE_URL_DEFAULTS, CycleHeading, cycleWords } from "@/features/dashboard/cycle-heading";
import { useUrlParams } from "@/lib/use-url-search";
import { formatYardDate, formatYardTime } from "@/lib/yard-time";

const hoursLabel = (h: number) => `${h.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}h`;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Employees & HR → Dashboard (Figma "Employees & HR · Dashboard", 98025:85252). */

function Bar({ label, pct, color }: { label: string; pct: number | null; color: string }) {
  return (
    <div className="flex items-center gap-3 py-1.5">
      <span className="w-[46%] font-sans text-[12px] uppercase leading-4 text-[#71717B]">{label}</span>
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#3F3F46]">
        <div className="h-full rounded-full" style={{ width: `${pct ?? 0}%`, background: color }} />
      </div>
      <span className="w-10 text-right font-sans text-[13px] uppercase text-[#E4E4E7]">{pct == null ? "—" : `${pct}%`}</span>
    </div>
  );
}

function IconRow({ title, sub, badge, tone }: { title: string; sub: string; badge?: string; tone: "red" | "amber" | "grey" }) {
  return (
    <div className="flex items-center gap-3 p-4">
      <span className="flex size-8 items-center justify-center rounded-full bg-[#27272A] text-[#71717B]">●</span>
      <div className="min-w-0 flex-1">
        <p className="truncate font-sans text-[13px] uppercase leading-5 text-[#E4E4E7]">{title}</p>
        <p className="font-sans text-[12px] uppercase leading-4 text-[#71717B]">{sub}</p>
      </div>
      {badge ? <Pill tone={tone}>{badge}</Pill> : null}
    </div>
  );
}

export function HrCockpitPage() {
  const router = useRouter();
  const [{ cycleId }, setUrl] = useUrlParams(CYCLE_URL_DEFAULTS);
  const [d, setD] = React.useState<HrCockpit | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [reload, setReload] = React.useState(0);

  // When this page's data was read, in yard time.
  const synced = d ? `${formatYardTime(d.syncedAt)} CT` : "";
  // Company gross payroll is admin-only: the API leaves it out for everyone else.
  const payAccess = Boolean(d?.gross);
  const payrollHref = cycleWords(d?.period).link("/hr/payroll-review");

  useSetHeaderActions(
    <>
      {d ? (
        <span className="order-0 hidden whitespace-nowrap font-sans text-[13px] uppercase leading-5 text-[#E4E4E7] md:inline">
          Loaded {synced}
        </span>
      ) : null}
      <div className="order-2 flex flex-wrap gap-2">
      {/* Short labels on a phone, as the main dashboard's header does, so the buttons fit beside the bell. */}
      {payAccess ? (
        <DashboardToolbarButton className="!px-2.5 sm:!px-3" onClick={() => router.push(payrollHref)}>
          <span className="hidden sm:inline">Open payroll review</span>
          <span className="sm:hidden">Payroll</span>
        </DashboardToolbarButton>
      ) : null}
      <DashboardToolbarButton variant="primary" className="!px-2.5 sm:!px-3" onClick={() => router.push("/hr/time-entries?status=PENDING")}>
        <span className="hidden sm:inline">Clear exceptions</span>
        <span className="sm:hidden">Exceptions</span>
      </DashboardToolbarButton>
      </div>
    </>,
    [router, synced, payAccess, payrollHref],
  );

  React.useEffect(() => {
    let cancelled = false;
    setLoading(true);
    hrApi
      .dashboardCockpit(cycleId || undefined)
      .then((r) => !cancelled && setD(r.data))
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
  }, [reload, cycleId]);

  if (loading && !d) {
    return (
      <PageLoader label="Loading HR dashboard" />
    );
  }
  if (!d) {
    return (
      <div className="bg-[#09090B] p-5">
        <p className="mb-3 font-sans text-[13px] uppercase text-[#71717B]">Failed to load HR dashboard.</p>
        <div className="flex gap-2">
          <DashboardToolbarButton onClick={() => setReload((k) => k + 1)}>Retry</DashboardToolbarButton>
          {cycleId ? <DashboardToolbarButton onClick={() => setUrl({ cycleId: "" })}>Latest cycle with data</DashboardToolbarButton> : null}
        </div>
      </div>
    );
  }

  const k = d.kpis;
  const { isCurrent, open, now, inCycle, dates, link } = cycleWords(d.period);
  const dd = d.decisionsDetail;
  const noEntries = d.cycle.latestEntryDay
    ? `No time entries ${dates ? `in ${dates}` : inCycle} · timesheets end ${formatYardDate(d.cycle.latestEntryDay)}`
    : `No time entries ${inCycle}`;

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      {/* KPI strip */}
      <section>
        <CycleHeading
          period={d.period}
          cycleId={cycleId}
          busy={loading}
          onPick={(id) => setUrl({ cycleId: id })}
          href={payAccess ? link("/hr/payroll-review") : undefined}
          action="Open payroll review"
        />
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard title={`Technicians${now}`} icon={UserGroupIcon} value={k.technicians} meta={`${k.blockedAtGate} blocked at the gate · ${k.leaving} leaving`} />
          <StatCard title="Compliance docs" icon={FileValidationIcon} value={k.docsPct == null ? "—" : `${k.docsPct}%`} tone={k.docsPct == null ? undefined : GREEN} meta={`${k.docsSubmitted} of ${k.docsRequired} ${k.docsUnit}`} />
          <StatCard title={`Awaiting your decision${now}`} icon={LockIcon} value={k.decisions} tone={AMBER} meta={`Across ${plural(k.queues, "queue", "queues")}`} />
          <StatCard
            title={open ? "Payroll locks in" : "Cycle status"}
            icon={Clock01Icon}
            value={d.cycle.lockIn}
            meta={isCurrent ? `Day ${d.cycle.day} of ${d.cycle.totalDays} · ${k.blocking} blocking` : `${plural(k.blocking, "time entry", "time entries")} not approved`}
          />
        </div>
      </section>

      {/* grid-cols-1 + min-w-0: on a phone the single column is the screen width, not its widest child. */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-5">
          {d.gross ? (
            <section>
              <SectionHead title={`Gross payroll ${inCycle}`} href={link("/hr/payroll-review")} action="Open payroll review" />
              <DashboardPanel className="space-y-3 p-4">
                <p className="flex flex-wrap items-baseline gap-x-2 font-sans text-[20px] leading-7 text-[#E4E4E7]">
                  {payLabel(d.gross.total)}
                  <span className="text-[12px] uppercase text-[#71717B]">
                    {hoursLabel(d.gross.hours)} · {d.gross.techs} techs
                    {d.gross.cycleCode ? ` · cycle ${d.gross.cycleDates ?? d.gross.cycleCode}${d.gross.source === "PAY_CHECKS" ? " pay checks" : ""}` : ""}
                  </span>
                </p>
                <SegBar parts={[{ value: d.gross.regular.value ?? 0, color: GREEN }, { value: d.gross.overtime.value ?? 0, color: AMBER }, { value: d.gross.pto.value ?? 0, color: BLUE }]} />
                <div className="divide-y-[0.5px] divide-[#27272A]">
                  <Row label={`● ${d.gross.split ? "Regular time" : "Hours paid"} · ${hoursLabel(d.gross.regular.hours)}`} value={payLabel(d.gross.regular.value)} />
                  {d.gross.split || d.gross.overtime.hours > 0 ? (
                    <Row label={`● Overtime · ${hoursLabel(d.gross.overtime.hours)}`} value={payLabel(d.gross.overtime.value)} />
                  ) : null}
                  {d.gross.split || d.gross.pto.hours > 0 ? (
                    <Row label={`● PTO · ${hoursLabel(d.gross.pto.hours)}`} value={payLabel(d.gross.pto.value)} />
                  ) : null}
                  {d.gross.other ? <Row label="● Other pay" value={payLabel(d.gross.other)} /> : null}
                  {d.gross.split ? null : (
                    <p className="pt-2 font-sans text-[12px] uppercase leading-4 text-[#71717B]">
                      These pay checks don&apos;t say which hours are overtime or PTO
                    </p>
                  )}
                </div>
              </DashboardPanel>
            </section>
          ) : null}

          <section>
            <SectionHead title={`Awaiting your decision${now}`} href="/hr/time-edit-requests" action="Open inbox" />
            <div className="grid gap-5 sm:grid-cols-2">
              <StatCard title="Time edits" icon={Time04Icon} value={dd.timeEdits.count} tone={AMBER} meta={`${dd.timeEdits.clarify} need clarification`} href="/hr/time-edit-requests" />
              <StatCard title="Time off" icon={Calendar03Icon} value={dd.timeOff.count} tone={AMBER} meta={`${plural(dd.timeOff.needsCoverage, "needs", "need")} coverage`} href="/hr/time-off?status=PENDING" />
              <StatCard title="GPS flags" icon={Location01Icon} value={dd.gpsFlags.count} tone={dd.gpsFlags.count ? RED : undefined} meta={`${dd.gpsFlags.explained} explained · ${dd.gpsFlags.awaiting} awaiting tech`} href="/hr/gps-flag-review" />
              <StatCard title="Onboarding" icon={UserAdd01Icon} value={dd.onboarding.count} meta="Hired in the last 30 days" href="/hr/employees" />
            </div>
          </section>

          <section>
            <SectionHead title={`Crew compliance · cycle ${String(d.cycle.number).padStart(2, "0")}`} href="/hr/employees" action={`View all ${k.technicians} techs`} />
            <DashboardPanel className="overflow-x-auto">
              <table className="w-full min-w-[560px] border-collapse text-left font-sans text-[12px] uppercase">
                <thead>
                  <tr className="border-b-[0.5px] border-[#27272A] text-[#E4E4E7]">
                    {["Tech", "Hours", "Docs", "BBS", `Certs${now}`, "Bonus track"].map((h) => (
                      <th key={h} className="px-4 py-3 font-normal">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {d.crew.length === 0 ? (
                    <tr><td colSpan={6} className="px-4 py-4 text-[#71717B]">{noEntries}</td></tr>
                  ) : (
                    d.crew.map((c) => (
                      <tr key={c.name} className="border-b-[0.5px] border-[#27272A] last:border-0">
                        <td className="px-4 py-2.5 text-[#71717B]">{c.name}</td>
                        <td className="px-4 py-2.5 text-[#71717B]">{hoursLabel(c.hours)}</td>
                        <td className="px-4 py-2.5" style={{ color: c.docsOk ? GREEN : RED }}>{c.docs}</td>
                        <td className="px-4 py-2.5 text-[#71717B]">{c.bbs}</td>
                        <td className="px-4 py-2.5" style={{ color: c.certs === "EXPIRING" ? AMBER : "#3F3F46" }}>{c.certs}</td>
                        <td className="px-4 py-2.5">
                          <Pill tone={c.bonus === "ON TRACK" ? "green" : c.bonus === "AT RISK" ? "red" : "amber"}>{c.bonus}</Pill>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </DashboardPanel>
          </section>

          <section>
            <SectionHead title={`On-call & weekend rotation${now}`} href="/hr/on-call-rotation" action="Open rotation" />
            <DashboardPanel className="space-y-3 p-4">
              <div className="grid grid-cols-3 gap-3 sm:grid-cols-6">
                {d.onCall.weekends.length === 0 ? (
                  <p className="col-span-full font-sans text-[12px] uppercase text-[#71717B]">No upcoming rotation.</p>
                ) : (
                  d.onCall.weekends.map((w) => (
                    <div
                      key={w.date}
                      className={`rounded-[8px] border-[0.5px] p-3 text-center font-sans text-[12px] uppercase ${
                        w.person ? "border-[#27272A] bg-[#27272A]/60 text-[#E4E4E7]" : "border-[#7F1D1D] bg-[#3B0A0D] text-[#FB2C36]"
                      }`}
                    >
                      <p className="text-[#71717B]">{w.label}</p>
                      <p className="mt-1">{w.person ?? "Unassigned"}</p>
                    </div>
                  ))
                )}
              </div>
              <div className="divide-y-[0.5px] divide-[#27272A]">
                {d.onCall.unassigned.length > 0 ? <Row label="Unassigned weekend" value={d.onCall.unassigned.join(" · ")} tone={AMBER} /> : null}
                <Row label="Weekends left in year" value={d.onCall.weekendsLeft} />
              </div>
            </DashboardPanel>
          </section>
        </div>

        <div className="min-w-0 space-y-5">
          <section>
            <SectionHead title="Time entry approval" href="/hr/time-entries" action="Review entries" />
            <DashboardPanel className="space-y-3 p-4">
              {d.timeEntry.total === 0 ? (
                <p className="font-sans text-[12px] uppercase text-[#71717B]">{noEntries}</p>
              ) : (
                <p className="flex flex-wrap items-baseline gap-x-2 font-sans text-[20px] leading-7 text-[#E4E4E7]">
                  {d.timeEntry.pct}%
                  <span className="text-[12px] uppercase text-[#71717B]">{d.timeEntry.approved} of {d.timeEntry.total} approved</span>
                </p>
              )}
              <SegBar parts={[{ value: d.timeEntry.approved, color: GREEN }, { value: d.timeEntry.pending, color: AMBER }, { value: d.timeEntry.blocked, color: RED }]} />
              <Legend items={[{ color: AMBER, label: `${d.timeEntry.pending} pending · ${d.timeEntry.gps} GPS` }, { color: RED, label: `${d.timeEntry.blocked} blocked` }]} />
            </DashboardPanel>
          </section>

          <section>
            <SectionHead title={`Quarterly bonus · Q${d.bonus.quarter}`} />
            <DashboardPanel className="p-4">
              <Bar label={`Billing · 25%${isCurrent ? "" : ` · ${inCycle}`}`} pct={d.bonus.billingPct} color={GREEN} />
              <Bar label={`Doc submittal · 25%${isCurrent ? "" : ` · ${inCycle}`}`} pct={d.bonus.docPct} color={AMBER} />
              {/* Count and latest day on their own rows: one long value cut the label off on a phone. */}
              <Row label="BBS cards this quarter" value={d.bonus.bbsCards ?? 0} />
              {d.bonus.bbsLatest ? <Row label="Latest BBS card" value={d.bonus.bbsLatest} /> : null}
              <div className="flex items-center justify-between py-1.5">
                <span className="font-sans text-[12px] uppercase text-[#71717B]">Driving · cleanliness</span>
                <Pill tone="grey">Manual entry</Pill>
              </div>
              <div className="mt-2 border-t-[0.5px] border-[#27272A] pt-2">
                <Row label={`Deductions · ${d.bonus.deductionCount} this quarter`} value={d.bonus.deductionTotal == null ? "Admins only" : money(d.bonus.deductionTotal)} />
              </div>
            </DashboardPanel>
          </section>

          <section>
            <SectionHead title={`Certs & fit tests${now}`} href="/hr/training" action="View certs" />
            <DashboardPanel className="divide-y-[0.5px] divide-[#27272A]">
              {d.certs.expiring.map((c) => (
                <IconRow key={c.label + c.who} title={`${c.label} · ${c.who}`} sub={`Expires in ${c.days} days`} badge={`${c.days}D`} tone={c.days <= 14 ? "red" : "amber"} />
              ))}
              {d.certs.expiring.length === 0 ? (
                <IconRow title="Certs expiring" sub={d.certs.withExpiry ? "None in the next 60 days" : "No expiry dates on file"} tone="grey" />
              ) : null}
              <IconRow title="Training assignments" sub={`${d.certs.assignmentsDue} due`} badge={String(d.certs.assignmentsDue)} tone="grey" />
              <IconRow title="SSE evaluations" sub={`${d.certs.sseOpen} open in the app · ${d.certs.sseForms} rating forms on file`} badge={d.certs.sseOpen ? `${d.certs.sseOpen} open` : undefined} tone="amber" />
            </DashboardPanel>
          </section>
        </div>
      </div>
    </div>
  );
}
