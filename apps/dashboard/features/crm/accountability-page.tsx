"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  DashboardBadge,
  DashboardDataTable,
  DashboardModal,
  DashboardRowActionMenu,
  DashboardSearchInput,
  DashboardStatCell,
  DashboardStatGrid,
  DashboardStatRow,
  DashboardToolbarButton,
  type DashboardDataTableColumn,
} from "@dark-horse-safety/ui";
import {
  crmApi,
  type AccountabilityAttention,
  type AccountabilityOverview,
  type BookClubRow,
  type ReportStatus,
  type WeeklyReportRow,
} from "@/lib/crm-api";
import { kpiCellsFromApi } from "@/lib/crm-ui";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { EOD_KPI_SHELL } from "./crm-constants";
import { EodReportsPage } from "./eod-reports-page";
import { EodSendReminderModal, type SendReminderPayload } from "./eod-flow-modals";

const TABS = ["overview", "daily", "weekly", "monthly"] as const;
type Tab = (typeof TABS)[number];
const KIND_LABEL = { EOD: "EOD report", WEEKLY: "Weekly report", MONTHLY: "Book club" } as const;

/** One dot per report: filled = on time, ring = late, × = missing, dash = not due yet. */
function StatusDot({ status }: { status: ReportStatus }) {
  const label = status === "SUBMITTED" ? "Submitted" : status === "LATE" ? "Late" : status === "MISSING" ? "Missing" : "Not due yet";
  if (status === "SUBMITTED") return <span title={label} aria-label={label} className="inline-block size-[9px] rounded-full bg-[#E4E4E7]" />;
  if (status === "LATE") return <span title={label} aria-label={label} className="inline-block size-[9px] rounded-full border border-[#A1A1AA]" />;
  if (status === "MISSING") return <span title={label} aria-label={label} className="font-sans text-[12px] leading-none text-[#F87171]">×</span>;
  return <span title={label} aria-label={label} className="font-sans text-[12px] leading-none text-[#52525B]">–</span>;
}

const attentionId = (item: AccountabilityAttention) => `${item.repId}|${item.kind}|${item.label}`;

