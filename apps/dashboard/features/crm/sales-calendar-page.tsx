"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  DashboardMenuPopover,
  DashboardToolbarButton,
  cn,
  DashboardDateInput,
} from "@dark-horse-safety/ui";
import { crmApi, type CrmSalesActivity, type CrmTask } from "@/lib/crm-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import {
  addDaysYmd,
  formatYardDate,
  formatYardTime,
  isStoredDateOnly,
  yardDateTimeLocal,
  yardDateTimeToIso,
  yardTodayYmd,
  yardYmd,
} from "@/lib/yard-time";
import { PageLoader } from "@/features/loading/brand-loader";
import {
  EventDetailPopover,
  NewActivityModal,
  RescheduleConfirmModal,
  RescheduleFailedModal,
  RescheduleHintBar,
  SchedulingConflictModal,
  type EventPopoverData,
  type NewActivityPayload,
  type NewActivityPrefill,
} from "./sales-calendar-overlays";

type CalView = "day" | "week" | "month";
type TabId = "training" | "calendar" | "activities";

type EventKind = "CALL" | "VISIT" | "MEETING" | "EMAIL" | "TASK" | "OTHER";

type CalEvent = {
  id: string;
  source: "activity" | "task";
  repId: string;
  repName: string;
  dayKey: string;
  hour: number;
  /** Imported date-only activity: a day, no time. */
  allDay: boolean;
  startMs: number;
  endMs: number;
  title: string;
  kind: EventKind;
  kindLabel: string;
  timeLabel: string;
  conflict: boolean;
  href: string;
  customer: string;
  subject: string;
  status: string;
  activityAt: string;
  type: string;
  duration?: string | null;
};

const KIND_STYLE: Record<
  EventKind,
  { bg: string; border: string; label: string; solid: boolean }
> = {
  CALL: { bg: "#1F3A2E", border: "#22C55E", label: "Call", solid: true },
  VISIT: { bg: "#3A2E1A", border: "#CAC897", label: "Visit", solid: true },
  MEETING: { bg: "#3A1515", border: "#A33B3B", label: "Meeting", solid: true },
  EMAIL: { bg: "#172A3A", border: "#60A5FA", label: "Email", solid: true },
  TASK: { bg: "transparent", border: "#38BDF8", label: "Task", solid: false },
  OTHER: { bg: "#18181B", border: "#27272A", label: "Other", solid: true },
};

// Calendar days are yard (Texas) days, "YYYY-MM-DD"; noon UTC stands for a day in Date math.
const noonUtc = (ymd: string) => new Date(`${ymd}T12:00:00Z`);

function startOfMonth(ymd: string) {
  return `${ymd.slice(0, 8)}01`;
}

function startOfWeek(ymd: string) {
  const day = noonUtc(ymd).getUTCDay();
  return addDaysYmd(ymd, day === 0 ? -6 : 1 - day);
}

function daysInMonth(ymd: string) {
  const d = noonUtc(ymd);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
}

function addMonths(ymd: string, n: number) {
  const d = noonUtc(startOfMonth(ymd));
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
}

/** The first day the view shows for a date. */
function anchorFor(view: CalView, ymd: string) {
  return view === "month" ? startOfMonth(ymd) : view === "week" ? startOfWeek(ymd) : ymd;
}

/** A yard day in the shared formatter (a UTC midnight is that day, date-only). */
function fmtDay(ymd: string, opts: Intl.DateTimeFormatOptions) {
  return formatYardDate(`${ymd}T00:00:00.000Z`, opts).toUpperCase();
}

function formatRange(from: string, to: string) {
  const full = { month: "short", day: "numeric", year: "numeric" } as const;
  if (from === to) return fmtDay(from, { weekday: "short", ...full });
  const sameYear = from.slice(0, 4) === to.slice(0, 4);
  return `${fmtDay(from, sameYear ? { month: "short", day: "numeric" } : full)} – ${fmtDay(to, full)}`;
}

function formatDayHeader(ymd: string) {
  return `${fmtDay(ymd, { weekday: "short" })} ${Number(ymd.slice(8))}`;
}

/** Yard clock hour and minute of a stored moment. */
function yardClock(iso: string) {
  const local = yardDateTimeLocal(iso);
  return { hour: Number(local.slice(11, 13)) || 0, minute: Number(local.slice(14, 16)) || 0 };
}

/** View, date, reps and tab kept in the URL (?view=&date=&rep=&rep=&tab=). */
function calendarUrl() {
  const u = new URLSearchParams(window.location.search);
  const v = u.get("view");
  const view: CalView = v === "day" || v === "month" ? v : "week";
  const d = u.get("date") ?? "";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : yardTodayYmd();
  return {
    view,
    anchor: anchorFor(view, date),
    reps: u.getAll("rep").filter(Boolean),
    tab: (u.get("tab") === "training" ? "training" : "calendar") as TabId,
  };
}

function shortRepName(first?: string | null, last?: string | null) {
  const f = (first ?? "").trim();
  const l = (last ?? "").trim();
  if (f && l) return `${f.charAt(0)}. ${l}`.toUpperCase();
  return (l || f || "Unknown").toUpperCase();
}

function formatHourAm(h: number, m = 0) {
  const am = h < 12;
  const h12 = h % 12 || 12;
  const mm = m === 0 ? "" : `:${String(m).padStart(2, "0")}`;
  return `${h12}${mm}${am ? "A" : "P"}`;
}

