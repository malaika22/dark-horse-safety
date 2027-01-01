"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { DashboardPanel, DashboardToolbarButton } from "@dark-horse-safety/ui";
import { hrApi, type HrCockpit } from "@/lib/hr-api";
import { toastApiError } from "@/lib/toast";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { Calendar03Icon, Clock01Icon, FileValidationIcon, Location01Icon, LockIcon, Time04Icon, UserAdd01Icon, UserGroupIcon } from "@hugeicons/core-free-icons";
import { AMBER, BLUE, GREEN, GREY, Legend, Pill, RED, Row, SectionHead, SegBar, StatCard, money, payLabel } from "@/features/dashboard/cockpit-ui";
import { CYCLE_URL_DEFAULTS, CycleHeading, cycleWords } from "@/features/dashboard/cycle-heading";
import { useUrlParams } from "@/lib/use-url-search";
import { formatYardDate, formatYardTime } from "@/lib/yard-time";
import { LineBones, SectionBones, Skeleton, TableBones, TileBones } from "@/features/loading/skeletons";

const hoursLabel = (h: number) => `${h.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}h`;
const day = (ymd: string | null) => (ymd ? formatYardDate(`${ymd}T00:00:00.000Z`) : "No date");
/** Crew rows shown before "Show all". */
const CREW_ROWS = 6;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Employees & HR → Dashboard (Figma "Employees & HR · Dashboard", 98025:85252). */

function Bar({ label, pct, color }: { label: string; pct: number | null; color: string }) {
  return (
    <div className="flex items-center gap-3 py-1.5">
      <span className="w-[46%] font-sans text-[12px] uppercase leading-4 text-[#A1A1AA]">{label}</span>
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
      <span className="flex size-8 items-center justify-center rounded-full bg-[#27272A] text-[#A1A1AA]">●</span>
      <div className="min-w-0 flex-1">
        <p className="truncate font-sans text-[13px] uppercase leading-5 text-[#E4E4E7]">{title}</p>
        <p className="font-sans text-[12px] uppercase leading-4 text-[#A1A1AA]">{sub}</p>
      </div>
      {badge ? <Pill tone={tone}>{badge}</Pill> : null}
    </div>
  );
}

const CERT_TONE: Record<string, string> = { EXPIRED: RED, EXPIRING: AMBER };

/** One person of the cycle's crew. The docs figure opens the jobs that have no forms filed. */
function CrewRow({ c, certs }: { c: HrCockpit["crew"][number]; certs: boolean }) {
  const [open, setOpen] = React.useState(false);
  const docs = `${c.jobsFiled} of ${plural(c.jobs, "job", "jobs")}`;
  return (
    <>
      <tr>
        <td data-strong className="px-4 py-2.5">
          <Link href={`/hr/employees/${c.id}`} className="text-[#E4E4E7] hover:underline">{c.name}</Link>
        </td>
        <td className="px-4 py-2.5">{c.hours == null ? "No time entry" : hoursLabel(c.hours)}</td>
        <td className="px-4 py-2.5">
          {c.jobs === 0 ? (
            <span className="text-[#A1A1AA]">No jobs</span>
          ) : c.jobsMissing.length ? (
            <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="uppercase underline underline-offset-2" style={{ color: RED }}>
              {docs}
            </button>
          ) : (
            <span style={{ color: GREEN }}>{docs}</span>
          )}
        </td>
        <td className="px-4 py-2.5">{c.bbs}</td>
        {certs ? <td className="px-4 py-2.5" style={{ color: CERT_TONE[c.certs ?? ""] ?? "#A1A1AA" }}>{c.certs}</td> : null}
        <td className="px-4 py-2.5">
          {c.bonus ? <Pill tone={c.bonus === "ON TRACK" ? "green" : c.bonus === "AT RISK" ? "red" : "amber"}>{c.bonus}</Pill> : <span className="text-[#A1A1AA]">—</span>}
        </td>
      </tr>
      {open ? (
        <tr>
          <td colSpan={certs ? 6 : 5} className="bg-[#09090B] px-4 py-3">
            <p className="mb-1 text-[#A1A1AA]">No forms filed</p>
            <ul className="space-y-1">
              {c.jobsMissing.map((job) => (
                <li key={job.id} className="text-[#A1A1AA]">
                  <Link href={`/operations/work-orders/${job.id}`} className="text-[#E4E4E7] hover:underline">{job.code}</Link>
                  {` · ${day(job.date)}${job.customer ? ` · ${job.customer}` : ""}`}
                </li>
              ))}
            </ul>
          </td>
        </tr>
      ) : null}
    </>
  );
}

