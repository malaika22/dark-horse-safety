"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DashboardActivityRow,
  DashboardExceptionRow,
  DashboardPanel,
  DashboardPanelTitle,
  DashboardStatCell,
  DashboardStatGrid,
  DashboardStatRow,
  DashboardToolbarButton,
  cn,
  type DashboardBadgeVariant,
  type StatIconName,
} from "@dark-horse-safety/ui";
import {
  hrApi,
  type HrDashboardActivityItem,
  type HrDashboardOverview,
  type HrDashboardReviewItem,
  type HrDashboardStat,
} from "@/lib/hr-api";
import { toastApiError } from "@/lib/toast";
import { BrandLoader } from "@/features/loading/brand-loader";
import {
  useSetHeaderActions,
  useSetHeaderBreadcrumb,
} from "@/features/app-shell/header-actions-context";

function PlusPersonIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M12 12a4 4 0 100-8 4 4 0 000 8zM4 20a8 8 0 0116 0"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
      <path
        d="M19 8v6M16 11h6"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
    </svg>
  );
}

function SegmentTabs({
  tabs,
  value,
  onChange,
}: {
  tabs: Array<{ id: string; label: string }>;
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <div className="flex flex-nowrap items-center gap-1.5">
      {tabs.map((tab) => {
        const active = tab.id === value;
        return (
          <button
            key={tab.id}
            type="button"
            onClick={() => onChange(tab.id)}
            className={cn(
              "inline-flex h-7 shrink-0 items-center rounded-full px-3 font-sans text-[12px] font-normal uppercase transition-colors md:text-[12px]",
              active
                ? "bg-[#E4E4E7] text-[#111111]"
                : "bg-[#18181B] text-[#71717B] hover:bg-[#333333] hover:text-[#E4E4E7]",
            )}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}

function ViewAllButton({
  label = "View All",
  onClick,
}: {
  label?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-4 py-2.5 font-sans text-[12px] font-normal uppercase text-[#E4E4E7] transition-colors hover:border-[#27272A] hover:bg-[#27272A] md:text-[13px]"
    >
      {label}
      <span aria-hidden>→</span>
    </button>
  );
}

function toIcon(name: string): StatIconName {
  const allowed: StatIconName[] = [
    "time",
    "edit",
    "gps",
    "wrench",
    "document",
    "lightning",
    "folder",
    "customers",
    "hr",
  ];
  return (allowed.includes(name as StatIconName)
    ? name
    : "document") as StatIconName;
}

function StatFromApi({
  stat,
  title,
  onAction,
}: {
  stat: HrDashboardStat;
  title: string;
  onAction: () => void;
}) {
  return (
    <DashboardStatCell
      title={title}
      value={String(stat.value)}
      meta={stat.meta}
      icon={toIcon(stat.icon)}
      action={stat.action}
      onAction={onAction}
    />
  );
}

function activityVariant(v: string): DashboardBadgeVariant {
  if (v === "error") return "error";
  if (v === "success") return "success";
  if (v === "review") return "review";
  if (v === "gold") return "gold";
  return "warning";
}

export function HrDashboardPage() {
  const router = useRouter();
  const [loading, setLoading] = React.useState(true);
  const [data, setData] = React.useState<HrDashboardOverview | null>(null);
  const [reviewTab, setReviewTab] = React.useState("all");
  const [activityTab, setActivityTab] = React.useState("all");
  const [reloadKey, setReloadKey] = React.useState(0);

  useSetHeaderBreadcrumb("Employees & HR / HR Dashboard");
  useSetHeaderActions(
    <div className="flex flex-wrap items-center gap-2">
      {data?.lastSyncLabel ? (
        <span className="hidden font-sans text-[12px] uppercase text-[#71717B] lg:inline">
          {data.lastSyncLabel}
        </span>
      ) : null}
      <DashboardToolbarButton
        variant="primary"
        leftIcon={<PlusPersonIcon />}
        showChevron
        onClick={() => router.push("/hr/employees/new")}
      >
        Add Employee
      </DashboardToolbarButton>
    </div>,
    [router, data?.lastSyncLabel],
  );

  React.useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const res = await hrApi.dashboardOverview();
        if (!cancelled) setData(res.data);
      } catch (err) {
        if (!cancelled) {
          toastApiError(err);
          setData(null);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const reviews = React.useMemo(() => {
    if (!data) return [] as HrDashboardReviewItem[];
    if (reviewTab === "all") return data.needingReview;
    return data.needingReview.filter((r) => r.category === reviewTab);
  }, [data, reviewTab]);

  const activities = React.useMemo(() => {
    if (!data) return [] as HrDashboardActivityItem[];
    if (activityTab === "all") return data.activity;
    return data.activity.filter((a) => a.type === activityTab);
  }, [data, activityTab]);

  if (loading && !data) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center bg-shell">
        <BrandLoader label="Loading HR dashboard" />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="overflow-x-hidden bg-[#09090B] p-5">
        <p className="mb-3 font-sans text-[13px] uppercase text-[#71717B]">
          Failed to load HR dashboard.
        </p>
        <DashboardToolbarButton onClick={() => setReloadKey((k) => k + 1)}>
          Retry
        </DashboardToolbarButton>
      </div>
    );
  }

  const s = data.stats;

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <p className="font-sans text-[12px] uppercase text-[#71717B] lg:hidden">
        {data.lastSyncLabel}
      </p>

      <DashboardStatGrid>
        <DashboardStatRow columns={5}>
          <StatFromApi
            title="Active Employees"
            stat={s.activeEmployees}
            onAction={() => router.push(s.activeEmployees.href)}
          />
          <StatFromApi
            title="On Shift"
            stat={s.onShift}
            onAction={() => router.push(s.onShift.href)}
          />
          <StatFromApi
            title="Pending Requests"
            stat={s.pendingRequests}
            onAction={() => router.push(s.pendingRequests.href)}
          />
          <StatFromApi
            title="Time Off Reqs"
            stat={s.timeOffReqs}
            onAction={() => router.push(s.timeOffReqs.href)}
          />
          <StatFromApi
            title="Cert Expirations"
            stat={s.certExpirations}
            onAction={() => router.push(s.certExpirations.href)}
          />
        </DashboardStatRow>
        <DashboardStatRow columns={4}>
          <StatFromApi
            title="Payroll-Ready"
            stat={s.payrollReady}
            onAction={() => router.push(s.payrollReady.href)}
          />
          <StatFromApi
            title="Training Due"
            stat={s.trainingDue}
            onAction={() => router.push(s.trainingDue.href)}
          />
          <StatFromApi
            title="Onboarding"
            stat={s.onboarding}
            onAction={() => router.push(s.onboarding.href)}
          />
          <StatFromApi
            title="Supervisor Routing"
            stat={s.supervisorRouting}
            onAction={() => router.push(s.supervisorRouting.href)}
          />
        </DashboardStatRow>
      </DashboardStatGrid>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:gap-5">
        <DashboardPanel className="flex min-h-0 flex-col p-4 sm:p-5">
          <DashboardPanelTitle
            icon="lightning"
            title="Needing Review"
            trailing={
              <SegmentTabs
                tabs={data.reviewCategories}
                value={reviewTab}
                onChange={setReviewTab}
              />
            }
          />
          <div className="mt-4 min-h-0 flex-1">
            {reviews.length === 0 ? (
              <p className="py-6 font-sans text-[12px] uppercase text-[#71717B]">
                Nothing needs review
              </p>
            ) : (
              <ul className="list-none space-y-0">
                {reviews.map((row) => (
                  <DashboardExceptionRow
                    key={row.id}
                    tag={row.categoryLabel}
                    tagVariant="gold"
                    title={row.title}
                    action="Review"
                    onAction={() => router.push(row.href)}
                  />
                ))}
              </ul>
            )}
          </div>
          <ViewAllButton
            onClick={() => router.push("/hr/time-edit-requests")}
          />
        </DashboardPanel>

        <DashboardPanel className="flex min-h-0 flex-col p-4 sm:p-5">
          <DashboardPanelTitle
            icon="lightning"
            title="Recent HR Activity"
            trailing={
              <SegmentTabs
                tabs={data.activityTypes}
                value={activityTab}
                onChange={setActivityTab}
              />
            }
          />
          <div className="mt-4 min-h-0 flex-1">
            {activities.length === 0 ? (
              <p className="py-6 font-sans text-[12px] uppercase text-[#71717B]">
                No recent activity
              </p>
            ) : (
              <ul className="list-none space-y-0">
                {activities.map((row) => (
                  <button
                    key={row.id}
                    type="button"
                    className="block w-full text-left"
                    onClick={() => router.push(row.href)}
                  >
                    <DashboardActivityRow
                      title={row.title}
                      subtitle={row.subtitle}
                      status={row.status}
                      statusVariant={activityVariant(row.statusVariant)}
                    />
                  </button>
                ))}
              </ul>
            )}
          </div>
          <ViewAllButton onClick={() => router.push("/hr/time-entries")} />
        </DashboardPanel>
      </div>
    </div>
  );
}
