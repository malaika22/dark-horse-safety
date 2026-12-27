"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  DashboardBadge,
  DashboardMenuPopover,
  cn,
  rowLinkProps,
} from "@dark-horse-safety/ui";
import { crmApi, type CrmRepDashboard } from "@/lib/crm-api";
import { toastApiError } from "@/lib/toast";
import { addDaysYmd, formatYardDate, formatYardTime, yardTodayYmd } from "@/lib/yard-time";
import { PageLoader } from "@/features/loading/brand-loader";
import { CrmEmptyTabState, CrmLoadFailedState } from "@/features/crm/crm-states";
import { useSetHeaderBreadcrumb } from "@/features/app-shell/header-actions-context";

type DatePreset = { id: string; label: string; from: string; to: string };

function formatRangeLabel(from: string, to: string) {
  const a = new Date(`${from}T12:00:00`);
  const b = new Date(`${to}T12:00:00`);
  const opts: Intl.DateTimeFormatOptions = {
    month: "short",
    day: "numeric",
    year: "numeric",
  };
  return `${a.toLocaleDateString("en-US", opts).toUpperCase()} – ${b
    .toLocaleDateString("en-US", opts)
    .toUpperCase()}`;
}

/** Yard (Texas) days. "Latest data" clears the range: the server picks the newest two weeks of data. */
function buildPresets(): DatePreset[] {
  const today = yardTodayYmd();
  return [
    { id: "latest", label: "Latest data", from: "", to: "" },
    { id: "14", label: "Last 14 days", from: addDaysYmd(today, -13), to: today },
    { id: "7", label: "Last 7 days", from: addDaysYmd(today, -6), to: today },
    { id: "30", label: "Last 30 days", from: addDaysYmd(today, -29), to: today },
    { id: "month", label: "This month", from: `${today.slice(0, 8)}01`, to: today },
  ];
}

function formatPipeline(n: number) {
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `$${Math.round(n / 1_000)}K`;
  return `$${Math.round(n).toLocaleString()}`;
}

function formatMoney(n: number) {
  return n.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function barPct(value: number, max: number) {
  if (max <= 0) return 0;
  return Math.max(0, Math.min(100, (value / max) * 100));
}

function performanceBarColor(pct: number) {
  if (pct >= 80) return "#4ADE80";
  if (pct >= 50) return "#E8C47C";
  return "#F97066";
}

function formatClock(iso?: string | null) {
  return formatYardTime(iso) || "—";
}

/** Yard day with the year: imported activities go back to 2020. */
function formatShortDate(iso?: string | null) {
  return formatYardDate(iso).toUpperCase();
}

type BoardRow = CrmRepDashboard["leaderboard"][number];
type BoardSort = { key: keyof BoardRow; dir: 1 | -1 } | null;
const BOARD_COLUMNS: { label: string; key: keyof BoardRow }[] = [
  { label: "Rep", key: "name" },
  { label: "Activities", key: "activities" },
  { label: "Calls", key: "calls" },
  { label: "Visits", key: "visits" },
  { label: "Quotes", key: "quotes" },
  { label: "Open Pipeline", key: "pipeline" },
  { label: "Eod %", key: "eodPct" },
];

function accountStatusVariant(status: string) {
  const u = status.toUpperCase();
  if (u.includes("ACTIVE")) return "success" as const;
  if (u.includes("PROSPECT") || u.includes("NEEDS") || u.includes("PENDING"))
    return "warning" as const;
  return "neutral" as const;
}

function accountStatusLabel(status: string) {
  const u = status.toUpperCase().replace(/_/g, " ");
  if (u === "NEEDS REVIEW" || u === "INACTIVE") return "DORMANT";
  if (u === "DRAFT" || u === "PENDING") return "PROSPECT";
  return u;
}

function calendarKind(type: string, hasFollowUp: boolean) {
  if (hasFollowUp) return "FOLLOW-UP";
  const u = type.toUpperCase();
  if (u === "VISIT") return "VISIT";
  if (u === "CALL") return "CALL";
  if (u === "MEETING") return "MEETING";
  if (u === "EMAIL" || u === "OTHER") return "TASK";
  return u || "TASK";
}

function kindBadgeClass(kind: string) {
  if (kind === "FOLLOW-UP") return "bg-[#2A2618] text-[#E8C47C]";
  if (kind === "TASK") return "bg-[#122A2A] text-[#5EEAD4]";
  if (kind === "MEETING") return "bg-[#2A1A1A] text-[#F97066]";
  return "bg-[#1A2A24] text-[#4ADE80]";
}

function LightningIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M13 2L4 14h7l-1 8 10-14h-7l0-6z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function DocIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M8 3.5h6.5L17.5 6.5V20.5H8V3.5z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path d="M14.5 3.5V6.5h3" stroke="currentColor" strokeWidth="1.5" />
      <path
        d="M10 11h4M10 14.5h4M10 18h2.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

function ChartIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M4 19h16M7 16V9M12 16V5M17 16v-4"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

function CheckDocIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M8 3.5h6.5L17.5 6.5V20.5H8V3.5z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M10 13l1.5 1.5L14.5 11"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

function ListIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M9 7h10M9 12h10M9 17h10M5 7h.01M5 12h.01M5 17h.01"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

function ChevronDown() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M6 9l6 6 6-6"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
    </svg>
  );
}

