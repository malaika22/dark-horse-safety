"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { DashboardBadge, DashboardDataTable, DashboardDrawer, DashboardExportMenu, DashboardRowActionMenu, DashboardSearchInput, DashboardSelectField, DashboardSortMenu, DashboardStatCell, DashboardStatGrid, DashboardStatRow, DashboardToolbarButton, type DashboardBadgeVariant, type DashboardDataTableColumn, type DashboardSortDirection } from "@dark-horse-safety/ui";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { safetyRecordsApi, type TalkSummary, type ToolboxTalk } from "@/lib/safety-records-api";
import { toastApiError } from "@/lib/toast";
import { SafetyFormModal, type SafetyFormField } from "@/features/safety/safety-form-modal";
import { useUrlSearch } from "@/lib/use-url-search";

const SORTS = [
  { id: "newest", label: "Date (newest)" },
  { id: "oldest", label: "Date (oldest)" },
  { id: "attendance", label: "Attendance" },
  { id: "topic", label: "Topic" },
];

function tone(status: string): DashboardBadgeVariant {
  if (status.startsWith("MISSING")) return "error";
  if (status.includes("ABSENT")) return "warning";
  return "success";
}

const TALK_FIELDS: SafetyFormField[] = [
  { name: "topic", label: "Topic", required: true },
  { name: "date", label: "Date", type: "date" },
  { name: "location", label: "Location" },
  { name: "facilitator", label: "Facilitator" },
  { name: "expected", label: "Expected attendees", type: "number" },
];

