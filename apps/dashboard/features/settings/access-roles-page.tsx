"use client";

import * as React from "react";
import { Dialog, DialogContent } from "@dark-horse-safety/ui";
import { toastApiError, toastError, toastSuccess } from "@/lib/toast";
import { settingsApi, type AccessRole, type AccessRoleInput } from "@/lib/settings-api";
import { AccessSectionLinks, AdminOnlyNote, fieldClass, labelClass, settingsPageClass, SettingsPanel, SettingsStatusBadge, useIsAdmin } from "./settings-frame";
import { FlashIcon } from "@hugeicons/core-free-icons";
import { Icon } from "@/features/dashboard/cockpit-ui";

const blank = (): AccessRoleInput => ({
  name: "",
  description: "",
  modules: "",
  dashboards: "",
  hidden: "SETTINGS, PERMISSIONS",
  accessLabel: "CUSTOM",
});

export function AccessRolesPage() {
  const isAdmin = useIsAdmin();
  const [items, setItems] = React.useState<AccessRole[]>([]);
  const [editing, setEditing] = React.useState<AccessRole | null>(null);
  const [creating, setCreating] = React.useState(false);
  const [form, setForm] = React.useState<AccessRoleInput>(blank());

  const load = React.useCallback(() => {
    void settingsApi.accessRoles().then((res) => setItems(res.data.items)).catch(toastApiError);
  }, []);

  React.useEffect(() => { load(); }, [load]);

  function openEdit(role: AccessRole) {
    setCreating(false);
    setEditing(role);
    setForm({
      name: role.name,
      description: role.description,
      modules: role.modules,
      dashboards: role.dashboards,
      hidden: role.hidden,
      accessLabel: role.accessLabel,
    });
  }

  function openCreate() {
    setEditing(null);
    setForm(blank());
    setCreating(true);
  }

  async function save() {
    if (!form.name.trim() || !form.description.trim() || !form.modules.trim()) {
      toastError("Name, description and modules are required");
      return;
    }
    try {
      const res = editing
        ? await settingsApi.saveAccessRole(editing.code, form)
        : await settingsApi.createAccessRole(form);
      setItems(res.data.items);
      setEditing(null);
      setCreating(false);
      toastSuccess(editing ? "Role saved" : "Role created");
    } catch (error) {
      toastApiError(error);
    }
  }

  return (
    <div className={settingsPageClass}>
      <AdminOnlyNote />
      <div className="flex items-end justify-between gap-3">
        <AccessSectionLinks current="roles" />
        {isAdmin ? <button type="button" onClick={openCreate} className="rounded-lg bg-white px-4 py-2 text-[12px] font-[590] uppercase text-black">New role</button> : null}
      </div>

      <div className="grid gap-3 lg:grid-cols-3">
        {items.map((role) => (
          <SettingsPanel key={role.id} className="flex flex-col gap-3 p-4">
            <div className="flex items-start justify-between gap-2">
              <p className="font-sans text-[14px] font-[590] uppercase text-[#E4E4E7]">{role.name}</p>
              <SettingsStatusBadge value={role.kind} variant={role.kind === "CUSTOM" ? "warning" : "success"} />
            </div>
            <p className="font-sans text-[12px] uppercase leading-relaxed text-[#E4E4E7]">{role.description}</p>
            <div className="grid grid-cols-2 gap-2 font-sans text-[12px] uppercase text-[#71717B]">
              <span>Users</span><span className="text-right text-[#E4E4E7]">{role.users}</span>
              <span>Modules</span><span className="text-right text-[#E4E4E7]">{role.modules}</span>
              <span>Access</span><span className="text-right text-[#E4E4E7]">{role.accessLabel}</span>
            </div>
            {isAdmin ? <button type="button" onClick={() => openEdit(role)} className="mt-auto rounded-lg bg-[#3A3A3C] px-3 py-2 font-sans text-[12px] uppercase text-[#E4E4E7]">Edit role</button> : null}
          </SettingsPanel>
        ))}
        {isAdmin ? (
          <SettingsPanel className="flex flex-col gap-3 p-4">
            <div className="flex items-start justify-between gap-2">
              <p className="font-sans text-[14px] font-[590] uppercase text-[#E4E4E7]">Custom role</p>
              <span className="rounded-full bg-[#352E1B] px-2 py-0.5 font-sans text-[12px] uppercase text-[#CAC897]">Custom</span>
            </div>
            <p className="font-sans text-[12px] uppercase leading-relaxed text-[#E4E4E7]">Build a role from scratch</p>
            <div className="grid grid-cols-2 gap-2 font-sans text-[12px] uppercase text-[#71717B]">
              <span>Users</span><span className="text-right text-[#E4E4E7]">0</span>
              <span>Modules</span><span className="text-right text-[#E4E4E7]">Choose modules</span>
              <span>Access</span><span className="text-right text-[#E4E4E7]">Custom</span>
            </div>
            <button type="button" onClick={openCreate} className="mt-auto rounded-lg bg-[#3A3A3C] px-3 py-2 font-sans text-[12px] uppercase text-[#E4E4E7]">Create role</button>
          </SettingsPanel>
        ) : null}
      </div>

      {editing || creating ? (
        <Dialog open onOpenChange={(open) => !open && (setEditing(null), setCreating(false))}>
          <DialogContent label={editing ? "Edit role" : "New role"} className="max-w-lg rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] p-5">
            <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>{editing ? "Edit role" : "New role"}</h3>
            <div className="mt-4 grid gap-3">
              <label className={labelClass}>Name<input className={`${fieldClass} mt-1`} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
              <label className={labelClass}>Description<input className={`${fieldClass} mt-1`} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} /></label>
              <label className={labelClass}>Modules<input className={`${fieldClass} mt-1`} value={form.modules} onChange={(event) => setForm({ ...form, modules: event.target.value })} /></label>
              <label className={labelClass}>Dashboards<input className={`${fieldClass} mt-1`} value={form.dashboards} onChange={(event) => setForm({ ...form, dashboards: event.target.value })} /></label>
              <label className={labelClass}>Hidden<input className={`${fieldClass} mt-1`} value={form.hidden} onChange={(event) => setForm({ ...form, hidden: event.target.value })} /></label>
              <label className={labelClass}>Access<input className={`${fieldClass} mt-1`} value={form.accessLabel} onChange={(event) => setForm({ ...form, accessLabel: event.target.value })} /></label>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => { setEditing(null); setCreating(false); }} className="rounded-lg border-[0.5px] border-[#27272A] px-4 py-2 text-[12px] uppercase text-[#E4E4E7]">Cancel</button>
              <button type="button" onClick={() => void save()} className="rounded-lg bg-white px-4 py-2 text-[12px] font-[590] uppercase text-black">{editing ? "Save role" : "Create role"}</button>
            </div>
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}
