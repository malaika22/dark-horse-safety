"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { cn } from "@dark-horse-safety/ui";
import { toastApiError } from "@/lib/toast";
import { settingsApi, type AccessRole } from "@/lib/settings-api";
import { SettingsPanel, settingsPageClass } from "./settings-frame";
import { FlashIcon } from "@hugeicons/core-free-icons";
import { Icon } from "@/features/dashboard/cockpit-ui";

export function AccessPreviewPage() {
  const router = useRouter();
  const params = useSearchParams();
  const requested = (params.get("role") || "SUPERVISOR").toUpperCase();
  const [roles, setRoles] = React.useState<AccessRole[]>([]);
  const [selected, setSelected] = React.useState(requested);

  React.useEffect(() => {
    void settingsApi.accessRoles().then((res) => {
      setRoles(res.data.items);
      setSelected((current) => res.data.items.some((role) => role.name === current) ? current : (res.data.items[0]?.name ?? current));
    }).catch(toastApiError);
  }, []);

  React.useEffect(() => { setSelected(requested); }, [requested]);

  const role = roles.find((item) => item.name === selected) ?? roles[0];

  return (
    <div className={settingsPageClass}>
      <div className="flex justify-end">
        <button type="button" onClick={() => router.push("/settings/access-control/users")} className="rounded-lg bg-white px-4 py-2 text-[12px] font-[590] uppercase text-black">Exit preview</button>
      </div>

      <div className="rounded-lg border-[0.5px] border-[#27272A] bg-[#27272A] px-4 py-3 font-sans text-[12px] uppercase tracking-[0.04em] text-[#E4E4E7]">
        ! Preview mode — you are viewing the app as a {role?.name ?? selected}. Admin-only screens and actions are hidden.
      </div>

      <div className="grid gap-3 lg:grid-cols-[1.4fr_1fr]">
        <SettingsPanel className="p-4">
          <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Preview as</h3>
          <div className="mt-3 flex flex-wrap gap-2">
            {(roles.length ? roles : [{ id: selected, name: selected }]).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setSelected(item.name)}
                className={cn("rounded-full px-3 py-1 font-sans text-[12px] uppercase", item.name === (role?.name ?? selected) ? "bg-white text-black" : "bg-[#3A3A3C] text-[#E4E4E7]")}
              >
                {item.name}
              </button>
            ))}
          </div>
        </SettingsPanel>
        <SettingsPanel className="p-4">
          <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Note</h3>
          <p className="mt-3 font-sans text-[12px] uppercase leading-relaxed text-[#E4E4E7]">
            Preview shows the app exactly as this role sees it — hidden modules, disabled actions, and role-limited dashboards. No changes are made while previewing.
          </p>
          <button type="button" onClick={() => router.push("/settings/access-control/users")} className="mt-4 rounded-lg bg-[#3A3A3C] px-3 py-2 font-sans text-[12px] uppercase text-[#E4E4E7]">Exit preview</button>
        </SettingsPanel>
      </div>

      {role ? (
        <SettingsPanel className="p-4">
          <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Visible to {role.name}</h3>
          <div className="mt-4 grid grid-cols-[140px_1fr] gap-y-3 font-sans text-[12px] uppercase">
            <span className="text-[#71717B]">Modules</span><span className="text-right text-[#E4E4E7]">{role.modules}</span>
            <span className="text-[#71717B]">Dashboards</span><span className="text-right text-[#E4E4E7]">{role.dashboards}</span>
            <span className="text-[#71717B]">Hidden</span><span className="text-right text-[#E4E4E7]">{role.hidden}</span>
          </div>
        </SettingsPanel>
      ) : null}
    </div>
  );
}