export function ToolboxTalksPage() {
  const router = useRouter();
  const [items, setItems] = React.useState<ToolboxTalk[]>([]);
  const [summary, setSummary] = React.useState<TalkSummary | null>(null);
  const [q, setQ] = useUrlSearch();
  const [sort, setSort] = React.useState("newest");
  const [direction, setDirection] = React.useState<DashboardSortDirection>("desc");
  const [chip, setChip] = React.useState("");
  const [open, setOpen] = React.useState(false);
  const [draft, setDraft] = React.useState({ topic: "", facilitator: "", location: "", sign: "", range: "" });
  const [applied, setApplied] = React.useState(draft);
  const [options, setOptions] = React.useState<{ topics: string[]; facilitators: string[]; locations: string[] }>({ topics: [], facilitators: [], locations: [] });

  const load = React.useCallback(() => {
    safetyRecordsApi.talks({ q, sort, chip, topic: applied.topic, facilitator: applied.facilitator, location: applied.location, sign: applied.sign, range: applied.range })
      .then((res) => {
        setItems(res.data.items);
        setSummary(res.data.summary);
        setOptions({ topics: res.data.topics ?? [], facilitators: res.data.facilitators ?? [], locations: res.data.locations ?? [] });
      })
      .catch((error) => toastApiError(error));
  }, [q, sort, chip, applied]);
  React.useEffect(() => { load(); }, [load]);
  const [newOpen, setNewOpen] = React.useState(false);
  useSetHeaderActions(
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
    </>,
    [newOpen],
  );

  const columns: DashboardDataTableColumn<ToolboxTalk>[] = [
    { id: "id", header: "Meeting #", cell: (row) => row.id },
    { id: "date", header: "Date", cell: (row) => row.date },
    { id: "topic", header: "Topic", cell: (row) => row.topic },
    { id: "location", header: "Location", cell: (row) => row.location },
    { id: "facilitator", header: "Facilitator", cell: (row) => row.facilitator },
    { id: "attendees", header: "Attendees", cell: (row) => `${row.signed} / ${row.expected}` },
    { id: "status", header: "Sign-in status", cell: (row) => <DashboardBadge pill variant={tone(row.status)}>{row.status}</DashboardBadge> },
    { id: "menu", header: "", cell: (row) => (
      <DashboardRowActionMenu items={[
        { id: "open", label: "Open", onSelect: () => router.push(`/safety/toolbox-talks/${row.id}`) },
        { id: "add", label: "Add attendance", onSelect: () => router.push(`/safety/toolbox-talks/${row.id}`) },
        { id: "export", label: "Export sign-in sheet", onSelect: () => window.print() },
      ]} />
    ) },
  ];

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <p className="font-sans text-[13px] uppercase text-[#71717B]">{summary?.month ?? 0} this month · attendance {summary?.rate ?? 0}% · {summary?.topics ?? 0} topics · {summary?.missing ?? 0} missing attendance</p>
      {summary ? (
        <DashboardStatGrid>
          <DashboardStatRow columns={4}>
            <DashboardStatCell icon="document" title="This month" value={String(summary.month)} meta={new Date().toLocaleDateString("en-US", { month: "short", year: "numeric" })} />
            <DashboardStatCell icon="time" title="Attendance rate" value={`${summary.rate}%`} meta={`${summary.signed} of ${summary.expected} sign-ins`} />
            <DashboardStatCell icon="alert" title="Topics covered" value={String(summary.topics)} meta={`Across ${summary.meetings} meetings`} />
            <DashboardStatCell icon="folder" title="Missing attendance" value={String(summary.missing)} meta={summary.missingMeta} />
          </DashboardStatRow>
        </DashboardStatGrid>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <DashboardSearchInput value={q} onChange={(event) => setQ(event.target.value)} placeholder="Search meeting, topic, location, facilitator..." />
        <DashboardToolbarButton onClick={() => setOpen(true)}>Filter</DashboardToolbarButton>
        <div className="ml-auto flex gap-2">
          <DashboardSortMenu options={SORTS} field={sort} direction={direction} onFieldChange={setSort} onDirectionChange={setDirection} showDirectionInTrigger={false} />
          <DashboardExportMenu />
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {[["", "All"], ["missing", `Missing attendance · ${summary?.missing ?? 0}`], ["absences", `With absences · ${summary?.absences ?? 0}`], ["operator", `Required by operator · ${summary?.operator ?? 0}`], ["packet", `In compliance packet · ${summary?.packet ?? 0}`]].map(([id, label]) => (
          <button key={label} type="button" onClick={() => setChip(id)} className={`rounded-full px-3 py-1 text-[12px] uppercase ${chip === id ? "bg-white text-black" : "bg-[#18181B] text-[#E4E4E7]"}`}>{label}</button>
        ))}
      </div>
      <DashboardDataTable columns={columns} rows={items} getRowId={(row) => row.id} onRowClick={(row) => router.push(`/safety/toolbox-talks/${row.id}`)} rowHref={(row) => `/safety/toolbox-talks/${row.id}`} />
      <p className="text-[12px] uppercase text-[#71717B]">Attendance feeds the customer compliance packet and the monthly safety report automatically</p>
      <DashboardDrawer open={open} onClose={() => setOpen(false)} title="FILTERS" footer={<div className="flex justify-end gap-2"><DashboardToolbarButton onClick={() => setOpen(false)}>Close</DashboardToolbarButton><DashboardToolbarButton onClick={() => setDraft({ topic: "", facilitator: "", location: "", sign: "", range: "" })}>Clear all</DashboardToolbarButton><DashboardToolbarButton variant="primary" onClick={() => { setApplied(draft); setOpen(false); }}>Apply</DashboardToolbarButton></div>}>
        <div className="space-y-3">
          <DashboardSelectField label="Topic" value={draft.topic} onChange={(event) => setDraft({ ...draft, topic: event.target.value })} placeholder="ALL" options={options.topics.map((value) => ({ value, label: value }))} />
          <DashboardSelectField label="Facilitator" value={draft.facilitator} onChange={(event) => setDraft({ ...draft, facilitator: event.target.value })} placeholder="ALL" options={options.facilitators.map((value) => ({ value, label: value }))} />
          <DashboardSelectField label="Location" value={draft.location} onChange={(event) => setDraft({ ...draft, location: event.target.value })} placeholder="ALL" options={options.locations.map((value) => ({ value, label: value }))} />
          <DashboardSelectField label="Sign-in status" value={draft.sign} onChange={(event) => setDraft({ ...draft, sign: event.target.value })} placeholder="ALL" hint="Complete · scheduled · missing · complete with absences." options={[{ value: "COMPLETE", label: "COMPLETE" }, { value: "SCHEDULED", label: "SCHEDULED" }, { value: "MISSING", label: "MISSING" }, { value: "ABSENT", label: "COMPLETE WITH ABSENCES" }]} />
          <DashboardSelectField label="Date range" value={draft.range} onChange={(event) => setDraft({ ...draft, range: event.target.value })} placeholder="ALL" options={[{ value: "month", label: "THIS MONTH" }]} />
        </div>
      </DashboardDrawer>
    </div>
  );
}
