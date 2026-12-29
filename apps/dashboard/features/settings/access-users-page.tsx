"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { cn, DashboardDataTable, DashboardMenuPopover, DashboardRowActionMenu, DashboardTablePrimaryCell, Dialog, DialogContent, SheetContent, type DashboardDataTableColumn, type DashboardMenuItem, DashboardStatCell, DashboardStatGrid, DashboardStatRow } from "@dark-horse-safety/ui";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { settingsApi, type AccessUser, type AccessUsersPage } from "@/lib/settings-api";
import { AccessSectionLinks, AdminOnlyNote, fieldClass, labelClass, settingsPageClass, SettingsPanel, SettingsStatusBadge, useIsAdmin } from "./settings-frame";
import { useUrlSearch } from "@/lib/use-url-search";
import { FlashIcon } from "@hugeicons/core-free-icons";
import { Icon } from "@/features/dashboard/cockpit-ui";

const SORTS = [
  { value: "RECENT", label: "Recent" },
  { value: "NAME", label: "Name" },
  { value: "ROLE", label: "Role" },
  { value: "LAST_LOGIN", label: "Last login" },
  { value: "STATUS", label: "Status" },
];

const emptyFilters = { role: "ALL", team: "ALL", status: "ALL", mfa: "ALL", mobile: "ALL" };

