"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircleIcon,
  Calendar03Icon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  DashboardSpeed01Icon,
  PackageIcon,
  Search01Icon,
  Time04Icon,
  TruckIcon,
} from "@hugeicons/core-free-icons";
import { DashboardPanel, DashboardToolbarButton } from "@dark-horse-safety/ui";
import { fleetApi, type FleetCockpit } from "@/lib/fleet-api";
import { toastApiError } from "@/lib/toast";
import { formatYardTime } from "@/lib/yard-time";
import { useSession } from "@/features/app-shell/session-context";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { PageLoader } from "@/features/loading/brand-loader";
import {
  AMBER,
  GREEN,
  Icon,
  Legend,
  Pill,
  RED,
  SectionHead,
  StatCard,
  money,
} from "@/features/dashboard/cockpit-ui";

/** Compact money ("$11.2K"); a dash when the value is unknown. */
function compactMoney(n: number | null) {
  if (!n) return "—";
  if (n >= 1000) return `$${(n / 1000).toFixed(1)}K`;
  return money(n);
}

/** The truck audits: the client's truck inventory forms. */
const AUDITS_HREF = `/fleet/inspections?type=${encodeURIComponent("TRUCK INVENTORY")}`;

function toneColor(tone: string) {
  return tone === "success" ? GREEN : tone === "warning" ? AMBER : tone === "error" ? RED : "#71717B";
}

function pillTone(tone: string): "green" | "amber" | "red" | "grey" {
  return tone === "success" ? "green" : tone === "warning" ? "amber" : tone === "error" ? "red" : "grey";
}

/** Figma "Equipment by category": label, ready-share bar, ready/total. */
function CategoryBar({ name, ready, total }: { name: string; ready: number; total: number }) {
  const pct = total ? ready / total : 0;
  const color = pct >= 0.95 ? GREEN : pct >= 0.8 ? AMBER : RED;
  return (
    <div className="grid grid-cols-[minmax(0,180px)_minmax(0,1fr)_56px] items-center gap-4 py-1">
      <span className="truncate font-sans text-[13px] uppercase leading-5 text-[#71717B]" title={name}>
        {name}
      </span>
      <span className="h-1.5 overflow-hidden rounded-full" style={{ background: `${color}33` }}>
        <span className="block h-full rounded-full" style={{ width: `${pct * 100}%`, background: color }} />
      </span>
      <span className="text-right font-sans text-[13px] leading-5 text-[#E4E4E7]">
        {ready}/{total}
      </span>
    </div>
  );
}

/** Figma "Monthly truck audit": one block per truck, green when audited this month. */
function AuditBlocks({ audited, total }: { audited: number; total: number }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {Array.from({ length: total }, (_, i) => (
        <span key={i} className="h-2 w-4 rounded-[2px]" style={{ background: i < audited ? GREEN : AMBER }} />
      ))}
    </div>
  );
}