/** Reminder modal for missing reports; email is the only channel these go out on. */
function useReminders(onDone?: () => void) {
  const [items, setItems] = React.useState<AccountabilityAttention[] | null>(null);
  const send = async ({ ids, message, viaEmail }: SendReminderPayload) => {
    if (!viaEmail) {
      toastApiError(new Error("These reminders go out by email. Tick Email to send them."));
      return;
    }
    const targets = (items ?? []).filter((item) => ids.includes(attentionId(item))).map((item) => ({ repId: item.repId, kind: item.kind, label: item.label }));
    try {
      const res = await crmApi.remindReps({ targets, message });
      toastSuccess(`Reminder emailed to ${res.data.sent} rep${res.data.sent === 1 ? "" : "s"}${res.data.skipped.length ? ` · ${res.data.skipped.length} without an email` : ""}`);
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
      items={(items ?? []).map((item) => ({ id: attentionId(item), kind: "missing", repName: item.rep, dateLabel: item.label, detail: KIND_LABEL[item.kind] }))}
      onSend={send}
    />
  );
  return { open: setItems, modal };
}

function AttentionList({ items, onRemind }: { items: AccountabilityAttention[]; onRemind: (items: AccountabilityAttention[]) => void }) {
  if (!items.length) return null;
  return (
    <div className="overflow-hidden rounded-lg border-[0.5px] border-[#27272A] bg-panel">
      <p className="border-b-[0.5px] border-[#27272A] px-4 py-3 font-sans text-[12px] uppercase text-[#E4E4E7] sm:px-5">
        <span className="text-[#E8C07A]" aria-hidden>⚠ </span>
        Needs attention — not submitted <span className="text-[#71717B]">· {items.length} missing</span>
      </p>
      <ul className="divide-y divide-[#27272A]">
        {items.map((item) => (
          <li key={attentionId(item)} className="flex flex-wrap items-center justify-between gap-3 bg-[#2A1618]/40 px-4 py-3 sm:px-5">
            <div className="flex flex-wrap items-center gap-3 font-sans text-[13px] uppercase text-[#E4E4E7]">
              <DashboardBadge variant="error" pill>Missing</DashboardBadge>
              <span>{item.label}</span>
              <span>{item.rep}</span>
            </div>
            <DashboardToolbarButton variant="primary" onClick={() => onRemind([item])}>Remind</DashboardToolbarButton>
          </li>
        ))}
      </ul>
    </div>
  );
}

function OverviewTab() {
  const [week, setWeek] = React.useState<string | undefined>();
  const [data, setData] = React.useState<AccountabilityOverview | null>(null);
  const load = React.useCallback(() => {
    crmApi.accountabilityOverview(week).then((res) => setData(res.data)).catch(toastApiError);
  }, [week]);
  React.useEffect(load, [load]);
  const reminders = useReminders(load);
  if (!data) return <p className="font-sans text-[13px] uppercase text-[#71717B]">Loading…</p>;

  const groups = (["EOD", "WEEKLY", "MONTHLY"] as const)
    .map((kind) => ({ kind, items: data.attention.filter((item) => item.kind === kind) }))
    .filter((group) => group.items.length);
  const who = (items: AccountabilityAttention[]) => {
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
          <DashboardToolbarButton variant="primary" onClick={() => reminders.open(data.attention)}>Send all reminders</DashboardToolbarButton>
        </div>
      ) : null}

      <div className="overflow-x-auto rounded-lg border-[0.5px] border-[#27272A] bg-panel px-4 py-2 sm:px-5">
        <table className="w-full min-w-[640px] table-fixed font-sans text-[12px] uppercase">
          <thead>
            <tr className="border-b-[0.5px] border-[#27272A] text-left text-[#A1A1AA]">
              <th className="w-[140px] py-3 font-normal">Rep</th>
              <th className="w-[230px] py-3 font-normal">
                <span className="inline-flex items-center gap-2">
                  <button type="button" aria-label="Previous week" onClick={() => setWeek(data.week.previous)} className="text-[#71717B] hover:text-white">‹</button>
                  Daily ({data.week.label})
                  <button type="button" aria-label="Next week" onClick={() => setWeek(data.week.next)} className="text-[#71717B] hover:text-white">›</button>
                </span>
              </th>
              <th className="w-[80px] py-3 text-center font-normal">Weekly</th>
              <th className="w-[90px] py-3 text-center font-normal" title={data.month}>Monthly</th>
              <th className="w-[70px] py-3 text-center font-normal">Score</th>
              <th aria-hidden />
            </tr>
          </thead>
          <tbody>
            {data.reps.length ? (
              data.reps.map((rep) => (
                <tr key={rep.id} className="border-b-[0.5px] border-[#27272A] text-[#E4E4E7]">
                  <td className="py-4">{rep.name}</td>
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
              <tr><td colSpan={6} className="py-6 text-[#71717B]">No reps yet. People show up here once they own customers or file a report.</td></tr>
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
      <label className="font-sans text-[12px] uppercase text-[#71717B]">Review note (optional)</label>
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

/** Weekly reports and book club entries share one layout: stats, search, missing list, table. */
function ReportsTab<T extends { id: string; reviewed: boolean }>({
  load,
  columns,
  noun,
  review,
}: {
  load: (params: { q?: string; sort?: string }) => Promise<{ data: { items: T[]; attention: AccountabilityAttention[] } }>;
  columns: DashboardDataTableColumn<T>[];
  noun: string;
  review: (id: string, note: string) => Promise<unknown>;
}) {
  const [query, setQuery] = React.useState("");
  const [sort, setSort] = React.useState<"newest" | "oldest">("newest");
  const [rows, setRows] = React.useState<T[]>([]);
  const [attention, setAttention] = React.useState<AccountabilityAttention[]>([]);
  const [kpi, setKpi] = React.useState<Record<string, number>>({});
  const [reviewing, setReviewing] = React.useState<T | null>(null);
  const refresh = React.useCallback(() => {
    load({ q: query || undefined, sort }).then((res) => { setRows(res.data.items); setAttention(res.data.attention); }).catch(toastApiError);
  }, [load, query, sort]);
  React.useEffect(refresh, [refresh]);
  React.useEffect(() => { crmApi.eodReportsKpi().then((res) => setKpi(res.data)).catch(() => undefined); }, []);
  const reminders = useReminders(refresh);
  const save = (note: string) => {
    if (!reviewing) return;
    review(reviewing.id, note).then(() => { setReviewing(null); refresh(); }).catch(toastApiError);
  };
  const withMenu: DashboardDataTableColumn<T>[] = [
    ...columns,
    { id: "menu", header: "", width: "4%", cell: (row) => <DashboardRowActionMenu items={[{ id: "review", label: row.reviewed ? "Update review note" : "Mark reviewed", onSelect: () => setReviewing(row) }]} /> },
  ];

  return (
    <div className="space-y-4">
      <DashboardStatGrid>
        <DashboardStatRow columns={5}>
          {kpiCellsFromApi(EOD_KPI_SHELL, kpi).map((cell) => <DashboardStatCell key={cell.title} {...cell} />)}
        </DashboardStatRow>
      </DashboardStatGrid>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <DashboardSearchInput placeholder={`Rep · ${noun === "book club entry" ? "month · book" : "week · wins"}`} value={query} onChange={(event) => setQuery(event.target.value)} containerClassName="w-full max-w-[260px]" />
        <DashboardToolbarButton onClick={() => setSort(sort === "newest" ? "oldest" : "newest")}>Sort: date ({sort === "newest" ? "descending" : "ascending"})</DashboardToolbarButton>
      </div>
      <AttentionList items={attention} onRemind={reminders.open} />
      <DashboardDataTable columns={withMenu} rows={rows} getRowId={(row) => row.id} emptyMessage={`No ${noun === "book club entry" ? "book club entries" : "weekly reports"} yet. Reps submit them from their own account.`} />
      <ReviewModal key={reviewing?.id ?? "closed"} title={reviewing ? `Review ${noun}` : null} onClose={() => setReviewing(null)} onSave={save} />
      {reminders.modal}
    </div>
  );
}

const WEEKLY_COLUMNS: DashboardDataTableColumn<WeeklyReportRow>[] = [
  { id: "week", header: "Week ending", width: "12%", cell: (row) => <div><p>{row.weekLabel}</p><p className={`text-[12px] underline ${row.status === "LATE" ? "text-[#E8C07A]" : "text-[#A1A1AA]"}`}>Submitted {row.submittedLabel}</p></div> },
  { id: "rep", header: "Rep", width: "10%", cell: (row) => row.rep },
  { id: "wins", header: "Wins", width: "16%", cell: (row) => row.wins },
  { id: "issues", header: "Issues", width: "6%", cell: (row) => String(row.issuesCount) },
  { id: "focus", header: "Next focus", width: "16%", cell: (row) => row.nextFocus },
  { id: "pipeline", header: "Pipeline commentary", width: "16%", cell: (row) => <div><p className="line-clamp-1">{row.pipelineCommentary || "—"}</p><p className="text-[12px] text-[#A1A1AA]">{row.pipelineAreas || ""}</p></div> },
  { id: "submitted", header: "Submitted", width: "8%", align: "center", cell: (row) => submittedCell(row.status) },
  { id: "reviewed", header: "Reviewed", width: "12%", cell: reviewedCell },
];

const MONTHLY_COLUMNS: DashboardDataTableColumn<BookClubRow>[] = [
  { id: "month", header: "Month", width: "30%", cell: (row) => <div><p>{row.monthLabel}</p><p className={`text-[12px] underline ${row.status === "LATE" ? "text-[#E8C07A]" : "text-[#A1A1AA]"}`}>Submitted</p></div> },
  { id: "book", header: "Book", width: "18%", cell: (row) => row.book },
  { id: "rep", header: "Rep", width: "10%", cell: (row) => row.rep },
  { id: "rating", header: "Rating", width: "8%", cell: (row) => `${row.rating}/5` },
  { id: "submitted", header: "Submitted", width: "8%", align: "center", cell: (row) => submittedCell(row.status) },
  { id: "reviewed", header: "Reviewed", width: "14%", cell: reviewedCell },
];

const loadWeekly = (params: { q?: string; sort?: string }) => crmApi.accountabilityWeekly(params);
const loadMonthly = (params: { q?: string; sort?: string }) => crmApi.accountabilityMonthly(params);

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
              tab === item ? "border-[#E4E4E7] text-[#E4E4E7]" : "border-transparent text-[#71717B] hover:text-[#E4E4E7]"
            }`}
          >
            {item}
          </button>
        ))}
      </div>
      {tab === "overview" ? <OverviewTab /> : null}
      {tab === "daily" ? <EodReportsPage /> : null}
      {tab === "weekly" ? <ReportsTab load={loadWeekly} columns={WEEKLY_COLUMNS} noun="weekly report" review={crmApi.reviewWeeklyReport} /> : null}
      {tab === "monthly" ? <ReportsTab load={loadMonthly} columns={MONTHLY_COLUMNS} noun="book club entry" review={crmApi.reviewBookClub} /> : null}
    </div>
  );
}
