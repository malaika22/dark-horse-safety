"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Bone, DashboardBadge, DashboardDataTable, DashboardDrawer, DashboardRowActionMenu, DashboardSearchInput, DashboardSelectField, DashboardSortMenu, DashboardStatCell, DashboardStatGrid, DashboardStatRow, DashboardToolbarButton, type DashboardBadgeVariant, type DashboardDataTableColumn, type DashboardSortDirection } from "@dark-horse-safety/ui";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { useSession } from "@/features/app-shell/session-context";
import { safetyRecordsApi, type TalkSummary, type ToolboxTalk } from "@/lib/safety-records-api";
import { LoadPage, useLoadFailure } from "@/features/records/load-failed";
import { formatYardDate, yardTodayYmd } from "@/lib/yard-time";
import { SafetyFormModal, type SafetyFormField } from "@/features/safety/safety-form-modal";
import { useRememberListUrl, useUrlParams, useUrlSearch } from "@/lib/use-url-search";
import { TileBones, ToolbarBones } from "@/features/loading/skeletons";

const SORTS = [
  { id: "date", label: "Date" },
  { id: "attendance", label: "Attendance" },
  { id: "topic", label: "Topic" },
];

const URL_DEFAULTS = { sort: "date", dir: "desc", chip: "", topic: "", facilitator: "", location: "", sign: "", range: "" };
const NO_FILTERS = { topic: "", facilitator: "", location: "", sign: "", range: "" };

function tone(status: string): DashboardBadgeVariant {
  if (status.startsWith("MISSING")) return "error";
  if (status === "SCHEDULED") return "operations";
  return "success";
}

const TALK_FIELDS: SafetyFormField[] = [
  { name: "topic", label: "Topic", required: true },
  { name: "date", label: "Date (today or later)", type: "date" },
  { name: "location", label: "Location" },
  { name: "facilitator", label: "Facilitator" },
  { name: "expected", label: "Expected attendees", type: "number" },
];

