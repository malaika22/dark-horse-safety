"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toastApiError } from "@/lib/toast";
import { settingsApi, type DataIntegration } from "@/lib/settings-api";
import { SettingsPanel, SettingsStatusBadge, settingsPageClass } from "./settings-frame";
import { FlashIcon } from "@hugeicons/core-free-icons";
import { Icon } from "@/features/dashboard/cockpit-ui";

export function IntegrationsPage() {
  const router = useRouter();
  const [items, setItems] = React.useState<DataIntegration[]>([]);

  React.useEffect(() => {
    void settingsApi.dataIntegrations().then((res) => setItems(res.data.items)).catch(toastApiError);
  }, []);

  return (
    <div className={settingsPageClass}>
      <SettingsPanel className="p-4">
        <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Data integrations</h3>
        {items.map((row) => (
          <div key={row.id} className="mt-4 flex items-center justify-between gap-4 border-b-[0.5px] border-[#27272A] pb-4">
            <div>
              <p className="font-sans text-[13px] font-[590] uppercase text-[#E4E4E7]">{row.name}</p>
              <p className="mt-1 max-w-xl font-sans text-[12px] uppercase leading-relaxed text-[#71717B]">{row.summary}</p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <SettingsStatusBadge value={row.badge} variant={row.badge === "LIVE" ? "success" : "neutral"} />
              {row.badge === "NOT CONNECTED" ? null : (
                <button type="button" onClick={() => router.push(row.href)} className="rounded-lg bg-[#3A3A3C] px-3 py-2 font-sans text-[12px] uppercase text-[#E4E4E7]">
                  {row.actionLabel}{row.actionLabel === "EXPORT SETTINGS" ? " →" : ""}
                </button>
              )}
            </div>
          </div>
        ))}
      </SettingsPanel>
    </div>
  );
}
