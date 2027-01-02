"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  DashboardDataTable,
  DashboardExportMenu,
  DashboardListToolbar,
  DashboardMenuPopover,
  DashboardModal,
  DashboardRowActionMenu,
  DashboardSearchInput,
  DashboardSortMenu,
  DashboardToolbarButton,
  DashboardToolbarIcons,
  type DashboardDataTableColumn,
  type DashboardSortDirection,
} from "@dark-horse-safety/ui";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import {
  crmApi,
  downloadCsv,
  type AccountabilityAttention,
  type AccountabilityOverview,
  type BookClubRow,
  type ReportStatus,
  type WeeklyReportRow,
} from "@/lib/crm-api";
import { toastApiError, toastEmailed, toastSuccess } from "@/lib/toast";
import { useDebouncedValue, useUrlSearch } from "@/lib/use-url-search";
import { yardTodayYmd } from "@/lib/yard-time";
import { AttentionPanel, ClockIcon, EodReportsPage } from "./eod-reports-page";
import { EodSendReminderModal, type SendReminderPayload } from "./eod-flow-modals";
import { useCanManage } from "@/features/app-shell/managers-only";
import { Skeleton, TableBones } from "@/features/loading/skeletons";

const TABS = ["overview", "daily", "weekly", "monthly"] as const;
type Tab = (typeof TABS)[number];
const TAB_LABELS: Record<Tab, string> = { overview: "Overview", daily: "EOD reports", weekly: "Weekly reports", monthly: "Book club" };
const KIND_LABEL = { EOD: "EOD report", WEEKLY: "Weekly report", MONTHLY: "Book club" } as const;
const REMIND_MESSAGE = {
  ALL: "Your report is missing or late. Please submit it as soon as possible — reach out if you're blocked.",
  WEEKLY: "Your weekly report is missing or late. Please submit it as soon as possible — reach out if you're blocked.",
  MONTHLY: "Your book club entry is missing or late. Please submit it as soon as possible — reach out if you're blocked.",
};

/** One dot per report: filled = on time, ring = late, × = missing, dash = not due yet. */
function StatusDot({ status }: { status: ReportStatus }) {
  const label = status === "SUBMITTED" ? "Submitted" : status === "LATE" ? "Late" : status === "MISSING" ? "Missing" : "Not due yet";
  if (status === "SUBMITTED") return <span title={label} aria-label={label} className="inline-block size-[9px] rounded-full bg-[#E4E4E7]" />;
  if (status === "LATE") return <span title={label} aria-label={label} className="inline-block size-[9px] rounded-full border border-[#A1A1AA]" />;
  if (status === "MISSING") return <span title={label} aria-label={label} className="font-sans text-[12px] leading-none text-[#F87171]">×</span>;
  return <span title={label} aria-label={label} className="font-sans text-[12px] leading-none text-[#A1A1AA]">–</span>;
}

const attentionId = (item: AccountabilityAttention) => `${item.repId}|${item.kind}|${item.label}`;

/** Reminder modal for missing or late reports: in-app (a follow-up on the rep, like EOD reminders) and/or email. */
function useReminders(defaultMessage: string, onDone?: () => void) {
  const [items, setItems] = React.useState<AccountabilityAttention[] | null>(null);
  const send = async ({ ids, message, viaEmail, viaPush }: SendReminderPayload) => {
    const targets = (items ?? []).filter((item) => ids.includes(attentionId(item))).map((item) => ({ repId: item.repId, kind: item.kind, label: item.label }));
    try {
      const { data } = await crmApi.remindReps({ targets, message, viaEmail, viaPush });
      const reps = Math.max(data.sent, data.pushed);
      const skipped = new Set(data.skipped).size;
      if (data.notEmailed) toastEmailed("", `${data.notEmailed} email${data.notEmailed === 1 ? "" : "s"} not sent. ${data.emailProblem}`);
      if (reps || !data.notEmailed) toastSuccess(`Reminder sent to ${reps} rep${reps === 1 ? "" : "s"}${skipped ? ` · ${skipped} not reminded (no login or email)` : ""}`);
      setItems(null);
      onDone?.();
    } catch (error) {
      toastApiError(error);
    }
  };
  const modal = (
    <EodSendReminderModal
      open={items !== null}
      onClose={() => setItems(null)}
      items={(items ?? []).map((item) => ({
        id: attentionId(item),
        kind: item.status === "LATE" ? "late" : "missing",
        repName: item.rep,
        dateLabel: item.label,
        detail: `${KIND_LABEL[item.kind]} · ${item.detail}`,
        noLogin: !item.hasLogin,
      }))}
      onSend={send}
      defaultMessage={defaultMessage}
    />
  );
  return { open: setItems, modal };
}

