"use client";

import * as React from "react";
import { DashboardSelect, cn, DashboardDataTable, DashboardMenuPopover, Dialog, SheetContent, type DashboardDataTableColumn, DashboardStatCell, DashboardStatGrid, DashboardStatRow, type StatIconName } from "@dark-horse-safety/ui";
import { toastApiError } from "@/lib/toast";
import { settingsApi, type AccessAuditEvent, type AccessAuditPage } from "@/lib/settings-api";
import { AccessSectionLinks, fieldClass, labelClass, SettingsPanel, SettingsStatusBadge, settingsPageClass } from "./settings-frame";
import { useUrlSearch } from "@/lib/use-url-search";
import { TileBones, ToolbarBones } from "@/features/loading/skeletons";

const emptyFilters = { type: "ALL", result: "ALL", severity: "ALL", actor: "ALL", range: "ALL" };

export function AccessAuditPage() {
  const [query, setQuery] = useUrlSearch();
  const [filters, setFilters] = React.useState(emptyFilters);
  const [draft, setDraft] = React.useState(emptyFilters);
  const [chip, setChip] = React.useState("ALL");
  const [page, setPage] = React.useState(1);
  const [data, setData] = React.useState<AccessAuditPage | null>(null);
  const [filterOpen, setFilterOpen] = React.useState(false);
  const [sortOpen, setSortOpen] = React.useState(false);
  const sortRef = React.useRef<HTMLButtonElement>(null);
  const [sort, setSort] = React.useState("RECENT");
  const [selected, setSelected] = React.useState<AccessAuditPage["items"][number] | null>(null);

  const load = React.useCallback((nextPage = page) => {
    void settingsApi.accessAudit({
      q: query || undefined,
      type: filters.type,
      result: filters.result,
      severity: filters.severity,
      actor: filters.actor,
      range: filters.range,
      chip: chip === "ALL" ? undefined : chip,
      sort,
      page: String(nextPage),
    }).then((res) => setData(res.data)).catch(toastApiError);
  }, [chip, filters, page, query, sort]);

  React.useEffect(() => { load(page); }, [load, page]);

  const summary = data?.summary;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const filtersOn = Object.values(filters).some((value) => value !== "ALL");

  async function exportCsv() {
    try {
      const res = await settingsApi.accessAudit({
        q: query || undefined,
        type: filters.type,
        result: filters.result,
        severity: filters.severity,
        actor: filters.actor,
        range: filters.range,
        chip: chip === "ALL" ? undefined : chip,
        sort,
        page: "1",
        pageSize: "100",
      });
      const header = "Timestamp,Actor,Action,Target,Detail,IP,Method,Type,Result,Severity";
      const lines = res.data.items.map((row) => [row.timeLabel, row.actor, row.action, row.target, row.detail, row.ip, row.method, row.type, row.result, row.severity].join(","));
      const blob = new Blob([[header, ...lines].join("\n")], { type: "text/csv" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "access-audit.csv";
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      toastApiError(error);
    }
  }

  return (
    <div className={settingsPageClass}>
      <div className="flex items-end justify-between gap-3">
        <AccessSectionLinks current="audit" />
        <button type="button" onClick={() => void exportCsv()} className="inline-flex h-10 items-center rounded-lg border-[0.5px] border-[#27272A] px-3 text-[12px] uppercase text-[#E4E4E7]">Export</button>
      </div>

      {summary ? (
        <DashboardStatGrid><DashboardStatRow columns={5}>
          <Stat icon="lightning" value={summary.today} label="Changes & alerts today" caption="Today" />
          <Stat icon="document" value={summary.week} label="Changes & alerts" caption="This week" />
          <Stat icon="time" value={summary.permChanges} label="This week" caption="Perm changes" />
          <Stat icon="alert" value={summary.logins} label="Sign-ins today" caption="Logins" />
          <Stat icon="folder" value={summary.failed} label="This week" caption="Failed" />
        </DashboardStatRow></DashboardStatGrid>
      ) : (
        <TileBones kind="list" count={5} icons />
      )}

      <div className="flex flex-wrap items-center gap-2">
        <input value={query} onChange={(event) => { setPage(1); setQuery(event.target.value); }} placeholder="Search actor, action or target" className={`${fieldClass} max-w-sm`} />
        <button type="button" onClick={() => { setDraft(filters); setFilterOpen(true); }} className="inline-flex h-10 items-center rounded-lg border-[0.5px] border-[#27272A] px-3 text-[12px] uppercase text-[#E4E4E7]">Filter {filtersOn ? "✓" : ""}</button>
        <div className="relative ml-auto">
          <button ref={sortRef} type="button" onClick={() => setSortOpen((open) => !open)} className="inline-flex h-10 items-center rounded-lg border-[0.5px] border-[#27272A] px-3 text-[12px] uppercase text-[#E4E4E7]">Sort: {sort === "RECENT" ? "Recent" : sort === "NEWEST" ? "Newest" : sort === "ACTOR" ? "Actor" : "Action"}</button>
          <DashboardMenuPopover open={sortOpen} onClose={() => setSortOpen(false)} anchorRef={sortRef} items={[]} className="w-40 rounded-lg bg-[#18181B] px-0 py-1">
              {[
                ["RECENT", "Recent"],
                ["NEWEST", "Newest"],
                ["ACTOR", "Actor"],
                ["ACTION", "Action"],
              ].map(([id, label]) => (
                <button role="menuitem" key={id} type="button" onClick={() => { setSort(id); setPage(1); setSortOpen(false); }} className="flex w-full justify-between px-3 py-2 text-left font-sans text-[12px] uppercase text-[#E4E4E7]">
                  {label} {sort === id ? <span>✓</span> : null}
                </button>
              ))}
          </DashboardMenuPopover>
        </div>
        <button type="button" onClick={() => void exportCsv()} className="inline-flex h-10 items-center rounded-lg border-[0.5px] border-[#27272A] px-3 text-[12px] uppercase text-[#E4E4E7]">Export</button>
      </div>

      {summary ? (
        <div className="flex flex-wrap gap-2">
          {[
            { id: "PERMISSION", label: `Permission changes · ${summary?.permission ?? 0}` },
            { id: "USER", label: `User changes · ${summary?.user ?? 0}` },
            { id: "AUTH", label: `Auth · ${summary?.auth ?? 0}` },
            { id: "DATA", label: `Data access · ${summary?.data ?? 0}` },
            { id: "ALL", label: "All" },
          ].map((item) => (
            <button key={item.id} type="button" onClick={() => { setPage(1); setChip(item.id); }} className={cn("rounded-full border-[0.5px] px-3 py-1 font-sans text-[12px] uppercase", chip === item.id ? "border-white text-white" : "border-[#27272A] text-[#A1A1AA]")}>
              {item.label}
            </button>
          ))}
        </div>
      ) : (
        <ToolbarBones search={false} filters={5} />
      )}

      <SettingsPanel>
        <DashboardDataTable
          fixedLayout
          embedded
          packed
          columns={auditColumns}
          rows={data?.items ?? []}
          getRowId={(row) => row.id}
          onRowClick={setSelected}
          loading={!data && "audit events"}
          emptyMessage="No audit events match these filters."
        />
        <div className="flex justify-end gap-2 px-4 py-3">
          <button type="button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)} className="rounded-lg border-[0.5px] border-[#27272A] px-3 py-1 text-[12px] uppercase text-[#E4E4E7] disabled:opacity-40">Previous</button>
          <button type="button" disabled={page >= pages} onClick={() => setPage((value) => value + 1)} className="rounded-lg border-[0.5px] border-[#27272A] px-3 py-1 text-[12px] uppercase text-[#E4E4E7] disabled:opacity-40">Next</button>
        </div>
      </SettingsPanel>

      {filterOpen ? (
        <Dialog open onOpenChange={(open) => !open && setFilterOpen(false)}>
          <SheetContent label="Filters" className="flex h-full w-full max-w-md flex-col border-l-[0.5px] border-[#27272A] bg-[#141416] p-5">
            <div className="mb-4 flex items-center justify-between">
              <p className="font-sans text-[14px] font-[590] uppercase text-[#E4E4E7]">Filters</p>
              <button type="button" onClick={() => setFilterOpen(false)} className="text-[#E4E4E7]">×</button>
            </div>
            <Select label="Type" hint="Permission · user · auth · data." value={draft.type} options={["ALL", "PERMISSION", "USER", "AUTH", "DATA"]} onChange={(type) => setDraft({ ...draft, type })} />
            <Select label="Severity" hint="Info · warn." value={draft.severity} options={["ALL", "INFO", "WARN"]} onChange={(severity) => setDraft({ ...draft, severity })} />
            <Select label="Actor" value={draft.actor} options={["ALL", ...(data?.actors ?? [])]} onChange={(actor) => setDraft({ ...draft, actor })} />
            <Select label="Date range" value={draft.range} options={["ALL", "TODAY", "WEEK"]} onChange={(range) => setDraft({ ...draft, range })} />
            <div className="mt-auto flex justify-end gap-2">
              <button type="button" onClick={() => setFilterOpen(false)} className="rounded-lg border-[0.5px] border-[#27272A] px-4 py-2 text-[12px] uppercase text-[#E4E4E7]">Close</button>
              <button type="button" onClick={() => setDraft(emptyFilters)} className="rounded-lg border-[0.5px] border-[#27272A] px-4 py-2 text-[12px] uppercase text-[#E4E4E7]">Clear all</button>
              <button type="button" onClick={() => { setFilters(draft); setPage(1); setFilterOpen(false); }} className="rounded-lg bg-white px-4 py-2 text-[12px] font-[590] uppercase text-black">Apply</button>
            </div>
          </SheetContent>
        </Dialog>
      ) : null}

      {selected ? <AuditDrawer event={selected} onClose={() => setSelected(null)} /> : null}
    </div>
  );
}

function AuditDrawer({ event, onClose }: { event: AccessAuditEvent; onClose: () => void }) {
  const drawer = event.drawer;
  const rows = [
    ["Actor", `${event.actor}${drawer.actorRole ? ` · ${drawer.actorRole}` : ""}`],
    ["Action", event.action],
    ["Target", `${event.target}${drawer.targetMeta ? ` · ${drawer.targetMeta}` : ""}`],
    ["Before", drawer.before],
    ["After", drawer.after],
    ["IP address", `${drawer.ip}${drawer.location ? ` · ${drawer.location}` : ""}`],
    ["Session", drawer.session],
    ["Timestamp", drawer.timestampFull],
  ];
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <SheetContent label={`${event.action} · ${event.target}`} className="h-full w-full max-w-md overflow-y-auto border-l-[0.5px] border-[#27272A] bg-[#141416] p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="font-sans text-[18px] uppercase leading-6 text-[#E4E4E7]">{event.action} · {event.target}</p>
            <p className="mt-1 font-sans text-[12px] uppercase text-[#A1A1AA]">{drawer.kind} · Event {drawer.eventCode}</p>
          </div>
          <button type="button" onClick={onClose} className="text-[#E4E4E7]">×</button>
        </div>
        <div className="mt-4">
          {rows.filter(([, value]) => value).map(([label, value]) => (
            <div key={label} className="grid grid-cols-[110px_1fr] gap-3 border-b-[0.5px] border-[#27272A] py-3 font-sans text-[12px] uppercase">
              <span className="text-[#A1A1AA]">{label}</span>
              <span className={label === "Before" ? "text-[#E6D7A2]" : label === "After" ? "text-[#7FD3A0]" : "text-[#E4E4E7]"}>{value}</span>
            </div>
          ))}
        </div>
      </SheetContent>
    </Dialog>
  );
}

const auditColumns: DashboardDataTableColumn<AccessAuditEvent>[] = [
  { id: "time", header: "Timestamp", width: "96px", cell: (row) => row.timeLabel },
  { id: "actor", header: "Actor", width: "102px", cell: (row) => row.actor },
  { id: "action", header: "Action", width: "136px", cell: (row) => row.action },
  { id: "target", header: "Target", width: "124px", cell: (row) => row.target },
  { id: "detail", header: "Detail", width: "217px", cell: (row) => row.detail },
  { id: "ip", header: "IP", width: "105px", cell: (row) => row.ip },
  { id: "method", header: "Method", width: "68px", cell: (row) => row.method },
  { id: "type", header: "Type", width: "96px", cell: (row) => <SettingsStatusBadge value={row.type} /> },
  { id: "result", header: "Result", width: "86px", cell: (row) => <SettingsStatusBadge value={row.result} /> },
  { id: "severity", header: "Severity", width: "77px", cell: (row) => <SettingsStatusBadge value={row.severity} /> },
];

function Stat({ value, label, caption, icon }: { value: number; label: string; caption: string; icon: StatIconName }) {
  return <DashboardStatCell icon={icon} title={caption} value={String(value)} meta={label} />;
}

function Select({ label, hint, value, options, onChange }: { label: string; hint?: string; value: string; options: string[]; onChange: (value: string) => void }) {
  return (
    <label className={`${labelClass} mb-4`}>
      {label}
      <DashboardSelect className={`${fieldClass} mt-1`} value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map((option) => <option key={option}>{option}</option>)}
      </DashboardSelect>
      {hint ? <span className="mt-1 block font-sans text-[12px] uppercase text-[#A1A1AA]">{hint}</span> : null}
    </label>
  );
}
