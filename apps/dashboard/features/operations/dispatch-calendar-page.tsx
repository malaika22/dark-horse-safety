"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { DashboardDateInput, DashboardFilterTabs, DashboardSearchInput, DashboardToolbarButton, cn, nameCase, personCase, sentenceCase } from "@dark-horse-safety/ui";
import { useCanManage } from "@/features/app-shell/managers-only";
import { rangeText } from "@/features/dashboard/period-picker";
import { FilterChip, FilterChoice, RecordSelect, useRecordData } from "@/features/records/record-list";
import { RecordEmpty } from "@/features/records/record-parts";
import { FigureRow, type Figure } from "@/features/records/figures";
import { askedWeek, mondayOf, shownView, stateWords } from "@/lib/dispatch-calendar";
import { checksSentence, groupChecks } from "@/lib/dispatch-checks";
import { operationsApi, type DispatchCard, type DispatchOptions } from "@/lib/operations-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { DISPATCH_REFRESH_MS, useAutoRefresh } from "@/lib/use-auto-refresh";
import { useDebouncedValue, useUrlParams, useUrlReady, useUrlSearch } from "@/lib/use-url-search";
import { addDaysYmd, yardTodayYmd } from "@/lib/yard-time";
import { CalendarBones, HeadingBones, MapBones, Skeleton, TabBones, TileBones, ToolbarBones } from "@/features/loading/skeletons";
import { DispatchBoard } from "./dispatch-board";
import { DispatchList } from "./dispatch-list";
import {
  AssignJobModal,
  ConfirmRescheduleModal,
  DispatchWorkOrderCardModal,
  EligibilityCheckModal,
  HardGateOverrideModal,
  PostScheduleModal,
  ReassignModal,
  isDispatchEditable,
  isDispatchRemovable,
} from "./dispatch-modals";
import { OpsDetailStateGate } from "./operations-states";

const DispatchMap = dynamic(() => import("@/features/operations/dispatch-map").then((mod) => mod.DispatchMap), {
  loading: () => (
    <Skeleton what="the map">
      <MapBones />
    </Skeleton>
  ),
});

const NO_FILTERS = { state: "", only: "", tech: "", customer: "", jobType: "", crew: "" };
/**
 * Week, view and filters live in the URL, so refresh and Back keep them. `week` "": the API picks the week with jobs.
 * `day` is the map's. `tab` is from older links (shownView). `people`: only rows WITH or WITHOUT a job, on the board.
 * `assign`: a job's page asks for the Assign Job dialog for that job; it leaves the address when the dialog closes.
 */
const URL_DEFAULTS = { week: "", day: "", assign: "", view: "BOARD", tab: "", people: "", ...NO_FILTERS };
type Url = typeof URL_DEFAULTS;

/** The figures on top, always there; the other states show as a chip when a job has them. */
const FIGURES = [
  { state: "NO_TECHNICIAN", kind: "person", about: "Assign somebody", tone: "act" },
  { state: "TO_DISPATCH", kind: "phone", about: "Not on the phone yet" },
  { state: "POSTED", kind: "waiting", about: "For an answer" },
  { state: "NO_RESPONSE", kind: "call", about: "Post again or reassign", tone: "act" },
  { state: "DECLINED", kind: "stopped", about: "Assign somebody else", tone: "act" },
  { state: "ACCEPTED", kind: "done", about: "Ready to go" },
] satisfies Array<{ state: string } & Partial<Figure>>;
const MORE_STATES = ["COMPLETED", "CONFLICT", "CANCELLED", "REASSIGNED"];
const ONLY = [["HIGH", "High priority"], ["PROBLEM", "With a problem"]] as const;

const count = (n: number) => n.toLocaleString("en-US");

/** Below this width the board does not fit, so the list takes its place. */
const NARROW = "(max-width: 767px)";
const onWidth = (changed: () => void) => {
  const query = window.matchMedia(NARROW);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
};
const useNarrow = () => React.useSyncExternalStore(onWidth, () => window.matchMedia(NARROW).matches, () => false);

