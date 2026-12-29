"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  DashboardDataTable,
  DashboardFilterTabs,
  DashboardPagination,
  DashboardPanelTitle,
  DashboardSearchInput,
  DashboardSortMenu,
  DashboardStatCell,
  DashboardStatGrid,
  DashboardStatRow,
  DashboardToolbarButton,
  cn,
  type DashboardDataTableColumn,
  type DashboardSortDirection,
} from "@dark-horse-safety/ui";
import {
  downloadCsv,
  hrApi,
  type HrTrainingDashboard,
  type HrTrainingRecord,
} from "@/lib/hr-api";
import { toastApiError } from "@/lib/toast";
import { useDebouncedValue, useUrlParams, useUrlReady, useUrlSearch } from "@/lib/use-url-search";
import { PageLoader } from "@/features/loading/brand-loader";
import {
  useSetHeaderActions,
  useSetHeaderBreadcrumb,
} from "@/features/app-shell/header-actions-context";
import { useSession } from "@/features/app-shell/session-context";
import {
  AssignTrainingModal,
  CertificateRecordModal,
} from "@/features/hr/training-modals";

type KindFilter = "ALL" | "GENERAL" | "BBS" | "FIT_TEST" | "SSE";

/** Tab, search sort and page as they sit in the URL (?kind=SSE&sort=employee&dir=asc&page=2). */
const URL_DEFAULTS = { kind: "ALL", sort: "date", dir: "desc", page: "1", pageSize: "25" };
const SORT_OPTIONS = [
  { id: "date", label: "Date" },
  { id: "employee", label: "Employee" },
  { id: "topic", label: "Topic" },
  { id: "type", label: "Type" },
  { id: "score", label: "Score" },
  { id: "verification", label: "Verification" },
  { id: "status", label: "Status" },
];

const EMPTY_DASH: HrTrainingDashboard = {
  kpis: {
    activeEmployees: 0,
    enrolledLabel: "",
    recordsOnFile: 0,
    topicsLabel: "",
    expiringSoon: 0,
    dueLabel: "",
  },
  widgets: {
    completion: [],
    assignments: {
      completed: 0,
      total: 0,
      summaryLabel: "",
      overdueLabel: "",
      rows: [],
    },
    certificates: [],
    expiry: [],
    quizzes: [],
  },
};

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

/** Filled status pills used in the training records table. */
function StatusPill({
  label,
  tone,
}: {
  label: string;
  tone: "success" | "warning" | "danger" | "neutral";
}) {
  const cls =
    tone === "success"
      ? "bg-[#203B2C] text-[#ACEBCE]"
      : tone === "warning"
        ? "bg-[#2A2618] text-[#CAC897]"
        : tone === "danger"
          ? "bg-[#3B2020] text-[#E8A0A0]"
          : "bg-[#18181B] text-[#C8C8C8]";
  return (
    <span
      className={cn(
        "inline-flex rounded-full px-2.5 py-1 font-sans text-[12px] font-normal uppercase tracking-[-0.01em]",
        cls,
      )}
    >
      {label.replace(/_/g, " ")}
    </span>
  );
}

/** Outlined chips used in bottom widgets (PLAN / RENEW / MISSING / VERIFIED). */
function OutlineChip({
  label,
  tone = "plan",
}: {
  label: string;
  tone?: "plan" | "renew" | "missing";
}) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 rounded-md border-[0.5px] px-2.5 py-1 font-sans text-[12px] font-normal uppercase tracking-[-0.01em]",
        tone === "renew" || tone === "missing"
          ? "border-[#6B3030] text-[#E8A0A0]"
          : "border-[#5A4A28] text-[#CAC897]",
      )}
    >
      {label.replace(/_/g, " ")}
    </span>
  );
}

function verificationTone(v: string): "success" | "warning" | "danger" | "neutral" {
  const s = v.toUpperCase();
  if (s === "VERIFIED") return "success";
  if (s === "PENDING") return "warning";
  if (s === "REJECTED" || s === "EXPIRED" || s === "MISSING") return "danger";
  return "neutral";
}

