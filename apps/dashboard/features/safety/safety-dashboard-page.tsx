"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { DashboardPanel, DashboardToolbarButton, rowLinkProps } from "@dark-horse-safety/ui";
import { Alert02Icon, Calendar03Icon, Cancel01Icon, Certificate01Icon, CheckListIcon, Clock01Icon, EyeIcon, FileUnknownIcon, FileValidationIcon, Search01Icon, Shield01Icon } from "@hugeicons/core-free-icons";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { safetyRecordsApi, type SafetyDashboard } from "@/lib/safety-records-api";
import { toastApiError } from "@/lib/toast";
import { AMBER, GREEN, GREY, Legend, Pill, RED, SectionHead, SegBar, StatCard } from "@/features/dashboard/cockpit-ui";
import { LogIncidentDialog } from "./log-incident-dialog";

/** Safety & Compliance → Safety Dashboard (Figma 98018:84959). */

function statusTone(s: string): "green" | "amber" | "red" | "grey" {
  const v = s.toUpperCase();
  if (v.includes("OVERDUE") || v.includes("NOT ")) return "red";
  if (v.includes("OPEN")) return "amber";
  if (v.includes("PENDING")) return "grey";
  return "green";
}

function leadTone(value: string): string {
  const n = parseFloat(value);
  if (Number.isNaN(n)) return "#E4E4E7";
  return value.includes("%") ? (n >= 80 ? GREEN : AMBER) : AMBER;
}

