"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { DashboardDateInput, DashboardToolbarButton, cn, nameCase, personCase, plainText, sentenceCase } from "@dark-horse-safety/ui";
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
import { activityKind, activityPurpose, wordKind } from "@/lib/sales-activity-words";
import type { SelectOption } from "@/lib/use-crm-lookups";
import { EmptyLine, RecordLink, RecordPanel, RecordRows, RelatedRow } from "@/features/records/record-parts";
import { KindDot } from "@/features/records/kinds";
import { CalendarBones, Skeleton } from "@/features/loading/skeletons";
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
import { calendarDays, repsIn, shiftDate, tasksFit, type CalView } from "./sales-views";

type EventKind = "CALL" | "VISIT" | "MEETING" | "EMAIL" | "TASK" | "OTHER";

type CalEvent = {
  id: string;
  source: "activity" | "task";
  repId: string;
  repName: string;
  /** The rep has a login; otherwise repId is a name. */
  login: boolean;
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
  CALL: { bg: "#0D2B26", border: "#00A888", label: "Call", solid: true },
  VISIT: { bg: "#16273A", border: "#338CED", label: "Visit", solid: true },
  MEETING: { bg: "#25223A", border: "#9887EF", label: "Meeting", solid: true },
  EMAIL: { bg: "#30240D", border: "#D28E05", label: "Email", solid: true },
  TASK: { bg: "transparent", border: "#38BDF8", label: "Task", solid: false },
  OTHER: { bg: "#18181B", border: "#27272A", label: "Other", solid: true },
};

/** A yard day in the shared formatter (a UTC midnight is that day, date-only). */
function fmtDay(ymd: string, opts: Intl.DateTimeFormatOptions) {
  return formatYardDate(`${ymd}T00:00:00.000Z`, opts);
}

function formatDayHeader(ymd: string) {
  return `${fmtDay(ymd, { weekday: "short" })} ${Number(ymd.slice(8))}`;
}