function durationMinutes(duration?: string | null) {
  const dur = (duration ?? "").toUpperCase();
  if (dur.includes("15")) return 15;
  if (dur.includes("30")) return 30;
  if (dur.includes("45")) return 45;
  if (dur.includes("2")) return 120;
  return 60;
}

function activityKind(a: CrmSalesActivity): EventKind {
  const t = (a.type ?? "").toUpperCase();
  if (t === "CALL" || t === "VISIT" || t === "MEETING" || t === "EMAIL") return t;
  return "OTHER";
}

function formatWhenRange(iso: string, duration?: string | null) {
  const day = formatYardDate(iso, { weekday: "short", month: "short", day: "numeric", year: "numeric" }).toUpperCase();
  const start = formatYardTime(iso);
  if (!start) return day;
  const end = formatYardTime(new Date(Date.parse(iso) + durationMinutes(duration) * 60_000).toISOString());
  return `${day} · ${start}${end ? `–${end}` : ""} CT`;
}

function formatMoveLabel(iso: string) {
  const day = formatYardDate(iso, { weekday: "short", month: "short", day: "numeric", year: "numeric" }).toUpperCase();
  const time = formatYardTime(iso);
  return time ? `${day}, ${time}` : day;
}

function formatSlotLabel(day: string, hour: number) {
  return `${fmtDay(day, { weekday: "short", month: "short", day: "numeric", year: "numeric" })} · ${formatHourAm(hour)} · Empty slot`;
}

function mapActivity(a: CrmSalesActivity): CalEvent | null {
  const when = new Date(a.activityAt);
  if (Number.isNaN(when.getTime())) return null;
  // A rep with no login (handoff data) is known by name: the name is the lane.
  const name = a.repName?.trim().toUpperCase();
  const repId = a.rep?.id ?? name ?? "unassigned";
  const repName = a.rep ? shortRepName(a.rep.firstName, a.rep.lastName) : name || "UNASSIGNED";
  const kind = activityKind(a);
  const customer = (a.customer?.name ?? a.sourceCustomer ?? a.subject ?? "Activity").toUpperCase();
  const time = formatYardTime(a.activityAt);
  const mins = durationMinutes(a.duration);
  const startMs = when.getTime();
  const allDay = isStoredDateOnly(a.activityAt);
  return {
    id: a.id,
    source: "activity",
    repId,
    repName,
    dayKey: yardYmd(a.activityAt),
    hour: allDay ? 9 : yardClock(a.activityAt).hour,
    allDay,
    startMs,
    endMs: startMs + mins * 60_000,
    title: customer,
    kind,
    kindLabel: KIND_STYLE[kind].label.toUpperCase(),
    timeLabel: time,
    conflict: false,
    href: `/crm/sales/${a.id}`,
    customer,
    subject: (a.subject ?? a.notes ?? "—").toUpperCase(),
    status: (a.status ?? "SCHEDULED").toUpperCase(),
    activityAt: a.activityAt,
    type: a.type ?? "CALL",
    duration: a.duration,
  };
}

function mapTask(t: CrmTask): CalEvent | null {
  if (!t.dueAt) return null;
  const when = new Date(t.dueAt);
  if (Number.isNaN(when.getTime())) return null;
  const repId = t.assignee?.id ?? "unassigned";
  const repName =
    repId === "unassigned"
      ? "UNASSIGNED"
      : shortRepName(t.assignee?.firstName, t.assignee?.lastName);
  const title = (t.title || t.relatedLabel || "Task").toUpperCase();
  const time = formatYardTime(t.dueAt);
  const startMs = when.getTime();
  const allDay = isStoredDateOnly(t.dueAt);
  return {
    id: `task-${t.id}`,
    source: "task",
    repId,
    repName,
    dayKey: yardYmd(t.dueAt),
    hour: allDay ? 9 : yardClock(t.dueAt).hour,
    allDay,
    startMs,
    endMs: startMs + 30 * 60_000,
    title,
    kind: "TASK",
    kindLabel: "TASK",
    timeLabel: time ? `DUE ${time}` : "DUE",
    conflict: false,
    href: `/crm/tasks/${t.id}`,
    customer: (t.customer?.name ?? title).toUpperCase(),
    subject: (t.notes ?? t.taskType ?? "—").toUpperCase(),
    status: (t.displayStatus ?? t.status ?? "OPEN").toUpperCase(),
    activityAt: t.dueAt,
    type: "TASK",
    duration: "30m",
  };
}

// Statuses still on someone's schedule. Logged (COMPLETE) calls never clash:
// their imported times are batch form-entry times, not meeting slots.
const SCHEDULED_STATUSES = new Set(["OPEN", "OVERDUE", "PENDING", "IN_PROGRESS", "SCHEDULED"]);

function markConflicts(events: CalEvent[]): CalEvent[] {
  const byKey = new Map<string, CalEvent[]>();
  // Only timed, still-scheduled events of a known rep can clash; date-only imports have no time.
  for (const ev of events) {
    if (ev.allDay || ev.repId === "unassigned" || !SCHEDULED_STATUSES.has(ev.status)) continue;
    const key = `${ev.repId}|${ev.dayKey}`;
    const list = byKey.get(key) ?? [];
    list.push(ev);
    byKey.set(key, list);
  }
  const conflictIds = new Set<string>();
  for (const list of byKey.values()) {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i]!;
        const b = list[j]!;
        if (a.startMs < b.endMs && b.startMs < a.endMs) {
          conflictIds.add(a.id);
          conflictIds.add(b.id);
        }
      }
    }
  }
  return events.map((ev) =>
    conflictIds.has(ev.id) ? { ...ev, conflict: true } : ev,
  );
}

function FilterIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M4 6h16M7 12h10M10 18h4"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
    </svg>
  );
}

function DragHandleIcon() {
  return (
    <svg width="10" height="14" viewBox="0 0 10 14" fill="none" aria-hidden>
      <circle cx="3" cy="2" r="1.25" fill="currentColor" />
      <circle cx="7" cy="2" r="1.25" fill="currentColor" />
      <circle cx="3" cy="7" r="1.25" fill="currentColor" />
      <circle cx="7" cy="7" r="1.25" fill="currentColor" />
      <circle cx="3" cy="12" r="1.25" fill="currentColor" />
      <circle cx="7" cy="12" r="1.25" fill="currentColor" />
    </svg>
  );
}

function WarnIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M12 3 2 20h20L12 3Z"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      <path
        d="M12 10v4M12 17.5v.5"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
    </svg>
  );
}

function TaskCheckIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden>
      <rect
        x="4"
        y="4"
        width="16"
        height="16"
        rx="3"
        stroke="currentColor"
        strokeWidth="1.75"
      />
    </svg>
  );
}

function EventCard({
  ev,
  onOpen,
  onDragStart,
}: {
  ev: CalEvent;
  onOpen: () => void;
  onDragStart: () => void;
}) {
  const style = KIND_STYLE[ev.kind];
  const isTask = ev.kind === "TASK";
  const isConflict = ev.conflict;

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onOpen();
      }}
      className={cn(
        "group relative block w-full rounded-lg px-2.5 py-2 text-left transition-opacity hover:opacity-95",
        isTask && !isConflict && "border-[0.5px] border-dashed",
        isConflict && "border-[0.5px] border-[#EF4444] shadow-[0_0_0_1px_rgba(239,68,68,0.45)]",
      )}
      style={
        isConflict
          ? {
              backgroundColor: style.solid ? style.bg : "#2A1515",
              borderColor: "#EF4444",
            }
          : {
              backgroundColor: style.bg,
              borderColor: style.border,
            }
      }
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="flex items-start gap-1.5 font-sans text-[12px] font-[590] uppercase leading-tight text-[#E4E4E7]">
            {isConflict ? (
              <span className="mt-0.5 shrink-0 text-[#EF4444]">
                <WarnIcon />
              </span>
            ) : null}
            {isTask && !isConflict ? (
              <span className="mt-0.5 shrink-0 text-[#38BDF8]">
                <TaskCheckIcon />
              </span>
            ) : null}
            <span className="truncate">{ev.title}</span>
          </p>
          <p className="mt-1 truncate font-sans text-[12px] uppercase text-[#E4E4E7]/80">
            {ev.kindLabel}
            {ev.timeLabel ? ` · ${ev.timeLabel}` : ""}
            {isConflict ? " · CONFLICT" : ""}
          </p>
        </div>
        <span
          role="button"
          tabIndex={0}
          aria-label="Reschedule"
          title="Reschedule"
          onClick={(e) => {
            e.stopPropagation();
            onDragStart();
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              e.stopPropagation();
              onDragStart();
            }
          }}
          className="mt-0.5 shrink-0 text-[#E4E4E7]/55 hover:text-[#E4E4E7]"
        >
          <DragHandleIcon />
        </span>
      </div>
    </button>
  );
}

