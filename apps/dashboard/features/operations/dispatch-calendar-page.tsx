"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import {
  DashboardSelect,
  DashboardDataTable,
  DashboardFilterChips,
  DashboardPagination,
  DashboardSearchInput,
  DashboardStatCell,
  DashboardStatGrid,
  DashboardStatRow,
  DashboardToolbarButton,
  cn,
  type DashboardDataTableColumn,
  DashboardDateInput,
} from "@dark-horse-safety/ui";
import {
  operationsApi,
  type DispatchBoard,
  type DispatchCard,
  type DispatchKpi,
  type DispatchOptions,
} from "@/lib/operations-api";
import { trucksText } from "@/lib/job-trucks";
import { checksSentence, groupChecks } from "@/lib/dispatch-checks";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { useSession } from "@/features/app-shell/session-context";
import {
  AssignJobModal,
  ConfirmRescheduleModal,
  DispatchWorkOrderCardModal,
  EligibilityCheckModal,
  HardGateOverrideModal,
  PostScheduleModal,
  ReassignModal,
  dispatchStatusTone,
  isDispatchEditable,
  isDispatchRemovable,
} from "@/features/operations/dispatch-modals";
import {
  OpsLoadFailedState,
  OpsLoadingListState,
  OpsNothingScheduledState,
  OpsNoWorkOrdersMatchState,
  OpsAllCaughtUpState,
} from "@/features/operations/operations-states";
import { useDebouncedValue, useUrlParams, useUrlSearch } from "@/lib/use-url-search";
import { mondayOf, shownWeek } from "@/lib/dispatch-calendar";
import { addDaysYmd, formatYardDate, yardTodayYmd } from "@/lib/yard-time";

type Tab = "SCHEDULE" | "ACCEPTANCE";
type ViewMode = "BOARD" | "TABLE" | "MAP";
const VIEW_LABELS: Record<ViewMode, string> = { TABLE: "Table View", BOARD: "Board View", MAP: "Map" };

const DispatchMap = dynamic(() => import("@/features/operations/dispatch-map").then((mod) => mod.DispatchMap), {
  loading: () => <OpsLoadingListState rows={5} />,
});

const NOTIFY_OFF = "Push and text notifications aren't connected yet. Techs see posted jobs in the mobile app.";

/**
 * Week, tab, view, filters and page live in the URL, so refresh and Back keep them. `week` "" = this week; `day` is the map's, "" = `postDate`.
 * `assign`: a job's page asks for the Assign Job dialog for that job; it leaves the address when the dialog closes.
 */
const URL_DEFAULTS = { week: "", day: "", assign: "", tab: "SCHEDULE", view: "BOARD", crew: "", customer: "", page: "1", pageSize: "25" };

function cardTone(card: DispatchCard) {
  const s = card.shownStatus.toUpperCase();
  if (s === "COMPLETED" || s === "CANCELLED") return "border-[#27272A] bg-[#18181B] text-[#A1A1AA]";
  if (s === "ACCEPTED") return "border-[#203B2C] bg-[#163024] text-[#ACEBCE]";
  if (s === "PTO") return "border-[#18181B] bg-[#18181B] text-[#71717B]";
  if (s === "CONFLICT" || card.conflictKind === "CERT" || card.conflictKind === "ASSET" || card.conflictKind === "OVERLAP")
    return "border-[#7F1D1D]/50 bg-[#3B2020] text-[#E8A0A0]";
  if (s === "DECLINED" || s === "NO_RESPONSE" || card.conflictKind === "CUSTOMER_REQ")
    return "border-[#CAC897]/40 bg-[#2A2618] text-[#CAC897]";
  if (s === "POSTED") return "border-[#CAC897]/40 bg-[#2A2618] text-[#CAC897]";
  return "border-[#27272A] bg-[#161616] text-[#E4E4E7]";
}

const EMPTY_KPI: DispatchKpi = {
  toDispatch: 0,
  toDispatchMeta: "Next 7 days",
  postedToMobile: 0,
  postedMeta: "Awaiting acceptance",
  accepted: 0,
  acceptedMeta: "Crews confirmed",
  needsReassign: 0,
  needsReassignMeta: "Declined · No response",
  noResponse: 0,
  noResponseMeta: "Not answered in time",
  conflicts: 0,
  conflictsMeta: "Cert · Asset · Overlap",
  rangeLabel: "—",
  from: "",
  to: "",
};