/** Yard clock hour and minute of a stored moment. */
function yardClock(iso: string) {
  const local = yardDateTimeLocal(iso);
  return { hour: Number(local.slice(11, 13)) || 0, minute: Number(local.slice(14, 16)) || 0 };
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

function kindOf({ type }: CrmSalesActivity): EventKind {
  return type === "CALL" || type === "VISIT" || type === "MEETING" || type === "EMAIL" ? type : "OTHER";
}

/** In capitals, as the rep filter compares it. */
const NO_REP = "UNASSIGNED";
const repOf = (person: { id: string; firstName?: string | null; lastName?: string | null } | null | undefined, typed?: string | null) => ({
  // A rep with no login (handoff data) is known by name: the name is the lane.
  repId: person?.id ?? (typed?.trim().toUpperCase() || NO_REP),
  repName: person ? [person.firstName, person.lastName].filter(Boolean).join(" ") || "Unknown" : typed?.trim() ? personCase(typed.trim()) : "No rep named",
  login: Boolean(person),
});

function formatWhenRange(iso: string, duration?: string | null) {
  const day = formatYardDate(iso, { weekday: "short", month: "short", day: "numeric", year: "numeric" });
  const start = formatYardTime(iso);
  if (!start) return day;
  const end = formatYardTime(new Date(Date.parse(iso) + durationMinutes(duration) * 60_000).toISOString());
  return `${day} · ${start}${end ? `–${end}` : ""} CT`;
}

function formatMoveLabel(iso: string) {
  const day = formatYardDate(iso, { weekday: "short", month: "short", day: "numeric", year: "numeric" });
  const time = formatYardTime(iso);
  return time ? `${day}, ${time}` : day;
}

function formatSlotLabel(day: string, hour: number) {
  return `${fmtDay(day, { weekday: "short", month: "short", day: "numeric", year: "numeric" })} · ${formatHourAm(hour)} · Empty slot`;
}

function mapActivity(a: CrmSalesActivity): CalEvent | null {
  const when = new Date(a.activityAt);
  if (Number.isNaN(when.getTime())) return null;
  const kind = kindOf(a);
  const customer = nameCase(a.customer?.name ?? a.sourceCustomer ?? "") || activityPurpose(a.subject) || "No company named";
  const time = formatYardTime(a.activityAt);
  const mins = durationMinutes(a.duration);
  const startMs = when.getTime();
  const allDay = isStoredDateOnly(a.activityAt);
  return {
    id: a.id,
    source: "activity",
    ...repOf(a.rep, a.repName),
    dayKey: yardYmd(a.activityAt),
    hour: allDay ? 9 : yardClock(a.activityAt).hour,
    allDay,
    startMs,
    endMs: startMs + mins * 60_000,
    title: customer,
    kind,
    kindLabel: activityKind(a),
    timeLabel: time,
    conflict: false,
    href: `/crm/sales/${a.id}`,
    customer,
    subject: activityPurpose(a.subject) ?? plainText(a.notes ?? ""),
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
  const title = plainText(t.title || t.relatedLabel || "Task");
  const time = formatYardTime(t.dueAt);
  const startMs = when.getTime();
  const allDay = isStoredDateOnly(t.dueAt);
  return {
    id: `task-${t.id}`,
    source: "task",
    ...repOf(t.assignee),
    dayKey: yardYmd(t.dueAt),
    hour: allDay ? 9 : yardClock(t.dueAt).hour,
    allDay,
    startMs,
    endMs: startMs + 30 * 60_000,
    title,
    kind: "TASK",
    kindLabel: "Task",
    timeLabel: time ? `Due ${time}` : "Due",
    conflict: false,
    href: `/crm/tasks/${t.id}`,
    customer: t.customer ? nameCase(t.customer.name) : title,
    subject: plainText(t.notes ?? t.taskType ?? ""),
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
    if (ev.allDay || ev.repId === NO_REP || !SCHEDULED_STATUSES.has(ev.status)) continue;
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
            {isTask ? null : (
              <span className="mr-1.5 inline-block">
                <KindDot kind={wordKind(ev.kindLabel)} />
              </span>
            )}
            {ev.kindLabel}
            {ev.timeLabel ? ` · ${ev.timeLabel}` : ""}
            {isConflict ? " · Conflict" : ""}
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

/**
 * The Calendar view of Sales: calls, visits, meetings, emails and tasks, never jobs. It shows what the list's filters
 * leave of the days on the screen.
 */
export function SalesCalendar({
  view,
  date,
  onMove,
  filters,
  customers,
  logins,
  repNames,
  onChanged,
}: {
  view: CalView;
  date: string;
  onMove: (to: { view?: CalView; date?: string }) => void;
  /** As the list sends them, without its dates. */
  filters: Record<string, string>;
  customers: SelectOption[];
  logins: SelectOption[];
  /** Reps with no login. */
  repNames: SelectOption[];
  /** An activity was added or moved. */
  onChanged: () => void;
}) {
  const router = useRouter();
  const [loading, setLoading] = React.useState(true);
  /** Everything on these days: a clash counts whatever the filters hide. */
  const [events, setEvents] = React.useState<CalEvent[]>([]);
  /** What the filters leave of it; null without filters. */
  const [kept, setKept] = React.useState<Set<string> | null>(null);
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

  const days = React.useMemo(() => calendarDays(view, date), [view, date]);
  const rangeFrom = days[0]!;
  const rangeTo = days[days.length - 1]!;

  const filterKey = JSON.stringify(filters);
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
        const activitiesOf = (asked: Record<string, string>) =>
          listAll((page) => crmApi.listSalesActivities({ ...asked, from, to, page, pageSize: 200, sort: "activityAt", direction: "asc" }));
        // Only the open tasks due in the visible range.
        const tasksOf = (asked: Record<string, string>) =>
          listAll((page) => crmApi.listTasks({ ...asked, from, to, page, pageSize: 200, sort: "dueAt", direction: "asc", status: "OPEN" }));
        const wanted = JSON.parse(filterKey) as Record<string, string>;
        const { repId, ...taskFilters } = wanted;
        const filtered = Object.keys(wanted).length > 0;
        const [actItems, taskItems, keptActs, keptTasks] = await Promise.all([
          activitiesOf({}),
          tasksOf({}),
          filtered ? activitiesOf(wanted) : [],
          filtered && tasksFit(wanted) ? tasksOf(taskFilters) : [],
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
        const reps = repsIn(repId);
        const ofReps = keptTasks.filter((task) => !reps.length || reps.includes(repOf(task.assignee).repId.toUpperCase()));
        setKept(filtered ? new Set([...keptActs.map(({ id }) => id), ...ofReps.map(({ id }) => `task-${id}`)]) : null);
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
  }, [rangeFrom, rangeTo, reloadKey, filterKey]);

  const visibleEvents = React.useMemo(() => (kept ? events.filter((e) => kept.has(e.id)) : events), [events, kept]);
  const tasks = visibleEvents.filter((e) => e.kind === "TASK");

  // Every rep: logins, and reps known only by name (keyed by the upper-case name, as repOf does).
  const reps = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const r of logins) map.set(r.value, r.label);
    for (const r of repNames) map.set(r.value.trim().toUpperCase(), personCase(r.label.trim()));
    for (const e of events) map.set(e.repId, e.repName);
    return [...map.entries()]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [logins, repNames, events]);
  const loginIds = React.useMemo(() => new Set([...logins.map((r) => r.value), ...events.filter((e) => e.login).map((e) => e.repId)]), [logins, events]);

  // Lanes: the chosen reps, else logins; and always the reps with something in this range.
  const chosen = filters.repId;
  const visibleReps = React.useMemo(() => {
    const picked = repsIn(chosen);
    const busy = new Set(visibleEvents.map((e) => e.repId));
    return reps.filter((r) => busy.has(r.id) || (picked.length ? picked.includes(r.id.toUpperCase()) : loginIds.has(r.id)));
  }, [reps, chosen, visibleEvents, loginIds]);

  // Nothing in these dates: find the last day before them with something, for the same filters.
  const empty = !loading && visibleEvents.length === 0;
  const [last, setLast] = React.useState<{ key: string; day: string } | null>(null);
  const lastKey = JSON.stringify([rangeFrom, filterKey]);
  React.useEffect(() => {
    if (!empty) return;
    let live = true;
    const [before, wanted] = JSON.parse(lastKey) as [string, string];
    crmApi
      .listSalesActivities({ ...(JSON.parse(wanted) as Record<string, string>), to: addDaysYmd(before, -1), pageSize: 1, sort: "activityAt", direction: "desc" })
      .then(({ data }) => {
        const found = data.items[0];
        if (live && found) setLast({ key: lastKey, day: yardYmd(found.activityAt) });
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
    () => reps.filter((r) => r.id !== NO_REP).map((r) => ({ value: r.id, label: r.name })),
    [reps],
  );

  function eventsForCell(repId: string, day: string) {
    return visibleEvents
      .filter((e) => e.repId === repId && e.dayKey === day)
      .sort((a, b) => a.startMs - b.startMs);
  }

  function openEventDetail(ev: CalEvent) {
    setActiveEvent(ev);
    setEventData({
      id: ev.id,
      customer: ev.customer,
      subtitle: [ev.kindLabel, ev.subject].filter(Boolean).join(" · "),
      when: formatWhenRange(ev.activityAt, ev.duration),
      rep: ev.repName,
      status: ev.conflict ? `${ev.status} · CONFLICT` : ev.status,
      href: ev.href,
      kindLabel: ev.kindLabel,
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
    const day = formatYardDate(conflict.activityAt, { weekday: "short", month: "short", day: "numeric" });
    return `${conflict.repName} already has a ${conflict.kindLabel.toLowerCase()} at ${time} CT on ${day}.`;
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
      onChanged();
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
      onChanged();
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
    const kind = reschedulePick.kindLabel;
    const customer = reschedulePick.customer.replace(/\s+ENERGY$/i, "").trim();
    return `Move ${kind} · ${customer} from ${formatMoveLabel(reschedulePick.activityAt)} to ${formatMoveLabel(toIso)}?`;
  }, [reschedulePick, rescheduleConfirm]);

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
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex overflow-hidden rounded-lg border-[0.5px] border-[#27272A]">
            <button
              type="button"
              aria-label="Previous"
              onClick={() => onMove({ date: shiftDate(view, date, -1) })}
              className="inline-flex h-9 w-9 items-center justify-center bg-[#18181B] text-[#E4E4E7] hover:bg-[#27272A]"
            >
              ‹
            </button>
            <button
              type="button"
              onClick={() => onMove({ date: yardTodayYmd() })}
              className="h-9 border-x-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[12px] uppercase text-[#E4E4E7] hover:bg-[#27272A]"
            >
              Today
            </button>
            <button
              type="button"
              aria-label="Next"
              onClick={() => onMove({ date: shiftDate(view, date, 1) })}
              className="inline-flex h-9 w-9 items-center justify-center bg-[#18181B] text-[#E4E4E7] hover:bg-[#27272A]"
            >
              ›
            </button>
          </div>
          <DashboardDateInput
            aria-label="Jump to date"
            required
            value={date}
            onChange={(e) => {
              if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) onMove({ date: e.target.value });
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
                aria-pressed={view === v}
                onClick={() => onMove({ view: v })}
                className={cn(
                  "rounded-md px-3 py-1.5 font-sans text-[12px] uppercase transition-colors",
                  view === v
                    ? "bg-[#E4E4E7] text-[#0D0D0D]"
                    : "text-[#A1A1AA] hover:text-[#E4E4E7]",
                )}
              >
                {v}
              </button>
            ))}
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

      {empty ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 font-sans text-[13px] leading-5 text-[#A1A1AA]">
          <span>{Object.keys(filters).length ? "Nothing on these dates with these filters." : "Nothing on these dates."}</span>
          {lastDay ? (
            <DashboardToolbarButton onClick={() => onMove({ date: lastDay })}>
              Show the last {view} with activity ({formatYardDate(lastDay)})
            </DashboardToolbarButton>
          ) : null}
        </div>
      ) : null}

      {loading ? (
        <Skeleton what="the calendar">
          <CalendarBones lead days={days.length} />
        </Skeleton>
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
                  className="border-b-[0.5px] border-l-[0.5px] border-divider bg-[#18181B] px-3 py-3 text-center font-sans text-[12px] font-normal uppercase text-[#A1A1AA]"
                >
                  {formatDayHeader(d)}
                </div>
              ))}

              {visibleReps.length === 0 ? (
                <div
                  className="col-span-full px-5 py-12 text-center font-sans text-[13px] uppercase text-[#A1A1AA]"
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
                        <p className="mt-1 font-sans text-[12px] uppercase text-[#A1A1AA]">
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
                <span className="font-sans text-[12px] uppercase text-[#A1A1AA]">
                  {item.label}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {loading ? null : (
        <RecordPanel title="Open tasks due on these dates" icon="clipboard" trailing={tasks.length || undefined}>
          {tasks.length ? (
            <RecordRows
              items={tasks}
              getKey={(ev) => ev.id}
              render={(ev) => <RelatedRow title={<RecordLink href={ev.href}>{ev.title}</RecordLink>} meta={[ev.subject, ev.repName, sentenceCase(ev.status)]} trailing={formatMoveLabel(ev.activityAt)} />}
            />
          ) : (
            <EmptyLine>{tasksFit(filters) ? "No open tasks due on these dates" : "Tasks are left out: they only have a customer, a rep and words to search for, and another filter is on."}</EmptyLine>
          )}
        </RecordPanel>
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
