"use client";

import * as React from "react";
import { cn, DashboardDataTable, DashboardMenuPopover, DashboardTablePrimaryCell, Dialog, DialogContent, SheetContent, type DashboardDataTableColumn, DashboardStatCell, DashboardStatGrid, DashboardStatRow, type StatIconName } from "@dark-horse-safety/ui";
import { toastApiError, toastError, toastSuccess } from "@/lib/toast";
import { settingsApi, type AccessTeam, type AccessTeamInput, type AccessTeamsPage, type TeamProfile } from "@/lib/settings-api";
import { AccessSectionLinks, AdminOnlyNote, fieldClass, settingsPageClass, SettingsPanel, SettingsStatusBadge, useIsAdmin } from "./settings-frame";
import { useUrlSearch } from "@/lib/use-url-search";

const SORTS = [
  { value: "RECENT", label: "Recent" },
  { value: "NAME", label: "Name" },
  { value: "MEMBERS", label: "Members" },
  { value: "REGION", label: "Region" },
  { value: "OWNER", label: "Owner" },
];

const emptyFilters = { region: "ALL", access: "ALL", owner: "ALL" };

const teamColumns: DashboardDataTableColumn<AccessTeam>[] = [
  { id: "team", header: "Team", width: "176px", cell: (row) => <DashboardTablePrimaryCell title={row.name} subtitle={row.code} className="max-w-none" /> },
  { id: "lead", header: "Lead", width: "132px", cell: (row) => row.lead },
  { id: "members", header: "Members", width: "84px", cell: (row) => String(row.members) },
  { id: "region", header: "Region", width: "97px", cell: (row) => row.region },
  { id: "modules", header: "Modules", width: "176px", cell: (row) => row.modules },
  { id: "dashboards", header: "Dashboards", width: "123px", cell: (row) => row.dashboards },
  { id: "owner", header: "Owner", width: "132px", cell: (row) => <span className="text-[#7DD3FC]">{row.owner}</span> },
  { id: "access", header: "Access", width: "98px", cell: (row) => <SettingsStatusBadge value={row.access} variant={row.access === "CUSTOM" ? "warning" : "offline"} /> },
  { id: "status", header: "Status", width: "88px", cell: (row) => <SettingsStatusBadge value={row.status} /> },
];
const blankTeam = (): AccessTeamInput => ({
  name: "",
  lead: "",
  region: "MIDLAND",
  modules: "OPS, SAFETY",
  dashboards: "OPERATIONS",
  owner: "",
  access: "STANDARD",
  kind: "FIELD",
});

