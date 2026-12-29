"use client";

import * as React from "react";
import Link from "next/link";
import {
  DashboardSelect,
  DashboardModal,
  DashboardPanelTitle,
  DashboardSearchInput,
  DashboardStatCell,
  DashboardStatGrid,
  DashboardStatRow,
  DashboardToolbarButton,
  cn,
} from "@dark-horse-safety/ui";
import { hrApi, type HrEmployee, type HrSseDashboard } from "@/lib/hr-api";
import { useUrlParams, useUrlSearch } from "@/lib/use-url-search";
import { downloadCsv } from "@/features/fleet/fleet-ui";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { PageLoader } from "@/features/loading/brand-loader";
import {
  useSetHeaderActions,
  useSetHeaderBreadcrumb,
} from "@/features/app-shell/header-actions-context";
import { useSession } from "@/features/app-shell/session-context";
import { PayrollPrimaryButton } from "@/features/hr/payroll-resolve-modals";
import { AssignTrainingModal, listAllEmployees } from "@/features/hr/training-modals";

const EMPTY: HrSseDashboard = {
  kpis: {
    activePairings: 0,
    pairingsLabel: "",
    evaluationsThisWeek: "0",
    missingLabel: "",
    sseEvaluations: 0,
    cycleLabel: "",
  },
  widgets: {
    pairings: [],
    evaluationsDue: {
      completed: 0,
      total: 0,
      summaryLabel: "",
      pendingLabel: "",
      rows: [],
    },
    mentorScorecard: [],
    graduation: [],
    decisions: [],
    feedback: [],
    onboarding: [],
  },
};

const PAGE = 10;

function DocCheckIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M7 3.5h7l4 4V20.5H7V3.5z"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <path d="M14 3.5V8h4" stroke="currentColor" strokeWidth="1.5" />
      <path
        d="M9.5 13.5l1.5 1.5 3.5-3.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function GlobeIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="8" stroke="currentColor" strokeWidth="1.75" />
      <path
        d="M4.5 12h15M12 4c2.5 2.8 3.8 5.5 3.8 8s-1.3 5.2-3.8 8c-2.5-2.8-3.8-5.5-3.8-8s1.3-5.2 3.8-8z"
        stroke="currentColor"
        strokeWidth="1.75"
      />
    </svg>
  );
}

function BlocksIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <rect x="4" y="4" width="6" height="6" rx="1" stroke="currentColor" strokeWidth="1.75" />
      <rect x="14" y="4" width="6" height="6" rx="1" stroke="currentColor" strokeWidth="1.75" />
      <rect x="4" y="14" width="6" height="6" rx="1" stroke="currentColor" strokeWidth="1.75" />
      <rect x="14" y="14" width="6" height="6" rx="1" stroke="currentColor" strokeWidth="1.75" />
    </svg>
  );
}

/** DUE / SUBMITTED badges on the evaluation rows. */
function EvalBadge({ status }: { status: string }) {
  const s = status.toUpperCase();
  const submitted = s === "SUBMITTED";
  return (
    <span
      className={cn(
        "inline-flex shrink-0 rounded-full px-2.5 py-1 font-sans text-[12px] font-normal uppercase tracking-[-0.01em]",
        submitted
          ? "bg-[#203B2C] text-[#ACEBCE]"
          : "bg-[#2A2618] text-[#CAC897]",
      )}
    >
      {s}
    </span>
  );
}

type CardRow = {
  id: string;
  title: string;
  subtitle?: string | null;
  detail?: string | null;
  employeeId?: string | null;
  right?: React.ReactNode;
};