export function SafetyDashboardPage() {
  const router = useRouter();
  const [data, setData] = React.useState<SafetyDashboard | null>(null);
  const [logOpen, setLogOpen] = React.useState(false);
  const [formula, setFormula] = React.useState<"trir" | "dart" | null>(null);

  React.useEffect(() => {
    safetyRecordsApi.dashboard().then((res) => setData(res.data)).catch((error) => toastApiError(error));
  }, []);

  const [syncedAt] = React.useState(() => new Date());
  useSetHeaderActions(
    <>
      <span className="order-0 hidden whitespace-nowrap font-sans text-[13px] uppercase leading-5 text-[#E4E4E7] md:inline">
        Last synced {syncedAt.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}
      </span>
      <div className="order-2 flex gap-2">
        <DashboardToolbarButton onClick={() => setLogOpen(true)}>Log incident</DashboardToolbarButton>
        <DashboardToolbarButton variant="primary" onClick={() => router.push("/safety/permits")}>
          Review permits
        </DashboardToolbarButton>
      </div>
    </>,
    [router, syncedAt],
  );

  if (!data) {
    return (
      <div className="overflow-x-hidden bg-[#09090B] p-5">
        <p className="font-sans text-[13px] uppercase text-[#71717B]">Loading safety dashboard...</p>
      </div>
    );
  }

  const { record, incidents, leading, documents } = data;
  const maxOpen = Math.max(1, ...data.behaviours.map((b) => b.open));
  const openCount = data.actions.filter((a) => !a.status.includes("PENDING")).length;
  const overdueCount = data.actions.filter((a) => a.status.includes("OVERDUE")).length;
  const pendingCount = data.actions.filter((a) => a.status.includes("PENDING")).length;
  const bbsParts = leading.bbs.split("/").map((n) => parseInt(n, 10));
  const bbsMissing = bbsParts.length === 2 && !bbsParts.some(Number.isNaN) ? Math.max(0, bbsParts[1]! - bbsParts[0]!) : null;
  const first = data.behaviours.find((b) => b.open > 0);

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      {/* blocked at the gate */}
      {data.blocked.length > 0 ? (
        <section>
          <SectionHead title="Blocked at the gate · right now" href="/safety/permits" action="Review" />
          <div className="overflow-hidden rounded-lg border-[0.5px] border-[#7F1D1D] bg-[#450A0A]">
            <div className="border-b-[0.5px] border-[#7F1D1D] p-4">
              <p className="font-sans text-[20px] uppercase leading-7 text-[#E4E4E7]">
                {data.blocked.length} technicians{" "}
                <span className="text-[13px]">blocked at the gate right now · cannot clock in</span>
              </p>
              <p className="font-sans text-[12px] uppercase leading-4 text-[#E4E4E7]">JSA or permit incomplete</p>
            </div>
            <div className="divide-y-[0.5px] divide-transparent px-4 py-2">
              {data.blocked.map((p) => (
                <div key={p.name + p.truck} className="flex items-center justify-between py-1.5 font-sans text-[13px] uppercase leading-5 text-[#E4E4E7]">
                  <span>
                    {p.name} · {p.truck}
                  </span>
                  <span>{p.reason}</span>
                </div>
              ))}
            </div>
          </div>
        </section>
      ) : null}

      {/* recordable safety record */}
      <section>
        <SectionHead title="Recordable safety record" href="/safety/incidents" action="View incidents" />
        <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard icon={Calendar03Icon} title="Days since last recordable" value={record.daysSince ?? "—"} tone={AMBER} meta={`Since ${record.since}`} />
          <div onMouseEnter={() => setFormula("trir")} onMouseLeave={() => setFormula(null)}>
            <StatCard icon={Shield01Icon} title="TRIR" value={record.trir} meta={`${record.recordables} recordables · ${record.hours} · 12 mo`} />
          </div>
          <StatCard icon={Alert02Icon} title="Recordables YTD" value={record.recordables} meta={`Of ${incidents.logged} incidents logged`} />
          <div onMouseEnter={() => setFormula("dart")} onMouseLeave={() => setFormula(null)}>
            <StatCard icon={Search01Icon} title="DART" value={record.dart} meta={`${record.dartCases} DART cases · ${record.hours} · 12 mo`} />
          </div>
        </div>
        {formula ? (
          <p className="mt-2 font-sans text-[12px] uppercase leading-4 text-[#71717B]">
            {formula === "trir"
              ? `TRIR = (recordables × 200,000) ÷ hours worked · ${record.recordables} recordables · rolling 12 months · ${record.hours} from timesheets`
              : `DART = (days-away, restricted or transfer cases × 200,000) ÷ hours worked · ${record.dartCases} DART cases · rolling 12 months · ${record.hours} from timesheets`}
          </p>
        ) : null}
      </section>

      {/* incidents YTD */}
      <section>
        <SectionHead title="Incidents · year to date" href="/safety/incidents" action="View incidents" />
        <DashboardPanel className="space-y-3 p-4">
          <p className="font-sans text-[20px] leading-7 text-[#E4E4E7]">
            {incidents.logged} <span className="text-[13px] uppercase text-[#71717B]">Incidents logged</span>
          </p>
          <SegBar height={6} parts={[{ value: incidents.investigating, color: AMBER }, { value: incidents.recordable, color: RED }, { value: incidents.closed, color: GREEN }]} />
          <Legend items={[{ color: AMBER, label: `${incidents.investigating} investigating` }, { color: RED, label: `${incidents.recordable} recordable` }, { color: GREEN, label: `${incidents.closed} closed` }]} />
        </DashboardPanel>
      </section>

      {/* leading indicators */}
      <section>
        <SectionHead title="Leading indicators · what prevents the next one" href="/safety/bbs" action="View BBS" />
        <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard icon={EyeIcon} title="BBS submitted" value={leading.bbs} tone={AMBER} meta={bbsMissing != null ? `${bbsMissing} staff missing · cycle ${leading.cycle ?? "—"}` : undefined} href="/safety/bbs" />
          <StatCard icon={CheckListIcon} title="Inspections" value={leading.inspections} tone={leadTone(leading.inspections)} meta={`Completion · cycle ${leading.cycle ?? "—"}`} href="/fleet/inspections" />
          <StatCard icon={Certificate01Icon} title="Training enrolled" value={leading.training} tone={GREEN} meta="Payroll staff with a training record" href="/hr/training" />
          <StatCard icon={Cancel01Icon} title="JSA rejected" value={leading.jsaRejected} tone={AMBER} meta="All time" href="/safety/permits" />
        </div>
      </section>

      {/* BBS pattern */}
      <section>
        <SectionHead title="BBS behaviour pattern · 30 days" href="/safety/bbs" action="View observations" />
        <DashboardPanel>
          <div className="space-y-2 p-4">
            {data.behaviours.map((b) => {
              const color = b.open >= maxOpen && b.open > 0 ? RED : b.open > 0 ? AMBER : GREY;
              return (
                <div key={b.name} className="flex items-center gap-4">
                  <span className="w-[120px] shrink-0 font-sans text-[12px] uppercase leading-4 text-[#71717B]">{b.name}</span>
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#27272A]">
                    <div className="h-full rounded-full" style={{ width: `${b.open > 0 ? Math.max(20, (b.open / maxOpen) * 100) : 40}%`, background: color }} />
                  </div>
                  <span className="w-16 text-right font-sans text-[12px] uppercase leading-4" style={{ color: b.open > 0 ? AMBER : "#71717B" }}>
                    {b.open > 0 ? `${b.open} open` : "Closed"}
                  </span>
                </div>
              );
            })}
          </div>
          {first ? (
            <div className="flex items-center justify-between border-t-[0.5px] border-[#27272A] px-4 py-3 font-sans text-[12px] uppercase leading-4">
              <span className="text-[#71717B]">{first.name} recurring · {first.state}</span>
            </div>
          ) : null}
        </DashboardPanel>
      </section>

      {/* open corrective actions */}
      <section>
        <SectionHead title="Open corrective actions" href="/safety/corrective-actions" action="View all" />
        <DashboardPanel className="overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse text-left font-sans text-[12px] uppercase">
            <thead>
              <tr className="border-b-[0.5px] border-[#27272A] text-[#E4E4E7]">
                {["CA #", "Description", "Source", "Owner", "Due", "Days overdue", "Status"].map((h) => (
                  <th key={h} className="px-4 py-3 font-normal">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.actions.map((a) => (
                <tr key={a.id} {...rowLinkProps(() => router.push(`/safety/corrective-actions/${a.id}`), `/safety/corrective-actions/${a.id}`)} className="cursor-pointer border-b-[0.5px] border-[#27272A] last:border-0 hover:bg-[#27272A]/40">
                  <td className="px-4 py-2.5 text-[#E4E4E7]">{a.id}</td>
                  <td className="px-4 py-2.5 text-[#E4E4E7]">{a.description}</td>
                  <td className="px-4 py-2.5 text-[#E4E4E7]">{a.source}</td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-[#E4E4E7]">{a.owner}</td>
                  <td className="px-4 py-2.5 text-[#E4E4E7]">{a.due}</td>
                  <td className="px-4 py-2.5" style={{ color: a.overdue && a.overdue !== "—" ? RED : "#71717B" }}>{a.overdue || "—"}</td>
                  <td className="px-4 py-2.5"><Pill tone={statusTone(a.status)}>{a.status}</Pill></td>
                </tr>
              ))}
            </tbody>
          </table>
        </DashboardPanel>
        <p className="mt-2 font-sans text-[12px] uppercase leading-4 text-[#71717B]">
          {openCount} open · {overdueCount} overdue · {pendingCount} pending closure
        </p>
      </section>

      {/* compliance documents */}
      <section>
        <SectionHead title="Compliance documents · cycle" href="/safety/compliance-documents" action="View documents" />
        <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard icon={FileValidationIcon} title="Submitted" value={documents.submitted.split(" ")[0]} tone={GREEN} meta={documents.submitted.split(" ").slice(1).join(" ")} href="/safety/compliance-documents" />
          <StatCard icon={Alert02Icon} title="Missing" value={documents.missing} tone={RED} meta="Work orders with no forms · block payroll" href="/safety/compliance-documents" />
          <StatCard icon={Clock01Icon} title="Expiring" value={documents.expiring} tone={AMBER} meta="Calibration and permits" href="/safety/compliance-documents" />
          <StatCard icon={FileUnknownIcon} title="WO mismatch" value={documents.mismatch} meta="Wrong work order reference" href="/safety/compliance-documents" />
        </div>
      </section>

      {/* monthly reports due */}
      <section>
        <SectionHead title="Monthly reports due" href="/reports" action="View reports" />
        <DashboardPanel className="overflow-x-auto">
          <table className="w-full min-w-[560px] border-collapse text-left font-sans text-[12px] uppercase">
            <thead>
              <tr className="border-b-[0.5px] border-[#27272A] text-[#E4E4E7]">
                {["Report", "Delivered to", "Due", "Status"].map((h) => (
                  <th key={h} className="px-4 py-3 font-normal">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.reports.map((r) => (
                <tr key={r.name} className="border-b-[0.5px] border-[#27272A] last:border-0">
                  <td className="px-4 py-2.5 text-[#E4E4E7]">{r.name}</td>
                  <td className="px-4 py-2.5 text-[#E4E4E7]">{r.to}</td>
                  <td className="px-4 py-2.5 text-[#E4E4E7]">{r.due}</td>
                  <td className="px-4 py-2.5"><Pill tone={statusTone(r.status)}>{r.status}</Pill></td>
                </tr>
              ))}
            </tbody>
          </table>
        </DashboardPanel>
      </section>

      <LogIncidentDialog open={logOpen} onClose={() => setLogOpen(false)} />
    </div>
  );
}
