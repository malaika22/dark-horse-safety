"use client";

import * as React from "react";
import { cn } from "@dark-horse-safety/ui";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { settingsApi, type ArchivedForm } from "@/lib/settings-api";
import { fieldClass, SettingsPanel } from "./settings-frame";
import { FormsShell } from "./forms-shell";

const WINDOWS = ["ACTIVE", "CURRENT", "FUTURE"];

export function FormArchivedPage() {
  const [query, setQuery] = React.useState("");
  const [windows, setWindows] = React.useState(WINDOWS);
  const [items, setItems] = React.useState<ArchivedForm[]>([]);

  const load = React.useCallback(() => {
    void settingsApi.archivedForms({ q: query || undefined, windows: windows.join(",") }).then((res) => setItems(res.data.items)).catch(toastApiError);
  }, [query, windows]);

  React.useEffect(() => { load(); }, [load]);

  function toggle(window: string) {
    setWindows((current) => current.includes(window) ? current.filter((item) => item !== window) : [...current, window]);
  }

  async function restore(id: string) {
    try {
      const res = await settingsApi.restoreArchivedForm(id);
      setItems(res.data.items);
      toastSuccess("Form restored to the library");
    } catch (error) {
      toastApiError(error);
    }
  }

  return (
    <FormsShell tab="archived">
      <div className="flex flex-wrap items-center gap-2">
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search critical dates" className={`${fieldClass} max-w-sm`} />
        <span className="ml-auto font-sans text-[12px] uppercase text-[#71717B]">Sort: notice start (nearest)</span>
      </div>
      <div className="flex flex-wrap gap-2">
        {WINDOWS.map((window) => (
          <button key={window} type="button" onClick={() => toggle(window)} className={cn("rounded-[8px] border-[0.5px] px-3 py-1 font-sans text-[12px] uppercase", windows.includes(window) ? "border-white bg-white text-black" : "border-[#27272A] text-[#71717B]")}>{window}{windows.includes(window) ? " ×" : ""}</button>
        ))}
        <button type="button" onClick={() => setWindows(WINDOWS)} className="font-sans text-[12px] uppercase text-[#71717B]">× Clear all</button>
      </div>
      <SettingsPanel className="overflow-x-auto">
        <div className="grid min-w-[900px] grid-cols-[1.4fr_110px_90px_70px_80px_1.4fr_90px] gap-2 border-b-[0.5px] border-[#27272A] px-4 py-2 font-sans text-[12px] uppercase text-[#71717B]">
          <span>Form name</span><span>Category</span><span>GC version</span><span>Subs</span><span>Last</span><span>Archived reason</span><span>Action</span>
        </div>
        {items.map((row) => (
          <div key={row.id} className="grid min-w-[900px] grid-cols-[1.4fr_110px_90px_70px_80px_1.4fr_90px] items-center gap-2 border-b-[0.5px] border-[#27272A] px-4 py-3 font-sans text-[12px] uppercase text-[#E4E4E7]">
            <span className="text-[#E4E4E7]">{row.name}</span>
            <span>{row.category}</span>
            <span>{row.version}</span>
            <span>{row.subs}</span>
            <span>{row.lastLabel}</span>
            <span>{row.reason}</span>
            <button type="button" onClick={() => void restore(row.id)} className="rounded-lg bg-[#27272A] px-3 py-1 text-[12px] text-[#E4E4E7]">Restore</button>
          </div>
        ))}
      </SettingsPanel>
    </FormsShell>
  );
}
