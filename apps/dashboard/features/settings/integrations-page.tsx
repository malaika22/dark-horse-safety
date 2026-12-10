"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toastApiError } from "@/lib/toast";
import { settingsApi, type DataIntegration } from "@/lib/settings-api";
import { SettingsPanel, settingsPageClass } from "./settings-frame";

export function IntegrationsPage() {
  const router = useRouter();
  const [items, setItems] = React.useState<DataIntegration[]>([]);

  React.useEffect(() => {
    void settingsApi.dataIntegrations().then((res) => setItems(res.data.items)).catch(toastApiError);
  }, []);

  return (
    <div className={settingsPageClass}>
      <SettingsPanel className="p-4">
        <p className="font-sans text-[13px] font-[590] uppercase text-[#E4E4E7]">Data integrations</p>
        {items.map((row) => (
          <div key={row.id} className="mt-4 flex items-center justify-between gap-4 border-b-[0.5px] border-[#27272A] pb-4">
            <div>
              <p className="font-sans text-[13px] font-[590] uppercase text-[#E4E4E7]">{row.name}</p>
              <p className="mt-1 max-w-xl font-sans text-[12px] uppercase leading-relaxed text-[#71717B]">{row.summary}</p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <span className={`rounded-full px-2 py-1 font-sans text-[12px] uppercase ${row.badge === "LIVE" ? "bg-[#032E15] text-[#05DF72]" : "bg-[#3A3A3C] text-[#E4E4E7]"}`}>{row.badge}</span>
              <button type="button" onClick={() => router.push(row.href)} className="rounded-lg bg-[#3A3A3C] px-3 py-2 font-sans text-[12px] uppercase text-[#E4E4E7]">
                {row.actionLabel}{row.actionLabel === "EXPORT SETTINGS" ? " →" : ""}
              </button>
            </div>
          </div>
        ))}
      </SettingsPanel>
    </div>
  );
}