export function DispatchCalendarPage() {
  // The first render may still read the previous page's URL: wait for this page's week and filters.
  return useUrlReady() ? <DispatchWeek /> : LOADING;
}

const LOADING = (
  <Skeleton what="the week" look="records">
    <HeadingBones actions={3} />
    <TabBones count={3} />
    <TileBones kind="list" count={7} />
    <ToolbarBones filters={5} />
    <CalendarBones lead rows={7} />
  </Skeleton>
);

function DispatchWeek() {
  const router = useRouter();
  const canManage = useCanManage();
  const narrow = useNarrow();
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  const [typed, setTyped] = useUrlSearch();
  const q = useDebouncedValue(typed.trim());
  const today = yardTodayYmd();
  const asked = shownView(url);
  const view = (asked === "MAP" && !canManage) || (asked === "BOARD" && narrow) ? (narrow ? "LIST" : "BOARD") : asked;

  const shared = { q, crew: url.crew, customerId: url.customer, jobType: url.jobType, tech: url.tech };
  const filters = { ...shared, state: url.state, only: url.only };
  const wanted = askedWeek(url.week);
  const load = useRecordData(JSON.stringify([wanted, filters]), () => operationsApi.dispatchSchedule({ ...(wanted ? { from: wanted } : {}), ...filters }));
  // Every open dialog holds its own copy, so what is being filled in stays. The map reads for itself.
  useAutoRefresh(() => (view === "MAP" ? Promise.resolve() : load.refresh()), DISPATCH_REFRESH_MS);
  const [version, setVersion] = React.useState(0);
  const refresh = () => {
    load.reload();
    // The map reads for itself.
    setVersion((n) => n + 1);
  };

  const [options, setOptions] = React.useState<DispatchOptions | null>(null);
  React.useEffect(() => {
    void operationsApi
      .dispatchOptions()
      .then((res) => setOptions(res.data))
      .catch(toastApiError);
  }, []);

  const [selectedCard, setSelectedCard] = React.useState<DispatchCard | null>(null);
  const [cardOpen, setCardOpen] = React.useState(false);
  const [assignOpen, setAssignOpen] = React.useState(false);
  const [assignDefaults, setAssignDefaults] = React.useState<{ employeeId?: string; employeeName?: string; scheduledDate?: string; workOrderId?: string }>({});
  const [eligibilityWoId, setEligibilityWoId] = React.useState<string | null>(null);
  const [eligibilityOpen, setEligibilityOpen] = React.useState(false);
  const [overrideOpen, setOverrideOpen] = React.useState(false);
  const [overrideCtx, setOverrideCtx] = React.useState<{ assignmentId: string; techName: string; requirement: string } | null>(null);
  const [reassignCard, setReassignCard] = React.useState<DispatchCard | null>(null);
  /** The day the Post dialog was opened for; kept while it is open, also when that day has nothing left to post. */
  const [postDay, setPostDay] = React.useState<string | null>(null);
  const [rescheduleCard, setRescheduleCard] = React.useState<DispatchCard | null>(null);
  const linkedJob = canManage ? url.assign : "";

  const week = load.data;
  if (!week) {
    return (
      <OpsDetailStateGate loading={!load.error} skeleton={LOADING} error={load.error ?? undefined} onRetry={refresh}>
        {null}
      </OpsDetailStateGate>
    );
  }

  const { from, to, choices } = week;
  const thisWeek = mondayOf(today);
  const firstDay = today >= from && today <= to ? today : from;
  const mapDay = url.day >= from && url.day <= to ? url.day : firstDay;
  /** `day`: the day the map opens; left out, the one that `firstDay` gives. */
  const jumpTo = (ymd: string, day = "") => {
    const monday = askedWeek(ymd);
    if (monday) setUrl({ week: monday, day });
  };

  const cards = [...week.unassigned, ...week.rows.flatMap((row) => row.cells.flatMap((cell) => cell.cards))].sort(
    (a, b) => a.scheduledDate.localeCompare(b.scheduledDate) || (a.startTime ?? "").localeCompare(b.startTime ?? "") || Number(Boolean(a.employeeId)) - Number(Boolean(b.employeeId)) || a.employeeName.localeCompare(b.employeeName),
  );
  /** The first day from today on with somebody to post to. The dialog picks any other day. */
  const dayToPost = cards.find((card) => card.state === "TO_DISPATCH" && card.scheduledDate >= today)?.scheduledDate ?? firstDay;
  const hasJob = (row: (typeof week.rows)[number]) => row.cells.some((cell) => cell.cards.length);
  const withJob = week.rows.filter(hasJob).length;
  const rows = url.people ? week.rows.filter((row) => hasJob(row) === (url.people === "WITH")) : week.rows;
  const filtered = Boolean(q || Object.keys(NO_FILTERS).some((key) => url[key as keyof Url]));
  const clear = () => {
    setTyped("");
    setUrl({ ...NO_FILTERS, people: "" });
  };
  const n = (list: Array<{ value: string; n: number }>, value: string) => list.find((choice) => choice.value === value)?.n ?? 0;
  const techs = choices.tech.map((choice) => (choice.value === "NONE" ? choice : { ...choice, label: personCase(choice.label) }));
  // Somebody picked who has nothing this week still has a name.
  const picked = week.rows.find((row) => row.employeeId === url.tech);
  if (picked && !techs.some((choice) => choice.value === url.tech)) techs.push({ value: url.tech, label: personCase(picked.employeeName), n: 0 });

  const openAssign = (defaults: typeof assignDefaults) => {
    setAssignDefaults(defaults);
    setAssignOpen(true);
  };
  const openJob = (card: DispatchCard) => router.push(`/operations/work-orders/${card.workOrderId}`);
  const openCard = (card: DispatchCard) => {
    if (!card.assignmentId) return canManage && !card.dispatchBlocked ? openAssign({ workOrderId: card.workOrderId }) : openJob(card);
    setSelectedCard(card);
    setCardOpen(true);
  };
  const reassign = (card: DispatchCard) => {
    setCardOpen(false);
    setReassignCard(card);
  };
  const reschedule = (card: DispatchCard) => {
    setCardOpen(false);
    setRescheduleCard(card);
  };
  const menu = (card: DispatchCard) => {
    const edit = canManage && isDispatchEditable(card);
    return [
      { id: "open", label: "Open job", onSelect: () => openJob(card) },
      ...(card.assignmentId ? [{ id: "details", label: "Show the assignment", onSelect: () => openCard(card) }] : edit ? [{ id: "assign", label: "Assign a technician…", onSelect: () => openCard(card) }] : []),
      ...(card.assignmentId && edit
        ? [
            { id: "reassign", label: card.employeeId ? "Reassign…" : "Give it to somebody…", onSelect: () => reassign(card) },
            ...(card.employeeId ? [{ id: "reschedule", label: "Reschedule…", onSelect: () => reschedule(card) }] : []),
          ]
        : []),
    ];
  };

  const weekNote =
    week.opened === "NEXT" ? "There are no jobs this week. This is the next week with jobs."
    : week.opened === "LAST" ? "There are no jobs this week. This is the latest week with jobs."
    : null;
  const people = `${count(week.rows.length)} ${week.rows.length === 1 ? "technician" : "technicians"}`;

  return (
    <div data-readable className="space-y-4 bg-shell p-3 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="font-sans">
          <h1 className="text-[18px] font-[590] leading-6 text-[#E4E4E7] md:text-[22px] md:leading-7">{rangeText({ from, to })}</h1>
          {weekNote ? <p className="mt-1 text-[13px] leading-5 text-[#FFB900]">{weekNote}</p> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <DashboardToolbarButton aria-label="Previous week" onClick={() => jumpTo(addDaysYmd(from, -7))}>‹</DashboardToolbarButton>
          <DashboardToolbarButton aria-label="Next week" onClick={() => jumpTo(addDaysYmd(from, 7))}>›</DashboardToolbarButton>
          <DashboardDateInput
            aria-label="Go to date"
            required
            value={view === "MAP" ? mapDay : from}
            onChange={(event) => jumpTo(event.target.value, view === "MAP" ? event.target.value : "")}
            className="h-8 w-[140px] rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-2 font-sans text-[13px] text-[#E4E4E7]"
          />
          <DashboardToolbarButton disabled={from === thisWeek && !url.day} onClick={() => jumpTo(today)}>Today</DashboardToolbarButton>
          {canManage ? (
            <>
              <DashboardToolbarButton onClick={() => openAssign({})}>Assign job</DashboardToolbarButton>
              <DashboardToolbarButton variant="primary" onClick={() => setPostDay(dayToPost)}>Post to phones</DashboardToolbarButton>
            </>
          ) : null}
        </div>
      </div>

      <DashboardFilterTabs
        ariaLabel="View"
        value={view}
        onChange={(next) => setUrl({ view: next, tab: "" })}
        tabs={[...(narrow ? [] : [{ id: "BOARD", label: "Board" }]), { id: "LIST", label: "List" }, ...(canManage ? [{ id: "MAP", label: "Map" }] : [])]}
      />

      {/* The map shows one day and places, not answers. */}
      {view === "MAP" ? null : (
        <FigureRow
          figures={[
            { label: "All jobs", value: count(week.all), about: "In these days", on: !url.state, onPick: () => setUrl({ state: "" }) },
            ...FIGURES.map(({ state, ...look }) => ({ ...look, label: state === "POSTED" ? "Waiting" : stateWords(state), value: count(n(choices.state, state)), on: url.state === state, onPick: () => setUrl({ state: url.state === state ? "" : state }) })),
          ]}
        />
      )}

      <div className="flex flex-wrap items-center gap-2">
        <DashboardSearchInput
          containerClassName="w-full flex-none sm:w-[280px]"
          aria-label="Search job, customer, site or person"
          placeholder="Search job, customer, site or person"
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
        />
        <FilterChoice label="Technician" all="Any technician" value={url.tech} choices={techs.sort((a, b) => Number(b.value === "NONE") - Number(a.value === "NONE"))} words={(name) => (name === "NONE" ? "No technician" : name)} onChange={(tech) => setUrl({ tech })} />
        <FilterChoice label="Customer" all="All customers" value={url.customer} choices={choices.customerId} words={nameCase} onChange={(customer) => setUrl({ customer })} />
        <FilterChoice label="Job type" all="All job types" value={url.jobType} choices={choices.jobType} words={sentenceCase} onChange={(jobType) => setUrl({ jobType })} />
        {options?.crews.length ? <RecordSelect label="Crew" value={url.crew} onChange={(crew) => setUrl({ crew })} options={[{ value: "", label: "Any crew" }, ...options.crews.map((crew) => ({ ...crew, label: nameCase(crew.label) }))]} /> : null}
        {view === "BOARD" ? (
          <RecordSelect
            label="Rows"
            value={url.people}
            onChange={(next) => setUrl({ people: next })}
            options={[
              { value: "", label: `Everybody (${week.rows.length})` },
              { value: "WITH", label: `With a job (${withJob})` },
              { value: "WITHOUT", label: `Without a job (${week.rows.length - withJob})` },
            ]}
          />
        ) : null}
        {filtered ? <DashboardToolbarButton onClick={clear}>Clear all filters</DashboardToolbarButton> : null}
      </div>

      {view === "MAP" ? null : (
        <div role="group" aria-label="More filters" className="flex flex-wrap items-center gap-2 empty:hidden">
          {ONLY.filter(([id]) => n(choices.only, id) || url.only === id).map(([id, words]) => (
            <FilterChip key={id} on={url.only === id} onClick={() => setUrl({ only: url.only === id ? "" : id })}>
              {words} ({n(choices.only, id)})
            </FilterChip>
          ))}
          {MORE_STATES.filter((state) => n(choices.state, state) || url.state === state).map((state) => (
            <FilterChip key={state} on={url.state === state} onClick={() => setUrl({ state: url.state === state ? "" : state })}>
              {stateWords(state)} ({n(choices.state, state)})
            </FilterChip>
          ))}
        </div>
      )}

      {view === "MAP" ? (
        <DispatchMap day={mapDay} week={from} onDay={(day) => jumpTo(day, day)} filters={shared} version={version} onClearFilters={filtered ? clear : null} />
      ) : (
        /* The last answer stays readable but dimmed while the next one loads. */
        <div aria-busy={load.busy} className={cn("space-y-3 transition-opacity", load.busy && "pointer-events-none opacity-50")}>
          {view === "BOARD" && (rows.length || week.unassigned.length) ? (
            <>
              {cards.length ? null : <p className="font-sans text-[14px] text-[#A1A1AA]">{filtered ? `Nothing in these days matches the filters for ${people}.` : `No jobs in these days. ${people} can take one.`}</p>}
              <DispatchBoard week={week} rows={rows} onOpen={openCard} onAssign={canManage ? openAssign : null} />
            </>
          ) : view === "LIST" && cards.length ? (
            <DispatchList cards={cards} menu={menu} />
          ) : filtered || url.people ? (
            <RecordEmpty icon="clipboard" title={view === "BOARD" && !cards.length && !filtered ? "Nobody here" : "Nothing matches"} why={q ? `Nothing found for “${q}” in these days with these filters.` : "Nothing in these days matches these filters together."} action={{ label: "Clear all filters", onClick: clear }} />
          ) : (
            <RecordEmpty
              icon="clipboard"
              title="No jobs in these days"
              why={from > thisWeek ? "Nothing is planned here yet." : from === thisWeek ? "Nothing is planned this week." : "Nobody was on a job in this week."}
              later="A job shows here once it has a date or a technician is assigned to it."
              action={canManage ? { label: "Assign job", onClick: () => openAssign({}) } : null}
            />
          )}
        </div>
      )}

      <DispatchWorkOrderCardModal
        open={cardOpen}
        card={selectedCard}
        canEdit={canManage && Boolean(selectedCard && isDispatchEditable(selectedCard))}
        canRemove={canManage && Boolean(selectedCard && isDispatchRemovable(selectedCard))}
        onClose={() => setCardOpen(false)}
        onOpenWorkOrder={(id) => router.push(`/operations/work-orders/${id}`)}
        onReassign={reassign}
        onChecks={(card) => {
          setCardOpen(false);
          setEligibilityWoId(card.workOrderId);
          setEligibilityOpen(true);
        }}
        onReschedule={reschedule}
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
        onPostAnyway={async (card, reason) => {
          await operationsApi.overrideDispatch(card.id, { reason });
          toastSuccess("Posted to the phone, with your reason in the job's history");
          setCardOpen(false);
          refresh();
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
        manager={canManage}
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
          toastSuccess(res.data.posted ? "Saved with your reason and posted to the phone" : "Saved with your reason");
          refresh();
        }}
      />

      <ReassignModal card={reassignCard} onClose={() => setReassignCard(null)} onDone={refresh} />
      <PostScheduleModal open={postDay !== null} scheduleDate={postDay ?? firstDay} onClose={() => setPostDay(null)} onDone={refresh} />
      <ConfirmRescheduleModal card={rescheduleCard} onClose={() => setRescheduleCard(null)} onDone={refresh} />
    </div>
  );
}