/** A widget card that shows 10 rows a page, filtered by the page's search. */
function PagedCard({
  title,
  urlKey,
  rows,
  search,
  top,
  footer,
}: {
  title: string;
  /** The card's page in the URL (?ratingsPage=2), so refresh and Back keep it. */
  urlKey: string;
  rows: CardRow[];
  search: string;
  top?: React.ReactNode;
  footer?: React.ReactNode;
}) {
  const defaults = React.useMemo(() => ({ [urlKey]: "1" }), [urlKey]);
  const [url, setUrl] = useUrlParams(defaults);
  const page = Math.max(0, (Number(url[urlKey]) || 1) - 1);
  const setPage = (p: number) => setUrl({ [urlKey]: String(p + 1) });
  const needle = search.trim().toLowerCase();
  const shown = needle
    ? rows.filter((r) => [r.title, r.subtitle, r.detail].some((v) => v?.toLowerCase().includes(needle)))
    : rows;
  const pages = Math.max(1, Math.ceil(shown.length / PAGE));
  const current = Math.min(page, pages - 1);
  return (
    <section className="flex min-h-0 flex-col rounded-lg border-[0.5px] border-[#27272A] bg-panel">
      <div className="border-b-[0.5px] border-[#18181B] px-4 py-3">
        <DashboardPanelTitle icon="lightning" title={title} titleClassName="text-[13px] md:text-[13px]" />
      </div>
      <div className="flex-1 px-4 py-2">
        {top}
        {shown.length === 0 ? (
          <p className="py-3 font-sans text-[12px] uppercase text-[#71717B]">
            {needle && rows.length ? "Nothing matches the search" : "None on file"}
          </p>
        ) : (
          shown.slice(current * PAGE, current * PAGE + PAGE).map((row) => <WidgetRow key={row.id} {...row} />)
        )}
      </div>
      {shown.length > PAGE ? (
        <div className="flex items-center justify-between border-t-[0.5px] border-[#18181B] px-4 py-2 font-sans text-[12px] uppercase text-[#71717B]">
          <span>
            {current * PAGE + 1}–{Math.min(shown.length, current * PAGE + PAGE)} of {shown.length}
          </span>
          <span className="flex gap-2">
            <button type="button" disabled={current === 0} onClick={() => setPage(current - 1)} className="px-2 disabled:opacity-40" aria-label="Previous page">
              ‹
            </button>
            <button type="button" disabled={current >= pages - 1} onClick={() => setPage(current + 1)} className="px-2 disabled:opacity-40" aria-label="Next page">
              ›
            </button>
          </span>
        </div>
      ) : null}
      {footer ? (
        <div className="border-t-[0.5px] border-[#18181B] px-4 py-3">{footer}</div>
      ) : null}
    </section>
  );
}

function WidgetRow({ title, subtitle, detail, employeeId, right }: CardRow) {
  return (
    <div className="flex items-center justify-between gap-3 border-b-[0.5px] border-[#27272A] py-3 last:border-b-0">
      <div className="min-w-0 flex-1">
        <p className="truncate font-sans text-[12px] font-normal uppercase text-[#E4E4E7]">
          {employeeId ? (
            <Link href={`/hr/employees/${employeeId}`} className="hover:underline">
              {title}
            </Link>
          ) : (
            title
          )}
        </p>
        {subtitle ? (
          <p className="mt-0.5 truncate font-sans text-[12px] uppercase tracking-[-0.01em] text-[#71717B]">
            {subtitle}
          </p>
        ) : null}
        {detail ? (
          <p className="mt-0.5 line-clamp-2 font-sans text-[12px] tracking-[-0.01em] text-[#A1A1AA]" title={detail}>
            {detail}
          </p>
        ) : null}
      </div>
      {right ? <div className="shrink-0">{right}</div> : null}
    </div>
  );
}

