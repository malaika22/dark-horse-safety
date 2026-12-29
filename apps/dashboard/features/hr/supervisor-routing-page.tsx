"use client";

import * as React from "react";
import {
  DashboardSelect,
  DashboardModal,
  DashboardStatCell,
  DashboardStatGrid,
  DashboardStatRow,
  DashboardToolbarButton,
  cn,
} from "@dark-horse-safety/ui";
import Link from "next/link";
import {
  hrApi,
  type HrSupervisorRecordGroup,
  type HrSupervisorRoute,
} from "@/lib/hr-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { BrandLoader, PageLoader } from "@/features/loading/brand-loader";
import { useSession } from "@/features/app-shell/session-context";
import { useUrlParams } from "@/lib/use-url-search";
import {
  useSetHeaderActions,
  useSetHeaderBreadcrumb,
} from "@/features/app-shell/header-actions-context";
import { PayrollPrimaryButton } from "@/features/hr/payroll-resolve-modals";

type Kpi = {
  supervisors: number;
  supervisorsMeta: string;
  crews: number;
  crewsMeta: string;
  members: number;
  membersMeta: string;
  regions: number;
  regionsMeta: string;
  unrouted: number;
  unroutedMeta: string;
};

const EMPTY_KPI: Kpi = {
  supervisors: 0,
  supervisorsMeta: "—",
  crews: 0,
  crewsMeta: "—",
  members: 0,
  membersMeta: "—",
  regions: 0,
  regionsMeta: "—",
  unrouted: 0,
  unroutedMeta: "—",
};

type ManagerTier = "OPS_MGR" | "HSE_MGR";
const PAGE_SIZE = 24;
const URL_DEFAULTS = { tier: "OPS_MGR", page: "1" };

function AddRouteIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <rect x="4" y="5" width="16" height="15" rx="2" stroke="currentColor" strokeWidth="1.75" />
      <path d="M8 3v4M16 3v4M12 11v6M9 14h6" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
    </svg>
  );
}

function StatusPill({ status }: { status: string }) {
  const s = status.toUpperCase();
  const tone =
    s === "ACTIVE"
      ? "bg-[#203B2C] text-[#ACEBCE]"
      : "bg-[#2A2618] text-[#CAC897]";
  return (
    <span
      className={cn(
        "inline-flex rounded-full px-2.5 py-1 font-sans text-[12px] font-normal uppercase tracking-[-0.01em]",
        tone,
      )}
    >
      {s}
    </span>
  );
}