export function FleetDashboardPage() {
  const router = useRouter();
  const { user } = useSession();
  // Adding assets is admins and supervisors only (the API refuses others too).
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const [d, setD] = React.useState<FleetCockpit | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [failed, setFailed] = React.useState(false);
  const [reload, setReload] = React.useState(0);

  React.useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fleetApi
      .dashboardCockpit()
      .then((res) => {
        if (cancelled) return;
        setD(res.data);
        setFailed(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setFailed(true);
        toastApiError(err);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reload]);

  // When this page's numbers were read, in yard (Texas) time.
  const synced = d ? `${formatYardTime(d.syncedAt)} CT` : "";
  const toChase = d ? Math.max(0, d.audit.total - d.audit.audited) : 0;

  // Figma header: "Last synced …" · bell (order-1, from the shell) · Add asset · Chase N trucks
  useSetHeaderActions(
    <>
      {d ? (
        <span className="order-0 hidden whitespace-nowrap font-sans text-[13px] uppercase leading-5 text-[#E4E4E7] md:inline">
          Updated {synced}
        </span>
      ) : null}
      <div className="order-2 flex gap-2">
        {canManage ? <DashboardToolbarButton onClick={() => router.push("/fleet/assets/new")}>Add asset</DashboardToolbarButton> : null}
        <DashboardToolbarButton variant="primary" onClick={() => router.push(AUDITS_HREF)}>
          {toChase ? `Chase ${toChase} truck${toChase === 1 ? "" : "s"}` : "Truck audits"}
        </DashboardToolbarButton>
      </div>
    </>,
    [router, synced, toChase, canManage],
  );

  if (loading && !d) {
    return (
      <PageLoader />
    );
  }
  if (failed || !d) {
    return (
      <div className="bg-[#09090B] p-5">
        <p className="mb-3 font-sans text-[13px] uppercase text-[#71717B]">Failed to load fleet dashboard.</p>
        <DashboardToolbarButton onClick={() => setReload((k) => k + 1)}>Retry</DashboardToolbarButton>
      </div>
    );
  }

  const h = d.health;
  const e = d.expiry;
  // The client gave no replacement values; the column shows once an asset has one.
  const hasValues = d.trucks.some((t) => t.value > 0);

  return (
    <div className="min-w-0 space-y-5 bg-[#09090B] p-5">
      <section>
        <SectionHead title="Fleet health" href="/fleet/trucks" action="View all trucks" />
        <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard
            title="Trucks road-ready"
            icon={TruckIcon}
            value={`${h.trucksReady}/${h.trucksTotal}`}
            tone={GREEN}
            meta={`${d.trucksShown} shown below · ${h.trucksInShop} in shop`}
            href="/fleet/trucks"
          />
          <StatCard
            title="Equipment accounted"
            icon={PackageIcon}
            value={`${h.accountedPct}%`}
            tone={h.accountedPct >= 95 ? GREEN : AMBER}
            meta={`${h.accountedValue ? `${compactMoney(h.accountedValue)} across ` : ""}${h.accountedTrucks} trucks with equipment`}
            href="/fleet/assets"
          />
          <StatCard
            title="Calibrations current"
            icon={DashboardSpeed01Icon}
            value={`${h.calibrated}/${h.calibrationsTotal}`}
            tone={h.calOverdue ? AMBER : GREEN}
            meta={`${h.calOverdue} overdue · ${h.calDue14} due ≤14d${h.calNoInterval ? ` · ${h.calNoInterval} no interval set` : ""}`}
            href="/fleet/calibration"
          />
          <StatCard
            title="Location not confirmed"
            icon={AlertCircleIcon}
            value={h.unconfirmedCount}
            tone={h.unconfirmedCount ? AMBER : undefined}
            meta={
              h.unaccountedCount
                ? `${h.unaccountedCount} reported missing${h.unaccountedValue != null ? ` · ${compactMoney(h.unaccountedValue)}` : ""}${h.unaccountedOverdue ? ` · ${h.unaccountedOverdue} overdue` : ""}`
                : "None reported missing"
            }
            href={h.unconfirmedCount ? "/fleet/unaccounted?status=UNCONFIRMED" : "/fleet/unaccounted"}
          />
        </div>
      </section>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <div className="space-y-5">
          <section>
            <SectionHead title="Trucks · equipment manifest health" href="/fleet/trucks" action={`View all ${h.trucksTotal} trucks`} />
            {/* Scrolls inside its panel on narrow screens. */}
            <DashboardPanel className="overflow-x-auto p-0">
              <table className="w-full min-w-[560px] font-sans text-[13px] uppercase leading-5">
                <thead>
                  <tr className="border-b-[0.5px] border-[#27272A] text-left text-[12px] text-[#E4E4E7]">
                    <th className="px-3 py-2 font-normal">Truck</th>
                    <th className="px-3 py-2 text-right font-normal">Assigned to</th>
                    <th className="px-3 py-2 text-right font-normal">Manifest</th>
                    <th className="px-3 py-2 text-right font-normal">Last audit</th>
                    {hasValues ? <th className="px-3 py-2 text-right font-normal">Value</th> : null}
                    <th className="px-3 py-2 font-normal">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {d.trucks.length ? (
                    d.trucks.map((t) => (
                      <tr
                        key={t.truck}
                        className={`border-b-[0.5px] border-[#27272A] last:border-0 ${t.id ? "cursor-pointer hover:bg-[#27272A]/40" : ""}`}
                        onClick={() => t.id && router.push(`/fleet/trucks/${t.id}`)}
                      >
                        <td className="whitespace-nowrap px-3 py-2 text-[#71717B]">
                          {t.id ? <Link href={`/fleet/trucks/${t.id}`} onClick={(event) => event.stopPropagation()}>{t.truck}</Link> : t.truck}
                        </td>
                        <td className="px-3 py-2 text-right text-[#71717B]">{t.assignedTo ?? "Spare"}</td>
                        <td className="px-3 py-2 text-right" style={{ color: toneColor(t.manifestTone) }}>
                          {t.manifest}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-right" style={{ color: t.auditStale ? AMBER : "#E4E4E7" }}>
                          {t.lastAudit}
                        </td>
                        {hasValues ? <td className="px-3 py-2 text-right text-[#71717B]">{t.value ? compactMoney(t.value) : "Not set"}</td> : null}
                        <td className="whitespace-nowrap px-3 py-2">
                          <Pill tone={pillTone(t.statusTone)}>{t.status}</Pill>
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={6} className="px-3 py-4 text-[#71717B]">
                        No trucks yet
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </DashboardPanel>
            <p className="mt-2 font-sans text-[12px] uppercase leading-4 text-[#71717B]">
              Showing {d.trucksShown} of {h.trucksTotal}
              {d.averageTruckValue ? ` · about ${compactMoney(d.averageTruckValue)} of equipment per truck` : ""} · open a truck
              for its manifest
            </p>
          </section>

          <section>
            <SectionHead title="Equipment by category" href="/fleet/assets" action="View equipment" />
            <DashboardPanel className="p-4">
              {d.categories.length ? (
                d.categories.map((c) => <CategoryBar key={c.name} {...c} />)
              ) : (
                <p className="font-sans text-[13px] uppercase text-[#71717B]">No equipment yet</p>
              )}
            </DashboardPanel>
          </section>

          <section>
            <SectionHead title="Expiry clock · next 30 days" href="/fleet/calibration" action="View calibration" />
            <div className="grid gap-5 sm:grid-cols-2">
              <StatCard
                title="Overdue"
                icon={Clock01Icon}
                value={e.overdue}
                tone={e.overdue ? RED : undefined}
                meta={e.overdueFirst ?? "Nothing overdue"}
                href="/fleet/calibration?status=OVERDUE"
              />
              <StatCard
                title="Due in 7 days"
                icon={Time04Icon}
                value={e.due7}
                tone={e.due7 ? AMBER : undefined}
                meta="Calibrations"
                href="/fleet/calibration?status=DUE_SOON"
              />
              <StatCard
                title="Due in 8–30 days"
                icon={Calendar03Icon}
                value={e.due30}
                tone={e.due30 ? AMBER : undefined}
                meta="Calibrations"
                href="/fleet/calibration?status=DUE_SOON"
              />
              <StatCard
                title="Current"
                icon={CheckmarkCircle02Icon}
                value={e.current}
                meta={`Due after 30 days${e.noInterval ? ` · ${e.noInterval} with no interval set` : ""}`}
                href="/fleet/calibration?status=CURRENT"
              />
            </div>
          </section>
        </div>

        <div className="space-y-5">
          <section>
            <SectionHead title="Monthly truck audit" href={AUDITS_HREF} action={toChase ? `Chase ${toChase} trucks` : "View audits"} />
            <DashboardPanel className="space-y-3 p-4">
              <p className="font-sans text-[20px] leading-7 text-[#E4E4E7]">
                {d.audit.audited}/{d.audit.total}{" "}
                <span className="text-[12px] uppercase text-[#71717B]">audited this month</span>
              </p>
              <AuditBlocks audited={d.audit.audited} total={d.audit.total} />
              <Legend
                items={[
                  { color: GREEN, label: `${d.audit.audited} audited` },
                  { color: AMBER, label: `${toChase} left` },
                ]}
              />
            </DashboardPanel>
          </section>

          <section>
            <SectionHead
              title={`Unaccounted${h.unaccountedValue != null ? ` · ${money(h.unaccountedValue)}` : ""}`}
              href="/fleet/unaccounted"
              action="View all"
            />
            <DashboardPanel className="p-2">
              {d.unaccounted.length ? (
                d.unaccounted.map((u) => (
                  <Link
                    key={u.id}
                    href={u.assetCode ? `/fleet/unaccounted?q=${encodeURIComponent(u.assetCode)}` : "/fleet/unaccounted"}
                    className="flex items-center gap-3 rounded-md px-2 py-2 hover:bg-[#27272A]/40"
                  >
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-[#09090B] ring-[0.5px] ring-inset ring-[#3F3F46] text-[#71717B]">
                      <Icon icon={Search01Icon} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-sans text-[13px] uppercase leading-5 text-[#E4E4E7]">{u.label}</span>
                      <span className="block truncate font-sans text-[12px] uppercase leading-4 text-[#71717B]">{u.meta}</span>
                    </span>
                    <Pill tone={u.unconfirmed ? "amber" : "red"}>{u.unconfirmed ? "Not confirmed" : u.value ? compactMoney(u.value) : "Missing"}</Pill>
                  </Link>
                ))
              ) : (
                <p className="px-2 py-2 font-sans text-[13px] uppercase leading-5 text-[#71717B]">
                  Nothing unaccounted
                </p>
              )}
            </DashboardPanel>
            <p className="mt-2 font-sans text-[12px] uppercase leading-4 text-[#71717B]">
              {h.unconfirmedCount ? "Not confirmed: not on the truck's last inventory" : "Missing items are charged after the locate window"}
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
