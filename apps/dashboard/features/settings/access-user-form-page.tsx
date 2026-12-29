"use client";

import * as React from "react";
import { Dialog, DialogContent } from "@dark-horse-safety/ui";
import { useRouter } from "next/navigation";
import { toastApiError, toastError, toastSuccess } from "@/lib/toast";
import { settingsApi, type AccessUserDetail, type AccessUserInput } from "@/lib/settings-api";
import { AdminOnlyNote, fieldClass, labelClass, LockedFields, settingsPageClass, SettingsPanel, SettingsStatusBadge, useIsAdmin } from "./settings-frame";
import { FlashIcon } from "@hugeicons/core-free-icons";
import { Icon } from "@/features/dashboard/cockpit-ui";

const ROLES = ["ADMIN", "SUPERVISOR", "TECHNICIAN", "DISPATCHER", "BILLING"];
const REGIONS = ["MIDLAND", "ODESSA", "PECOS", "HQ"];
const MODULES = ["OPS", "HR", "FLEET", "SAFETY"];

const blank = (): AccessUserInput => ({
  name: "",
  email: "",
  phone: "",
  role: "SUPERVISOR",
  team: "CREW A",
  region: "MIDLAND",
  mobileEnabled: true,
  adminAccess: false,
  modules: [...MODULES],
});