const panelItems = (items: AccountabilityAttention[]) =>
  items.map((item) => ({ id: attentionId(item), kind: item.status === "LATE" ? ("late" as const) : ("missing" as const), date: item.label, rep: item.rep, detail: item.detail }));

const csvCell = (value: string | number | null) => {
  const text = value == null ? "" : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};
const toCsv = (rows: Array<Record<string, string | number | null>>) =>
  rows.length ? [Object.keys(rows[0]), ...rows.map((row) => Object.values(row))].map((line) => line.map(csvCell).join(",")).join("\n") : "";

function OverviewTab() {
  const canManage = useCanManage();
  // The week is kept in the URL (?week=), so reload and Back stay on it.
  const [week, setWeek] = useUrlSearch("week");
  const [data, setData] = React.useState<AccountabilityOverview | null>(null);
  const load = React.useCallback(() => {
    crmApi.accountabilityOverview(week || undefined).then((res) => setData(res.data)).catch(toastApiError);
  }, [week]);
  React.useEffect(load, [load]);
  const reminders = useReminders(REMIND_MESSAGE.ALL, load);
  if (!data)
    return (
      <Skeleton what="the summary">
        <TableBones cols={5} records />
      </Skeleton>
    );

  const groups = (["EOD", "WEEKLY", "MONTHLY"] as const)
    .map((kind) => ({ kind, items: data.attention.filter((item) => item.kind === kind && item.status === "MISSING") }))
    .filter((group) => group.items.length);
  const who = (items: AccountabilityAttention[]) => {
    if (items.length === 1) return `${items[0].rep}, ${items[0].detail.split(" · ").pop()}`;
    const names = [...new Set(items.map((item) => item.rep))];
    return names.length > 3 ? `${names.slice(0, 3).join(", ")} +${names.length - 3}` : names.join(", ");
  };
  const lines = groups.map(({ kind, items }) =>
    kind === "MONTHLY"
      ? `${items.length} book club submission${items.length === 1 ? "" : "s"} outstanding — ${who(items)}`
      : `${items.length} ${kind === "EOD" ? "EOD" : "weekly"} report${items.length === 1 ? "" : "s"} missing — ${who(items)}`,
  );

  return (
    <div className="space-y-4">
      {lines.length ? (
        <div className="flex flex-wrap items-start justify-between gap-4 rounded-lg border-[0.5px] border-[#8A6A1F] bg-[#3B2E0E] px-4 py-4 sm:px-5">
          <div>
            <p className="font-sans text-[13px] font-medium uppercase text-white"><span className="text-[#E8C07A]" aria-hidden>⚠ </span>Needs attention</p>
            <ul className="mt-3 space-y-1 pl-5 font-sans text-[12px] uppercase text-[#C8C0A8]">
              {lines.map((line) => <li key={line}>{line}</li>)}
            </ul>
          </div>
          {canManage ? <DashboardToolbarButton variant="primary" onClick={() => reminders.open(data.attention)}>Send all reminders</DashboardToolbarButton> : null}
        </div>
      ) : null}

      <div className="overflow-x-auto rounded-lg border-[0.5px] border-[#27272A] bg-panel px-4 py-2 sm:px-5">
        <table className="clear-table w-full min-w-[640px] table-fixed font-sans text-[12px] uppercase">
          <thead>
            <tr className="text-left">
              <th className="w-[140px] rounded-l-md px-3 py-2.5">Rep</th>
              <th className="w-[230px] py-2.5">
                <span className="inline-flex items-center gap-2">
                  <button type="button" aria-label="Previous week" onClick={() => setWeek(data.week.previous)} className="text-[#A1A1AA] hover:text-white">‹</button>
                  Daily ({data.week.label}{data.week.latestData ? " · latest data" : ""})
                  <button type="button" aria-label="Next week" disabled={data.week.next > yardTodayYmd()} onClick={() => setWeek(data.week.next)} className="text-[#A1A1AA] hover:text-white disabled:opacity-30">›</button>
                </span>
                <span className="mt-1 flex gap-[30px] text-[#A1A1AA]" aria-hidden>
                  {["M", "T", "W", "T", "F"].map((day, i) => <span key={i} className="flex w-[10px] justify-center">{day}</span>)}
                </span>
              </th>
              <th className="w-[80px] py-3 text-center">Weekly</th>
              <th className="w-[90px] py-3 text-center" title={data.month}>Monthly</th>
              <th className="w-[70px] py-3 text-center">Score</th>
              <th aria-hidden className="rounded-r-md" />
            </tr>
          </thead>
          <tbody>
            {data.reps.length ? (
              data.reps.map((rep) => (
                <tr key={rep.id}>
                  <td data-strong className="px-3 py-4">{rep.name}</td>
                  <td className="py-4">
                    <span className="flex items-center gap-[30px]">
                      {rep.daily.map((day) => <span key={day.day} className="flex w-[10px] justify-center" title={day.label}><StatusDot status={day.status} /></span>)}
                    </span>
                  </td>
                  <td className="py-4 text-center"><StatusDot status={rep.weekly} /></td>
                  <td className="py-4 text-center"><StatusDot status={rep.monthly} /></td>
                  <td className={`py-4 text-center ${rep.score != null && rep.score < 70 ? "text-[#F3A3A3]" : ""}`}>{rep.score == null ? "—" : `${rep.score}%`}</td>
                  <td aria-hidden />
                </tr>
              ))
            ) : (
              <tr><td colSpan={6} className="py-6 text-[#A1A1AA]">No EOD reports or sales activity this week. Reps show up here for the weeks they report or log activity.</td></tr>
            )}
          </tbody>
        </table>
        <div className="flex flex-wrap gap-6 py-4 font-sans text-[12px] uppercase text-[#A1A1AA]">
          {(["SUBMITTED", "LATE", "MISSING"] as const).map((status) => (
            <span key={status} className="inline-flex items-center gap-2"><StatusDot status={status} />{status}</span>
          ))}
        </div>
      </div>
      {reminders.modal}
    </div>
  );
}