export function SseProgrammePage() {
  const { user } = useSession();
  const canWrite = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const [dash, setDash] = React.useState<HrSseDashboard>(EMPTY);
  const [loading, setLoading] = React.useState(true);
  const [loaded, setLoaded] = React.useState(false);
  const [reloadKey, setReloadKey] = React.useState(0);
  const [assignOpen, setAssignOpen] = React.useState(false);
  const [bbsOpen, setBbsOpen] = React.useState(false);
  const [newOpen, setNewOpen] = React.useState(false);
  const [employees, setEmployees] = React.useState<HrEmployee[]>([]);
  const [mentorId, setMentorId] = React.useState("");
  const [menteeId, setMenteeId] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [search, setSearch] = useUrlSearch();

  useSetHeaderBreadcrumb("Employees & HR / SSE Programme");

  React.useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const res = await hrApi.sseDashboard();
        if (!cancelled) {
          setDash(res.data);
          setLoaded(true);
        }
      } catch (err) {
        toastApiError(err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const openNew = React.useCallback(() => {
    setMentorId("");
    setMenteeId("");
    setNewOpen(true);
    void (async () => {
      try {
        setEmployees(await listAllEmployees());
      } catch (err) {
        toastApiError(err);
      }
    })();
  }, []);

  // Every section as one sheet for auditors, with the forms' ratings and comments (admins and supervisors only).
  const exportCompliance = React.useCallback(() => {
    const w = dash.widgets;
    const rows = [
      ...w.pairings.map((r) => ["Pairing", r.label, r.status, r.detail]),
      ...w.evaluationsDue.rows.map((r) => ["Mentor rating of SSE", r.label, r.status, r.detail]),
      ...w.mentorScorecard.map((r) => ["Mentor scorecard", r.label, r.status, r.detail]),
      ...w.feedback.map((r) => ["SSE feedback about mentor", r.label, r.status, r.detail]),
      ...w.onboarding.map((r) => ["Onboarding form", r.label, r.status, r.detail]),
      ...w.graduation.map((r) => ["Graduation", r.name, r.label, ""]),
      ...w.decisions.map((r) => ["Graduation decision", r.label, r.detail, ""]),
    ];
    const columns = ["Section", "Item", "Status", "Detail"].slice(0, canWrite ? 4 : 3);
    downloadCsv("sse-compliance.csv", columns, rows.map((r) => r.slice(0, columns.length)));
  }, [dash, canWrite]);

  useSetHeaderActions(
    <div className="flex flex-wrap items-center gap-2">
      <DashboardToolbarButton
        leftIcon={<DocCheckIcon />}
        onClick={exportCompliance}
      >
        Export Compliance
      </DashboardToolbarButton>
      {/* The API takes training writes from admins and supervisors only. */}
      {canWrite ? (
        <>
          <DashboardToolbarButton onClick={() => setBbsOpen(true)}>
            BBS Retrain
          </DashboardToolbarButton>
          <DashboardToolbarButton onClick={() => setAssignOpen(true)}>
            Assign
          </DashboardToolbarButton>
          <DashboardToolbarButton
            variant="primary"
            leftIcon={<BlocksIcon />}
            onClick={openNew}
          >
            New Record
          </DashboardToolbarButton>
        </>
      ) : null}
    </div>,
    [openNew, exportCompliance, canWrite],
  );

  async function savePairing() {
    if (!mentorId || !menteeId) {
      toastApiError(new Error("Select mentor and mentee"));
      return;
    }
    setBusy(true);
    try {
      await hrApi.createSsePairing({ mentorId, menteeId });
      toastSuccess("SSE pairing created");
      setNewOpen(false);
      setReloadKey((k) => k + 1);
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  if (loading && !loaded) {
    return (
      <PageLoader />
    );
  }

  const { kpis, widgets } = dash;
  const plain = (r: { id: string; label: string; status: string; detail?: string | null; employeeId?: string | null }) => ({
    id: r.id,
    title: r.label,
    subtitle: r.status,
    detail: r.detail,
    employeeId: r.employeeId,
  });

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <DashboardStatGrid>
        <DashboardStatRow columns={3}>
          <DashboardStatCell
            title="Pairs on File"
            value={String(kpis.activePairings)}
            meta={kpis.pairingsLabel}
            icon="document"
          />
          <DashboardStatCell
            title="Forms This Week"
            value={kpis.evaluationsThisWeek}
            meta={kpis.missingLabel}
            icon="time"
          />
          <DashboardStatCell
            title="Rating Forms"
            value={String(kpis.sseEvaluations)}
            meta={kpis.cycleLabel}
            icon="document"
          />
        </DashboardStatRow>
      </DashboardStatGrid>

      <div className="sm:max-w-md">
        <DashboardSearchInput
          placeholder={canWrite ? "Search name, date or comment" : "Search name or date"}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-4">
          <PagedCard title="SSE / Mentor Pairings" urlKey="pairsPage" search={search} rows={widgets.pairings.map(plain)} />
          <PagedCard title="Mentor Scorecard" urlKey="scorecardPage" search={search} rows={widgets.mentorScorecard.map(plain)} />
          {/* The API sends decisions about a person to admins and supervisors only. */}
          {canWrite ? (
            <PagedCard
              title="Supervisor Graduation Decision" urlKey="decisionsPage"
              search={search}
              rows={widgets.decisions.map((r) => ({ id: r.id, title: r.label, subtitle: r.detail }))}
            />
          ) : null}
          <PagedCard title="SSE Onboarding Forms" urlKey="onboardingPage" search={search} rows={widgets.onboarding.map(plain)} />
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <PagedCard
            title="Mentor Ratings of SSEs" urlKey="ratingsPage"
            search={search}
            rows={widgets.evaluationsDue.rows.map((r) => ({
              id: r.id,
              title: r.label,
              subtitle: r.detail,
              employeeId: r.employeeId,
              right: <EvalBadge status={r.status} />,
            }))}
            top={
              <div className="border-b-[0.5px] border-[#27272A] py-3">
                <p className="font-sans text-[22px] font-[590] uppercase leading-none text-[#E4E4E7] md:text-[24px]">
                  {widgets.evaluationsDue.completed} / {widgets.evaluationsDue.total}
                </p>
                <p className="mt-1.5 font-sans text-[12px] uppercase text-[#71717B]">
                  {widgets.evaluationsDue.summaryLabel}
                </p>
              </div>
            }
            footer={
              <DashboardToolbarButton
                leftIcon={<GlobeIcon />}
                className="w-full justify-center"
                onClick={exportCompliance}
              >
                Export Compliance
              </DashboardToolbarButton>
            }
          />
          <PagedCard
            title="Graduation Status" urlKey="graduationPage"
            search={search}
            rows={widgets.graduation.map((r) => ({ id: r.id, title: r.name, subtitle: r.label, employeeId: r.employeeId }))}
          />
          <PagedCard title="SSE Feedback About Mentor" urlKey="feedbackPage" search={search} rows={widgets.feedback.map(plain)} />
        </div>
      </div>

      <DashboardModal
        open={newOpen}
        onClose={() => setNewOpen(false)}
        title="New SSE Pairing"
        widthClassName="max-w-lg"
        footer={
          <div className="flex justify-end gap-2">
            <DashboardToolbarButton onClick={() => setNewOpen(false)}>
              Cancel
            </DashboardToolbarButton>
            <PayrollPrimaryButton
              disabled={busy}
              onClick={() => void savePairing()}
            >
              Add Record
            </PayrollPrimaryButton>
          </div>
        }
      >
        <div className="space-y-4">
          <label className="block">
            <span className="mb-1.5 block font-sans text-[12px] uppercase text-[#71717B]">
              Mentor
            </span>
            <DashboardSelect
              value={mentorId}
              onChange={(e) => setMentorId(e.target.value)}
              className="h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none"
            >
              <option value="">Select mentor</option>
              {employees.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </DashboardSelect>
          </label>
          <label className="block">
            <span className="mb-1.5 block font-sans text-[12px] uppercase text-[#71717B]">
              Mentee
            </span>
            <DashboardSelect
              value={menteeId}
              onChange={(e) => setMenteeId(e.target.value)}
              className="h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none"
            >
              <option value="">Select mentee</option>
              {employees.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </DashboardSelect>
          </label>
        </div>
      </DashboardModal>

      <AssignTrainingModal
        open={assignOpen}
        onClose={() => setAssignOpen(false)}
        onSaved={() => {
          setAssignOpen(false);
          setReloadKey((k) => k + 1);
        }}
        defaultReason="SSE"
      />
      <AssignTrainingModal
        open={bbsOpen}
        onClose={() => setBbsOpen(false)}
        onSaved={() => {
          setBbsOpen(false);
          setReloadKey((k) => k + 1);
        }}
        defaultReason="BBS_RETRAIN"
        title="BBS Retrain"
      />
    </div>
  );
}
