"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { DashboardPanel, DashboardToolbarButton, rowLinkProps } from "@dark-horse-safety/ui";
import { Alert02Icon, Calendar03Icon, Cancel01Icon, Certificate01Icon, CheckListIcon, Clock01Icon, EyeIcon, FileUnknownIcon, FileValidationIcon, Search01Icon, Shield01Icon } from "@hugeicons/core-free-icons";
import { formatYardDate, formatYardTime } from "@/lib/yard-time";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { safetyRecordsApi, type SafetyDashboard } from "@/lib/safety-records-api";
import { toastApiError } from "@/lib/toast";
import { AMBER, GREEN, GREY, Legend, Pill, RED, SectionHead, SegBar, StatCard } from "@/features/dashboard/cockpit-ui";
import { LineBones, SectionBones, Skeleton, TableBones, TileBones } from "@/features/loading/skeletons";
import { LogIncidentDialog } from "./log-incident-dialog";

/** Safety & Compliance → Safety Dashboard (Figma 98018:84959). */

const DOCUMENTS = "/safety/filed-forms?kind=air,site,submittal";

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

function SafetyDashboardSkeleton() {
  return (
    <Skeleton what="the safety dashboard" look="page">
      <SectionBones><TileBones kind="dashboard" count={4} /></SectionBones>
      <SectionBones><DashboardPanel className="p-4"><LineBones lines={2} /></DashboardPanel></SectionBones>
      <SectionBones><TileBones kind="dashboard" count={4} /></SectionBones>
      <SectionBones><DashboardPanel className="p-4"><LineBones lines={5} /></DashboardPanel></SectionBones>
      <SectionBones><TableBones cols={7} rows={6} /></SectionBones>
      <SectionBones><TileBones kind="dashboard" count={4} /></SectionBones>
    </Skeleton>
  );
}