function HrDashboardSkeleton() {
  const panel = (lines: number) => (
    <SectionBones>
      <DashboardPanel className="p-4">
        <LineBones lines={lines} />
      </DashboardPanel>
    </SectionBones>
  );
  return (
    <Skeleton what="the HR dashboard" look="page">
      <SectionBones>
        <TileBones kind="dashboard" count={4} />
      </SectionBones>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-5">
          {panel(5)}
          <SectionBones>
            <TileBones kind="dashboard" count={4} />
          </SectionBones>
          <SectionBones>
            <TableBones cols={6} rows={6} />
          </SectionBones>
          {panel(3)}
        </div>
        <div className="min-w-0 space-y-5">
          {panel(3)}
          {panel(6)}
          {panel(3)}
        </div>
      </div>
    </Skeleton>
  );
}

export function HrCockpitPage() {
  const router = useRouter();
  const [{ cycleId }, setUrl] = useUrlParams(CYCLE_URL_DEFAULTS);
  const [d, setD] = React.useState<HrCockpit | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [reload, setReload] = React.useState(0);
  const [allCrew, setAllCrew] = React.useState(false);

  // When this page's data was read, in yard time.
  const synced = d ? `${formatYardTime(d.syncedAt)} CT` : "";
  // Company gross payroll is admin-only: the API leaves it out for everyone else.
  const payAccess = Boolean(d?.gross);
  const payrollHref = cycleWords(d?.period).link("/hr/payroll");
  // Time Entries filters by day, so its links carry the days of the cycle shown here.
  const entriesHref = (status?: string) =>
    `/hr/time-entries?${new URLSearchParams({
      ...(d?.period ? { from: d.period.startDate.slice(0, 10), to: d.period.endDate.slice(0, 10) } : {}),
      ...(status ? { status } : {}),
    })}`;
  const blockingHref = d?.kpis.blockingStatus ? entriesHref(d.kpis.blockingStatus) : "";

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
          <span className="hidden sm:inline">Open payroll</span>
          <span className="sm:hidden">Payroll</span>
        </DashboardToolbarButton>
      ) : null}
      {/* Only when something holds up the cycle: otherwise it opened an empty list. */}
      {blockingHref ? (
        <DashboardToolbarButton variant="primary" className="!px-2.5 sm:!px-3" onClick={() => router.push(blockingHref)}>
          <span className="hidden sm:inline">Clear exceptions</span>
          <span className="sm:hidden">Exceptions</span>
        </DashboardToolbarButton>
      ) : null}
      </div>
    </>,
    [router, synced, payAccess, payrollHref, blockingHref],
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

  if (loading && !d) return <HrDashboardSkeleton />;
  if (!d) {
    return (
      <div className="bg-[#09090B] p-5">
        <p className="mb-3 font-sans text-[13px] uppercase text-[#A1A1AA]">Failed to load HR dashboard.</p>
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
  // What waits, biggest queue first: the tile and the section link open that one.
  const waiting = [
    { count: dd.timeEdits.count, words: plural(dd.timeEdits.count, "time edit", "time edits"), href: "/hr/time-entries?tab=edit-requests", action: "Open time edits" },
    { count: dd.timeOff.count, words: plural(dd.timeOff.count, "time-off request", "time-off requests"), href: "/hr/time-off?status=PENDING", action: "Open time off" },
    { count: dd.gpsFlags.count, words: plural(dd.gpsFlags.count, "GPS flag", "GPS flags"), href: "/hr/time-entries?tab=gps-flags", action: "Open GPS flags" },
  ]
    .filter((q) => q.count > 0)
    .sort((a, b) => b.count - a.count);
  const crewCerts = d.crew.some((c) => c.certs !== null);
  const crewColumns = ["Tech", "Hours", "Forms filed", "BBS", ...(crewCerts ? [`Certs${now}`] : []), "Bonus track · forms"];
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
          href={payAccess ? link("/hr/payroll") : undefined}
          action="Open payroll"
        />
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard title={`Current staff${now}`} icon={UserGroupIcon} value={k.staff} href="/hr/employees" meta={`${k.blockedAtGate} blocked at the gate · ${k.leaving} leaving`} />
          <StatCard title="Compliance docs" icon={FileValidationIcon} value={k.docsPct == null ? "—" : `${k.docsPct}%`} tone={k.docsPct == null ? undefined : k.docsPct === 100 ? GREEN : AMBER} meta={k.docsRequired ? `${k.docsSubmitted} of ${plural(k.docsRequired, "job", "jobs")} with forms filed` : `No jobs ${inCycle}`} />
          <StatCard title={`Awaiting your decision${now}`} icon={LockIcon} value={k.decisions} tone={k.decisions ? AMBER : undefined} href={waiting[0]?.href} meta={waiting.length ? waiting.map((q) => q.words).join(" · ") : "Nothing is waiting for you"} />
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
              <SectionHead title={`Gross payroll ${inCycle}`} href={link("/hr/payroll")} action="Open payroll" />
              <DashboardPanel className="space-y-3 p-4">
                <p className="flex flex-wrap items-baseline gap-x-2 font-sans text-[20px] leading-7 text-[#E4E4E7]">
                  {payLabel(d.gross.total)}
                  <span className="text-[12px] uppercase text-[#A1A1AA]">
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
                  {d.gross.withoutPay ? (
                    <p className="pt-2 font-sans text-[12px] uppercase leading-4 text-[#A1A1AA]">Not known for {plural(d.gross.withoutPay, "person", "people")}: no pay rate on file</p>
                  ) : null}
                  {d.gross.split ? null : (
                    <p className="pt-2 font-sans text-[12px] uppercase leading-4 text-[#A1A1AA]">
                      These pay checks don&apos;t say which hours are overtime or PTO
                    </p>
                  )}
                </div>
              </DashboardPanel>
            </section>
          ) : null}

          <section>
            <SectionHead title={`Awaiting your decision${now}`} href={waiting[0]?.href} action={waiting[0]?.action} />
            <div className="grid gap-5 sm:grid-cols-2">
              <StatCard title="Time edits" icon={Time04Icon} value={dd.timeEdits.count} tone={dd.timeEdits.count ? AMBER : undefined} meta={dd.timeEdits.count ? `To approve or reject · ${dd.timeEdits.clarify} waiting for an answer` : "Nothing to decide"} href="/hr/time-entries?tab=edit-requests" />
              <StatCard title="Time off" icon={Calendar03Icon} value={dd.timeOff.count} tone={dd.timeOff.count ? AMBER : undefined} meta={`${dd.timeOff.count ? "To approve or deny" : "Nothing to decide"}${dd.timeOff.needsCoverage ? ` · ${plural(dd.timeOff.needsCoverage, "needs", "need")} cover` : ""}`} href={dd.timeOff.count ? "/hr/time-off?status=PENDING" : dd.timeOff.needsCoverage ? "/hr/time-off?coverage=NEEDED" : "/hr/time-off"} />
              <StatCard title="GPS flags" icon={Location01Icon} value={dd.gpsFlags.count} tone={dd.gpsFlags.count ? RED : undefined} meta={dd.gpsFlags.count ? `To review · ${dd.gpsFlags.explained} explained · ${dd.gpsFlags.awaiting} awaiting tech` : "Nothing to decide"} href="/hr/time-entries?tab=gps-flags" />
              <StatCard title="New hires" icon={UserAdd01Icon} value={dd.newHires.count} meta="Last 30 days · nothing to decide" href="/hr/employees" />
            </div>
          </section>

          <section>
            <div className="mb-2 flex items-center justify-between gap-3">
              <h2 className="font-sans text-[13px] uppercase leading-5 text-[#A1A1AA]">
                {`Crew compliance · cycle ${String(d.cycle.number).padStart(2, "0")}${d.crew.length ? ` · ${plural(d.crew.length, "person", "people")}` : ""}`}
              </h2>
              {d.crew.length > CREW_ROWS ? (
                <button type="button" onClick={() => setAllCrew((v) => !v)} className="shrink-0 font-sans text-[13px] uppercase leading-5 text-[#E4E4E7] hover:text-white">
                  {allCrew ? `Show first ${CREW_ROWS}` : `Show all ${d.crew.length}`}
                </button>
              ) : null}
            </div>
            <DashboardPanel className="overflow-x-auto">
              <table className="clear-table w-full min-w-[560px] border-collapse text-left font-sans text-[12px] uppercase">
                <thead>
                  <tr>
                    {crewColumns.map((h) => (
                      <th key={h} className="px-4 py-3">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {d.crew.length === 0 ? (
                    <tr><td colSpan={crewColumns.length} className="px-4 py-4 text-[#A1A1AA]">{noEntries}</td></tr>
                  ) : (
                    (allCrew ? d.crew : d.crew.slice(0, CREW_ROWS)).map((c) => <CrewRow key={c.id} c={c} certs={crewCerts} />)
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
                  <p className="col-span-full font-sans text-[12px] uppercase text-[#A1A1AA]">No upcoming rotation.</p>
                ) : (
                  d.onCall.weekends.map((w) => (
                    <div
                      key={w.date}
                      className={`rounded-[8px] border-[0.5px] p-3 text-center font-sans text-[12px] uppercase ${
                        w.person ? "border-[#27272A] bg-[#27272A]/60 text-[#E4E4E7]" : "border-[#7F1D1D] bg-[#3B0A0D] text-[#FB2C36]"
                      }`}
                    >
                      <p className="text-[#A1A1AA]">{w.label}</p>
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
            <SectionHead title="Time entry approval" href={entriesHref()} action="Review entries" />
            <DashboardPanel className="space-y-3 p-4">
              {d.timeEntry.total === 0 ? (
                <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">{noEntries}</p>
              ) : (
                <p className="flex flex-wrap items-baseline gap-x-2 font-sans text-[20px] leading-7 text-[#E4E4E7]">
                  {d.timeEntry.pct}%
                  <span className="text-[12px] uppercase text-[#A1A1AA]">{d.timeEntry.approved} of {d.timeEntry.total} approved</span>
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
                <span className="font-sans text-[12px] uppercase text-[#A1A1AA]">Driving · cleanliness</span>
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