function ReviewModal({ title, onClose, onSave }: { title: string | null; onClose: () => void; onSave: (note: string) => void }) {
  const [note, setNote] = React.useState("");
  return (
    <DashboardModal
      open={title !== null}
      onClose={onClose}
      title={title ?? ""}
      footer={<div className="flex justify-end gap-2"><DashboardToolbarButton onClick={onClose}>Cancel</DashboardToolbarButton><DashboardToolbarButton variant="primary" onClick={() => onSave(note)}>Mark reviewed</DashboardToolbarButton></div>}
    >
      <label className="font-sans text-[12px] uppercase text-[#A1A1AA]">Review note (optional)</label>
      <textarea value={note} maxLength={300} onChange={(event) => setNote(event.target.value)} className="mt-1 w-full rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 text-sm text-white" />
    </DashboardModal>
  );
}

const reviewedCell = (row: { reviewed: boolean; reviewNote: string | null }) => (
  <div className="font-sans text-[12px] uppercase">
    {row.reviewed ? <p className="text-[#4ADE80]">✓ Reviewed</p> : <p className="text-[#A1A1AA]">Awaiting</p>}
    <p className="text-[#A1A1AA]">{row.reviewNote || "—"}</p>
  </div>
);
const submittedCell = (status: ReportStatus) => <span className={status === "LATE" ? "text-[#E8C07A]" : ""}>{status === "LATE" ? "Late" : "Yes"}</span>;

type ReviewFilter = { review: "all" | "reviewed" | "awaiting"; rep: string | null };