export function SafetyDashboardPage() {
  const router = useRouter();
  const [data, setData] = React.useState<SafetyDashboard | null>(null);
  const [logOpen, setLogOpen] = React.useState(false);
  const [formula, setFormula] = React.useState(false);

  React.useEffect(() => {
    safetyRecordsApi.dashboard().then((res) => setData(res.data)).catch((error) => toastApiError(error));
  }, []);

  // The API works the figures out per request, so they are as of when this page loaded.
  const [loadedAt] = React.useState(() => new Date().toISOString());
  useSetHeaderActions(
    <>
      <span className="order-0 hidden whitespace-nowrap font-sans text-[13px] uppercase leading-5 text-[#E4E4E7] md:inline">
        Figures as of {formatYardTime(loadedAt)} CT
      </span>
      <div className="order-2 flex gap-2">
        <DashboardToolbarButton onClick={() => setLogOpen(true)}>Log incident</DashboardToolbarButton>
        <DashboardToolbarButton variant="primary" onClick={() => router.push("/safety/filed-forms?kind=jsa,permit")}>
          Review permits
        </DashboardToolbarButton>
      </div>
    </>,
    [router, loadedAt],
  );

  if (!data) return <SafetyDashboardSkeleton />;

  const { record, incidents, leading, documents, behaviours } = data;
  const maxCount = Math.max(1, ...behaviours.items.map((b) => b.count));
  const rate = (value: number | null) => (value == null ? "—" : value.toFixed(1));
  const rateMeta = (cases: number, label: string) =>
    !record.hours
      ? "Hours not available · no time entries in the last 12 months"
      : record.unclassified && !record.recordables
        ? `${record.unclassified} incidents not yet classified · 12 mo`
        : `${cases} ${label} · ${record.hours} · 12 mo${record.unclassified ? ` · ${record.unclassified} not classified` : ""}`;
  const openCount = data.actions.filter((a) => !a.status.includes("PENDING")).length;
  const overdueCount = data.actions.filter((a) => a.status.includes("OVERDUE")).length;
  const pendingCount = data.actions.filter((a) => a.status.includes("PENDING")).length;
  const bbsParts = leading.bbs.split("/").map((n) => parseInt(n, 10));
  const bbsMissing = bbsParts.length === 2 && !bbsParts.some(Number.isNaN) ? Math.max(0, bbsParts[1]! - bbsParts[0]!) : null;

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      {/* recordable safety record */}
      <section>
        <SectionHead title="Recordable safety record" href="/safety/incidents" action="View incidents" />
        <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard icon={Calendar03Icon} title="Days since last recordable" value={record.daysSince ?? "—"} tone={AMBER} meta={record.daysSince == null ? "No incident marked recordable" : `Since ${record.since}`} />
          <StatCard icon={Shield01Icon} title="TRIR" value={rate(record.trir)} meta={rateMeta(record.recordables, "recordables")} />
          <StatCard icon={Alert02Icon} title="Recordables YTD" value={record.ytd} meta={`Of ${incidents.logged} incidents logged this year`} />
          <StatCard icon={Search01Icon} title="DART" value={rate(record.dart)} meta={rateMeta(record.dartCases, "DART cases")} />
        </div>
        <button type="button" aria-expanded={formula} onClick={() => setFormula((value) => !value)} className="mt-2 text-left font-sans text-[12px] uppercase leading-4 text-[#A1A1AA] underline-offset-2 hover:underline">
          {formula ? "Hide" : "Show"} how TRIR and DART are worked out
        </button>
        {formula ? (
          <div className="mt-1 space-y-1 font-sans text-[12px] uppercase leading-4 text-[#A1A1AA]">
            <p>TRIR = (recordable cases × 200,000) ÷ hours worked · {record.recordables} recordables in the rolling 12 months</p>
            <p>DART = (days-away + restricted / transfer cases × 200,000) ÷ hours worked · {record.dartCases} DART cases in the rolling 12 months</p>
            <p>Hours worked · rolling 12 months · {record.hours ? `${record.hours} from time entries` : "not available (no time entries)"}</p>
          </div>
        ) : null}
      </section>

      {/* incidents YTD */}
      <section>
        <SectionHead title="Incidents · year to date" href="/safety/incidents" action="View incidents" />
        <DashboardPanel className="space-y-3 p-4">
          <p className="font-sans text-[20px] leading-7 text-[#E4E4E7]">
            {incidents.logged} <span className="text-[13px] uppercase text-[#A1A1AA]">Incidents logged</span>
          </p>
          <SegBar height={6} parts={[{ value: incidents.open, color: AMBER }, { value: incidents.closed, color: GREEN }, { value: incidents.noStatus, color: GREY }]} />
          <Legend items={[{ color: AMBER, label: `${incidents.open} open` }, { color: GREEN, label: `${incidents.closed} closed` }, { color: GREY, label: `${incidents.noStatus} no status on the source form` }, { color: RED, label: `${incidents.recordable} marked recordable` }]} />
        </DashboardPanel>
      </section>

      {/* leading indicators */}
      <section>
        <SectionHead title="Leading indicators · what prevents the next one" href="/safety/bbs" action="View BBS" />
        <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard icon={EyeIcon} title="BBS submitted" value={leading.bbs} tone={AMBER} meta={bbsMissing != null ? `${bbsMissing} staff missing · cycle ${leading.cycle ?? "—"}` : undefined} href="/safety/bbs" />
          <StatCard icon={CheckListIcon} title="Inspections" value={leading.inspections} tone={leadTone(leading.inspections)} meta={`Completion · cycle ${leading.cycle ?? "—"}`} href="/fleet/inspections" />
          <StatCard icon={Certificate01Icon} title="Training enrolled" value={leading.training} tone={GREEN} meta="Payroll staff with a training record" href="/hr/training" />
          <StatCard icon={Cancel01Icon} title="JSA rejected" value={leading.jsaRejected} tone={AMBER} meta="All time" href="/safety/filed-forms?status=REJECTED" />
        </div>
      </section>

      {/* BBS pattern */}
      <section>
        <SectionHead title="BBS at-risk items · last 30 days" href="/safety/bbs" action="View observations" />
        <DashboardPanel>
          {behaviours.items.length ? (
            <div className="space-y-2 p-4">
              {behaviours.items.map((b) => (
                <div key={b.name} className="flex items-center gap-4">
                  <span className="w-[140px] shrink-0 font-sans text-[12px] uppercase leading-4 text-[#A1A1AA]">{b.name}</span>
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#27272A]">
                    <div className="h-full rounded-full" style={{ width: `${Math.max(8, (b.count / maxCount) * 100)}%`, background: b.count >= maxCount ? RED : AMBER }} />
                  </div>
                  <span className="w-20 text-right font-sans text-[12px] uppercase leading-4 text-[#E4E4E7]">{b.count} {b.count === 1 ? "card" : "cards"}</span>
                </div>
              ))}
            </div>
          ) : (
            <p className="p-4 font-sans text-[12px] uppercase leading-4 text-[#A1A1AA]">No at-risk BBS cards in the last 30 days</p>
          )}
          <div className="border-t-[0.5px] border-[#27272A] px-4 py-3 font-sans text-[12px] uppercase leading-4 text-[#A1A1AA]">
            {behaviours.cards} at-risk {behaviours.cards === 1 ? "card" : "cards"} · {formatYardDate(behaviours.from)} – {formatYardDate(behaviours.to)}
          </div>
        </DashboardPanel>
      </section>

      {/* open corrective actions */}
      <section>
        <SectionHead title="Open corrective actions" href="/safety/corrective-actions" action="View all" />
        <DashboardPanel className="overflow-x-auto">
          <table className="clear-table w-full min-w-[760px] border-collapse text-left font-sans text-[12px] uppercase">
            <thead>
              <tr>
                {["CA #", "Description", "Source", "Owner", "Due", "Days overdue", "Status"].map((h) => (
                  <th key={h} className="px-4 py-3">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.actions.map((a) => (
                <tr key={a.id} {...rowLinkProps(() => router.push(`/safety/corrective-actions/${a.id}`), `/safety/corrective-actions/${a.id}`)} className="cursor-pointer">
                  <td data-strong className="px-4 py-2.5">{a.id}</td>
                  <td className="px-4 py-2.5">{a.description}</td>
                  <td className="px-4 py-2.5">{a.source}</td>
                  <td className="whitespace-nowrap px-4 py-2.5">{a.owner}</td>
                  <td className="px-4 py-2.5">{a.due}</td>
                  <td className="px-4 py-2.5" style={{ color: a.overdue && a.overdue !== "—" ? RED : "#A1A1AA" }}>{a.overdue || "—"}</td>
                  <td className="px-4 py-2.5"><Pill tone={statusTone(a.status)}>{a.status}</Pill></td>
                </tr>
              ))}
            </tbody>
          </table>
        </DashboardPanel>
        <p className="mt-2 font-sans text-[12px] uppercase leading-4 text-[#A1A1AA]">
          {openCount} open · {overdueCount} overdue · {pendingCount} pending closure
        </p>
      </section>

      {/* compliance documents */}
      <section>
        <SectionHead title="Compliance documents · cycle" href={DOCUMENTS} action="View documents" />
        <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard icon={FileValidationIcon} title="Submitted" value={documents.submitted.split(" ")[0]} tone={GREEN} meta={documents.submitted.split(" ").slice(1).join(" ")} href={DOCUMENTS} />
          <StatCard icon={Alert02Icon} title="Missing" value={documents.missing} tone={RED} meta="Work orders with no forms · block payroll" href={DOCUMENTS} />
          <StatCard icon={Clock01Icon} title="Expiring" value={documents.expiring} tone={AMBER} meta="Calibration and permits" href="/safety/filed-forms?problem=expiring" />
          <StatCard icon={FileUnknownIcon} title="WO mismatch" value={documents.mismatch} meta="Wrong work order reference" href="/safety/filed-forms?problem=mismatch" />
        </div>
      </section>

      <LogIncidentDialog open={logOpen} onClose={() => setLogOpen(false)} />
    </div>
  );
}