function KpiCard({
  title,
  value,
  meta,
  icon,
  progressPct,
  progressColor = "#E8C47C",
}: {
  title: string;
  value: string;
  meta: React.ReactNode;
  icon: React.ReactNode;
  progressPct?: number;
  progressColor?: string;
}) {
  return (
    <div className="rounded-lg border-[0.5px] border-[#27272A] bg-[#09090B] p-4">
      <div className="flex items-start justify-between gap-3">
        <p className="font-sans text-[12px] uppercase text-[#71717B]">
          {title}
        </p>
        <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-[#18181B] text-[#E4E4E7]">
          {icon}
        </span>
      </div>
      <p className="mt-5 font-sans text-[28px] font-[590] uppercase leading-none tracking-[-0.03em] text-[#E4E4E7]">
        {value}
      </p>
      <div className="mt-2 font-sans text-[12px] uppercase text-[#71717B]">
        {meta}
      </div>
      {progressPct != null ? (
        <div className="mt-3 h-[4px] w-full overflow-hidden rounded-full bg-[#18181B]">
          <div
            className="h-full rounded-full transition-[width]"
            style={{
              width: `${Math.max(0, Math.min(100, progressPct))}%`,
              backgroundColor: progressColor,
            }}
          />
        </div>
      ) : null}
    </div>
  );
}

function Panel({
  title,
  trailing,
  children,
}: {
  title: React.ReactNode;
  trailing?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-lg border-[0.5px] border-[#27272A] bg-[#09090B]">
      <div className="flex flex-col gap-1 border-b-[0.5px] border-[#27272A] px-4 py-3.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-2 sm:px-5">
        <div className="min-w-0 font-sans text-[13px] font-normal uppercase text-[#E4E4E7]">
          {title}
        </div>
        {trailing ? (
          <div className="font-sans text-[12px] uppercase text-[#71717B]">
            {trailing}
          </div>
        ) : null}
      </div>
      {children}
    </section>
  );
}

export function CrmRepDashboardPage() {
  const router = useRouter();
  const presets = React.useMemo(() => buildPresets(), []);
  // The URL drives the view: ?rep= (a user id, or the name of a rep with no login; empty = the signed-in user) and
  // ?from=&to= (empty = the server's default range: the last two weeks, or up to the latest data when that is older).
  const search = useSearchParams();
  const rep = search.get("rep") ?? "";
  const from = search.get("from") ?? "";
  const to = search.get("to") ?? "";
  function setParams(next: Record<string, string>, push = false) {
    const url = new URL(window.location.href);
    for (const [k, v] of Object.entries(next)) {
      if (v) url.searchParams.set(k, v);
      else url.searchParams.delete(k);
    }
    const href = `${url.pathname}${url.search}`;
    if (push) router.push(href);
    else router.replace(href);
  }
  const setRep = (id: string) => setParams({ rep: id }, true);
  const [sort, setSort] = React.useState<BoardSort>(null);
  const [rangeOpen, setRangeOpen] = React.useState(false);
  const rangeRef = React.useRef<HTMLButtonElement>(null);
  const [data, setData] = React.useState<CrmRepDashboard | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [reloadKey, setReloadKey] = React.useState(0);

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await crmApi.repDashboard({
          from: from || undefined,
          to: to || undefined,
          rep,
        });
        if (!cancelled) setData(res.data);
      } catch (err) {
        toastApiError(err);
        if (!cancelled) {
          setData(null);
          setError(err instanceof Error ? err.message : "Couldn't load dashboard");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [from, to, rep, reloadKey]);

  // Another rep's dashboard is named for them, not "My Dashboard".
  useSetHeaderBreadcrumb(
    rep && data && !data.unknownRep ? `Sales / ${data.me.name}'s Dashboard` : null,
  );

  function applyPreset(p: DatePreset) {
    setParams({ from: p.from, to: p.to });
    setRangeOpen(false);
  }

  if (loading && !data) {
    return (
      <PageLoader label="Loading dashboard" />
    );
  }

  if (error && !data) {
    return (
      <div className="bg-shell p-5">
        <CrmLoadFailedState
          description={error}
          onRetry={() => setReloadKey((k) => k + 1)}
        />
      </div>
    );
  }

  if (!data) return null;

  if (data.unknownRep) {
    return (
      <div className="bg-shell p-5">
        <CrmEmptyTabState
          title="Rep Not Found"
          description={`No user or rep in the data matches "${rep}".`}
          addLabel="Team View"
          onAdd={() => setParams({ rep: "" }, true)}
        />
      </div>
    );
  }

  const maxPipeline = Math.max(...data.leaderboard.map((r) => r.pipeline), 1);
  const todayLabel = formatYardDate(`${yardTodayYmd()}T00:00:00.000Z`, { month: "short", day: "numeric" }).toUpperCase();
  const pipelinePct = data.kpis.pipelinePct;
  const accountsTotal = data.accountsTotal ?? data.accounts.length;
  const team = data.scope === "team";
  // Viewing another rep: their name, not "My" / "You".
  const my = team ? "Team" : rep ? `${data.me.name}'s` : "My";
  const leaderboard = sort
    ? [...data.leaderboard].sort((a, b) => {
        const x = a[sort.key];
        const y = b[sort.key];
        return sort.dir * (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y)));
      })
    : data.leaderboard;
  const expenses = data.expenses ?? {
    submittedThisCycle: 0,
    pendingApproval: 0,
    missingReceipts: 0,
  };

  return (
    <div className="space-y-5 overflow-x-hidden bg-shell p-5">
      <div className="relative inline-flex max-w-full">
        <button
          ref={rangeRef}
          type="button"
          onClick={() => setRangeOpen((v) => !v)}
          className="inline-flex h-9 max-w-full items-center gap-2 truncate rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[12px] uppercase text-[#E4E4E7] hover:bg-[#27272A]"
        >
          <span className="min-w-0 truncate">
            {formatRangeLabel(data.from, data.to)}
            {data.latestData ? " · Latest data" : ""}
          </span>
          <ChevronDown />
        </button>
        <DashboardMenuPopover
          open={rangeOpen}
          onClose={() => setRangeOpen(false)}
          anchorRef={rangeRef}
          align="left"
          items={presets.map((p) => ({
            id: p.id,
            label: p.label,
            onSelect: () => applyPreset(p),
          }))}
          className="min-w-[180px]"
        />
      </div>
      {rep ? (
        <button
          type="button"
          onClick={() => setRep("")}
          className="ml-2 inline-flex h-9 items-center rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[12px] uppercase text-[#E4E4E7] hover:bg-[#27272A]"
        >
          ← Team view
        </button>
      ) : null}
      {team ? (
        <p className="font-sans text-[12px] uppercase text-[#71717B]">
          You have no rep activity — showing team totals.
        </p>
      ) : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <KpiCard
          title={`${my} Open Pipeline`}
          value={formatPipeline(data.kpis.pipeline)}
          meta={
            data.kpis.pipelineTarget == null ? (
              <span>All time · Target —</span>
            ) : (
              <span>
                All time / {formatPipeline(data.kpis.pipelineTarget)} Target —{" "}
                {pipelinePct}%
              </span>
            )
          }
          icon={<LightningIcon />}
          progressPct={pipelinePct ?? undefined}
          progressColor="#E8C47C"
        />
        <KpiCard
          title={`${my} Quotes Sent`}
          value={String(data.kpis.quotesSent)}
          meta="This Period"
          icon={<DocIcon />}
        />
        <KpiCard
          title={`${my} Win Rate (Quotes)`}
          value={data.kpis.winRate == null ? "—" : `${data.kpis.winRate}%`}
          meta={data.kpis.quotesClosed ? `${data.kpis.quotesWon ?? 0} Won / ${data.kpis.quotesClosed} Closed` : "No quote marked won or lost"}
          icon={<ChartIcon />}
        />
        {team ? (
          <KpiCard
            title="Team Eod Reports"
            value={String(data.kpis.eodInRange ?? 0)}
            meta="This Period"
            icon={<CheckDocIcon />}
          />
        ) : (
          <KpiCard
            title={`${my} Eod Status`}
            value={data.kpis.eodStatus}
            meta={
              data.kpis.eodSubmittedAt
                ? `Submitted ${formatClock(data.kpis.eodSubmittedAt)}`
                : data.kpis.eodStatus === "WEEKEND"
                  ? "No EOD due today"
                  : "Not submitted"
            }
            icon={<CheckDocIcon />}
          />
        )}
        <KpiCard
          title={`${my} Tasks Today`}
          value={String(data.kpis.tasksToday)}
          meta="Due Today"
          icon={<ListIcon />}
        />
        <KpiCard
          title={`${my} Overdue`}
          value={String(data.kpis.overdue)}
          meta="Past Due"
          icon={<LightningIcon />}
        />
      </div>

      <Panel
        title={
          <span>
            Team Leaderboard
            {data.rank ? (
              <span className="text-[#71717B]">
                {" "}
                — {rep ? `${data.me.name} Ranked` : "You're Ranked"} #{data.rank}
              </span>
            ) : null}
          </span>
        }
        trailing="Select a rep to view their dashboard"
      >
        {data.leaderboard.length === 0 ? (
          <div className="p-4">
            <CrmEmptyTabState description="No rep activity in this date range." />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] border-collapse text-left">
              <thead>
                <tr className="border-b-[0.5px] border-[#27272A]">
                  {BOARD_COLUMNS.map((c) => {
                    const on = sort?.key === c.key;
                    return (
                      <th
                        key={c.key}
                        aria-sort={on ? (sort!.dir === 1 ? "ascending" : "descending") : "none"}
                        className="px-4 py-3 font-sans text-[12px] font-normal uppercase text-[#71717B] sm:px-5"
                      >
                        <button
                          type="button"
                          onClick={() =>
                            // Numbers start high-to-low, names A-Z; a third click goes back to the ranking.
                            setSort(
                              !on
                                ? { key: c.key, dir: c.key === "name" ? 1 : -1 }
                                : sort!.dir === (c.key === "name" ? 1 : -1)
                                  ? { key: c.key, dir: sort!.dir === 1 ? -1 : 1 }
                                  : null,
                            )
                          }
                          className={cn("uppercase hover:text-[#E4E4E7]", on && "text-[#E4E4E7]")}
                        >
                          {c.label}
                          {on ? (sort!.dir === 1 ? " ↑" : " ↓") : ""}
                        </button>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {leaderboard.map((row) => {
                  const isMe = row.id === data.me.id;
                  const pipePct = barPct(row.pipeline, maxPipeline);
                  return (
                    <tr
                      key={row.id}
                      {...rowLinkProps(() => setRep(row.id), `/crm/rep-dashboard?rep=${encodeURIComponent(row.id)}`)}
                      className={cn(
                        "cursor-pointer border-b-[0.5px] border-[#27272A] last:border-b-0 hover:bg-[#27272A]/40 focus-visible:bg-[#27272A]/40",
                        isMe && "bg-[#14352C]/70",
                      )}
                    >
                      <td
                        className={cn(
                          "px-4 py-3.5 font-sans text-[13px] uppercase sm:px-5",
                          isMe ? "font-normal text-[#4ADE80]" : "text-[#E4E4E7]",
                        )}
                      >
                        {row.name}
                        {isMe && !rep ? " — You" : ""}
                      </td>
                      <td className="px-4 py-3.5 font-sans text-[13px] uppercase tabular-nums text-[#E4E4E7] sm:px-5">
                        {row.activities}
                      </td>
                      <td className="px-4 py-3.5 font-sans text-[13px] uppercase tabular-nums text-[#E4E4E7] sm:px-5">
                        {row.calls}
                      </td>
                      <td className="px-4 py-3.5 font-sans text-[13px] uppercase tabular-nums text-[#E4E4E7] sm:px-5">
                        {row.visits}
                      </td>
                      <td className="px-4 py-3.5 font-sans text-[13px] uppercase tabular-nums text-[#E4E4E7] sm:px-5">
                        {row.quotes}
                      </td>
                      <td className="min-w-[120px] px-4 py-3.5 sm:px-5">
                        <p className="font-sans text-[13px] uppercase tabular-nums text-[#E4E4E7]">
                          {formatPipeline(row.pipeline)}
                        </p>
                        <div className="mt-2 h-[3px] w-full overflow-hidden rounded-full bg-[#18181B]">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${pipePct}%`,
                              backgroundColor: performanceBarColor(pipePct),
                            }}
                          />
                        </div>
                      </td>
                      <td className="min-w-[100px] px-4 py-3.5 sm:px-5">
                        <p className="font-sans text-[13px] uppercase tabular-nums text-[#E4E4E7]">
                          {row.eodPct}%
                        </p>
                        <div className="mt-2 h-[3px] w-full overflow-hidden rounded-full bg-[#18181B]">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${barPct(row.eodPct, 100)}%`,
                              backgroundColor: performanceBarColor(row.eodPct),
                            }}
                          />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-3">
        <Panel
          title={
            <span>
              {my} Tasks
              <span className="text-[#71717B]">
                {" "}
                — {data.kpis.tasksToday} Today — {data.kpis.overdue} Overdue
              </span>
            </span>
          }
        >
          <div className="space-y-4 p-4 sm:p-5">
            <div>
              <p className="font-sans text-[12px] uppercase text-[#71717B]">
                Today
              </p>
              {data.tasks.today.length === 0 ? (
                <p className="mt-2 font-sans text-[13px] uppercase text-[#71717B]">
                  No tasks due today
                </p>
              ) : (
                <ul className="mt-2 divide-y divide-[#27272A]">
                  {data.tasks.today.map((t) => (
                    <li key={t.id}>
                      <Link
                        href={`/crm/sales/${t.id}`}
                        className="flex items-center justify-between gap-3 py-2.5 transition-opacity hover:opacity-80"
                      >
                        <span className="min-w-0 truncate font-sans text-[13px] uppercase text-[#E4E4E7]">
                          {t.title}
                          {t.customer ? ` — ${t.customer}` : ""}
                        </span>
                        <span className="shrink-0 font-sans text-[12px] uppercase tabular-nums text-[#71717B]">
                          {formatClock(t.dueAt)}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <p className="font-sans text-[12px] uppercase text-[#FF8F9B]">
                Overdue
              </p>
              {data.tasks.overdue.length === 0 ? (
                <p className="mt-2 font-sans text-[13px] uppercase text-[#71717B]">
                  No overdue tasks
                </p>
              ) : (
                <ul className="mt-2 divide-y divide-[#27272A]">
                  {data.tasks.overdue.map((t) => (
                    <li key={t.id}>
                      <Link
                        href={`/crm/sales/${t.id}`}
                        className="flex items-center justify-between gap-3 py-2.5 transition-opacity hover:opacity-80"
                      >
                        <span className="min-w-0 truncate font-sans text-[13px] uppercase text-[#FF8F9B]">
                          {t.title}
                          {t.customer ? ` — ${t.customer}` : ""}
                        </span>
                        <span className="shrink-0 font-sans text-[12px] uppercase tabular-nums text-[#FF8F9B]">
                          Due {formatShortDate(t.dueAt)}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </Panel>

        <Panel
          title={
            <span>
              {my} Calendar
              <span className="text-[#71717B]"> — Today — {todayLabel}</span>
            </span>
          }
        >
          <div className="p-4 sm:p-5">
            {data.calendar.length === 0 ? (
              <CrmEmptyTabState
                description="No activities scheduled for today."
                addLabel="Log Activity"
                onAdd={() =>
                  router.push(
                    `/crm/sales/new?returnTo=${encodeURIComponent(window.location.pathname + window.location.search)}`,
                  )
                }
              />
            ) : (
              <ul className="divide-y divide-[#27272A]">
                {data.calendar.map((item) => {
                  const kind = calendarKind(item.type, item.hasFollowUp);
                  return (
                    <li key={item.id}>
                      <Link
                        href={`/crm/sales/${item.id}`}
                        className="flex flex-wrap items-center gap-3 py-2.5 transition-opacity hover:opacity-80"
                      >
                        <span className="w-[4.5rem] shrink-0 font-sans text-[12px] uppercase tabular-nums text-[#71717B]">
                          {formatClock(item.activityAt)}
                        </span>
                        <span
                          className={cn(
                            "inline-flex rounded-full px-2 py-0.5 font-sans text-[12px] font-normal uppercase",
                            kindBadgeClass(kind),
                          )}
                        >
                          {kind}
                        </span>
                        <span className="min-w-0 truncate font-sans text-[13px] uppercase text-[#E4E4E7]">
                          {item.customer ?? item.subject ?? item.type}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </Panel>

        <Panel title={`${my} Expenses`}>
          <div className="divide-y divide-[#27272A] px-4 sm:px-5">
            {[
              {
                label: "Submitted This Cycle",
                value: formatMoney(expenses.submittedThisCycle),
              },
              {
                label: "Pending Approval",
                value: String(expenses.pendingApproval),
              },
              {
                label: "Missing Receipts",
                value: String(expenses.missingReceipts),
              },
            ].map((row) => (
              <div
                key={row.label}
                className="flex items-center justify-between gap-3 py-3.5"
              >
                <span className="font-sans text-[13px] uppercase text-[#71717B]">
                  {row.label}
                </span>
                <span className="font-sans text-[13px] font-normal uppercase tabular-nums text-[#E4E4E7]">
                  {row.value}
                </span>
              </div>
            ))}
          </div>
        </Panel>
      </div>

      <Panel
        title={
          <span>
            {my} Accounts
            <span className="text-[#71717B]">
              {" "}
              — {accountsTotal} {accountsTotal === 1 ? "Account" : "Accounts"}{" "}
              {team ? "With An Owner" : rep ? `Owned By ${data.me.name}` : "Assigned To You"}
              {accountsTotal > data.accounts.length ? ` · First ${data.accounts.length}` : ""}
            </span>
          </span>
        }
        trailing={
          accountsTotal > data.accounts.length ? (
            <Link
              href={team ? "/crm/accounts" : `/crm/accounts?rep=${encodeURIComponent(data.me.id)}`}
              className="underline underline-offset-2 hover:text-[#E4E4E7]"
            >
              View all {accountsTotal}
            </Link>
          ) : null
        }
      >
        {data.accounts.length === 0 ? (
          <div className="p-4">
            <CrmEmptyTabState
              description={
                team
                  ? "No accounts have an owner yet."
                  : rep
                    ? `No accounts are assigned to ${data.me.name}.`
                    : "No accounts are assigned to you yet."
              }
              addLabel="View Customers"
              onAdd={() => router.push("/crm/accounts")}
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] border-collapse text-left">
              <thead>
                <tr className="border-b-[0.5px] border-[#27272A]">
                  {["Account", "Status", "Open Pipeline", "Last Activity"].map(
                    (h) => (
                      <th
                        key={h}
                        className="px-4 py-3 font-sans text-[12px] font-normal uppercase text-[#71717B] sm:px-5"
                      >
                        {h}
                      </th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                {data.accounts.map((row) => (
                  <tr
                    key={row.id}
                    className="cursor-pointer border-b-[0.5px] border-[#27272A] last:border-b-0 hover:bg-white/[0.02]"
                    {...rowLinkProps(() => router.push(`/crm/accounts/${row.id}`), `/crm/accounts/${row.id}`)}
                  >
                    <td className="px-4 py-3.5 font-sans text-[13px] uppercase text-[#E4E4E7] sm:px-5">
                      {row.name}
                    </td>
                    <td className="px-4 py-3.5 sm:px-5">
                      <DashboardBadge
                        variant={accountStatusVariant(row.status)}
                        pill
                      >
                        {accountStatusLabel(row.status)}
                      </DashboardBadge>
                    </td>
                    <td className="px-4 py-3.5 font-sans text-[13px] uppercase tabular-nums text-[#E4E4E7] sm:px-5">
                      {formatPipeline(row.pipeline)}
                    </td>
                    <td className="px-4 py-3.5 font-sans text-[13px] uppercase tabular-nums text-[#71717B] sm:px-5">
                      {formatShortDate(row.lastActivityAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