/** Weekly reports and book club entries share one layout: stats, toolbar, missing/late list, table. */
function ReportsTab<T extends { id: string; rep: string; reviewed: boolean }>({
  load,
  columns,
  noun,
  review,
  kind,
  csv,
  detail,
}: {
  load: (params: { q?: string; sort?: string; attention?: "0" }) => Promise<{ data: { items: T[]; attention?: AccountabilityAttention[] } }>;
  columns: DashboardDataTableColumn<T>[];
  noun: string;
  review: (id: string, note: string) => Promise<unknown>;
  kind: "WEEKLY" | "MONTHLY";
  csv: (row: T) => Record<string, string | number | null>;
  /** What a row shows when opened; rows without it don't open. */
  detail?: (row: T) => React.ReactNode;
}) {
  const canManage = useCanManage();
  const [query, setQuery] = React.useState("");
  const [direction, setDirection] = React.useState<DashboardSortDirection>("desc");
  const [rows, setRows] = React.useState<T[]>([]);
  const [loaded, setLoaded] = React.useState(false);
  const [attention, setAttention] = React.useState<AccountabilityAttention[]>([]);
  const [reviewing, setReviewing] = React.useState<T | null>(null);
  const [viewing, setViewing] = React.useState<T | null>(null);
  const [filter, setFilter] = React.useState<ReviewFilter>({ review: "all", rep: null });
  const [filterOpen, setFilterOpen] = React.useState(false);
  const filterRef = React.useRef<HTMLButtonElement>(null);
  // One request per pause in typing; a reply for an older search is dropped.
  const search = useDebouncedValue(query.trim());
  const [version, setVersion] = React.useState(0);
  const refresh = React.useCallback(() => setVersion((v) => v + 1), []);
  // The missing/late list only changes when reports come in: fetch it on open and after a review or reminder, not per search.
  const attentionFor = React.useRef(-1);
  React.useEffect(() => {
    let cancelled = false;
    const withAttention = attentionFor.current !== version;
    load({ q: search || undefined, sort: direction === "asc" ? "oldest" : "newest", ...(withAttention ? {} : { attention: "0" as const }) })
      .then((res) => {
        if (cancelled) return;
        setRows(res.data.items);
        if (res.data.attention) {
          attentionFor.current = version;
          setAttention(res.data.attention);
        }
      })
      .catch((error) => !cancelled && toastApiError(error))
      .finally(() => !cancelled && setLoaded(true));
    return () => {
      cancelled = true;
    };
  }, [load, search, direction, version]);
  const reminders = useReminders(REMIND_MESSAGE[kind], refresh);
  useSetHeaderActions(
    canManage ? (
      <DashboardToolbarButton variant="primary" leftIcon={<ClockIcon className="shrink-0" />} onClick={() => reminders.open(attention)}>
        Send reminder
      </DashboardToolbarButton>
    ) : null,
    [attention, canManage],
  );
  const shown = rows.filter(
    (row) =>
      (filter.review === "all" || row.reviewed === (filter.review === "reviewed")) && (!filter.rep || row.rep === filter.rep),
  );
  const pick = (next: Partial<ReviewFilter>) => setFilter((current) => ({ ...current, ...next }));
  // The check sits before the label on the same line (a menu hint goes on a second line).
  const mark = (on: boolean, label: string) => `${on ? "✓ " : ""}${label}`;
  const filterItems = [
    { id: "review-all", label: mark(filter.review === "all", "All reports"), onSelect: () => pick({ review: "all" }) },
    { id: "review-awaiting", label: mark(filter.review === "awaiting", "Awaiting review"), onSelect: () => pick({ review: "awaiting" }) },
    { id: "review-done", label: mark(filter.review === "reviewed", "Reviewed"), onSelect: () => pick({ review: "reviewed" }) },
    { id: "rep-all", label: mark(!filter.rep, "All reps"), onSelect: () => pick({ rep: null }) },
    ...[...new Set(rows.map((row) => row.rep))].sort().map((rep) => ({ id: `rep-${rep}`, label: mark(filter.rep === rep, rep), onSelect: () => pick({ rep }) })),
  ];
  const exportRows = (list: T[]) => {
    if (!list.length) return toastApiError(new Error("Nothing to export"));
    downloadCsv(toCsv(list.map(csv)), `${kind === "WEEKLY" ? "weekly-reports" : "book-club"}.csv`);
    toastSuccess("Export downloaded");
  };
  const openLate = (id: string) => {
    const reportId = attention.find((item) => attentionId(item) === id)?.reportId;
    const row = rows.find((item) => item.id === reportId);
    if (row && canManage) setReviewing(row);
    else if (row && detail) setViewing(row);
  };
  const save = (note: string) => {
    if (!reviewing) return;
    review(reviewing.id, note).then(() => { setReviewing(null); refresh(); }).catch(toastApiError);
  };
  const withMenu: DashboardDataTableColumn<T>[] = [
    ...columns,
    // Imported (GoCanvas) entries are read-only.
    { id: "menu", header: "", width: "4%", cell: (row) => (!canManage || row.id.startsWith("import:") ? null : <DashboardRowActionMenu items={[{ id: "review", label: row.reviewed ? "Update review note" : "Mark reviewed", onSelect: () => setReviewing(row) }]} />) },
  ];

  return (
    <div className="space-y-4">
      <DashboardListToolbar
        search={<DashboardSearchInput placeholder={kind === "WEEKLY" ? "Rep · Date · Wins" : "Rep · Month · Book"} value={query} onChange={(event) => setQuery(event.target.value)} />}
        filters={
          <>
            <DashboardToolbarButton ref={filterRef} leftIcon={<DashboardToolbarIcons.Filter className="shrink-0" />} onClick={() => setFilterOpen((open) => !open)}>
              Filter{(filter.review !== "all" ? 1 : 0) + (filter.rep ? 1 : 0) ? ` · ${(filter.review !== "all" ? 1 : 0) + (filter.rep ? 1 : 0)}` : ""}
            </DashboardToolbarButton>
            <DashboardMenuPopover open={filterOpen} onClose={() => setFilterOpen(false)} anchorRef={filterRef} className="max-h-[360px] min-w-[220px] overflow-y-auto" items={filterItems} />
          </>
        }
        actions={
          <>
            <DashboardSortMenu options={[{ id: "date", label: "Date" }]} field="date" direction={direction} onFieldChange={() => undefined} onDirectionChange={setDirection} showDirectionInTrigger directionFormat="long" />
            <DashboardExportMenu
              items={[
                { id: "view-csv", label: "Export current view • CSV", onSelect: () => exportRows(shown) },
                { id: "all-csv", label: "Export all • CSV", onSelect: () => exportRows(rows) },
              ]}
            />
          </>
        }
      />
      <AttentionPanel items={panelItems(attention)} onRemind={canManage ? (id) => reminders.open(attention.filter((item) => attentionId(item) === id)) : undefined} onView={canManage || detail ? openLate : undefined} />
      {/* Fixed columns at their set widths; below 760px the table scrolls inside its card. */}
      <DashboardDataTable fixedLayout className="[&_table]:min-w-[760px]" columns={withMenu} rows={shown} getRowId={(row) => row.id} onRowClick={detail ? setViewing : undefined} loading={!loaded && (noun === "book club entry" ? "book club entries" : "weekly reports")} emptyMessage={rows.length ? "No reports match this filter." : search ? "Nothing matches this search." : `No ${noun === "book club entry" ? "book club entries" : "weekly reports"} on file yet.`} />
      {detail ? (
        <DashboardModal open={viewing !== null} onClose={() => setViewing(null)} title={`${noun} · ${viewing?.rep ?? ""}`} widthClassName="max-w-2xl">
          {viewing ? detail(viewing) : null}
        </DashboardModal>
      ) : null}
      <ReviewModal key={reviewing?.id ?? "closed"} title={reviewing ? `Review ${noun}` : null} onClose={() => setReviewing(null)} onSave={save} />
      {reminders.modal}
    </div>
  );
}