function statusTone(v: string): "success" | "warning" | "danger" | "neutral" {
  const s = v.toUpperCase();
  if (s === "COMPLETE" || s === "CURRENT") return "success";
  if (s === "PENDING" || s === "NEEDS_REVIEW" || s === "BBS_MISSING")
    return "warning";
  if (s === "EXPIRED" || s === "FAILED") return "danger";
  return "neutral";
}

/** Imported PENDING records are the client's ROSTERED (signed up, not yet completed). */
function statusLabel(v: string) {
  if (v === "PENDING") return "Rostered";
  if (v === "NEEDS_REVIEW") return "Not current";
  return v;
}

function certChipTone(label: string): "plan" | "renew" | "missing" {
  const s = label.toUpperCase();
  if (s === "MISSING" || s === "REJECTED") return "missing";
  return "plan";
}

function WidgetCard({
  title,
  children,
  footer,
  empty,
}: {
  title: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  /** Shown when the card has no rows. */
  empty?: string;
}) {
  return (
    <section className="flex min-h-0 flex-col rounded-lg border-[0.5px] border-[#27272A] bg-panel">
      <div className="border-b-[0.5px] border-[#18181B] px-4 py-3">
        <DashboardPanelTitle icon="lightning" title={title} titleClassName="text-[13px] md:text-[13px]" />
      </div>
      <div className="flex-1 px-4 py-2">
        {empty && React.Children.toArray(children).filter(Boolean).length === 0 ? (
          <p className="py-3 font-sans text-[12px] uppercase text-[#71717B]">{empty}</p>
        ) : (
          children
        )}
      </div>
      {footer ? (
        <div className="border-t-[0.5px] border-[#18181B] px-4 py-3">{footer}</div>
      ) : null}
    </section>
  );
}

function WidgetRow({
  title,
  subtitle,
  subtitleTone,
  right,
  href,
}: {
  title: string;
  subtitle?: string | null;
  subtitleTone?: "muted" | "warn" | "danger";
  right?: React.ReactNode;
  /** Opens the uploaded file. */
  href?: string | null;
}) {
  return (
    <div className="flex items-center justify-between gap-3 border-b-[0.5px] border-[#27272A] py-3 last:border-b-0">
      <div className="min-w-0 flex-1">
        <p className="truncate font-sans text-[12px] font-normal uppercase text-[#E4E4E7]">
          {href ? (
            <a href={href} target="_blank" rel="noreferrer" className="underline-offset-2 hover:underline">
              {title}
            </a>
          ) : (
            title
          )}
        </p>
        {subtitle ? (
          <p
            className={cn(
              "mt-0.5 truncate font-sans text-[12px] uppercase tracking-[-0.01em]",
              subtitleTone === "warn"
                ? "text-[#CAC897]"
                : subtitleTone === "danger"
                  ? "text-[#E8A0A0]"
                  : "text-[#71717B]",
            )}
          >
            {subtitle}
          </p>
        ) : null}
      </div>
      {right ? <div className="shrink-0">{right}</div> : null}
    </div>
  );
}