export function DispatchCalendarPage() {
  const router = useRouter();
  const { user } = useSession();
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  const today = yardTodayYmd();
  const from = shownWeek(url.week, today);
  const to = addDaysYmd(from, 6);
  const tab = url.tab as Tab;
  const view: ViewMode = url.view === "MAP" && !canManage ? "BOARD" : (url.view as ViewMode);
  const onMap = tab === "SCHEDULE" && view === "MAP";
  const { crew, customer: customerId } = url;
  const page = Math.max(1, Number(url.page) || 1);
  const pageSize = Math.max(1, Number(url.pageSize) || 25);
  const [q, setQ] = useUrlSearch();
  const searched = useDebouncedValue(q.trim());
  const filtered = Boolean(searched || crew || customerId);
  const [kpi, setKpi] = React.useState<DispatchKpi>(EMPTY_KPI);
  const [board, setBoard] = React.useState<DispatchBoard | null>(null);
  const [acceptance, setAcceptance] = React.useState<DispatchCard[]>([]);
  const [acceptanceTotal, setAcceptanceTotal] = React.useState(0);
  const [options, setOptions] = React.useState<DispatchOptions | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [loaded, setLoaded] = React.useState(false);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [reloadKey, setReloadKey] = React.useState(0);

  const [selectedCard, setSelectedCard] = React.useState<DispatchCard | null>(null);
  const [cardOpen, setCardOpen] = React.useState(false);
  const [assignOpen, setAssignOpen] = React.useState(false);
  const [assignDefaults, setAssignDefaults] = React.useState<{
    employeeId?: string;
    employeeName?: string;
    scheduledDate?: string;
  }>({});
  const [eligibilityWoId, setEligibilityWoId] = React.useState<string | null>(null);
  const [eligibilityOpen, setEligibilityOpen] = React.useState(false);
  const [overrideOpen, setOverrideOpen] = React.useState(false);
  const [overrideCtx, setOverrideCtx] = React.useState<{
    assignmentId: string;
    techName: string;
    requirement: string;
  } | null>(null);
  const [reassignId, setReassignId] = React.useState<string | null>(null);
  const [reassignOpen, setReassignOpen] = React.useState(false);
  const [postOpen, setPostOpen] = React.useState(false);
  const [rescheduleCard, setRescheduleCard] = React.useState<DispatchCard | null>(null);

  const refresh = React.useCallback(() => setReloadKey((k) => k + 1), []);
  const linkedJob = canManage ? url.assign : "";

  // Post defaults to today when today is in the shown week, else the week's Monday; the dialog picks any day.
  const postDate = today >= from && today <= to ? today : from;
  const mapDay = url.day >= from && url.day <= to ? url.day : postDate;

  useSetHeaderActions(
    <div className="flex flex-wrap items-center gap-2">
      <span title={NOTIFY_OFF}>
        <DashboardToolbarButton disabled aria-label={`Notify Techs: ${NOTIFY_OFF}`}>
          Notify Techs
        </DashboardToolbarButton>
      </span>
      {canManage ? (
        <DashboardToolbarButton variant="primary" showChevron onClick={() => setPostOpen(true)}>
          Post to Mobile
        </DashboardToolbarButton>
      ) : null}
    </div>,
    [canManage],
  );

  React.useEffect(() => {
    void operationsApi
      .dispatchOptions()
      .then((res) => setOptions(res.data))
      .catch(toastApiError);
  }, []);

  React.useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    const filters = { crew: crew || undefined, customerId: customerId || undefined, q: searched || undefined };
    void (async () => {
      try {
        const kpiRes = await operationsApi.dispatchKpi({ from, to, ...filters });
        if (cancelled) return;
        setKpi(kpiRes.data);
        if (tab === "SCHEDULE") {
          const boardRes = await operationsApi.dispatchSchedule({ from, to, ...filters });
          if (!cancelled) setBoard(boardRes.data);
        } else {
          const listRes = await operationsApi.dispatchAcceptance({ from, to, ...filters, page, pageSize });
          if (cancelled) return;
          setAcceptance(listRes.data.items);
          setAcceptanceTotal(listRes.data.total);
        }
        if (!cancelled) setLoaded(true);
      } catch (err) {
        if (!cancelled) {
          setLoadError("Couldn't load dispatch schedule.");
          toastApiError(err);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [from, to, tab, searched, crew, customerId, page, pageSize, reloadKey]);

  /** Any filter or week change goes back to page 1. */
  function setFilter(patch: Partial<typeof URL_DEFAULTS>) {
    setUrl({ ...patch, page: "1" });
  }

  /** `day`: the day the map opens; left out, the one that `postDate` gives. */
  function jumpTo(ymd: string, day = "") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return;
    const monday = mondayOf(ymd);
    setFilter({ week: monday === mondayOf(today) ? "" : monday, day: day === today ? "" : day });
  }

  // Table view: the week's jobs by date, then tech.
  const tableRows = React.useMemo(() => {
    if (!board) return [];
    const flat = board.rows.flatMap((row) => row.cells.flatMap((cell) => cell.cards.filter((c) => !c.isPto)));
    return [...flat, ...board.unassigned].sort(
      (a, b) => a.scheduledDate.localeCompare(b.scheduledDate) || a.employeeName.localeCompare(b.employeeName),
    );
  }, [board]);

  const acceptanceColumns = React.useMemo<DashboardDataTableColumn<DispatchCard>[]>(
    () => [
      {
        id: "wo",
        header: "WO Number",
        cell: (row) => (
          <button
            type="button"
            className="font-sans text-[12px] uppercase text-[#A1A1AA] hover:underline"
            onClick={() => row.workOrderId && router.push(`/operations/work-orders/${row.workOrderId}`)}
          >
            {row.workOrderCode}
          </button>
        ),
      },
      {
        id: "customer",
        header: "Customer",
        cell: (row) => (
          <span className="font-sans text-[12px] uppercase text-[#E4E4E7]">
            {row.customerName}
          </span>
        ),
      },
      {
        id: "location",
        header: "Location",
        cell: (row) => (
          <span className="font-sans text-[12px] uppercase text-[#C8C8C8]">
            {row.locationName}
          </span>
        ),
      },
      {
        id: "type",
        header: "Job Type",
        cell: (row) => (
          <span className="font-sans text-[12px] uppercase text-[#C8C8C8]">
            {row.workOrderType || "—"}
          </span>
        ),
      },
      {
        id: "date",
        header: "Job Date",
        cell: (row) => (
          <span className="font-sans text-[12px] uppercase text-[#C8C8C8]">
            {formatYardDate(row.scheduledDate)}
          </span>
        ),
      },
      {
        id: "tech",
        header: "Tech",
        cell: (row) => (
          <span className="font-sans text-[12px] uppercase text-[#E4E4E7]">
            {row.techLabel || row.employeeName}
          </span>
        ),
      },
      {
        id: "truck",
        header: "Truck",
        cell: (row) => (
          <span className="font-sans text-[12px] uppercase text-[#C8C8C8]">
            {trucksText(row.trucks) || "—"}
          </span>
        ),
      },
      {
        id: "posted",
        header: "Posted",
        cell: (row) => (
          <span className="font-sans text-[12px] uppercase text-[#A1A1AA]">
            {row.postedLabel || "—"}
          </span>
        ),
      },
      {
        id: "response",
        header: "Response",
        cell: (row) => (
          <span
            className={cn(
              "inline-flex rounded-full px-2 py-0.5 font-sans text-[12px] uppercase",
              dispatchStatusTone(row.shownStatus),
            )}
          >
            {row.shownStatus.replace(/_/g, " ")}
          </span>
        ),
      },
      {
        id: "time",
        header: "Response Time",
        cell: (row) => (
          <span className="font-sans text-[12px] uppercase text-[#C8C8C8]">
            {row.responseLabel || "—"}
          </span>
        ),
      },
      {
        id: "reason",
        header: "Reason",
        cell: (row) => (
          <span className="font-sans text-[12px] uppercase text-[#C8C8C8]">
            {row.reasonLabel || "—"}
          </span>
        ),
      },
    ],
    [router],
  );

  const chips = [
    crew ? { id: "crew", label: crew } : null,
    customerId
      ? {
          id: "customer",
          label:
            options?.customers.find((c) => c.value === customerId)?.label ||
            "Customer",
        }
      : null,
  ].filter(Boolean) as Array<{ id: string; label: string }>;

  const clearFilters = () => {
    setQ("");
    setFilter({ crew: "", customer: "" });
  };

  const boardHasJobs =
    Boolean(board?.unassigned.length) ||
    Boolean(
      board?.rows.some((row) =>
        row.cells.some((cell) => cell.cards.some((c) => !c.isPto)),
      ),
    );
  const scheduleEmpty =
    tab === "SCHEDULE" && !loading && !loadError && board && !boardHasJobs &&
    // The board still shows its people in a week without jobs: that is where they are given one.
    !(view === "BOARD" && board.rows.length);
  const acceptanceEmpty =
    tab === "ACCEPTANCE" && !loading && !loadError && acceptance.length === 0;

  // The full-page loader only before the first load: later loads keep the page (and the search box) mounted.
  if (!loaded && loading) {
    return (
      <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
        <OpsLoadingListState rows={5} />
      </div>
    );
  }

  if (loadError && !loaded) {
    return (
      <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
        <OpsLoadFailedState
          description={loadError}
          onRetry={() => refresh()}
        />
      </div>
    );
  }

  const openCard = (card: DispatchCard) => {
    if (card.isPto) return;
    setSelectedCard(card);
    setCardOpen(true);
  };

  const renderCards = (cards: DispatchCard[]) =>
    cards.map((card) => (
      <button
        key={card.id}
        type="button"
        title={[card.locationName, card.workOrderCode, card.customerName].filter(Boolean).join(" · ")}
        onClick={() => openCard(card)}
        className={cn(
          "w-full rounded-md border-[0.5px] px-2 py-1.5 text-left transition-colors",
          cardTone(card),
        )}
      >
        <p className="truncate font-sans text-[12px] font-normal uppercase">
          {card.locationName}
        </p>
        <p className="mt-0.5 truncate font-sans text-[12px] uppercase opacity-80">
          {(card.shownStatus === card.status && card.conflictLabel) || card.shownStatus.replace(/_/g, " ")}
        </p>
        {card.trucks?.length ? (
          <p className="mt-0.5 truncate font-sans text-[12px] uppercase opacity-80">
            Truck {trucksText(card.trucks)}
          </p>
        ) : null}
      </button>
    ));

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <DashboardStatGrid>
        <DashboardStatRow columns={3}>
          <DashboardStatCell
            title="To Dispatch"
            value={String(kpi.toDispatch)}
            meta={kpi.toDispatchMeta}
            icon="lightning"
          />
          <DashboardStatCell
            title="Posted to Mobile"
            value={String(kpi.postedToMobile)}
            meta={kpi.postedMeta}
            icon="document"
          />
          <DashboardStatCell
            title="Accepted"
            value={String(kpi.accepted)}
            meta={kpi.acceptedMeta}
            icon="operations"
          />
        </DashboardStatRow>
        <DashboardStatRow columns={3}>
          <DashboardStatCell
            title="Needs Reassign"
            value={String(kpi.needsReassign)}
            meta={kpi.needsReassignMeta}
            icon="folder"
          />
          <DashboardStatCell
            title="No Response"
            value={String(kpi.noResponse)}
            meta={kpi.noResponseMeta}
            icon="time"
          />
          <DashboardStatCell
            title="Conflicts"
            value={String(kpi.conflicts)}
            meta={kpi.conflictsMeta}
            icon="document"
          />
        </DashboardStatRow>
      </DashboardStatGrid>

      <section className="rounded-lg border-[0.5px] border-[#27272A] bg-panel">
        <div className="flex flex-col gap-3 border-b-[0.5px] border-[#18181B] px-4 py-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            {(["SCHEDULE", "ACCEPTANCE"] as Tab[]).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setFilter({ tab: t })}
                className={cn(
                  "rounded-lg px-3 py-1.5 font-sans text-[12px] font-normal uppercase",
                  tab === t
                    ? "bg-[#E4E4E7] text-[#111111]"
                    : "bg-[#18181B] text-[#71717B]",
                )}
              >
                {t === "SCHEDULE" ? "Schedule" : "Tech Acceptance"}
              </button>
            ))}
            {tab === "SCHEDULE" ? (
              <div className="ml-1 flex gap-1">
                {(["TABLE", "BOARD", ...(canManage ? ["MAP"] : [])] as ViewMode[]).map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setUrl({ view: v })}
                    className={cn(
                      "rounded-md px-2.5 py-1 font-sans text-[12px] font-normal uppercase",
                      view === v
                        ? "bg-[#27272A] text-[#E4E4E7]"
                        : "text-[#71717B]",
                    )}
                  >
                    {VIEW_LABELS[v]}
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-label="Previous week"
              onClick={() => jumpTo(addDaysYmd(from, -7))}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border-[0.5px] border-[#27272A] text-[#E4E4E7]"
            >
              ‹
            </button>
            <span className="min-w-[120px] text-center font-sans text-[12px] uppercase text-[#C8C8C8]">
              {kpi.rangeLabel || board?.rangeLabel || "Week"}
            </span>
            <button
              type="button"
              aria-label="Next week"
              onClick={() => jumpTo(addDaysYmd(from, 7))}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border-[0.5px] border-[#27272A] text-[#E4E4E7]"
            >
              ›
            </button>
            <DashboardDateInput
              aria-label="Go to date"
              required
              value={onMap ? mapDay : from}
              onChange={(e) => jumpTo(e.target.value, onMap ? e.target.value : "")}
              className="h-8 rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-2 font-sans text-[12px] uppercase text-[#E4E4E7]"
            />
            <DashboardToolbarButton disabled={from === mondayOf(today) && !url.day} onClick={() => jumpTo(today)}>
              Today
            </DashboardToolbarButton>
            {canManage ? (
              <>
                <DashboardToolbarButton
                  onClick={() => {
                    setAssignDefaults({});
                    setAssignOpen(true);
                  }}
                >
                  Assign Job
                </DashboardToolbarButton>
                <DashboardToolbarButton onClick={() => setPostOpen(true)}>
                  Post Schedule
                </DashboardToolbarButton>
              </>
            ) : null}
          </div>
        </div>

        <div className="space-y-3 p-4">
          <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
            <div className="min-w-0 flex-1 sm:max-w-md">
              <DashboardSearchInput
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  if (page !== 1) setUrl({ page: "1" });
                }}
                placeholder="Search WO, customer, location, tech…"
              />
            </div>
            {options?.crews.length ? (
              <DashboardSelect
                aria-label="Crew"
                className="h-8 rounded-lg border-[0.5px] border-[#27272A] bg-[#27272A] px-2 font-sans text-[12px] uppercase text-[#E4E4E7]"
                value={crew}
                onChange={(e) => setFilter({ crew: e.target.value })}
              >
                <option value="">Filter Crew</option>
                {options.crews.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </DashboardSelect>
            ) : null}
            <DashboardSelect
              aria-label="Customer"
              className="h-8 rounded-lg border-[0.5px] border-[#27272A] bg-[#27272A] px-2 font-sans text-[12px] uppercase text-[#E4E4E7]"
              value={customerId}
              onChange={(e) => setFilter({ customer: e.target.value })}
            >
              <option value="">Filter Customer</option>
              {(options?.customers ?? []).map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </DashboardSelect>
          </div>

          <DashboardFilterChips
            chips={chips}
            onRemove={(id) => {
              if (id === "crew") setFilter({ crew: "" });
              if (id === "customer") setFilter({ customer: "" });
            }}
            onClearAll={() => setFilter({ crew: "", customer: "" })}
          />

          {onMap ? (
            <DispatchMap
              day={mapDay}
              week={from}
              onDay={(day) => jumpTo(day, day)}
              filters={{ crew: crew || undefined, customerId: customerId || undefined, q: searched || undefined }}
              version={reloadKey}
              onClearFilters={filtered ? clearFilters : null}
            />
          ) : (scheduleEmpty || acceptanceEmpty) && filtered ? (
            <OpsNoWorkOrdersMatchState onClearFilters={clearFilters} />
          ) : scheduleEmpty ? (
            <OpsNothingScheduledState
              onAssign={
                canManage
                  ? () => {
                      setAssignDefaults({});
                      setAssignOpen(true);
                    }
                  : undefined
              }
            />
          ) : acceptanceEmpty ? (
            <OpsAllCaughtUpState />
          ) : tab === "SCHEDULE" && view === "BOARD" && board ? (
            <div className="overflow-x-auto">
              {boardHasJobs || loading ? null : <p className="p-2 font-sans text-[13px] text-[#A1A1AA]">No jobs planned this week.</p>}
              <div
                className="min-w-[900px]"
                style={{
                  display: "grid",
                  gridTemplateColumns: `160px repeat(${board.days.length}, minmax(140px, 1fr))`,
                }}
              >
                <div className="border-b-[0.5px] border-[#18181B] p-2 font-sans text-[12px] uppercase text-[#71717B]">
                  Technician
                </div>
                {board.days.map((d) => (
                  <div
                    key={d.date}
                    className="border-b-[0.5px] border-l-[0.5px] border-[#18181B] p-2 text-center font-sans text-[12px] uppercase text-[#A1A1AA]"
                  >
                    {d.weekday} {d.dayNum}
                  </div>
                ))}

                {board.rows.map((row) => (
                  <React.Fragment key={row.employeeId}>
                    <button
                      type="button"
                      disabled={!canManage}
                      className="border-b-[0.5px] border-[#18181B] p-2 text-left font-sans text-[12px] uppercase text-[#E4E4E7] enabled:hover:bg-[#18181B]"
                      onClick={() => {
                        // The name is no day: the job brings its own.
                        setAssignDefaults({ employeeId: row.employeeId, employeeName: row.employeeName });
                        setAssignOpen(true);
                      }}
                    >
                      {row.employeeName}
                    </button>
                    {row.cells.map((cell) => (
                      <div
                        key={`${row.employeeId}-${cell.date}`}
                        className="min-h-[52px] space-y-1.5 border-b-[0.5px] border-l-[0.5px] border-[#18181B] p-1.5"
                        onDoubleClick={() => {
                          if (!canManage) return;
                          setAssignDefaults({
                            employeeId: row.employeeId,
                            employeeName: row.employeeName,
                            scheduledDate: cell.date,
                          });
                          setAssignOpen(true);
                        }}
                      >
                        {renderCards(cell.cards)}
                      </div>
                    ))}
                  </React.Fragment>
                ))}

                {board.unassigned.length ? (
                  <>
                    <div className="border-b-[0.5px] border-[#18181B] p-2 font-sans text-[12px] uppercase text-[#CAC897]">
                      Unassigned
                    </div>
                    {board.days.map((d) => (
                      <div
                        key={`unassigned-${d.date}`}
                        className="min-h-[52px] space-y-1.5 border-b-[0.5px] border-l-[0.5px] border-[#18181B] p-1.5"
                      >
                        {renderCards(board.unassigned.filter((c) => c.scheduledDate === d.date))}
                      </div>
                    ))}
                  </>
                ) : null}
              </div>
              <div className="mt-3 flex flex-wrap gap-3 font-sans text-[12px] uppercase text-[#71717B]">
                <span className="text-[#ACEBCE]">■ Accepted</span>
                <span className="text-[#CAC897]">■ Not Accepted / Req</span>
                <span className="text-[#E8A0A0]">■ Conflict</span>
                <span className="text-[#A1A1AA]">■ Completed</span>
                <span className="text-[#71717B]">■ Time Off</span>
              </div>
            </div>
          ) : (
            <>
              <DashboardDataTable
                columns={acceptanceColumns}
                rows={tab === "SCHEDULE" ? tableRows : acceptance}
                getRowId={(row) => row.id}
                onRowClick={(row) => { if (row.workOrderId) router.push(`/operations/work-orders/${row.workOrderId}`); }}
                rowHref={(row) => (row.workOrderId ? `/operations/work-orders/${row.workOrderId}` : undefined)}
                emptyMessage="No dispatch assignments in this range"
              />
              {tab === "ACCEPTANCE" ? (
                <DashboardPagination
                  page={page}
                  pageSize={pageSize}
                  total={acceptanceTotal}
                  onPageChange={(p) => setUrl({ page: String(p) })}
                  onPageSizeChange={(size) => setUrl({ pageSize: String(size), page: "1" })}
                />
              ) : null}
            </>
          )}
        </div>
      </section>

      <DispatchWorkOrderCardModal
        open={cardOpen}
        card={selectedCard}
        canEdit={canManage && Boolean(selectedCard && isDispatchEditable(selectedCard))}
        canRemove={canManage && Boolean(selectedCard && isDispatchRemovable(selectedCard))}
        onClose={() => setCardOpen(false)}
        onOpenWorkOrder={(id) => router.push(`/operations/work-orders/${id}`)}
        onReassign={(card) => {
          setCardOpen(false);
          setReassignId(card.id);
          setReassignOpen(true);
        }}
        onChecks={(card) => {
          setCardOpen(false);
          setEligibilityWoId(card.workOrderId ?? null);
          setEligibilityOpen(true);
        }}
        onReschedule={(card) => {
          setCardOpen(false);
          setRescheduleCard(card);
        }}
        onPost={async (card) => {
          // What stops it is said with its links, as when a whole day is posted.
          const { data } = await operationsApi.postDispatchPreview(card.scheduledDate);
          const stopped = data.leftOut.filter((row) => row.assignmentId === card.id);
          if (stopped.length) return stopped;
          await operationsApi.postDispatchToMobile({ ids: [card.id], date: card.scheduledDate });
          toastSuccess("Posted to the phone");
          setCardOpen(false);
          refresh();
          return [];
        }}
        onPostAgain={async (card) => {
          await operationsApi.postDispatchAgain(card.id);
          toastSuccess("Posted to the phone again");
          setCardOpen(false);
          refresh();
        }}
        onTruck={async (card, truck, overrideReason) => {
          const { data } = await operationsApi.setDispatchTruck(card.id, truck, overrideReason);
          toastSuccess(truck ? "Truck saved" : "Truck taken off");
          setSelectedCard((shown) => (shown?.id === card.id ? { ...shown, truck: data.truck, trucks: data.trucks } : shown));
          refresh();
        }}
        onCancel={async (card, reason) => {
          await operationsApi.cancelDispatch(card.id, { reason });
          toastSuccess("Assignment cancelled");
          setCardOpen(false);
          refresh();
        }}
      />

      <AssignJobModal
        open={assignOpen || Boolean(linkedJob)}
        options={options}
        defaults={linkedJob ? { workOrderId: linkedJob } : assignDefaults}
        onClose={() => {
          setAssignOpen(false);
          if (url.assign) setUrl({ assign: "" });
        }}
        onAssigned={refresh}
      />

      <EligibilityCheckModal
        open={eligibilityOpen}
        workOrderId={eligibilityWoId}
        canOverride={canManage}
        onClose={() => setEligibilityOpen(false)}
        onResolve={(data) => {
          setEligibilityOpen(false);
          router.push(`/operations/work-orders/${data.workOrderId}`);
        }}
        onDispatchAnyway={(person) => {
          setEligibilityOpen(false);
          setOverrideCtx({
            assignmentId: person.assignmentId,
            techName: person.name,
            requirement: checksSentence(groupChecks(person.checks).blocks) || "This was saved with a conflict. Nothing stops it today.",
          });
          setOverrideOpen(true);
        }}
      />

      <HardGateOverrideModal
        open={overrideOpen}
        techName={overrideCtx?.techName || "Technician"}
        requirement={overrideCtx?.requirement ?? ""}
        onClose={() => setOverrideOpen(false)}
        onConfirm={async (reason) => {
          if (!overrideCtx) return;
          const res = await operationsApi.overrideDispatch(overrideCtx.assignmentId, { reason });
          toastSuccess(res.data.posted ? "Override recorded — posted to mobile" : "Override recorded");
          refresh();
        }}
      />

      <ReassignModal
        open={reassignOpen}
        assignmentId={reassignId}
        onClose={() => setReassignOpen(false)}
        onDone={refresh}
      />

      <PostScheduleModal
        open={postOpen}
        scheduleDate={postDate}
        onClose={() => setPostOpen(false)}
        onDone={refresh}
      />

      <ConfirmRescheduleModal
        card={rescheduleCard}
        onClose={() => setRescheduleCard(null)}
        onDone={refresh}
      />
    </div>
  );
}