const WEEKLY_COLUMNS: DashboardDataTableColumn<WeeklyReportRow>[] = [
  { id: "week", header: "Week ending", width: "13%", cell: (row) => <div><p>{row.weekLabel}</p><p className={`text-[12px] ${row.status === "LATE" ? "text-[#E8C07A]" : "text-[#A1A1AA]"}`}>Submitted {row.submittedLabel}</p></div> },
  { id: "rep", header: "Rep", width: "9%", cell: (row) => row.rep },
  { id: "wins", header: "Wins", width: "15%", cell: (row) => <p className="line-clamp-2">{row.wins}</p> },
  { id: "issues", header: "Issues", width: "8%", cell: (row) => String(row.issuesCount) },
  { id: "focus", header: "Next focus", width: "14%", cell: (row) => <p className="line-clamp-2">{row.nextFocus}</p> },
  { id: "pipeline", header: "Pipeline commentary", width: "14%", cell: (row) => <div><p className="line-clamp-1">{row.pipelineCommentary || "—"}</p><p className="text-[12px] text-[#A1A1AA]">{row.pipelineAreas || ""}</p></div> },
  { id: "submitted", header: "Submitted", width: "11%", align: "center", cell: (row) => submittedCell(row.status) },
  { id: "reviewed", header: "Reviewed", width: "12%", cell: reviewedCell },
];