export function AccessUsersPage() {
  const isAdmin = useIsAdmin();
  const router = useRouter();
  const [query, setQuery] = useUrlSearch();
  const [filters, setFilters] = React.useState(emptyFilters);
  const [draft, setDraft] = React.useState(emptyFilters);
  const [sort, setSort] = React.useState("RECENT");
  const [page, setPage] = React.useState(1);
  const [data, setData] = React.useState<AccessUsersPage | null>(null);
  const [sortOpen, setSortOpen] = React.useState(false);
  const sortRef = React.useRef<HTMLButtonElement>(null);
  const [filterOpen, setFilterOpen] = React.useState(false);
  const [resetUser, setResetUser] = React.useState<AccessUser | null>(null);
  const [deactivateUser, setDeactivateUser] = React.useState<AccessUser | null>(null);
  const [reactivateUser, setReactivateUser] = React.useState<AccessUser | null>(null);
  const [reactivateReason, setReactivateReason] = React.useState("RETURNED FROM LEAVE");
  const [resentEmail, setResentEmail] = React.useState<string | null>(null);
  const [reason, setReason] = React.useState("");

  const load = React.useCallback((nextPage = page) => {
    void settingsApi.accessUsers({
      q: query || undefined,
      role: filters.role === "ALL" ? undefined : filters.role,
      team: filters.team === "ALL" ? undefined : filters.team,
      status: filters.status === "ALL" ? undefined : filters.status,
      mfa: filters.mfa === "ALL" ? undefined : filters.mfa,
      mobile: filters.mobile === "ALL" ? undefined : filters.mobile,
      page: String(nextPage),
      sort,
    }).then((res) => setData(res.data)).catch(toastApiError);
  }, [filters, page, query, sort]);

  React.useEffect(() => { load(page); }, [load, page]);

  const summary = data?.summary;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const from = data && data.total ? (data.page - 1) * data.pageSize + 1 : 0;
  const to = data ? Math.min(data.page * data.pageSize, data.total) : 0;
  const filtersOn = Object.values(filters).some((value) => value !== "ALL");

  async function exportCsv() {
    try {
      const res = await settingsApi.accessUsers({
        q: query || undefined,
        role: filters.role === "ALL" ? undefined : filters.role,
        team: filters.team === "ALL" ? undefined : filters.team,
        status: filters.status === "ALL" ? undefined : filters.status,
        mfa: filters.mfa === "ALL" ? undefined : filters.mfa,
        mobile: filters.mobile === "ALL" ? undefined : filters.mobile,
        page: "1",
        sort,
        pageSize: "100",
      });
      const header = "Name,Email,Role,Team,Phone,Last login,Mobile,MFA,Admin,Invite,Status";
      const lines = res.data.items.map((row) => [row.name, row.email, row.role, row.team, row.phone, row.lastLoginLabel, row.mobileLabel, row.mfa, row.adminAccess ? "YES" : "NO", row.inviteStatus, row.status].join(","));
      const blob = new Blob([[header, ...lines].join("\n")], { type: "text/csv" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "access-users.csv";
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      toastApiError(error);
    }
  }

  function run(action: Promise<{ data: unknown }>, fallback: string) {
    void action.then((res) => {
      const payload = res.data;
      const message = payload && typeof payload === "object" && "message" in payload && typeof payload.message === "string" ? payload.message : fallback;
      toastSuccess(message);
      load(page);
    }).catch(toastApiError);
  }

  return (
    <div className={settingsPageClass}>
      <AdminOnlyNote />
      <div className="flex items-end justify-between gap-3">
        <AccessSectionLinks current="users" />
        {isAdmin ? <Link href="/settings/access-control/users/invite" className="rounded-lg bg-white px-4 py-2 text-[12px] font-[590] uppercase text-black">Invite user</Link> : null}
      </div>

      {summary ? (
        <DashboardStatGrid><DashboardStatRow columns={5}>
          <Stat icon="lightning" value={summary.total} label="All roles" caption="Total users" />
          <Stat icon="document" value={summary.active} label={`${summary.online} online now`} caption="Active" />
          <Stat icon="time" value={summary.invited} label={summary.invitedName || "None"} caption="Invited" />
          <Stat icon="alert" value={summary.suspended} label={summary.suspendedName || "None"} caption="Suspended" />
          <Stat icon="folder" value={summary.admins} label={summary.adminName || "None"} caption="Admins" />
        </DashboardStatRow></DashboardStatGrid>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <input value={query} onChange={(event) => { setPage(1); setQuery(event.target.value); }} placeholder="Search users, email or role" className={`${fieldClass} max-w-sm`} />
        <button type="button" onClick={() => { setDraft(filters); setFilterOpen(true); }} className="inline-flex h-10 items-center rounded-lg border-[0.5px] border-[#27272A] px-3 text-[12px] uppercase text-[#E4E4E7]">Filter {filtersOn ? "✓" : ""}</button>
        <div className="relative ml-auto">
          <button ref={sortRef} type="button" onClick={() => setSortOpen((open) => !open)} className="inline-flex h-10 items-center rounded-lg border-[0.5px] border-[#27272A] px-3 text-[12px] uppercase text-[#E4E4E7]">Sort: {SORTS.find((item) => item.value === sort)?.label}</button>
          <DashboardMenuPopover open={sortOpen} onClose={() => setSortOpen(false)} anchorRef={sortRef} items={[]} className="w-48 rounded-lg bg-[#18181B] px-0 py-1">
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
          { label: `Active · ${summary?.active ?? 0}`, status: "ACTIVE" },
          { label: `Invited · ${summary?.invited ?? 0}`, status: "INVITED" },
          { label: `Suspended · ${summary?.suspended ?? 0}`, status: "SUSPENDED" },
          { label: "All", status: "ALL" },
        ].map((chip) => (
          <button key={chip.status} type="button" onClick={() => { setPage(1); setFilters({ ...filters, status: chip.status, role: chip.status === "ALL" ? "ALL" : filters.role }); }} className={cn("rounded-full border-[0.5px] px-3 py-1 font-sans text-[12px] uppercase", filters.status === chip.status ? "border-white text-white" : "border-[#27272A] text-[#71717B]")}>
            {chip.label}
          </button>
        ))}
      </div>

      <SettingsPanel>
        <DashboardDataTable
          embedded
          packed
          onRowClick={(row) => router.push(`/settings/access-control/users/${row.id}`)}
          rowHref={(row) => `/settings/access-control/users/${row.id}`}
          columns={userColumns({
            onReset: (row) => setResetUser(row),
            onDeactivate: (row) => { setReason(""); setDeactivateUser(row); },
            onReactivate: (row) => { setReactivateReason("RETURNED FROM LEAVE"); setReactivateUser(row); },
            onResend: (row) => {
              void settingsApi.resendAccessInvite(row.id).then((res) => {
                setResentEmail(res.data.email);
                load(page);
              }).catch(toastApiError);
            },
            onDelete: () => load(page),
          })}
          rows={data?.items ?? []}
          getRowId={(row) => row.id}
          emptyMessage="No users match these filters."
        />
        <p className="px-4 py-3 font-sans text-[12px] uppercase tracking-[0.06em] text-[#71717B]">Showing {from}–{to} of {data?.total ?? 0} users · page {data?.page ?? 1} of {pages}</p>
        <div className="flex justify-end gap-2 px-4 pb-4">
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
            <Select label="Role" hint="Admin · supervisor · technician · dispatcher · billing." value={draft.role} options={["ALL", ...(data?.roles ?? [])]} onChange={(role) => setDraft({ ...draft, role })} />
            {data?.teams.length ? <Select label="Team" value={draft.team} options={["ALL", ...data.teams]} onChange={(team) => setDraft({ ...draft, team })} /> : null}
            <Select label="Status" hint="Active · invited · suspended." value={draft.status} options={["ALL", "ACTIVE", "INVITED", "SUSPENDED"]} onChange={(status) => setDraft({ ...draft, status })} />
            <Select label="MFA" hint="Off · pending." value={draft.mfa} options={["ALL", "OFF", "PENDING"]} onChange={(mfa) => setDraft({ ...draft, mfa })} />
            <Select label="Mobile app" hint="Enabled · disabled." value={draft.mobile} options={["ALL", "ENABLED", "DISABLED"]} onChange={(mobile) => setDraft({ ...draft, mobile })} />
            <div className="mt-auto flex justify-end gap-2">
              <button type="button" onClick={() => setFilterOpen(false)} className="rounded-lg border-[0.5px] border-[#27272A] px-4 py-2 text-[12px] uppercase text-[#E4E4E7]">Close</button>
              <button type="button" onClick={() => setDraft(emptyFilters)} className="rounded-lg border-[0.5px] border-[#27272A] px-4 py-2 text-[12px] uppercase text-[#E4E4E7]">Clear all</button>
              <button type="button" onClick={() => { setFilters(draft); setPage(1); setFilterOpen(false); }} className="rounded-lg bg-white px-4 py-2 text-[12px] font-[590] uppercase text-black">Apply</button>
            </div>
          </SheetContent>
        </Dialog>
      ) : null}

      {resetUser ? (
        <Dialog open onOpenChange={(open) => !open && setResetUser(null)}>
          <DialogContent label="Reset password?" className="max-w-md rounded-lg border-[0.5px] border-[#27272A] bg-[#27272A] p-5">
            <p className="font-sans text-[13px] font-[590] uppercase tracking-[0.06em] text-[#E4E4E7]">Reset password?</p>
            <p className="mt-3 font-sans text-[12px] uppercase leading-relaxed text-[#E4E4E7]">
              Log a password reset for {resetUser.email}. No reset email or link is sent from here yet.
            </p>
            <div className="mt-4 flex justify-end gap-3 border-t-[0.5px] border-[#27272A] pt-4">
              <button type="button" onClick={() => setResetUser(null)} className="px-3 py-2 font-sans text-[12px] uppercase text-[#E4E4E7]">Cancel</button>
              <button
                type="button"
                onClick={() => {
                  const user = resetUser;
                  setResetUser(null);
                  run(settingsApi.resetAccessPassword(user.id), "Reset logged · nothing emailed");
                }}
                className="rounded-full bg-white px-4 py-2 font-sans text-[12px] font-[590] uppercase text-black"
              >
                Log reset
              </button>
            </div>
          </DialogContent>
        </Dialog>
      ) : null}

      {resentEmail ? (
        <Dialog open onOpenChange={(open) => !open && setResentEmail(null)}>
          <DialogContent label="Invite pending" className="max-w-sm rounded-lg border-[0.5px] border-[#27272A] bg-[#27272A] p-6 text-center">
            <p className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-[#3A3A3C] text-[#4ADE80]">✓</p>
            <p className="mt-4 font-sans text-[16px] font-[590] uppercase text-[#E4E4E7]">Invite pending</p>
            <p className="mt-2 font-sans text-[12px] uppercase leading-relaxed text-[#E4E4E7]">Nothing was emailed to {resentEmail}: invite email isn&apos;t set up yet.</p>
            <button type="button" onClick={() => setResentEmail(null)} className="mt-5 w-full rounded-lg bg-white px-4 py-2 font-sans text-[12px] font-[590] uppercase text-black">Done</button>
          </DialogContent>
        </Dialog>
      ) : null}

      {reactivateUser ? (
        <Dialog open onOpenChange={(open) => !open && setReactivateUser(null)}>
          <DialogContent label={`Reactivate ${reactivateUser.name}?`} className="max-w-md rounded-lg border-[0.5px] border-[#27272A] bg-[#27272A] p-5">
            <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Reactivate {reactivateUser.name}?</h3>
            <p className="mt-2 font-sans text-[12px] uppercase text-[#E4E4E7]">{reactivateUser.role} · {reactivateUser.team} · {reactivateUser.lastLoginDetail}{reactivateUser.lastLoginDetail.includes("2026") ? "" : ", 2026"}</p>
            <p className="mt-2 font-sans text-[12px] uppercase leading-relaxed text-[#71717B]">Restores web and mobile sign-in. History is kept from before the suspension.</p>
            <label className={`${labelClass} mt-4`}>Reactivation reason (required)
              <select className={`${fieldClass} mt-1`} value={reactivateReason} onChange={(event) => setReactivateReason(event.target.value)}>
                {["RETURNED FROM LEAVE", "SUSPENSION LIFTED", "SEASONAL RETURN", "ROLE CHANGE"].map((option) => <option key={option}>{option}</option>)}
              </select>
            </label>
            <div className="mt-3 rounded-lg bg-[#3A3A3C] px-3 py-2">
              <p className="font-sans text-[12px] uppercase text-[#E4E4E7]">Will restore as: {reactivateUser.role} · {reactivateUser.team} · {reactivateUser.region}</p>
              <Link href={`/settings/access-control/users/${reactivateUser.id}`} className="mt-1 inline-block font-sans text-[12px] uppercase text-[#7DD3FC]">Change role after reactivating →</Link>
            </div>
            <p className="mt-2 font-sans text-[12px] uppercase text-[#71717B]">The reason is saved with the reactivation in the audit log</p>
            <div className="mt-4 flex justify-end gap-3 border-t-[0.5px] border-[#27272A] pt-4">
              <button type="button" onClick={() => setReactivateUser(null)} className="px-3 py-2 font-sans text-[12px] uppercase text-[#E4E4E7]">Cancel</button>
              <button type="button" onClick={() => { const user = reactivateUser; const note = reactivateReason; setReactivateUser(null); run(settingsApi.reactivateAccessUser(user.id, note), "User reactivated"); }} className="rounded-full bg-white px-4 py-2 font-sans text-[12px] font-[590] uppercase text-black">Reactivate user</button>
            </div>
          </DialogContent>
        </Dialog>
      ) : null}

      {deactivateUser ? (
        <Dialog open onOpenChange={(open) => !open && setDeactivateUser(null)}>
          <DialogContent label="Deactivate user?" className="max-w-md rounded-lg border-[0.5px] border-[#27272A] bg-[#27272A] p-5">
            <p className="font-sans text-[13px] font-[590] uppercase tracking-[0.06em] text-[#E4E4E7]">Deactivate user?</p>
            <p className="mt-3 font-sans text-[12px] uppercase leading-relaxed text-[#E4E4E7]">
              This revokes access immediately and signs them out of web and mobile. The user record and history are kept.
            </p>
            <p className="mt-4 rounded-lg bg-[#3A3A3C] px-3 py-2 font-sans text-[12px] uppercase text-[#E4E4E7]">
              {deactivateUser.name} · {deactivateUser.role} · {deactivateUser.team}
            </p>
            <label className={`${labelClass} mt-4`}>Reason (optional · logged)
              <input className={`${fieldClass} mt-1`} value={reason} placeholder="E.g. terminated · on leave · role change" onChange={(event) => setReason(event.target.value)} />
            </label>
            <p className="mt-2 font-sans text-[12px] uppercase tracking-[0.04em] text-[#71717B]">The reason is saved with the deactivation in the audit log</p>
            <div className="mt-4 flex justify-end gap-3 border-t-[0.5px] border-[#27272A] pt-4">
              <button type="button" onClick={() => setDeactivateUser(null)} className="px-3 py-2 font-sans text-[12px] uppercase text-[#E4E4E7]">Cancel</button>
              <button
                type="button"
                onClick={() => {
                  const user = deactivateUser;
                  const note = reason;
                  setDeactivateUser(null);
                  run(settingsApi.deactivateAccessUser(user.id, note), "User deactivated");
                }}
                className="rounded-full bg-[#E11D2E] px-4 py-2 font-sans text-[12px] font-[590] uppercase text-white"
              >
                Deactivate
              </button>
            </div>
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}

function userColumns(actions: {
  onReset: (row: AccessUser) => void;
  onDeactivate: (row: AccessUser) => void;
  onReactivate: (row: AccessUser) => void;
  onResend: (row: AccessUser) => void;
  onDelete: () => void;
}): DashboardDataTableColumn<AccessUser>[] {
  return [
    { id: "user", header: "User", width: "184px", cell: (row) => <DashboardTablePrimaryCell title={row.name} subtitle={row.email} className="max-w-none" /> },
    { id: "role", header: "Role", width: "110px", cell: (row) => row.role },
    { id: "team", header: "Team", width: "100px", cell: (row) => row.team },
    { id: "phone", header: "Phone", width: "120px", cell: (row) => row.phone },
    { id: "login", header: "Last login", width: "110px", cell: (row) => <DashboardTablePrimaryCell title={row.lastLoginLabel} subtitle={row.lastLoginDetail} className="max-w-none" /> },
    { id: "mobile", header: "Mobile", width: "110px", cell: (row) => <DashboardTablePrimaryCell title={row.mobileLabel} subtitle={row.mobileDetail} className="max-w-none" /> },
    { id: "mfa", header: "MFA", width: "64px", cell: (row) => <SettingsStatusBadge value={row.mfa} variant={row.mfa === "OFF" || row.mfa === "NO" ? "neutral" : undefined} /> },
    { id: "admin", header: "Admin", width: "64px", cell: (row) => <SettingsStatusBadge value={row.adminAccess ? "YES" : "NO"} variant={row.adminAccess ? "success" : "neutral"} /> },
    { id: "invite", header: "Invite", width: "116px", cell: (row) => <SettingsStatusBadge value={row.inviteStatus} /> },
    { id: "status", header: "Status", width: "100px", cell: (row) => <SettingsStatusBadge value={row.status} /> },
    {
      id: "actions",
      header: "",
      width: "56px",
      cell: (row) => (
        <UserActions
          row={row}
          onReset={() => actions.onReset(row)}
          onDeactivate={() => actions.onDeactivate(row)}
          onReactivate={() => actions.onReactivate(row)}
          onResend={() => actions.onResend(row)}
          onDelete={actions.onDelete}
        />
      ),
    },
  ];
}

function UserActions({ row, onReset, onDeactivate, onReactivate, onResend, onDelete }: { row: AccessUser; onReset: () => void; onDeactivate: () => void; onReactivate: () => void; onResend: () => void; onDelete: () => void }) {
  const router = useRouter();
  const isAdmin = useIsAdmin();
  const items: DashboardMenuItem[] = !isAdmin
    ? [{ id: "view", label: "View user", onSelect: () => router.push(`/settings/access-control/users/${row.id}`) }]
    : row.status === "SUSPENDED"
    ? [
        { id: "view", label: "View user", onSelect: () => router.push(`/settings/access-control/users/${row.id}`) },
        { id: "reactivate", label: "Reactivate", onSelect: onReactivate },
        { id: "delete", label: "Delete user", destructive: true, onSelect: () => void settingsApi.deleteAccessUser(row.id).then(() => { toastSuccess("User deleted"); onDelete(); }).catch(toastApiError) },
      ]
    : row.status === "INVITED"
      ? [
          { id: "edit", label: "Edit user", onSelect: () => router.push(`/settings/access-control/users/${row.id}`) },
          { id: "resend", label: "Reset invite to pending", onSelect: onResend },
          { id: "cancel", label: "Cancel invite", destructive: true, onSelect: () => void settingsApi.cancelAccessInvite(row.id).then(() => { toastSuccess("Invite cancelled"); onDelete(); }).catch(toastApiError) },
        ]
      : [
          { id: "edit", label: "Edit user", onSelect: () => router.push(`/settings/access-control/users/${row.id}`) },
          { id: "reset", label: "Log password reset", onSelect: onReset },
          { id: "preview", label: "Preview as user", onSelect: () => router.push(`/settings/access-control/preview?role=${encodeURIComponent(row.role)}`) },
          { id: "deactivate", label: "Deactivate", destructive: true, onSelect: onDeactivate },
        ];
  return <DashboardRowActionMenu items={items} />;
}

function Stat({ value, label, caption, icon }: { value: number; label: string; caption: string; icon: React.ComponentProps<typeof DashboardStatCell>["icon"] }) {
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