export function AccessUserFormPage({ userId }: { userId?: string }) {
  const isAdmin = useIsAdmin();
  const editing = Boolean(userId);
  const router = useRouter();
  const [form, setForm] = React.useState<AccessUserInput>(blank());
  const [teams, setTeams] = React.useState<string[]>(["CREW A"]);
  const [ready, setReady] = React.useState(!editing);
  const [sentTo, setSentTo] = React.useState<string | null>(null);
  const [detail, setDetail] = React.useState<AccessUserDetail | null>(null);

  React.useEffect(() => {
    void settingsApi.accessTeams({}).then((res) => setTeams(res.data.items.map((team) => team.name))).catch(toastApiError);
    if (!userId) return;
    void settingsApi.accessUser(userId).then((res) => {
      const row = res.data;
      setDetail(row);
      setForm({
        name: row.name,
        email: row.email,
        phone: row.phone,
        role: row.role,
        team: row.team,
        region: row.region,
        mobileEnabled: row.mobileEnabled,
        adminAccess: row.adminAccess,
        modules: row.modules,
      });
      setReady(true);
    }).catch(toastApiError);
  }, [userId]);

  function set<K extends keyof AccessUserInput>(key: K, value: AccessUserInput[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function toggleModule(module: string) {
    setForm((current) => ({
      ...current,
      modules: current.modules.includes(module) ? current.modules.filter((item) => item !== module) : [...current.modules, module],
    }));
  }

  async function save() {
    if (!form.name.trim() || !form.email.trim() || !form.phone.trim()) {
      toastError("Name, email and phone are required");
      return;
    }
    try {
      if (userId) {
        await settingsApi.updateAccessUser(userId, form);
        toastSuccess("User saved");
        router.push("/settings/access-control/users");
      } else {
        const created = await settingsApi.createAccessUser(form);
        setSentTo(created.data.email);
      }
    } catch (error) {
      toastApiError(error);
    }
  }

  if (!ready) return null;

  return (
    <div className={settingsPageClass}>
      <AdminOnlyNote />
      {detail ? (
        <div className="flex flex-wrap items-center gap-2 text-[12px] uppercase text-[#71717B]">
          <SettingsStatusBadge value={detail.status} />
          <span>{[detail.role, detail.team, detail.lastLoginLabel && detail.lastLoginLabel !== "—" ? `Last login ${detail.lastLoginLabel}` : null].filter((v) => v && v !== "—").join(" · ")}</span>
        </div>
      ) : (
        <button type="button" onClick={() => router.push("/settings/access-control/users")} className="w-fit rounded-lg border-[0.5px] border-[#27272A] px-3 py-2 text-[12px] uppercase text-[#E4E4E7]">← Cancel</button>
      )}
      <div className={detail ? "grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_340px]" : ""}>
      <LockedFields locked={!isAdmin} className="space-y-5">
      <SettingsPanel className="p-5">
        <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>{detail ? "Identity" : "User details"}</h3>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <label className={labelClass}>Full name<input className={`${fieldClass} mt-1`} value={form.name} onChange={(event) => set("name", event.target.value)} /></label>
          <label className={labelClass}>Email<input className={`${fieldClass} mt-1 normal-case`} value={form.email} onChange={(event) => set("email", event.target.value)} /></label>
          <label className={labelClass}>Phone<input className={`${fieldClass} mt-1`} value={form.phone} onChange={(event) => set("phone", event.target.value)} /></label>
          <label className={labelClass}>Team
            <select className={`${fieldClass} mt-1`} value={form.team} onChange={(event) => set("team", event.target.value)}>
              {(teams.includes(form.team) ? teams : [form.team, ...teams]).map((team) => <option key={team}>{team}</option>)}
            </select>
          </label>
          <label className={labelClass}>Role
            <select className={`${fieldClass} mt-1`} value={form.role} onChange={(event) => set("role", event.target.value)}>
              {(ROLES.includes(form.role) ? ROLES : [form.role, ...ROLES]).map((role) => <option key={role}>{role}</option>)}
            </select>
          </label>
          <label className={labelClass}>Region
            <select className={`${fieldClass} mt-1`} value={form.region} onChange={(event) => set("region", event.target.value)}>
              {(REGIONS.includes(form.region) ? REGIONS : [form.region, ...REGIONS]).map((region) => <option key={region}>{region}</option>)}
            </select>
          </label>
        </div>
      </SettingsPanel>
      <SettingsPanel className="p-5">
        <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>{detail ? "Access · role, modules and permissions" : "Access"}</h3>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <label className={labelClass}>Mobile app access
            <select className={`${fieldClass} mt-1`} value={form.mobileEnabled ? "ENABLED" : "DISABLED"} onChange={(event) => set("mobileEnabled", event.target.value === "ENABLED")}>
              <option value="ENABLED">ENABLED</option>
              <option value="DISABLED">DISABLED</option>
            </select>
          </label>
          <label className={labelClass}>Admin access
            <input className={`${fieldClass} mt-1`} value={form.role === "ADMIN" || form.adminAccess ? "YES" : "NO"} readOnly />
          </label>
        </div>
        <p className={`${labelClass} mt-4`}>Modules</p>
        <div className="flex flex-wrap gap-2">
          {MODULES.map((module) => {
            const on = form.modules.includes(module);
            return (
              <button key={module} type="button" onClick={() => toggleModule(module)} className={`rounded-full px-3 py-1 font-sans text-[12px] uppercase ${on ? "bg-[#3A3A3C] text-white" : "border-[0.5px] border-[#27272A] text-[#71717B]"}`}>
                {module} {on ? "▾" : ""}
              </button>
            );
          })}
        </div>
      </SettingsPanel>
      <div className={`${detail || !isAdmin ? "hidden" : "flex"} justify-end gap-2`}>
        <button type="button" onClick={() => router.push("/settings/access-control/users")} className="rounded-lg border-[0.5px] border-[#27272A] px-4 py-2 text-[12px] uppercase text-[#E4E4E7]">Cancel</button>
        <button type="button" onClick={() => void save()} className="rounded-lg bg-white px-4 py-2 text-[12px] font-[590] uppercase text-black">{editing ? "Save changes" : "Add user"}</button>
      </div>
      </LockedFields>
      {detail ? (
        <div className="space-y-5">
          <SettingsPanel className="p-5">
            <p className="mb-2 text-[12px] uppercase text-[#71717B]">Status</p>
            {([["Account", detail.status], ["Invite", detail.inviteStatus], ["MFA", detail.mfa]] as const).map(([label, value]) => (
              <div key={label} className="flex items-center justify-between border-b-[0.5px] border-[#27272A] py-2 last:border-0">
                <span className="text-[12px] uppercase text-[#A1A1AA]">{label}</span>
                <SettingsStatusBadge value={value} />
              </div>
            ))}
          </SettingsPanel>
          <SettingsPanel className="space-y-2 p-5">
            <p className="mb-2 text-[13px] uppercase text-[#E4E4E7]">Actions</p>
            {isAdmin ? <button type="button" onClick={() => void save()} className="w-full rounded-lg bg-white px-4 py-2 text-[12px] font-[590] uppercase text-black">Save user</button> : null}
            {isAdmin ? <button type="button" onClick={() => void settingsApi.resetAccessPassword(detail.id).then((res) => toastSuccess(res.data.message)).catch(toastApiError)} className="w-full rounded-lg border-[0.5px] border-[#3F3F46] px-4 py-2 text-[12px] uppercase text-[#E4E4E7]">Log password reset</button> : null}
            <button type="button" onClick={() => router.push(`/settings/access-control/preview?role=${encodeURIComponent(detail.role)}`)} className="w-full rounded-lg border-[0.5px] border-[#3F3F46] px-4 py-2 text-[12px] uppercase text-[#E4E4E7]">Preview as role</button>
            {isAdmin && detail.status !== "SUSPENDED" && detail.status !== "DEACTIVATED" ? (
              <button type="button" onClick={() => void settingsApi.deactivateAccessUser(detail.id).then((res) => { toastSuccess("User deactivated"); setDetail({ ...detail, status: res.data.status }); }).catch(toastApiError)} className="w-full rounded-lg border-[0.5px] border-[#82181A] px-4 py-2 text-[12px] uppercase text-[#FF6467]">Deactivate</button>
            ) : null}
          </SettingsPanel>
        </div>
      ) : null}
      </div>
      {sentTo ? (
        <Dialog open onOpenChange={(open) => !open && router.push("/settings/access-control/users")}>
          <DialogContent label="User added" className="max-w-md rounded-lg border-[0.5px] border-[#27272A] bg-[#27272A] p-5">
            <p className="text-[#4ADE80]">✓</p>
            <p className="mt-3 font-sans text-[13px] font-[590] uppercase tracking-[0.06em] text-[#E4E4E7]">User added</p>
            <p className="mt-3 font-sans text-[12px] uppercase leading-relaxed text-[#E4E4E7]">
              No invite was emailed to {sentTo}: invite email isn&apos;t set up yet.
            </p>
            <div className="mt-4 flex justify-end border-t-[0.5px] border-[#27272A] pt-4">
              <button type="button" onClick={() => router.push("/settings/access-control/users")} className="rounded-full bg-white px-4 py-2 font-sans text-[12px] font-[590] uppercase text-black">Done</button>
            </div>
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}
