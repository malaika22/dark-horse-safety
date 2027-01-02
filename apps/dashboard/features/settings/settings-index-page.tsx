"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Alert02Icon,
  Calendar03Icon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  File02Icon,
  Link04Icon,
  LockIcon,
  UserGroupIcon,
  UserIcon,
} from "@hugeicons/core-free-icons";
import { DashboardPanel, DashboardToolbarButton } from "@dark-horse-safety/ui";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { AdminOnlyNote, useIsAdmin } from "./settings-frame";
import { Icon, Pill, SectionHead } from "@/features/dashboard/cockpit-ui";
import { FigureTiles } from "@/features/records/figures";
import {
  settingsApi,
  type AccessAuditPage,
  type DataIntegration,
  type LoginsPage,
  type PayrollRules,
  type TimeCategory,
} from "@/lib/settings-api";
import { safetyApi, type SafetyFormListItem } from "@/lib/safety-api";
import { LineBones, SectionBones, Skeleton, TileBones } from "@/features/loading/skeletons";

type Overview = {
  /** Admins only. */
  logins?: LoginsPage["summary"];
  audit?: AccessAuditPage;
  integrations?: DataIntegration[];
  forms?: SafetyFormListItem[];
  payroll?: PayrollRules;
  categories?: TimeCategory[];
};

const ring = "flex size-8 shrink-0 items-center justify-center rounded-full bg-[#09090B] text-[#A1A1AA] shadow-[inset_0_0_0_0.5px_#3F3F46]";

function badgeTone(badge: string): "green" | "amber" | "red" | "grey" {
  const b = badge.toUpperCase();
  if (/NOT CONNECTED/.test(b)) return "grey";
  if (/FAIL|ERROR|DISCONNECT/.test(b)) return "red";
  if (/QUEUE|WARN|PENDING|ATTENTION/.test(b)) return "amber";
  if (/LIVE|CONNECTED|ACTIVE|OK/.test(b)) return "green";
  return "grey";
}

function Row({ icon, label, value, tone }: { icon: typeof Clock01Icon; label: string; value: React.ReactNode; tone?: string }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2">
      <span className="flex items-center gap-2.5 text-[12px] uppercase text-[#A1A1AA]">
        <Icon icon={icon} size={14} />
        {label}
      </span>
      <span className="text-right text-[12px] uppercase" style={{ color: tone ?? "#E4E4E7" }}>{value}</span>
    </div>
  );
}

const linesPanel = (lines: number) => (
  <SectionBones>
    <DashboardPanel className="p-4">
      <LineBones lines={lines} />
    </DashboardPanel>
  </SectionBones>
);

function SettingsSkeleton() {
  return (
    <Skeleton what="the settings" look="page">
      <SectionBones>
        <TileBones kind="dashboard" count={4} />
      </SectionBones>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.6fr)]">
        <div className="space-y-5">
          {linesPanel(6)}
          {linesPanel(5)}
        </div>
        <div className="space-y-5">
          {linesPanel(4)}
          {linesPanel(4)}
          {linesPanel(3)}
        </div>
      </div>
    </Skeleton>
  );
}