export function AccessTeamsPage() {
  const isAdmin = useIsAdmin();
  const [query, setQuery] = useUrlSearch();
  const [filters, setFilters] = React.useState(emptyFilters);
  const [draft, setDraft] = React.useState(emptyFilters);
  const [kind, setKind] = React.useState("ALL");
  const [sort, setSort] = React.useState("RECENT");
  const [data, setData] = React.useState<AccessTeamsPage | null>(null);
  const [sortOpen, setSortOpen] = React.useState(false);
  const sortRef = React.useRef<HTMLButtonElement>(null);
  const [filterOpen, setFilterOpen] = React.useState(false);
  const [adding, setAdding] = React.useState(false);
  const [editing, setEditing] = React.useState<AccessTeam | null>(null);
  const [openTeam, setOpenTeam] = React.useState<AccessTeam | null>(null);
  const [memberName, setMemberName] = React.useState("");
  const [memberRole, setMemberRole] = React.useState("TECHNICIAN");
  const [memberNote, setMemberNote] = React.useState("");
  const [team, setTeam] = React.useState<AccessTeamInput>(blankTeam());

  const load = React.useCallback(() => {
    void settingsApi.accessTeams({
      q: query || undefined,
      region: filters.region === "ALL" ? undefined : filters.region,
      access: filters.access === "ALL" ? undefined : filters.access,
      owner: filters.owner === "ALL" ? undefined : filters.owner,
      kind: kind === "ALL" ? undefined : kind,
      sort,
    }).then((res) => setData(res.data)).catch(toastApiError);
  }, [filters, kind, query, sort]);

  React.useEffect(() => { load(); }, [load]);

  const summary = data?.summary;
  const filtersOn = Object.values(filters).some((value) => value !== "ALL");

  async function exportCsv() {
    if (!data) return;
    const header = "Team,Code,Lead,Members,Region,Modules,Dashboards,Owner,Access,Status";
    const lines = data.items.map((row) => [row.name, row.code, row.lead, row.members, row.region, row.modules, row.dashboards, row.owner, row.access, row.status].join(","));
    const blob = new Blob([[header, ...lines].join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "team-access.csv";
    link.click();
    URL.revokeObjectURL(url);
  }

  async function createTeam() {
    if (!team.name.trim() || !team.lead.trim()) {
      toastError("Team name and lead are required");
      return;
    }
    try {
      if (editing) await settingsApi.updateAccessTeam(editing.id, team);
      else await settingsApi.createAccessTeam(team);
      toastSuccess(editing ? "Team saved" : "Team added");
      setAdding(false);
      setEditing(null);
      setTeam(blankTeam());
      load();
    } catch (error) {
      toastApiError(error);
    }
  }

  function startEdit(row: AccessTeam) {
    setEditing(row);
    setTeam({ name: row.name, lead: row.lead, region: row.region, modules: row.modules, dashboards: row.dashboards, owner: row.owner, access: row.access, kind: row.kind });
    setAdding(true);
  }

  async function addMember() {
    if (!openTeam || !memberName.trim()) {
      toastError("Member name is required");
      return;
    }
    try {
      const res = await settingsApi.addTeamMember(openTeam.id, { name: memberName, role: memberRole, note: memberNote });
      setOpenTeam(res.data);
      setMemberName("");
      setMemberNote("");
      toastSuccess("Member added");
      load();
    } catch (error) {
      toastApiError(error);
    }
  }

  return (
    <div className={settingsPageClass}>
      <AdminOnlyNote />
      <div className="flex items-end justify-between gap-3">
        <AccessSectionLinks current="teams" />
        {isAdmin ? <button type="button" onClick={() => setAdding(true)} className="rounded-lg bg-white px-4 py-2 text-[12px] font-[590] uppercase text-black">Add team</button> : null}
      </div>

      {summary ? (
        <DashboardStatGrid><DashboardStatRow columns={5}>
          <Stat icon="lightning" value={summary.teams} label="Crews & departments" caption="Teams" />
          <Stat icon="document" value={summary.members} label="Matches users list" caption="Members" />
          <Stat icon="time" value={summary.regions} label={summary.regionNames} caption="Regions" />
          <Stat icon="alert" value={summary.custom} label={summary.customNames || "None"} caption="Custom access" />
          <Stat icon="folder" value={summary.unassigned} label="No team" caption="Unassigned" />
        </DashboardStatRow></DashboardStatGrid>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search teams, lead or region" className={`${fieldClass} max-w-sm`} />
        <button type="button" onClick={() => { setDraft(filters); setFilterOpen(true); }} className="inline-flex h-10 items-center rounded-lg border-[0.5px] border-[#27272A] px-3 text-[12px] uppercase text-[#E4E4E7]">Filter {filtersOn ? "✓" : ""}</button>
        <div className="relative ml-auto">
          <button ref={sortRef} type="button" onClick={() => setSortOpen((open) => !open)} className="inline-flex h-10 items-center rounded-lg border-[0.5px] border-[#27272A] px-3 text-[12px] uppercase text-[#E4E4E7]">Sort: {SORTS.find((item) => item.value === sort)?.label}</button>
          <DashboardMenuPopover open={sortOpen} onClose={() => setSortOpen(false)} anchorRef={sortRef} items={[]} className="w-44 rounded-lg bg-[#18181B] px-0 py-1">
              {SORTS.map((item) => (
                <button role="menuitem" key={item.value} type="button" onClick={() => { setSort(item.value); setSortOpen(false); }} className="flex w-full justify-between px-3 py-2 text-left font-sans text-[12px] uppercase text-[#E4E4E7] hover:bg-[#27272A] focus-visible:bg-[#27272A]">
                  {item.label}{sort === item.value ? <span>✓</span> : null}
                </button>
              ))}
          </DashboardMenuPopover>
        </div>
        <button type="button" onClick={() => void exportCsv()} className="inline-flex h-10 items-center rounded-lg border-[0.5px] border-[#27272A] px-3 text-[12px] uppercase text-[#E4E4E7]">Export</button>
      </div>

      <div className="flex flex-wrap gap-2">
        {[
          { label: `Field crews · ${summary?.field ?? 0}`, value: "FIELD" },
          { label: `HQ teams · ${summary?.hq ?? 0}`, value: "HQ" },
          { label: `Custom access · ${summary?.custom ?? 0}`, value: "CUSTOM" },
          { label: "All regions", value: "ALL" },
        ].map((chip) => (
          <button key={chip.value} type="button" onClick={() => setKind(chip.value)} className={cn("rounded-full border-[0.5px] px-3 py-1 font-sans text-[12px] uppercase", kind === chip.value ? "border-white text-white" : "border-[#27272A] text-[#71717B]")}>
            {chip.label}
          </button>
        ))}
      </div>

      <SettingsPanel>
        <DashboardDataTable
          fixedLayout
          embedded
          packed
          columns={teamColumns}
          rows={data?.items ?? []}
          getRowId={(row) => row.id}
          onRowClick={setOpenTeam}
          emptyMessage="No teams match these filters."
        />
      </SettingsPanel>

      {filterOpen ? (
        <Dialog open onOpenChange={(open) => !open && setFilterOpen(false)}>
          <SheetContent label="Filters" className="flex h-full w-full max-w-md flex-col border-l-[0.5px] border-[#27272A] bg-[#141416] p-5">
            <div className="mb-4 flex items-center justify-between">
              <p className="font-sans text-[14px] font-[590] uppercase text-[#E4E4E7]">Filters</p>
              <button type="button" onClick={() => setFilterOpen(false)} className="text-[#E4E4E7]">×</button>
            </div>
            <Select label="Region" hint="Midland · Odessa · Pecos · HQ." value={draft.region} options={["ALL", ...(data?.regions ?? [])]} onChange={(region) => setDraft({ ...draft, region })} />
            <Select label="Access" hint="Standard · custom." value={draft.access} options={["ALL", "STANDARD", "CUSTOM"]} onChange={(access) => setDraft({ ...draft, access })} />
            <Select label="Owner" value={draft.owner} options={["ALL", ...(data?.owners ?? [])]} onChange={(owner) => setDraft({ ...draft, owner })} />
            <div className="mt-auto flex justify-end gap-2">
              <button type="button" onClick={() => setFilterOpen(false)} className="rounded-lg border-[0.5px] border-[#27272A] px-4 py-2 text-[12px] uppercase text-[#E4E4E7]">Close</button>
              <button type="button" onClick={() => setDraft(emptyFilters)} className="rounded-lg border-[0.5px] border-[#27272A] px-4 py-2 text-[12px] uppercase text-[#E4E4E7]">Clear all</button>
              <button type="button" onClick={() => { setFilters(draft); setFilterOpen(false); }} className="rounded-lg bg-white px-4 py-2 text-[12px] font-[590] uppercase text-black">Apply</button>
            </div>
          </SheetContent>
        </Dialog>
      ) : null}

      {adding ? (
        <Dialog open onOpenChange={(open) => !open && setAdding(false)}>
          <DialogContent label={editing ? "Edit team" : "Add team"} className="max-w-lg rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] p-5">
            <p className="font-sans text-[14px] font-[590] uppercase text-[#E4E4E7]">{editing ? "Edit team" : "Add team"}</p>
            <div className="mt-4 grid gap-3">
              <input className={fieldClass} placeholder="Team name" value={team.name} onChange={(event) => setTeam({ ...team, name: event.target.value })} />
              <input className={fieldClass} placeholder="Lead" value={team.lead} onChange={(event) => setTeam({ ...team, lead: event.target.value })} />
              <select className={fieldClass} value={team.region} onChange={(event) => setTeam({ ...team, region: event.target.value })}>
                {(data?.regions.length ? data.regions : ["MIDLAND", "ODESSA", "PECOS", "HQ"]).map((region) => <option key={region}>{region}</option>)}
              </select>
              <input className={fieldClass} placeholder="Modules" value={team.modules} onChange={(event) => setTeam({ ...team, modules: event.target.value })} />
              <input className={fieldClass} placeholder="Dashboards" value={team.dashboards} onChange={(event) => setTeam({ ...team, dashboards: event.target.value })} />
              <select className={fieldClass} value={team.owner} onChange={(event) => setTeam({ ...team, owner: event.target.value })}>
                {["", ...(data?.owners ?? [])].map((owner) => <option key={owner} value={owner}>{owner || "CHOOSE OWNER"}</option>)}
              </select>
              <select className={fieldClass} value={team.access} onChange={(event) => setTeam({ ...team, access: event.target.value })}>
                <option>STANDARD</option><option>CUSTOM</option>
              </select>
              <select className={fieldClass} value={team.kind} onChange={(event) => setTeam({ ...team, kind: event.target.value })}>
                <option value="FIELD">FIELD</option><option value="HQ">HQ</option>
              </select>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => { setAdding(false); setEditing(null); }} className="rounded-lg border-[0.5px] border-[#27272A] px-4 py-2 text-[12px] uppercase text-[#E4E4E7]">Cancel</button>
              <button type="button" onClick={() => void createTeam()} className="rounded-lg bg-white px-4 py-2 text-[12px] font-[590] uppercase text-black">{editing ? "Save team" : "Add team"}</button>
            </div>
          </DialogContent>
        </Dialog>
      ) : null}

      {openTeam ? (
        <TeamDrawer
          team={openTeam}
          memberName={memberName}
          memberRole={memberRole}
          memberNote={memberNote}
          onName={setMemberName}
          onRole={setMemberRole}
          onNote={setMemberNote}
          onAdd={() => void addMember()}
          onEdit={() => startEdit(openTeam)}
          onClose={() => setOpenTeam(null)}
        />
      ) : null}
    </div>
  );
}

function parseProfile(raw: string): TeamProfile {
  try {
    return JSON.parse(raw) as TeamProfile;
  } catch {
    return { subtitle: "", ownerRole: "", accessNote: "", members: [], moduleAccess: "", dashboards: "", mobile: "", custom: [] };
  }
}

function TeamDrawer({ team, memberName, memberRole, memberNote, onName, onRole, onNote, onAdd, onEdit, onClose }: {
  team: AccessTeam;
  memberName: string;
  memberRole: string;
  memberNote: string;
  onName: (value: string) => void;
  onRole: (value: string) => void;
  onNote: (value: string) => void;
  onAdd: () => void;
  onEdit: () => void;
  onClose: () => void;
}) {
  const isAdmin = useIsAdmin();
  const profile = parseProfile(team.profile);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <SheetContent label={`${team.name} · ${team.code}`} className="h-full w-full max-w-md overflow-y-auto border-l-[0.5px] border-[#27272A] bg-[#141416] p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="font-sans text-[14px] font-[590] uppercase text-[#E4E4E7]">{team.name} · {team.code}</p>
            <p className="mt-1 font-sans text-[12px] uppercase text-[#71717B]">{profile.subtitle}</p>
          </div>
          <button type="button" onClick={onClose} className="text-[#E4E4E7]">×</button>
        </div>
        <Detail label="Lead" value={team.lead} />
        <Detail label="Owner" value={`${team.owner}${profile.ownerRole ? ` · ${profile.ownerRole}` : ""}`} />
        <Detail label="Region" value={team.region} />
        <Detail label="Access" value={profile.accessNote || team.access} />
        <p className="mt-4 font-sans text-[12px] uppercase text-[#71717B]">Members · {profile.members.length || team.members}</p>
        {profile.members.map((member) => (
          <div key={`${member.name}-${member.note}`} className="mt-2 flex items-center justify-between gap-2 border-b-[0.5px] border-[#27272A] py-2">
            <div>
              <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">{member.name}</p>
              <p className="font-sans text-[12px] uppercase text-[#71717B]">{member.role}{member.note ? ` · ${member.note}` : ""}</p>
            </div>
            <span className="rounded-full bg-[#032E15] px-2 py-1 font-sans text-[12px] uppercase text-[#05DF72]">{member.status}</span>
          </div>
        ))}
        <p className="mt-4 font-sans text-[12px] uppercase text-[#71717B]">Module access</p>
        <Detail label="Modules" value={profile.moduleAccess || team.modules} />
        <Detail label="Dashboards" value={profile.dashboards || team.dashboards} />
        {profile.mobile ? <Detail label="Mobile app" value={profile.mobile} /> : null}
        {profile.custom.length ? (
          <>
            <p className="mt-4 font-sans text-[12px] uppercase text-[#CAC897]">Custom access · overrides the role defaults</p>
            {profile.custom.map((item) => <Detail key={item.label} label={item.label} value={item.detail} />)}
          </>
        ) : null}
        {isAdmin ? (
          <>
            <div className="mt-4 grid gap-2">
              <input className={fieldClass} placeholder="Member name" value={memberName} onChange={(event) => onName(event.target.value)} />
              <input className={fieldClass} placeholder="Role" value={memberRole} onChange={(event) => onRole(event.target.value)} />
              <input className={fieldClass} placeholder="Note" value={memberNote} onChange={(event) => onNote(event.target.value)} />
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={onAdd} className="rounded-lg bg-[#3A3A3C] px-3 py-2 font-sans text-[12px] uppercase text-[#E4E4E7]">Add member</button>
              <button type="button" onClick={onEdit} className="rounded-lg bg-white px-3 py-2 font-sans text-[12px] uppercase text-black">Edit team</button>
            </div>
          </>
        ) : null}
      </SheetContent>
    </Dialog>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid grid-cols-[120px_1fr] gap-3 border-b-[0.5px] border-[#27272A] py-2 font-sans text-[12px] uppercase">
      <span className="text-[#71717B]">{label}</span>
      <span className="text-right text-[#E4E4E7]">{value}</span>
    </div>
  );
}

function Stat({ value, label, caption, icon }: { value: number; label: string; caption: string; icon: StatIconName }) {
  return <DashboardStatCell icon={icon} title={caption} value={String(value)} meta={label} />;
}

function Select({ label, hint, value, options, onChange }: { label: string; hint?: string; value: string; options: string[]; onChange: (value: string) => void }) {
  return (
    <label className="mb-4 block font-sans text-[12px] uppercase tracking-[0.08em] text-[#71717B]">
      {label}
      <select className={`${fieldClass} mt-2`} value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map((option) => <option key={option}>{option}</option>)}
      </select>
      {hint ? <span className="mt-1 block text-[#6E6E73]">{hint}</span> : null}
    </label>
  );
}