const MONTHLY_COLUMNS: DashboardDataTableColumn<BookClubRow>[] = [
  { id: "month", header: "Month", width: "15%", cell: (row) => <div><p>{row.monthLabel}</p><p className={`text-[12px] ${row.status === "LATE" ? "text-[#E8C07A]" : "text-[#A1A1AA]"}`}>Filed {row.submittedLabel}</p></div> },
  { id: "book", header: "Book", width: "17%", cell: (row) => row.book },
  { id: "rep", header: "Rep", width: "10%", cell: (row) => row.rep },
  { id: "rating", header: "Rating", width: "8%", cell: (row) => (row.rating ? `${row.rating}/5` : "—") },
  { id: "takeaway", header: "One concrete change", width: "20%", cell: (row) => <p className="line-clamp-2 normal-case">{row.takeaway || "—"}</p> },
  { id: "submitted", header: "Submitted", width: "11%", align: "center", cell: (row) => submittedCell(row.status) },
  { id: "reviewed", header: "Reviewed", width: "15%", cell: reviewedCell },
];

/** A book club entry's answers, as filed. */
const bookClubDetail = (row: BookClubRow) => (
  <div className="max-h-[60vh] space-y-4 overflow-y-auto font-sans text-[13px] text-[#E4E4E7]">
    <p className="uppercase text-[#A1A1AA]">{row.monthLabel} · {row.book} · Filed {row.submittedLabel}</p>
    {row.answers.length ? (
      row.answers.map((qa) => (
        <div key={qa.question}>
          <p className="text-[12px] uppercase text-[#A1A1AA]">{qa.question}</p>
          <p className="mt-1 whitespace-pre-line">{qa.answer}</p>
        </div>
      ))
    ) : (
      <p className="text-[#A1A1AA]">{row.takeaway || "No answers on file."}</p>
    )}
  </div>
);

const weeklyCsv = (row: WeeklyReportRow) => ({
  "Week ending": row.weekEnding,
  Rep: row.rep,
  Submitted: row.submittedLabel,
  Status: row.status,
  Wins: row.wins,
  Issues: row.issuesCount,
  "Next focus": row.nextFocus,
  "Pipeline commentary": row.pipelineCommentary,
  "Pipeline areas": row.pipelineAreas,
  Reviewed: row.reviewed ? "Yes" : "No",
  "Review note": row.reviewNote,
});
const monthlyCsv = (row: BookClubRow) => ({
  Month: row.month,
  Book: row.book,
  Rep: row.rep,
  Rating: row.rating,
  Filed: row.submittedLabel,
  Takeaway: row.takeaway,
  Status: row.status,
  Reviewed: row.reviewed ? "Yes" : "No",
  "Review note": row.reviewNote,
});

const loadWeekly = (params: { q?: string; sort?: string; attention?: "0" }) => crmApi.accountabilityWeekly(params);
const loadMonthly = (params: { q?: string; sort?: string; attention?: "0" }) => crmApi.accountabilityMonthly(params);

export function AccountabilityPage() {
  const router = useRouter();
  const search = useSearchParams();
  const requested = search.get("tab") as Tab | null;
  const tab: Tab = requested && TABS.includes(requested) ? requested : "overview";

  return (
    <div className="space-y-5 overflow-x-hidden bg-shell p-5">
      <div role="tablist" className="flex items-center gap-6">
        {TABS.map((item) => (
          <button
            key={item}
            type="button"
            role="tab"
            aria-selected={tab === item}
            onClick={() => router.replace(item === "overview" ? "/crm/accountability" : `/crm/accountability?tab=${item}`)}
            className={`-mb-px border-b-[1.5px] px-0.5 pb-2 font-sans text-[13px] uppercase leading-5 transition-colors ${
              tab === item ? "border-[#E4E4E7] text-[#E4E4E7]" : "border-transparent text-[#A1A1AA] hover:text-[#E4E4E7]"
            }`}
          >
            {TAB_LABELS[item]}
          </button>
        ))}
      </div>
      {tab === "overview" ? <OverviewTab /> : null}
      {tab === "daily" ? <EodReportsPage /> : null}
      {tab === "weekly" ? <ReportsTab load={loadWeekly} columns={WEEKLY_COLUMNS} noun="weekly report" review={crmApi.reviewWeeklyReport} kind="WEEKLY" csv={weeklyCsv} /> : null}
      {tab === "monthly" ? <ReportsTab load={loadMonthly} columns={MONTHLY_COLUMNS} noun="book club entry" review={crmApi.reviewBookClub} kind="MONTHLY" csv={monthlyCsv} detail={bookClubDetail} /> : null}
    </div>
  );
}