export function TrainingPage() {
  const router = useRouter();
  const { user } = useSession();
  const canWrite = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const [dash, setDash] = React.useState<HrTrainingDashboard>(EMPTY_DASH);
  // Tab, sort and page live in the URL, so refresh, Back and shared links keep them.
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  const urlReady = useUrlReady();
  const [query, setQuery] = useUrlSearch();
  const q = useDebouncedValue(query.trim());
  const kind = url.kind as KindFilter;
  const page = Math.max(1, Number(url.page) || 1);
  const pageSize = Number(url.pageSize) || 25;
  const sortDirection: DashboardSortDirection = url.dir === "asc" ? "asc" : "desc";
  const [records, setRecords] = React.useState<HrTrainingRecord[]>([]);
  const [total, setTotal] = React.useState(0);
  const [loading, setLoading] = React.useState(true);
  const [loaded, setLoaded] = React.useState(false);
  const [exporting, setExporting] = React.useState(false);
  const [reloadKey, setReloadKey] = React.useState(0);
  const [assignOpen, setAssignOpen] = React.useState(false);
  const [bbsOpen, setBbsOpen] = React.useState(false);
  const [certOpen, setCertOpen] = React.useState(false);

  useSetHeaderBreadcrumb("Employees & HR / Training");

  React.useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const res = await hrApi.trainingDashboard();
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

  // The table pages the full list server-side by kind, search and sort.
  React.useEffect(() => {
    if (!urlReady) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await hrApi.listTrainingRecords({
          kind: kind === "ALL" ? undefined : kind,
          q: q || undefined,
          sort: url.sort,
          direction: sortDirection,
          page,
          pageSize,
        });
        if (!cancelled) {
          setRecords(res.data.items ?? []);
          setTotal(res.data.total ?? 0);
        }
      } catch (err) {
        toastApiError(err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [urlReady, kind, q, url.sort, sortDirection, page, pageSize, reloadKey]);

  const openNew = React.useCallback(() => {
    router.push("/hr/training/new");
  }, [router]);

  // Every training record matching the tab and search (not only the page on screen), for auditors.
  const exportCompliance = React.useCallback(async () => {
    setExporting(true);
    try {
      const res = await hrApi.exportTrainingRecords({
        kind: kind === "ALL" ? undefined : kind,
        q: q || undefined,
        sort: url.sort,
        direction: sortDirection,
      });
      downloadCsv(res.data.csv, res.data.filename);
    } catch (err) {
      toastApiError(err);
    } finally {
      setExporting(false);
    }
  }, [kind, q, url.sort, sortDirection]);

  useSetHeaderActions(
    <div className="flex flex-wrap items-center gap-2">
      <DashboardToolbarButton
        leftIcon={<GlobeIcon />}
        onClick={() => void exportCompliance()}
        disabled={exporting}
      >
        {exporting ? "Exporting…" : "Export Compliance"}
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
    [openNew, exportCompliance, exporting, canWrite],
  );

  const columns = React.useMemo<DashboardDataTableColumn<HrTrainingRecord>[]>(
    () => [
      {
        id: "employee",
        header: "Employee",
        cell: (row) => (
          <div className="min-w-0">
            <Link
              href={`/hr/employees/${row.employeeId}`}
              className="font-sans text-[12px] font-normal uppercase text-[#E4E4E7] hover:underline"
            >
              {row.employee}
            </Link>
            <p className="font-sans text-[12px] uppercase text-[#71717B]">{row.employeeCode}</p>
          </div>
        ),
      },
      {
        id: "type",
        header: "Type",
        cell: (row) => (
          <span className="font-sans text-[12px] uppercase text-[#C8C8C8]">
            {row.type}
          </span>
        ),
      },
      {
        id: "topic",
        header: "Topic",
        cell: (row) => (
          <div className="min-w-0">
            <p className="truncate font-sans text-[12px] uppercase text-[#E4E4E7]">
              {row.topic}
            </p>
            {row.reference || row.source ? (
              <p className="truncate font-sans text-[12px] uppercase text-[#71717B]">
                {[row.reference ? `No. ${row.reference}` : null, row.source].filter(Boolean).join(" · ")}
              </p>
            ) : null}
            {row.certificateUrl ? (
              <a
                href={row.certificateUrl}
                target="_blank"
                rel="noreferrer"
                className="font-sans text-[12px] uppercase text-[#CAC897] hover:underline"
              >
                Certificate
              </a>
            ) : null}
          </div>
        ),
      },
      {
        id: "date",
        header: "Date",
        cell: (row) => (
          <span className="font-sans text-[12px] uppercase text-[#C8C8C8]">
            {row.date || "—"}
          </span>
        ),
      },
      {
        id: "mentor",
        header: "Mentor / Instructor",
        cell: (row) => (
          <span className="font-sans text-[12px] uppercase text-[#C8C8C8]">
            {row.mentor || "—"}
          </span>
        ),
      },
      // SSE scores are ratings of a person: the API sends them to admins and supervisors only.
      ...(canWrite || kind !== "SSE" ? [{
        id: "score",
        header: "Score",
        cell: (row: HrTrainingRecord) => (
          <span className="font-sans text-[12px] uppercase text-[#E4E4E7]">
            {row.score || "—"}
          </span>
        ),
      }] : []),
      {
        id: "verification",
        header: "Verification",
        cell: (row) => (
          <StatusPill
            label={row.verification}
            tone={verificationTone(row.verification)}
          />
        ),
      },
      {
        id: "status",
        header: "Status",
        cell: (row) => (
          <StatusPill label={statusLabel(row.status)} tone={statusTone(row.status)} />
        ),
      },
    ],
    [canWrite, kind],
  );

  if (loading && !loaded) {
    return (
      <PageLoader />
    );
  }

  const { kpis, widgets } = dash;

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <DashboardStatGrid>
        <DashboardStatRow columns={3}>
          <DashboardStatCell
            title="Active Employees"
            value={kpis.activeEmployees.toLocaleString("en-US")}
            meta={kpis.enrolledLabel}
            icon="document"
          />
          <DashboardStatCell
            title="Records on File"
            value={kpis.recordsOnFile.toLocaleString("en-US")}
            meta={kpis.topicsLabel}
            icon="time"
          />
          <DashboardStatCell
            title="Expiring Soon"
            value={kpis.expiringSoon.toLocaleString("en-US")}
            meta={kpis.dueLabel}
            icon="time"
          />
        </DashboardStatRow>
      </DashboardStatGrid>

      <section className="rounded-lg border-[0.5px] border-[#27272A] bg-panel">
        <div className="border-b-[0.5px] border-[#18181B] px-4 py-3">
          <DashboardPanelTitle
            icon="lightning"
            title="Training Records"
            trailing={
              <DashboardFilterTabs
                tabs={[
                  { id: "ALL", label: "All" },
                  { id: "GENERAL", label: "General" },
                  { id: "BBS", label: "BBS" },
                  { id: "FIT_TEST", label: "Fit Test" },
                  { id: "SSE", label: "SSE" },
                ]}
                value={kind}
                onChange={(id) => setUrl({ kind: id, page: "1" })}
                className="w-auto shrink-0"
              />
            }
          />
        </div>
        <div className="flex flex-col gap-2 border-b-[0.5px] border-[#18181B] px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 flex-1 sm:max-w-md">
            <DashboardSearchInput
              placeholder="Search employee, code, topic, instructor or submission no."
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                if (page !== 1) setUrl({ page: "1" });
              }}
            />
          </div>
          <DashboardSortMenu
            options={canWrite ? SORT_OPTIONS : SORT_OPTIONS.filter((o) => o.id !== "score")}
            field={url.sort}
            direction={sortDirection}
            onFieldChange={(sort) => setUrl({ sort, page: "1" })}
            onDirectionChange={(dir) => setUrl({ dir, page: "1" })}
            directionFormat="long"
          />
        </div>
        <DashboardDataTable
          columns={columns}
          rows={records}
          getRowId={(r) => r.id}
          onRowClick={(r) => router.push(`/hr/employees/${r.employeeId}`)}
          rowHref={(r) => `/hr/employees/${r.employeeId}`}
          emptyMessage={q ? "No training records match this search" : "No training records"}
          embedded
        />
        <DashboardPagination
          page={page}
          pageSize={pageSize}
          total={total}
          onPageChange={(next) => setUrl({ page: String(next) })}
          onPageSizeChange={(size) => setUrl({ pageSize: String(size), page: "1" })}
        />
      </section>

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-4">
          <WidgetCard title="Training Completion · most-taken courses" empty="No training records">
            {widgets.completion.map((row) => (
              <WidgetRow key={row.id} title={row.title} subtitle={row.subtitle} />
            ))}
          </WidgetCard>

          <WidgetCard
            title="Training Assignments"
            footer={
              <DashboardToolbarButton
                leftIcon={<GlobeIcon />}
                className="w-full justify-center"
                onClick={() => void exportCompliance()}
                disabled={exporting}
              >
                {exporting ? "Exporting…" : "Export Compliance"}
              </DashboardToolbarButton>
            }
          >
            <div className="border-b-[0.5px] border-[#27272A] py-3">
              <p className="font-sans text-[28px] font-[590] uppercase leading-none text-[#E4E4E7]">
                {widgets.assignments.completed} / {widgets.assignments.total}
              </p>
              <p className="mt-1.5 font-sans text-[12px] uppercase text-[#71717B]">
                {widgets.assignments.summaryLabel}
              </p>
            </div>
            <p className="pt-3 pb-1 font-sans text-[12px] uppercase text-[#71717B]">
              {widgets.assignments.overdueLabel}
            </p>
            {widgets.assignments.rows.length === 0 ? (
              <p className="py-3 font-sans text-[12px] uppercase text-[#71717B]">Nothing overdue</p>
            ) : (
              widgets.assignments.rows.map((row) => (
                <WidgetRow
                  key={row.id}
                  title={row.name}
                  right={<OutlineChip label={row.status} tone="missing" />}
                />
              ))
            )}
          </WidgetCard>

          <WidgetCard
            title="Certificate Documents"
            empty="No certificates on file"
            footer={
              canWrite ? (
                <div className="flex flex-wrap gap-2">
                  <DashboardToolbarButton onClick={() => setCertOpen(true)}>
                    Add Certificate
                  </DashboardToolbarButton>
                </div>
              ) : undefined
            }
          >
            {widgets.certificates.map((row) => {
              const label = row.verificationLabel || row.verification;
              return (
                <WidgetRow
                  key={row.id}
                  title={row.label}
                  subtitle={row.subtitle}
                  href={row.fileUrl}
                  right={
                    <OutlineChip
                      label={label}
                      tone={certChipTone(label)}
                    />
                  }
                />
              );
            })}
          </WidgetCard>
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <WidgetCard
            title="Certification Expiry"
            empty="No expiry dates on file"
          >
            {widgets.expiry.map((row) => (
              <WidgetRow
                key={row.id}
                title={row.title}
                subtitle={row.subtitle}
                subtitleTone={
                  row.action === "RENEW" ||
                  row.subtitle?.toLowerCase().startsWith("expired")
                    ? "danger"
                    : "warn"
                }
                right={
                  <OutlineChip
                    label={row.action}
                    tone={row.action === "RENEW" ? "renew" : "plan"}
                  />
                }
              />
            ))}
          </WidgetCard>

          <WidgetCard title="Quizzes · scored results" empty="No scores on file">
            {widgets.quizzes.map((row) => (
              <WidgetRow key={row.id} title={row.title} subtitle={row.subtitle} />
            ))}
          </WidgetCard>
        </div>
      </div>

      <AssignTrainingModal
        open={assignOpen}
        onClose={() => setAssignOpen(false)}
        onSaved={() => setReloadKey((k) => k + 1)}
      />
      <AssignTrainingModal
        open={bbsOpen}
        onClose={() => setBbsOpen(false)}
        onSaved={() => setReloadKey((k) => k + 1)}
        defaultReason="BBS_RETRAIN"
        title="BBS Retrain"
      />
      <CertificateRecordModal
        open={certOpen}
        onClose={() => setCertOpen(false)}
        onSaved={() => setReloadKey((k) => k + 1)}
      />
    </div>
  );
}