export function ToolboxTalksPage() {
  const router = useRouter();
  useRememberListUrl();
  const { user } = useSession();
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const [items, setItems] = React.useState<ToolboxTalk[]>([]);
  const [loaded, setLoaded] = React.useState(false);
  const [summary, setSummary] = React.useState<TalkSummary | null>(null);
  const [q, setQ] = useUrlSearch();
  const [url, update] = useUrlParams(URL_DEFAULTS);
  const [open, setOpen] = React.useState(false);
  const [draft, setDraft] = React.useState(NO_FILTERS);
  const [options, setOptions] = React.useState<{ years: string[]; topics: string[]; facilitators: string[]; locations: string[] }>({ years: [], topics: [], facilitators: [], locations: [] });
  const latest = React.useRef(0);
  const failure = useLoadFailure();

  const paramsKey = JSON.stringify({ q, sort: url.sort, dir: url.dir, chip: url.chip, topic: url.topic, facilitator: url.facilitator, location: url.location, sign: url.sign, range: url.range });
  React.useEffect(() => {
    const request = ++latest.current;
    safetyRecordsApi.talks(JSON.parse(paramsKey))
      .then((res) => {
        if (request !== latest.current) return; // a newer search is on its way
        setItems(res.data.items);
        setSummary(res.data.summary);
        setOptions({ years: res.data.years ?? [], topics: res.data.topics ?? [], facilitators: res.data.facilitators ?? [], locations: res.data.locations ?? [] });
        setLoaded(true);
      })
      .catch((error) => {
        if (request === latest.current) failure.fail(error);
      });
  }, [paramsKey, failure.tries, failure.fail]);
  const [newOpen, setNewOpen] = React.useState(false);
  useSetHeaderActions(
    canManage ? (
      <>
        <DashboardToolbarButton variant="primary" onClick={() => setNewOpen(true)}>New meeting</DashboardToolbarButton>
        <SafetyFormModal
          open={newOpen}
          onClose={() => setNewOpen(false)}
          title="New toolbox talk"
          submitLabel="Create meeting"
          fields={TALK_FIELDS}
          onSubmit={(v) => safetyRecordsApi.createTalk({ topic: v.topic, date: v.date || undefined, location: v.location, facilitator: v.facilitator, expected: Number(v.expected) || 0 }).then((res) => router.push(`/safety/toolbox-talks/${encodeURIComponent(res.data.id)}`))}
        />
      </>
    ) : null,
    [newOpen, canManage],
  );

  const columns: DashboardDataTableColumn<ToolboxTalk>[] = [
    { id: "id", header: "Meeting #", cell: (row) => <div><p>{row.id}</p>{row.rosterNumber ? <p className="text-[11px] text-[#A1A1AA]">Roster {row.rosterNumber}</p> : null}</div> },
    { id: "date", header: "Date", cell: (row) => formatYardDate(row.dateOn) },
    { id: "topic", header: "Topic", cell: (row) => <div><p>{row.topic}</p>{row.location && row.location !== "—" ? <p className="text-[11px] text-[#A1A1AA]">{row.location}</p> : null}</div> },
    { id: "facilitator", header: "Facilitator", cell: (row) => row.facilitator },
    { id: "attendees", header: "Attendees", cell: (row) => (row.expected ? `${row.attendance.length} / ${row.expected}` : String(row.attendance.length)) },
    { id: "status", header: "Status", cell: (row) => <DashboardBadge variant={tone(row.status)}>{row.status}</DashboardBadge> },
    { id: "menu", header: "", cell: (row) => (
      <DashboardRowActionMenu items={[{ id: "open", label: "Open", onSelect: () => router.push(`/safety/toolbox-talks/${encodeURIComponent(row.id)}`) }]} />
    ) },
  ];

  const filtersOn = Boolean(q || url.chip || url.topic || url.facilitator || url.location || url.sign || url.range);
  const month = formatYardDate(`${yardTodayYmd().slice(0, 7)}-01`, { month: "short", year: "numeric" });

  if (!loaded && failure.error) return <LoadPage what="toolbox talks" failure={failure} skeleton={null} />;

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      {summary ? (
        <p className="font-sans text-[13px] uppercase text-[#A1A1AA]">{summary?.month ?? 0} this month · attendance {summary?.rate == null ? "—" : `${summary.rate}%`} · {summary?.topics ?? 0} topics · {summary?.missing ?? 0} missing attendance</p>
      ) : (
        <Bone className="h-3 w-72 max-w-full" />
      )}
      {summary ? (
        <DashboardStatGrid>
          <DashboardStatRow columns={4}>
            <DashboardStatCell icon="document" title="This month" value={String(summary.month)} meta={month} />
            <DashboardStatCell icon="time" title="Attendance rate" value={summary.rate == null ? "—" : `${summary.rate}%`} meta={summary.rate == null ? `Expected: not recorded · ${summary.attendees} sign-ins` : `${summary.signed} of ${summary.expected} expected`} />
            <DashboardStatCell icon="alert" title="Topics covered" value={String(summary.topics)} meta={`Across ${summary.meetings} meetings`} />
            <DashboardStatCell icon="folder" title="Missing attendance" value={String(summary.missing)} meta={summary.missingMeta} />
          </DashboardStatRow>
        </DashboardStatGrid>
      ) : (
        <TileBones kind="list" count={4} icons />
      )}
      <div className="flex flex-wrap items-center gap-2">
        <DashboardSearchInput value={q} onChange={(event) => setQ(event.target.value)} placeholder="Search meeting, roster, topic, location, facilitator..." />
        <DashboardToolbarButton onClick={() => { setDraft({ topic: url.topic, facilitator: url.facilitator, location: url.location, sign: url.sign, range: url.range }); setOpen(true); }}>Filter</DashboardToolbarButton>
        <div className="ml-auto flex gap-2">
          <DashboardSortMenu options={SORTS} field={url.sort} direction={url.dir as DashboardSortDirection} onFieldChange={(sort) => update({ sort })} onDirectionChange={(dir) => update({ dir })} showDirectionInTrigger={false} />
        </div>
      </div>
      {summary ? (
        <div className="flex flex-wrap gap-2">
          {[["", "All"], ["missing", `Missing attendance · ${summary?.missing ?? 0}`]].map(([id, label]) => (
            <button key={id || "all"} type="button" onClick={() => update({ chip: id })} className={`rounded-full px-3 py-1 text-[12px] uppercase ${url.chip === id ? "bg-white text-black" : "bg-[#18181B] text-[#E4E4E7]"}`}>{label}</button>
          ))}
        </div>
      ) : (
        <ToolbarBones search={false} filters={2} />
      )}
      <DashboardDataTable
        columns={columns}
        rows={items}
        getRowId={(row) => row.id}
        loading={!loaded && "toolbox talks"}
        emptyMessage={filtersOn ? "No meetings match this search or filter." : "No toolbox talks yet."}
        onRowClick={(row) => router.push(`/safety/toolbox-talks/${encodeURIComponent(row.id)}`)}
        rowHref={(row) => `/safety/toolbox-talks/${encodeURIComponent(row.id)}`}
      />
      <DashboardDrawer open={open} onClose={() => setOpen(false)} title="FILTERS" footer={<div className="flex justify-end gap-2"><DashboardToolbarButton onClick={() => setOpen(false)}>Close</DashboardToolbarButton><DashboardToolbarButton onClick={() => setDraft(NO_FILTERS)}>Clear all</DashboardToolbarButton><DashboardToolbarButton variant="primary" onClick={() => { update(draft); setOpen(false); }}>Apply</DashboardToolbarButton></div>}>
        <div className="space-y-3">
          <DashboardSelectField label="Topic" value={draft.topic} onChange={(event) => setDraft({ ...draft, topic: event.target.value })} placeholder="ALL" options={options.topics.map((value) => ({ value, label: value }))} />
          <DashboardSelectField label="Facilitator" value={draft.facilitator} onChange={(event) => setDraft({ ...draft, facilitator: event.target.value })} placeholder="ALL" options={options.facilitators.map((value) => ({ value, label: value }))} />
          <DashboardSelectField label="Location" value={draft.location} onChange={(event) => setDraft({ ...draft, location: event.target.value })} placeholder="ALL" emptyMessage="No locations recorded" options={options.locations.map((value) => ({ value, label: value }))} />
          <DashboardSelectField label="Status" value={draft.sign} onChange={(event) => setDraft({ ...draft, sign: event.target.value })} placeholder="ALL" options={[{ value: "COMPLETE", label: "COMPLETE" }, { value: "SCHEDULED", label: "SCHEDULED" }, { value: "MISSING", label: "MISSING ATTENDANCE" }]} />
          <DashboardSelectField label="Date range" value={draft.range} onChange={(event) => setDraft({ ...draft, range: event.target.value })} placeholder="ALL" options={[{ value: "month", label: "THIS MONTH" }, ...options.years.map((value) => ({ value, label: value }))]} />
        </div>
      </DashboardDrawer>
    </div>
  );
}