export function SalesCalendarPage() {
  const router = useRouter();
  const [anchor, setAnchor] = React.useState(() => calendarUrl().anchor);
  const [view, setView] = React.useState<CalView>(() => calendarUrl().view);
  const [tab, setTab] = React.useState<TabId>(() => calendarUrl().tab);
  const [loading, setLoading] = React.useState(true);
  const [events, setEvents] = React.useState<CalEvent[]>([]);
  const [allReps, setAllReps] = React.useState<{ id: string; name: string }[]>(
    [],
  );
  const [repNames, setRepNames] = React.useState<string[]>([]);
  const [customers, setCustomers] = React.useState<
    { value: string; label: string }[]
  >([]);
  const [selectedReps, setSelectedReps] = React.useState<string[]>(() => calendarUrl().reps);
  const [filterOpen, setFilterOpen] = React.useState(false);
  const filterRef = React.useRef<HTMLButtonElement>(null);
  const [reloadKey, setReloadKey] = React.useState(0);
  const [newOpen, setNewOpen] = React.useState(false);
  const [newPrefill, setNewPrefill] =
    React.useState<NewActivityPrefill | null>(null);
  const [creating, setCreating] = React.useState(false);
  const [eventOpen, setEventOpen] = React.useState(false);
  const [eventData, setEventData] = React.useState<EventPopoverData | null>(
    null,
  );
  const [activeEvent, setActiveEvent] = React.useState<CalEvent | null>(null);
  const [reschedulePick, setReschedulePick] = React.useState<CalEvent | null>(
    null,
  );
  const [rescheduleConfirm, setRescheduleConfirm] = React.useState<{
    dayKey: string;
    hour: number;
  } | null>(null);
  const [rescheduling, setRescheduling] = React.useState(false);
  const [conflictOpen, setConflictOpen] = React.useState(false);
  const [conflictMessage, setConflictMessage] = React.useState("");
  const [conflictMode, setConflictMode] = React.useState<
    "reschedule" | "create"
  >("reschedule");
  const [pendingCreate, setPendingCreate] =
    React.useState<NewActivityPayload | null>(null);
  const [failedOpen, setFailedOpen] = React.useState(false);
  const [failedMessage, setFailedMessage] = React.useState("");

  const days = React.useMemo(() => {
    if (view === "day") return [anchor];
    if (view === "month") {
      const start = startOfMonth(anchor);
      return Array.from({ length: daysInMonth(anchor) }, (_, i) => addDaysYmd(start, i));
    }
    // Reps also work weekends.
    return Array.from({ length: 7 }, (_, i) => addDaysYmd(startOfWeek(anchor), i));
  }, [anchor, view]);

  // Not on mount: an in-app link renders before the URL is this page's.
  const urlWritten = React.useRef(false);
  React.useEffect(() => {
    if (!urlWritten.current) {
      urlWritten.current = true;
      return;
    }
    const url = new URL(window.location.href);
    url.searchParams.set("view", view);
    url.searchParams.set("date", anchor);
    url.searchParams.delete("rep");
    for (const r of selectedReps) url.searchParams.append("rep", r);
    if (tab === "training") url.searchParams.set("tab", "training");
    else url.searchParams.delete("tab");
    if (url.href !== window.location.href) window.history.replaceState(window.history.state, "", url);
  }, [view, anchor, selectedReps, tab]);

  const rangeFrom = days[0]!;
  const rangeTo = days[days.length - 1]!;

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [repsRes, custRes, namesRes] = await Promise.all([
          crmApi.lookupReps(),
          crmApi.lookupCustomers(),
          crmApi.lookupRepNames().catch(() => ({ data: [] as string[] })),
        ]);
        if (cancelled) return;
        setRepNames(namesRes.data ?? []);
        setAllReps(
          (repsRes.data ?? []).map((r) => ({
            id: r.id,
            name: shortRepName(r.firstName, r.lastName),
          })),
        );
        setCustomers(
          (custRes.data ?? []).map((c) => ({
            value: c.id,
            label: (c.name ?? c.code ?? "").toUpperCase(),
          })),
        );
      } catch (err) {
        toastApiError(err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const from = rangeFrom;
        const to = rangeTo;
        // A busy month has more than one page (Dec 2020: 366 activities).
        const listAll = async <T,>(
          fetchPage: (page: number) => Promise<{ data: { items?: T[]; total: number } }>,
        ) => {
          const all: T[] = [];
          for (let page = 1; ; page += 1) {
            const res = await fetchPage(page);
            const items = res.data.items ?? [];
            all.push(...items);
            if (!items.length || all.length >= res.data.total) return all;
          }
        };
        const [actItems, taskItems] = await Promise.all([
          listAll((page) =>
            crmApi.listSalesActivities({ from, to, page, pageSize: 200, sort: "activityAt", direction: "asc" }),
          ),
          // Only the open tasks due in the visible range.
          listAll((page) =>
            crmApi.listTasks({ from, to, page, pageSize: 200, sort: "dueAt", direction: "asc", status: "OPEN" }),
          ),
        ]);
        if (cancelled) return;
        const activities = actItems
          .map(mapActivity)
          .filter((e): e is CalEvent => Boolean(e));
        const tasks = taskItems
          .map(mapTask)
          .filter((e): e is CalEvent => Boolean(e))
          .filter((e) => e.dayKey >= from && e.dayKey <= to);
        setEvents(markConflicts([...activities, ...tasks]));
      } catch (err) {
        toastApiError(err);
        if (!cancelled) setEvents([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [rangeFrom, rangeTo, reloadKey]);

  // Every rep: logins, and reps known only by name (keyed by the upper-case name, as mapActivity does).
  const reps = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const r of allReps) map.set(r.id, r.name);
    for (const n of repNames) map.set(n.trim().toUpperCase(), n.trim().toUpperCase());
    for (const e of events) map.set(e.repId, e.repName);
    return [...map.entries()]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [allReps, repNames, events]);
  const loginIds = React.useMemo(() => new Set(allReps.map((r) => r.id)), [allReps]);

  // Lanes: the chosen reps, else logins and reps with something in this range.
  const visibleReps = React.useMemo(() => {
    if (selectedReps.length) return reps.filter((r) => selectedReps.includes(r.id));
    const busy = new Set(events.map((e) => e.repId));
    return reps.filter((r) => loginIds.has(r.id) || busy.has(r.id));
  }, [reps, selectedReps, events, loginIds]);

  const visibleEvents = React.useMemo(() => {
    if (selectedReps.length === 0) return events;
    return events.filter((e) => selectedReps.includes(e.repId));
  }, [events, selectedReps]);

  // Nothing in these dates: find the last day before them with something, for the chosen reps.
  const empty = !loading && visibleEvents.length === 0;
  const [last, setLast] = React.useState<{ key: string; day: string } | null>(null);
  const lastKey = [rangeFrom, ...selectedReps].join("|");
  React.useEffect(() => {
    if (!empty) return;
    let live = true;
    const [before = "", ...chosen] = lastKey.split("|");
    Promise.all(
      (chosen.length ? chosen : [undefined]).map((repId) =>
        crmApi.listSalesActivities({ repId, to: addDaysYmd(before, -1), pageSize: 1, sort: "activityAt", direction: "desc" }),
      ),
    )
      .then((found) => {
        const day = found.flatMap(({ data }) => data.items.map((a) => yardYmd(a.activityAt))).sort().pop();
        if (live && day) setLast({ key: lastKey, day });
      })
      // Without it the page still says what belongs here.
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [empty, lastKey]);
  const lastDay = last?.key === lastKey ? last.day : null;

  const weekCountByRep = React.useMemo(() => {
    const map = new Map<string, number>();
    for (const e of visibleEvents) {
      map.set(e.repId, (map.get(e.repId) ?? 0) + 1);
    }
    return map;
  }, [visibleEvents]);

  const modalReps = React.useMemo(
    () => reps.filter((r) => r.id !== "unassigned").map((r) => ({ value: r.id, label: r.name })),
    [reps],
  );

  function shift(dir: -1 | 1) {
    if (view === "day") setAnchor((prev) => addDaysYmd(prev, dir));
    else if (view === "month") setAnchor((prev) => addMonths(prev, dir));
    else setAnchor((prev) => addDaysYmd(prev, dir * 7));
  }

  function goToday() {
    setAnchor(anchorFor(view, yardTodayYmd()));
  }

  function eventsForCell(repId: string, day: string) {
    return visibleEvents
      .filter((e) => e.repId === repId && e.dayKey === day)
      .sort((a, b) => a.startMs - b.startMs);
  }

  function openEventDetail(ev: CalEvent) {
    const style = KIND_STYLE[ev.kind];
    setActiveEvent(ev);
    setEventData({
      id: ev.id,
      customer: ev.customer,
      subtitle: `${style.label.toUpperCase()} · ${ev.subject}`,
      when: formatWhenRange(ev.activityAt, ev.duration),
      rep: ev.repName,
      status: ev.conflict ? `${ev.status} · CONFLICT` : ev.status,
      href: ev.href,
      kindLabel: style.label,
      fromLabel: formatMoveLabel(ev.activityAt),
      openLabel: ev.source === "task" ? "Open Task" : "Open Activity",
    });
    setEventOpen(true);
  }

  function handleEmptySlot(
    day: string,
    hour: number,
    repId: string,
    repName: string,
  ) {
    if (reschedulePick) {
      if (reschedulePick.source === "task") {
        toastApiError(new Error("Tasks cannot be rescheduled on the calendar"));
        return;
      }
      setRescheduleConfirm({ dayKey: day, hour });
      return;
    }
    setNewPrefill({
      dayKey: day,
      hour,
      repId,
      repName,
      slotLabel: formatSlotLabel(day, hour),
    });
    setNewOpen(true);
  }

  function startReschedule(ev: CalEvent) {
    if (ev.source === "task") {
      toastApiError(new Error("Open the task to change its due date"));
      return;
    }
    setReschedulePick(ev);
    setEventOpen(false);
  }

  function findConflict(
    repId: string,
    day: string,
    startMs: number,
    endMs: number,
    excludeId?: string,
  ) {
    // Same rule as markConflicts: only timed, still-scheduled events block a slot.
    return events.find(
      (e) =>
        e.repId === repId &&
        e.dayKey === day &&
        e.id !== excludeId &&
        !e.allDay &&
        SCHEDULED_STATUSES.has(e.status) &&
        e.startMs < endMs &&
        startMs < e.endMs,
    );
  }

  function conflictCopy(conflict: CalEvent) {
    const time = formatYardTime(conflict.activityAt);
    const day = formatYardDate(conflict.activityAt, { weekday: "short", month: "short", day: "numeric" }).toUpperCase();
    return `${conflict.repName} already has a ${KIND_STYLE[conflict.kind].label} at ${time} CT on ${day}.`;
  }

  /** The picked slot in yard time, keeping the activity's minutes. */
  function proposedRescheduleIso() {
    if (!reschedulePick || !rescheduleConfirm) return null;
    const mins = reschedulePick.allDay ? 0 : yardClock(reschedulePick.activityAt).minute;
    const hh = String(rescheduleConfirm.hour).padStart(2, "0");
    const mm = String(mins).padStart(2, "0");
    return yardDateTimeToIso(`${rescheduleConfirm.dayKey}T${hh}:${mm}`) || null;
  }

  async function persistCreate(payload: NewActivityPayload) {
    setCreating(true);
    try {
      let notes = payload.notes || "";
      if (payload.file) {
        const buf = await payload.file.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let binary = "";
        for (let i = 0; i < bytes.length; i++) {
          binary += String.fromCharCode(bytes[i]!);
        }
        const uploaded = await crmApi.uploadFile({
          folder: "sales-activities",
          fileName: payload.file.name,
          mimeType: payload.file.type || undefined,
          contentBase64: btoa(binary),
        });
        const url = uploaded.data.url;
        notes = notes ? `${notes}\nAttachment: ${url}` : `Attachment: ${url}`;
      }
      const activityAt = yardDateTimeToIso(`${payload.date}T${payload.time}`);
      const login = loginIds.has(payload.repId);
      await crmApi.createSalesActivity({
        type: payload.type,
        customerId: payload.customerId,
        contactId: payload.contactId,
        locationId: payload.locationId,
        repId: login ? payload.repId : undefined,
        repName: !login && payload.repId ? payload.repId : undefined,
        activityAt,
        duration: payload.duration || undefined,
        notes: notes || undefined,
        // A slot still ahead is planned, not done.
        status: Date.parse(activityAt) > Date.now() ? "OPEN" : "COMPLETE",
        subject: payload.subject?.trim() || undefined,
      });
      toastSuccess("Activity created");
      setNewOpen(false);
      setNewPrefill(null);
      setPendingCreate(null);
      setConflictOpen(false);
      setReloadKey((k) => k + 1);
    } catch (err) {
      toastApiError(err);
    } finally {
      setCreating(false);
    }
  }

  async function handleCreate(payload: NewActivityPayload) {
    if (!payload.force) {
      const startMs = Date.parse(yardDateTimeToIso(`${payload.date}T${payload.time}`));
      const endMs = startMs + durationMinutes(payload.duration) * 60_000;
      const conflict = findConflict(
        payload.repId,
        payload.date,
        startMs,
        endMs,
      );
      if (conflict) {
        setPendingCreate(payload);
        setConflictMode("create");
        setConflictMessage(conflictCopy(conflict));
        setConflictOpen(true);
        return;
      }
    }
    await persistCreate(payload);
  }

  async function persistReschedule() {
    if (!reschedulePick || !rescheduleConfirm) return;
    if (reschedulePick.source === "task") return;
    const toIso = proposedRescheduleIso();
    if (!toIso) return;
    setRescheduling(true);
    setConflictOpen(false);
    try {
      await crmApi.updateSalesActivity(reschedulePick.id, {
        activityAt: new Date(toIso).toISOString(),
      });
      toastSuccess("Activity rescheduled");
      setRescheduleConfirm(null);
      setReschedulePick(null);
      setActiveEvent(null);
      setEventData(null);
      setFailedOpen(false);
      setReloadKey((k) => k + 1);
    } catch {
      setFailedMessage(
        `Something went wrong saving this change. The activity is still on ${formatMoveLabel(reschedulePick.activityAt)} — nothing was lost.`,
      );
      setFailedOpen(true);
    } finally {
      setRescheduling(false);
    }
  }

  async function handleConfirmReschedule() {
    if (!reschedulePick || !rescheduleConfirm) return;
    if (reschedulePick.source === "task") return;
    const toIso = proposedRescheduleIso();
    if (!toIso) return;
    const start = new Date(toIso);
    const startMs = start.getTime();
    const endMs =
      startMs + durationMinutes(reschedulePick.duration) * 60_000;
    const conflict = findConflict(
      reschedulePick.repId,
      rescheduleConfirm.dayKey,
      startMs,
      endMs,
      reschedulePick.id,
    );
    if (conflict) {
      setConflictMode("reschedule");
      setConflictMessage(conflictCopy(conflict));
      setConflictOpen(true);
      return;
    }
    await persistReschedule();
  }

  const rescheduleDescription = React.useMemo(() => {
    if (!reschedulePick || !rescheduleConfirm) return "";
    const toIso = proposedRescheduleIso();
    if (!toIso) return "";
    const kind = KIND_STYLE[reschedulePick.kind].label.toUpperCase();
    const customer = reschedulePick.customer.replace(/\s+ENERGY$/i, "").trim();
    return `Move ${kind} · ${customer} from ${formatMoveLabel(reschedulePick.activityAt)} to ${formatMoveLabel(toIso)}?`;
  }, [reschedulePick, rescheduleConfirm]);

  const tabs: { id: TabId; label: string; disabled?: boolean }[] = [
    // The id stays "training" so old ?tab= links keep working; the tab lists CRM tasks.
    { id: "training", label: "Tasks" },
    { id: "calendar", label: "Calendar" },
    { id: "activities", label: "Activities" },
  ];

  const legendItems: {
    key: string;
    label: string;
    bg?: string;
    border: string;
    dashed?: boolean;
  }[] = [
    { key: "call", label: "Call", bg: "#22C55E", border: "#22C55E" },
    { key: "visit", label: "Visit", bg: "#CAC897", border: "#CAC897" },
    { key: "meeting", label: "Meeting", bg: "#A33B3B", border: "#A33B3B" },
    { key: "email", label: "Email", bg: "#60A5FA", border: "#60A5FA" },
    { key: "other", label: "Other", bg: "#27272A", border: "#27272A" },
    {
      key: "task",
      label: "Task",
      border: "#38BDF8",
      dashed: true,
    },
    { key: "conflict", label: "Conflict", border: "#EF4444" },
  ];

  return (
    <div className="space-y-5 overflow-x-hidden bg-shell p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex overflow-hidden rounded-lg border-[0.5px] border-[#27272A]">
            <button
              type="button"
              aria-label="Previous"
              onClick={() => shift(-1)}
              className="inline-flex h-9 w-9 items-center justify-center bg-[#18181B] text-[#E4E4E7] hover:bg-[#27272A]"
            >
              ‹
            </button>
            <button
              type="button"
              onClick={goToday}
              className="h-9 border-x-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[12px] uppercase text-[#E4E4E7] hover:bg-[#27272A]"
            >
              Today
            </button>
            <button
              type="button"
              aria-label="Next"
              onClick={() => shift(1)}
              className="inline-flex h-9 w-9 items-center justify-center bg-[#18181B] text-[#E4E4E7] hover:bg-[#27272A]"
            >
              ›
            </button>
          </div>
          <p className="font-sans text-[13px] font-normal uppercase text-[#E4E4E7]">
            {formatRange(rangeFrom, rangeTo)}
          </p>
          <DashboardDateInput
            aria-label="Jump to date"
            required
            value={anchor}
            onChange={(e) => {
              if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) setAnchor(anchorFor(view, e.target.value));
            }}
            className="h-9 rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-2 font-sans text-[12px] uppercase text-[#E4E4E7]"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex overflow-hidden rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] p-0.5">
            {(["day", "week", "month"] as CalView[]).map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => {
                  setView(v);
                  setAnchor(anchorFor(v, anchor));
                }}
                className={cn(
                  "rounded-md px-3 py-1.5 font-sans text-[12px] uppercase transition-colors",
                  view === v
                    ? "bg-[#E4E4E7] text-[#0D0D0D]"
                    : "text-[#71717B] hover:text-[#E4E4E7]",
                )}
              >
                {v}
              </button>
            ))}
          </div>

          <div className="relative">
            <DashboardToolbarButton
              ref={filterRef}
              leftIcon={<FilterIcon />}
              showChevron
              onClick={() => setFilterOpen((o) => !o)}
            >
              Filter Reps
              {selectedReps.length ? ` (${selectedReps.length})` : ""}
            </DashboardToolbarButton>
            <DashboardMenuPopover
              open={filterOpen}
              onClose={() => setFilterOpen(false)}
              anchorRef={filterRef}
              items={[]}
              align="right"
              className="min-w-[220px] px-0 py-2"
            >
              <div className="max-h-64 space-y-1 overflow-y-auto px-2 py-1">
                <button
                  type="button"
                  className="w-full rounded-md px-3 py-2 text-left font-sans text-[12px] uppercase text-[#E4E4E7] hover:bg-[#27272A]"
                  onClick={() => setSelectedReps([])}
                >
                  All reps
                </button>
                {reps.map((r) => {
                  const on = selectedReps.includes(r.id);
                  return (
                    <button
                      key={r.id}
                      type="button"
                      className={cn(
                        "flex w-full items-center justify-between rounded-md px-3 py-2 text-left font-sans text-[12px] uppercase hover:bg-[#27272A]",
                        on ? "text-[#E4E4E7]" : "text-[#71717B]",
                      )}
                      onClick={() =>
                        setSelectedReps((prev) =>
                          on
                            ? prev.filter((id) => id !== r.id)
                            : [...prev, r.id],
                        )
                      }
                    >
                      <span>{r.name}</span>
                      {on ? <span>✓</span> : null}
                    </button>
                  );
                })}
              </div>
            </DashboardMenuPopover>
          </div>
        </div>
      </div>

      <RescheduleHintBar
        active={Boolean(reschedulePick)}
        onCancel={() => {
          setReschedulePick(null);
          setRescheduleConfirm(null);
        }}
      />

      <div className="flex flex-wrap gap-2">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            disabled={t.disabled}
            onClick={() => {
              if (t.disabled) return;
              if (t.id === "activities") {
                router.push("/crm/sales");
                return;
              }
              setTab(t.id);
            }}
            className={cn(
              "rounded-lg px-3 py-2 font-sans text-[12px] uppercase transition-colors disabled:cursor-not-allowed disabled:opacity-40",
              tab === t.id
                ? "bg-[#E4E4E7] text-[#0D0D0D]"
                : "bg-[#18181B] text-[#71717B] hover:text-[#E4E4E7]",
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {empty && tab === "calendar" ? (
        <div data-readable className="flex flex-wrap items-center gap-x-4 gap-y-2 font-sans text-[13px] leading-5 text-[#A1A1AA]">
          <span>
            Nothing on these dates. Calls, visits, meetings, emails and tasks of the sales reps show here; jobs are on the{" "}
            <Link href="/operations/dispatch" className="text-[#E4E4E7] underline">
              Dispatch Calendar
            </Link>
            .
          </span>
          {lastDay ? (
            <DashboardToolbarButton onClick={() => setAnchor(anchorFor(view, lastDay))}>
              Show the last {view} with activity ({formatYardDate(lastDay)})
            </DashboardToolbarButton>
          ) : null}
        </div>
      ) : null}

      {loading ? (
        <PageLoader className="min-h-[50vh]" label="Loading calendar" />
      ) : tab === "training" ? (
        <div className="overflow-hidden rounded-lg border-[0.5px] border-divider bg-panel">
          <div className="border-b-[0.5px] border-divider px-4 py-3">
            <p className="font-sans text-[13px] font-normal uppercase text-[#E4E4E7]">
              Tasks
            </p>
            <p className="mt-1 font-sans text-[12px] uppercase text-[#71717B]">
              Open tasks due in this range
            </p>
          </div>
          <div className="divide-y divide-divider">
            {visibleEvents.filter((e) => e.kind === "TASK").length === 0 ? (
              <p className="px-4 py-10 text-center font-sans text-[13px] uppercase text-[#71717B]">
                No open tasks due in this range
              </p>
            ) : (
              visibleEvents
                .filter((e) => e.kind === "TASK")
                .map((ev) => (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => openEventDetail(ev)}
                    className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-white/[0.03]"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-sans text-[12px] font-normal uppercase text-[#E4E4E7]">
                        {ev.title}
                      </p>
                      <p className="mt-0.5 truncate font-sans text-[12px] uppercase text-[#71717B]">
                        {ev.subject} · {ev.repName}
                      </p>
                    </div>
                    <span className="shrink-0 font-sans text-[12px] uppercase tabular-nums text-[#71717B]">
                      {formatMoveLabel(ev.activityAt)}
                    </span>
                  </button>
                ))
            )}
          </div>
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border-[0.5px] border-divider bg-panel">
          <div className="overflow-x-auto [-ms-overflow-style:auto] [scrollbar-width:thin]">
            <div
              className="min-w-[640px] md:min-w-[900px]"
              style={{
                display: "grid",
                // A 7-day week fits ~1200 px screens; day and month columns stay wider.
                gridTemplateColumns: `132px repeat(${days.length}, minmax(${view === "week" ? 112 : 150}px, 1fr))`,
              }}
            >
              <div className="border-b-[0.5px] border-divider bg-[#18181B] px-3 py-3" />
              {days.map((d) => (
                <div
                  key={d}
                  className="border-b-[0.5px] border-l-[0.5px] border-divider bg-[#18181B] px-3 py-3 text-center font-sans text-[12px] font-normal uppercase text-[#71717B]"
                >
                  {formatDayHeader(d)}
                </div>
              ))}

              {visibleReps.length === 0 ? (
                <div
                  className="col-span-full px-5 py-12 text-center font-sans text-[13px] uppercase text-[#71717B]"
                  style={{ gridColumn: "1 / -1" }}
                >
                  No sales activity in this range
                </div>
              ) : (
                visibleReps.map((rep) => {
                  const count = weekCountByRep.get(rep.id) ?? 0;
                  return (
                    <React.Fragment key={rep.id}>
                      <div className="border-b-[0.5px] border-divider bg-[#09090B] px-3 py-3">
                        <p className="font-sans text-[12px] font-[590] uppercase text-[#E4E4E7]">
                          {rep.name}
                        </p>
                        <p className="mt-1 font-sans text-[12px] uppercase text-[#71717B]">
                          {count} {view === "day" ? "This Day" : view === "month" ? "This Month" : "This Week"}
                        </p>
                      </div>
                      {days.map((key) => {
                        const cellEvents = eventsForCell(rep.id, key);
                        return (
                          <div
                            key={`${rep.id}-${key}`}
                            role="button"
                            tabIndex={0}
                            aria-label={`${reschedulePick ? "Move here" : "New activity"}: ${rep.name}, ${fmtDay(key, { weekday: "short", month: "short", day: "numeric" })}`}
                            onClick={() => {
                              handleEmptySlot(
                                key,
                                reschedulePick?.hour ?? 9,
                                rep.id,
                                rep.name,
                              );
                            }}
                            onKeyDown={(e) => {
                              if (e.key !== "Enter" && e.key !== " ") return;
                              e.preventDefault();
                              handleEmptySlot(
                                key,
                                reschedulePick?.hour ?? 9,
                                rep.id,
                                rep.name,
                              );
                            }}
                            className={cn(
                              "min-h-[96px] cursor-pointer space-y-1.5 border-b-[0.5px] border-l-[0.5px] border-divider p-1.5 align-top hover:bg-white/[0.02]",
                              reschedulePick && "hover:bg-[#E8C47C]/10",
                            )}
                          >
                            {cellEvents.map((ev) => (
                              <EventCard
                                key={ev.id}
                                ev={ev}
                                onOpen={() => openEventDetail(ev)}
                                onDragStart={() => startReschedule(ev)}
                              />
                            ))}
                          </div>
                        );
                      })}
                    </React.Fragment>
                  );
                })
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 border-t-[0.5px] border-divider px-4 py-3 sm:px-5">
            {legendItems.map((item) => (
              <div key={item.key} className="inline-flex items-center gap-2">
                <span
                  className={cn(
                    "inline-block h-3 w-3 rounded-sm",
                    item.dashed && "border-[0.5px] border-dashed bg-transparent",
                    !item.dashed && item.key === "conflict" && "border-2 bg-transparent",
                  )}
                  style={{
                    backgroundColor: item.dashed
                      ? "transparent"
                      : item.key === "conflict"
                        ? "transparent"
                        : item.bg,
                    borderColor: item.border,
                  }}
                />
                <span className="font-sans text-[12px] uppercase text-[#71717B]">
                  {item.label}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <NewActivityModal
        open={newOpen}
        prefill={newPrefill}
        customers={customers}
        reps={modalReps}
        busy={creating}
        onClose={() => {
          setNewOpen(false);
          setNewPrefill(null);
          setPendingCreate(null);
        }}
        onCreate={handleCreate}
      />

      <EventDetailPopover
        open={eventOpen}
        data={eventData}
        onClose={() => {
          setEventOpen(false);
        }}
        onReschedule={() => {
          if (activeEvent) startReschedule(activeEvent);
        }}
        onOpen={() => {
          if (eventData?.href) router.push(eventData.href);
        }}
      />

      <RescheduleConfirmModal
        open={Boolean(rescheduleConfirm) && !conflictOpen && !failedOpen}
        description={rescheduleDescription}
        busy={rescheduling}
        onClose={() => setRescheduleConfirm(null)}
        onConfirm={handleConfirmReschedule}
      />

      <SchedulingConflictModal
        open={conflictOpen}
        message={conflictMessage}
        busy={rescheduling || creating}
        primaryLabel={
          conflictMode === "create" ? "Create Anyway" : "Reschedule Anyway"
        }
        onClose={() => {
          setConflictOpen(false);
          setPendingCreate(null);
          if (conflictMode === "reschedule") {
            setRescheduleConfirm(null);
            setReschedulePick(null);
          }
        }}
        onPickAnotherTime={() => {
          setConflictOpen(false);
          setPendingCreate(null);
          if (conflictMode === "reschedule") {
            setRescheduleConfirm(null);
          }
        }}
        onForce={async () => {
          if (conflictMode === "create" && pendingCreate) {
            await persistCreate({ ...pendingCreate, force: true });
            return;
          }
          await persistReschedule();
        }}
      />

      <RescheduleFailedModal
        open={failedOpen}
        message={failedMessage}
        busy={rescheduling}
        onClose={() => {
          setFailedOpen(false);
          setReschedulePick(null);
          setRescheduleConfirm(null);
        }}
        onRetry={() => void persistReschedule()}
      />
    </div>
  );
}