function FieldInput({
  label,
  value,
  onChange,
  placeholder,
  type,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  type?: "number";
}) {
  return (
    <label className="block min-w-0">
      <span className="mb-1.5 block font-sans text-[12px] uppercase text-[#71717B]">
        {label}
      </span>
      <input
        value={value}
        type={type}
        min={type === "number" ? 0 : undefined}
        step={type === "number" ? 1 : undefined}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none placeholder:text-[#3F3F46]"
      />
    </label>
  );
}

function SupervisorCard({ route }: { route: HrSupervisorRoute }) {
  return (
    <div className="flex min-w-0 flex-col">
      <div className="rounded-lg border-[0.5px] border-[#27272A] bg-panel p-4">
        <div className="mb-3 flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate font-sans text-[13px] font-[590] uppercase text-[#E4E4E7]">
              {route.name}
            </p>
            <p className="mt-0.5 font-sans text-[12px] uppercase text-[#71717B]">
              {route.code}
              {route.supervisorName ? ` · ${route.supervisorName}` : ""}
            </p>
          </div>
          <StatusPill status={route.status} />
        </div>
        <p className="mb-3 font-sans text-[12px] uppercase text-[#C8C8C8]">
          {route.locationLabel}
        </p>
        <div className="space-y-1.5 border-t-[0.5px] border-[#18181B] pt-3">
          <div className="flex justify-between gap-2">
            <span className="font-sans text-[12px] uppercase text-[#71717B]">
              Escalates To
            </span>
            <span className="text-right font-sans text-[12px] uppercase text-[#E4E4E7]">
              {route.escalateLabel}
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="font-sans text-[12px] uppercase text-[#71717B]">
              Backup When Absent
            </span>
            <span className="text-right font-sans text-[12px] uppercase text-[#E4E4E7]">
              {route.backupName || "—"}
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="font-sans text-[12px] uppercase text-[#71717B]">
              Coverage Window
            </span>
            <span className="text-right font-sans text-[12px] uppercase text-[#E4E4E7]">
              {route.coverageWindow || "—"}
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="font-sans text-[12px] uppercase text-[#71717B]">
              On-Call
            </span>
            <span className="text-right font-sans text-[12px] uppercase text-[#E4E4E7]">
              {route.onCall ? "YES" : "NO"}
            </span>
          </div>
        </div>
        <div className="mt-3 border-t-[0.5px] border-[#18181B] pt-3">
          <p className="mb-2 font-sans text-[12px] uppercase text-[#71717B]">
            Approves
          </p>
          <div className="flex flex-wrap gap-1.5">
            {!route.approvesTimeEdit && !route.approvesTimeOff ? (
              <span className="font-sans text-[12px] uppercase text-[#71717B]">—</span>
            ) : null}
            {route.approvesTimeEdit ? (
              <span className="rounded-md bg-[#1A2744] px-2 py-1 font-sans text-[12px] font-normal uppercase text-[#6B9EFF]">
                Time Edit
              </span>
            ) : null}
            {route.approvesTimeOff ? (
              <span className="rounded-md bg-[#1A2744] px-2 py-1 font-sans text-[12px] font-normal uppercase text-[#6B9EFF]">
                Time Off
              </span>
            ) : null}
          </div>
        </div>
      </div>
      <div className="mx-auto h-4 w-px bg-[#27272A]" aria-hidden />
      <div className="rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2.5 text-center">
        <p className="font-sans text-[13px] font-normal uppercase text-[#E4E4E7]">
          {route.memberCount} Members
        </p>
        <p className="mt-0.5 font-sans text-[12px] uppercase text-[#71717B]">
          {route.crew || "—"}
        </p>
      </div>
    </div>
  );
}

function RecordCard({ group }: { group: HrSupervisorRecordGroup }) {
  return (
    <Link
      href={`/hr/employees/${group.supervisorId}`}
      className="flex min-w-0 flex-col rounded-lg border-[0.5px] border-[#27272A] bg-panel p-4 hover:bg-[#18181B]"
    >
      <p className="truncate font-sans text-[13px] font-[590] uppercase text-[#E4E4E7]">{group.name}</p>
      <p className="mt-0.5 font-sans text-[12px] uppercase text-[#71717B]">
        {group.code} · {group.roleTitle || "—"}
      </p>
      <p className="mt-3 font-sans text-[13px] uppercase text-[#E4E4E7]">
        {group.memberCount} current staff report to them
      </p>
    </Link>
  );
}

const EMPTY_FORM = {
  managerTier: "OPS_MGR" as ManagerTier,
  supervisorEmployeeId: "",
  approvesTimeEdit: false,
  approvesTimeOff: false,
  name: "",
  code: "",
  region: "",
  crew: "",
  escalatesTo: "",
  escalateDelay: "",
  backupName: "",
  coverageWindow: "",
  memberCount: "",
  onCall: false,
  status: "ACTIVE",
};

export function SupervisorRoutingPage() {
  const { user } = useSession();
  // Only admins may add routes (the API refuses others).
  const isAdmin = user?.role?.toUpperCase() === "ADMIN";
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  const tier: ManagerTier = url.tier === "HSE_MGR" ? "HSE_MGR" : "OPS_MGR";
  const page = Math.max(1, Number(url.page) || 1);
  const [kpi, setKpi] = React.useState<Kpi>(EMPTY_KPI);
  const [routes, setRoutes] = React.useState<HrSupervisorRoute[]>([]);
  const [total, setTotal] = React.useState(0);
  const [fromRecords, setFromRecords] = React.useState<HrSupervisorRecordGroup[]>([]);
  const [structureDrives, setStructureDrives] = React.useState<
    Array<{ id: string; label: string; href: string; description: string }>
  >([]);
  const [supervisorOptions, setSupervisorOptions] = React.useState<Array<{ value: string; label: string }>>([]);
  const [loadedOnce, setLoadedOnce] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [reloadKey, setReloadKey] = React.useState(0);
  const [addOpen, setAddOpen] = React.useState(false);
  const [form, setForm] = React.useState(EMPTY_FORM);

  useSetHeaderBreadcrumb("Employees & HR / Supervisor Routing");

  // KPIs do not depend on the tier: load them once per save.
  React.useEffect(() => {
    void hrApi
      .supervisorRoutingKpi()
      .then((res) => setKpi(res.data))
      .catch(toastApiError);
  }, [reloadKey]);

  React.useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const overviewRes = await hrApi.supervisorRoutingOverview({
          managerTier: tier,
          page,
          pageSize: PAGE_SIZE,
        });
        if (cancelled) return;
        setRoutes(overviewRes.data.routes.items);
        setTotal(overviewRes.data.routes.total);
        setFromRecords(overviewRes.data.fromRecords);
        setStructureDrives(overviewRes.data.structureDrives);
        setLoadedOnce(true);
      } catch (err) {
        toastApiError(err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [tier, page, reloadKey]);

  const openAdd = React.useCallback(() => {
    setForm({ ...EMPTY_FORM, managerTier: tier });
    setAddOpen(true);
    if (!supervisorOptions.length) {
      void hrApi
        .supervisorRouteOptions()
        .then((res) =>
          setSupervisorOptions(
            res.data.map((e) => ({ value: e.id, label: `${e.name} (${e.code})${e.roleTitle ? ` · ${e.roleTitle}` : ""}` })),
          ),
        )
        .catch(toastApiError);
    }
  }, [tier, supervisorOptions.length]);

  useSetHeaderActions(
    isAdmin ? (
      <DashboardToolbarButton
        variant="primary"
        leftIcon={<AddRouteIcon />}
        onClick={openAdd}
      >
        Add Route
      </DashboardToolbarButton>
    ) : null,
    [openAdd, isAdmin],
  );

  const membersInvalid =
    form.memberCount.trim() !== "" && !/^\d+$/.test(form.memberCount.trim());

  async function saveRoute() {
    if (!form.name.trim()) {
      toastApiError(new Error("Name is required"));
      return;
    }
    if (membersInvalid) {
      toastApiError(new Error("Members must be a whole number"));
      return;
    }
    setBusy(true);
    try {
      await hrApi.createSupervisorRoute({
        name: form.name.trim(),
        code: form.code.trim() || undefined,
        region: form.region.trim() || undefined,
        crew: form.crew.trim() || undefined,
        escalatesTo: form.escalatesTo.trim() || undefined,
        escalateDelay: form.escalateDelay.trim() || undefined,
        backupName: form.backupName.trim() || undefined,
        coverageWindow: form.coverageWindow.trim() || undefined,
        memberCount: form.memberCount.trim()
          ? Number(form.memberCount)
          : undefined,
        onCall: form.onCall,
        status: form.status,
        managerTier: form.managerTier,
        supervisorEmployeeId: form.supervisorEmployeeId || undefined,
        approvesTimeEdit: form.approvesTimeEdit,
        approvesTimeOff: form.approvesTimeOff,
      });
      toastSuccess("Route added");
      setAddOpen(false);
      setForm(EMPTY_FORM);
      setReloadKey((k) => k + 1);
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  if (!loadedOnce) {
    return (
      <PageLoader />
    );
  }

  return (
    <>
      <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
        <DashboardStatGrid>
          <DashboardStatRow columns={5}>
            <DashboardStatCell
              title="Supervisors"
              value={String(kpi.supervisors)}
              meta={kpi.supervisorsMeta}
              icon="lightning"
            />
            <DashboardStatCell
              title="Crews"
              value={String(kpi.crews)}
              meta={kpi.crewsMeta}
              icon="folder"
            />
            <DashboardStatCell
              title="Members"
              value={String(kpi.members)}
              meta={kpi.membersMeta}
              icon="customers"
            />
            <DashboardStatCell
              title="Regions"
              value={String(kpi.regions)}
              meta={kpi.regionsMeta}
              icon="document"
            />
            <DashboardStatCell
              title="Unrouted"
              value={String(kpi.unrouted)}
              meta={kpi.unroutedMeta}
              icon="alert"
            />
          </DashboardStatRow>
        </DashboardStatGrid>

        <div className="flex justify-center">
          <div className="inline-flex rounded-full border-[0.5px] border-[#27272A] bg-[#141414] p-1">
            {(
              [
                ["OPS_MGR", "Ops Mgr"],
                ["HSE_MGR", "Hse Mgr"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setUrl({ tier: value, page: "1" })}
                aria-pressed={tier === value}
                className={cn(
                  "rounded-full px-5 py-2 font-sans text-[12px] font-normal uppercase transition-colors",
                  tier === value
                    ? "bg-[#1A2744] text-[#6B9EFF]"
                    : "text-[#71717B] hover:text-[#E4E4E7]",
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="relative">
          {loading ? (
            <div className="flex justify-center py-4">
              <BrandLoader />
            </div>
          ) : null}
          {routes.length > 0 ? (
            <>
              <div className="pointer-events-none absolute top-0 right-[12%] left-[12%] hidden h-px bg-[#27272A] lg:block" />
              <div className="mb-2 hidden justify-center gap-[12%] lg:flex">
                {routes.map((r) => (
                  <div key={`line-${r.id}`} className="h-4 w-px bg-[#27272A]" />
                ))}
              </div>
            </>
          ) : null}
          {routes.length === 0 && fromRecords.length > 0 ? (
            <div className="space-y-3">
              <p className="font-sans text-[12px] uppercase text-[#71717B]">
                No routes set up yet. From employee records (no manager tier set):
              </p>
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                {fromRecords.map((g) => (
                  <RecordCard key={g.supervisorId} group={g} />
                ))}
              </div>
            </div>
          ) : routes.length === 0 && !loading ? (
            <p className="py-10 text-center font-sans text-[13px] uppercase text-[#71717B]">
              No routes for this manager tier
            </p>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {routes.map((route) => (
                <SupervisorCard key={route.id} route={route} />
              ))}
            </div>
          )}
          {total > PAGE_SIZE ? (
            <div className="mt-4 flex items-center justify-end gap-3 font-sans text-[12px] uppercase text-[#71717B]">
              <span>
                {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)} of {total}
              </span>
              <DashboardToolbarButton disabled={page <= 1} onClick={() => setUrl({ page: String(page - 1) })}>
                Previous
              </DashboardToolbarButton>
              <DashboardToolbarButton
                disabled={page * PAGE_SIZE >= total}
                onClick={() => setUrl({ page: String(page + 1) })}
              >
                Next
              </DashboardToolbarButton>
            </div>
          ) : null}
        </div>

        <div className="rounded-lg border-[0.5px] border-[#27272A] bg-panel px-4 py-4 sm:px-5">
          <h2 className="mb-4 font-sans text-[13px] font-[590] uppercase text-[#E4E4E7]">
            This Structure Drives
          </h2>
          <div className="space-y-3">
            {structureDrives.map((item) => (
              <div
                key={item.id}
                className="grid gap-2 border-b-[0.5px] border-[#18181B] pb-3 last:border-0 last:pb-0 sm:grid-cols-[minmax(180px,240px)_1fr] sm:gap-6"
              >
                <Link
                  href={item.href}
                  className="text-left font-sans text-[12px] font-normal uppercase text-[#6B9EFF] hover:underline"
                >
                  {item.label}
                </Link>
                <p className="font-sans text-[12px] uppercase leading-relaxed text-[#71717B]">
                  {item.description}
                </p>
              </div>
            ))}
          </div>
        </div>
      </div>

      <DashboardModal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Add Route"
        widthClassName="max-w-lg"
        footer={
          <div className="flex justify-end gap-2">
            <DashboardToolbarButton onClick={() => setAddOpen(false)}>
              Cancel
            </DashboardToolbarButton>
            <PayrollPrimaryButton disabled={busy || membersInvalid} onClick={() => void saveRoute()}>
              Save Route
            </PayrollPrimaryButton>
          </div>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block min-w-0">
            <span className="mb-1.5 block font-sans text-[12px] uppercase text-[#71717B]">
              Manager Tier
            </span>
            <DashboardSelect
              value={form.managerTier}
              onChange={(e) =>
                setForm((f) => ({ ...f, managerTier: e.target.value as ManagerTier }))
              }
              className="h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none"
            >
              <option value="OPS_MGR">Ops Mgr</option>
              <option value="HSE_MGR">Hse Mgr</option>
            </DashboardSelect>
          </label>
          <label className="block min-w-0">
            <span className="mb-1.5 block font-sans text-[12px] uppercase text-[#71717B]">
              Supervisor
            </span>
            <DashboardSelect
              value={form.supervisorEmployeeId}
              onChange={(e) => {
                const id = e.target.value;
                const label = supervisorOptions.find((s) => s.value === id)?.label ?? "";
                setForm((f) => ({ ...f, supervisorEmployeeId: id, name: f.name || label }));
              }}
              className="h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none"
            >
              <option value="">No supervisor (unrouted)</option>
              {supervisorOptions.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </DashboardSelect>
          </label>
          <FieldInput
            label="Name"
            value={form.name}
            placeholder="Route name"
            onChange={(v) => setForm((f) => ({ ...f, name: v }))}
          />
          <FieldInput
            label="Code"
            value={form.code}
            placeholder="Blank: next SR- number"
            onChange={(v) => setForm((f) => ({ ...f, code: v }))}
          />
          <FieldInput
            label="Region"
            value={form.region}
            placeholder="Optional"
            onChange={(v) => setForm((f) => ({ ...f, region: v }))}
          />
          <FieldInput
            label="Crew"
            value={form.crew}
            placeholder="Optional"
            onChange={(v) => setForm((f) => ({ ...f, crew: v }))}
          />
          <FieldInput
            label="Escalates To"
            value={form.escalatesTo}
            placeholder="Optional"
            onChange={(v) => setForm((f) => ({ ...f, escalatesTo: v }))}
          />
          <FieldInput
            label="Escalate Delay"
            value={form.escalateDelay}
            placeholder="Optional"
            onChange={(v) => setForm((f) => ({ ...f, escalateDelay: v }))}
          />
          <FieldInput
            label="Backup When Absent"
            value={form.backupName}
            placeholder="Optional"
            onChange={(v) => setForm((f) => ({ ...f, backupName: v }))}
          />
          <FieldInput
            label="Coverage Window"
            value={form.coverageWindow}
            placeholder="Optional"
            onChange={(v) => setForm((f) => ({ ...f, coverageWindow: v }))}
          />
          <div className="min-w-0">
            <FieldInput
              label="Members"
              type="number"
              value={form.memberCount}
              placeholder="0"
              onChange={(v) => setForm((f) => ({ ...f, memberCount: v }))}
            />
            {membersInvalid ? (
              <p className="mt-1 font-sans text-[12px] uppercase text-[#F87171]" role="alert">
                Whole number, 0 or more
              </p>
            ) : null}
          </div>
          <label className="block min-w-0">
            <span className="mb-1.5 block font-sans text-[12px] uppercase text-[#71717B]">
              Status
            </span>
            <DashboardSelect
              value={form.status}
              onChange={(e) =>
                setForm((f) => ({ ...f, status: e.target.value }))
              }
              className="h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none"
            >
              <option value="ACTIVE">Active</option>
              <option value="UNROUTED">Unrouted</option>
            </DashboardSelect>
          </label>
          <label className="flex items-center gap-2 sm:col-span-2">
            <input
              type="checkbox"
              checked={form.onCall}
              onChange={(e) =>
                setForm((f) => ({ ...f, onCall: e.target.checked }))
              }
              className="h-4 w-4 rounded border-[#27272A] bg-[#18181B]"
            />
            <span className="font-sans text-[12px] uppercase text-[#E4E4E7]">
              On-Call
            </span>
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={form.approvesTimeEdit}
              onChange={(e) =>
                setForm((f) => ({ ...f, approvesTimeEdit: e.target.checked }))
              }
              className="h-4 w-4 rounded border-[#27272A] bg-[#18181B]"
            />
            <span className="font-sans text-[12px] uppercase text-[#E4E4E7]">
              Approves Time Edits
            </span>
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={form.approvesTimeOff}
              onChange={(e) =>
                setForm((f) => ({ ...f, approvesTimeOff: e.target.checked }))
              }
              className="h-4 w-4 rounded border-[#27272A] bg-[#18181B]"
            />
            <span className="font-sans text-[12px] uppercase text-[#E4E4E7]">
              Approves Time Off
            </span>
          </label>
        </div>
      </DashboardModal>
    </>
  );
}