export function SettingsIndexPage() {
  const isAdmin = useIsAdmin();
  const router = useRouter();
  const [data, setData] = React.useState<Overview | null>(null);
  const [syncedAt] = React.useState(() => new Date());

  React.useEffect(() => {
    let cancelled = false;
    const next: Overview = {};
    void Promise.allSettled([
      isAdmin ? settingsApi.logins({ pageSize: "1" }).then((res) => { next.logins = res.data.summary; }) : undefined,
      settingsApi.accessAudit({ page: "1", pageSize: "3" }).then((res) => { next.audit = res.data; }),
      settingsApi.dataIntegrations().then((res) => { next.integrations = res.data.items; }),
      safetyApi.listForms().then((res) => { next.forms = res.data.items.filter((form) => !form.clientHistory); }),
      settingsApi.payrollRules().then((res) => { next.payroll = res.data; }),
      settingsApi.timeCategories().then((res) => { next.categories = res.data.items; }),
    ]).then(() => {
      if (!cancelled) setData({ ...next });
    });
    return () => {
      cancelled = true;
    };
  }, [isAdmin]);

  useSetHeaderActions(
    <>
      <span className="order-0 hidden whitespace-nowrap font-sans text-[13px] uppercase leading-5 text-[#E4E4E7] md:inline">
        Last synced {syncedAt.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}
      </span>
      {isAdmin ? (
        <div className="order-2 flex gap-2">
          <DashboardToolbarButton onClick={() => router.push("/settings/access-control/users")}>Users</DashboardToolbarButton>
          <DashboardToolbarButton variant="primary" onClick={() => router.push("/settings/company-profile")}>Finish setup</DashboardToolbarButton>
        </div>
      ) : null}
    </>,
    [router, syncedAt, isAdmin],
  );

  if (!data) return <SettingsSkeleton />;
  const { logins, audit, integrations, forms, payroll, categories } = data;
  const formsAt = (status: string) => forms?.filter((form) => form.status === status).length ?? "—";
  const failedLogins = audit?.summary.failed ?? 0;
  const liveIntegrations = integrations?.filter((i) => badgeTone(i.badge) === "green").length ?? 0;

  return (
    <div className="space-y-5 bg-[#09090B] p-5">
      <AdminOnlyNote />
      <section>
        <SectionHead title="Configuration health" href="/settings/company-profile" action={isAdmin ? "Finish setup" : "View"} />
        <FigureTiles
          tiles={[
            { kind: "form", label: "Form templates", value: String(forms?.length ?? "—"), notes: [`${formsAt("ACTIVE")} on the phones · ${formsAt("DRAFT")} drafts`] },
            { kind: "login", label: "Logins", value: String(logins?.total ?? "—"), act: Boolean(logins?.needAttention), notes: [isAdmin ? `${logins?.needAttention ?? "—"} to look at` : "Admins only"] },
            { kind: "problem", label: "Failed logins", value: String(failedLogins), act: true, notes: ["Last 7 days"] },
            { kind: "phone", label: "Integrations", value: String(integrations?.length ?? "—"), notes: [`${liveIntegrations} live`] },
          ]}
        />
      </section>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.6fr)]">
        <div className="space-y-5">
          <section>
            <SectionHead title="Payroll rules" href="/settings/payroll-rules" action={isAdmin ? "Edit rules" : "View"} />
            <DashboardPanel className="divide-y-[0.5px] divide-[#27272A] px-4 py-2">
              <Row icon={Clock01Icon} label="Clock rounding" value={payroll?.roundClockEntries ?? "—"} />
              <Row icon={Calendar03Icon} label="Pay cycle" value={payroll?.payCycleLength ?? "—"} />
              <Row icon={Clock01Icon} label="Overtime threshold" value={payroll?.overtimeThreshold ?? "—"} />
              <Row icon={CheckmarkCircle02Icon} label="Auto-approve clean entries" value={payroll ? (payroll.autoApproveClean ? "On" : "Off") : "—"} tone={payroll?.autoApproveClean ? "#05DF72" : undefined} />
              <Row icon={File02Icon} label="Admin note on edits" value={payroll ? (payroll.requireAdminNote ? "Required" : "Optional") : "—"} tone={payroll?.requireAdminNote ? "#05DF72" : undefined} />
              <p className="flex items-center gap-2 py-2 text-[12px] uppercase text-[#FFB900]">
                <Icon icon={Alert02Icon} size={14} />
                Only the overtime threshold is used by Payroll · the others are written down, not applied
              </p>
            </DashboardPanel>
          </section>
          <section>
            <SectionHead title={`Time categories · ${categories?.length ?? 0} configured`} href="/settings/payroll-rules?tab=time-categories" action={isAdmin ? "Edit categories" : "View"} />
            <DashboardPanel className="divide-y-[0.5px] divide-[#27272A]">
              {(categories ?? []).slice(0, 5).map((c) => (
                <div key={c.id} className="flex items-center justify-between gap-3 p-4">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className={ring}><Icon icon={Clock01Icon} /></span>
                    <div className="min-w-0">
                      <p className="text-[13px] uppercase text-[#E4E4E7]">{c.name}</p>
                      <p className="text-[12px] uppercase text-[#A1A1AA]">{[c.paid ? "Paid" : "Unpaid", c.billable ? "Billable" : "Non-billable", c.countsToOt ? "Counts to OT" : null].filter(Boolean).join(" · ")}</p>
                    </div>
                  </div>
                  <Pill tone={c.billable ? "green" : c.paid ? "amber" : "grey"}>{c.payrollCode || c.code}</Pill>
                </div>
              ))}
            </DashboardPanel>
            <p className="mt-2 text-[12px] uppercase text-[#A1A1AA]">Payroll codes map to ADP manual entry</p>
          </section>
        </div>

        <div className="space-y-5">
          <section>
            <SectionHead title="Logins" href={isAdmin ? "/settings/access-control/users" : "/settings/access-control/audit"} action={isAdmin ? "Users" : "Audit log"} />
            <DashboardPanel className="divide-y-[0.5px] divide-[#27272A] px-4 py-2">
              {isAdmin ? (
                <>
                  <Row icon={UserIcon} label="All logins" value={logins?.total ?? "—"} />
                  <Row icon={Clock01Icon} label="Sign-ups waiting" value={logins?.marks.WAITING ?? "—"} tone={logins?.marks.WAITING ? "#FFB900" : undefined} />
                  <Row icon={UserGroupIcon} label="With no employee" value={logins?.marks.NO_EMPLOYEE ?? "—"} tone={logins?.marks.NO_EMPLOYEE ? "#FFB900" : undefined} />
                </>
              ) : null}
              <Row icon={LockIcon} label="Failed logins · 7 days" value={failedLogins} tone={failedLogins > 0 ? "#FF6467" : undefined} />
            </DashboardPanel>
          </section>
          <section>
            <SectionHead title="Integrations & sync" href="/settings/integrations" action="Integrations" />
            <DashboardPanel className="divide-y-[0.5px] divide-[#27272A]">
              {(integrations ?? []).map((i) => (
                <Link key={i.id} href={i.badge === "NOT CONNECTED" || !i.href ? "/settings/integrations" : i.href} className="flex items-center justify-between gap-3 p-4">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className={ring}><Icon icon={Link04Icon} /></span>
                    <div className="min-w-0">
                      <p className="text-[13px] uppercase text-[#E4E4E7]">{i.name}</p>
                      <p className="truncate text-[12px] uppercase text-[#A1A1AA]">{i.summary}</p>
                    </div>
                  </div>
                  {i.badge ? <Pill tone={badgeTone(i.badge)}>{i.badge}</Pill> : null}
                </Link>
              ))}
            </DashboardPanel>
          </section>
          <section>
            <SectionHead title="Recent configuration changes" href="/settings/access-control/audit" action="Audit log" />
            <DashboardPanel className="divide-y-[0.5px] divide-[#27272A]">
              {(audit?.items ?? []).map((e) => (
                <div key={e.id} className="flex items-center gap-3 p-4">
                  <span className={ring}><Icon icon={File02Icon} /></span>
                  <div className="min-w-0">
                    <p className="text-[13px] uppercase text-[#E4E4E7]">{e.action}</p>
                    <p className="truncate text-[12px] uppercase text-[#A1A1AA]">{[e.target, e.actor, e.timeLabel].filter(Boolean).join(" · ")}</p>
                  </div>
                </div>
              ))}
              {audit && audit.items.length === 0 ? <p className="p-4 text-[12px] uppercase text-[#A1A1AA]">No changes logged yet</p> : null}
            </DashboardPanel>
          </section>
        </div>
      </div>
    </div>
  );
}
