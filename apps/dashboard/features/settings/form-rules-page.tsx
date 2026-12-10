"use client";

import * as React from "react";
import { cn } from "@dark-horse-safety/ui";
import { toastApiError } from "@/lib/toast";
import { settingsApi, type FormRule } from "@/lib/settings-api";
import { fieldClass, SettingsPanel } from "./settings-frame";
import { FormsShell } from "./forms-shell";

const WINDOWS = ["ACTIVE", "CURRENT", "FUTURE"];

export function FormRulesPage() {
  const [query, setQuery] = React.useState("");
  const [windows, setWindows] = React.useState(WINDOWS);
  const [items, setItems] = React.useState<FormRule[]>([]);

  React.useEffect(() => {
    void settingsApi.formRules({ q: query || undefined, windows: windows.join(",") }).then((res) => setItems(res.data.items)).catch(toastApiError);
  }, [query, windows]);

  function toggle(window: string) {
    setWindows((current) => current.includes(window) ? current.filter((item) => item !== window) : [...current, window]);
  }

  function exportCsv() {
    const header = "Rule,Applies to,Required forms,Payroll block,Billing,Active,Updated";
    const lines = items.map((row) => [row.name, row.appliesTo, row.forms, row.payrollBloc, row.billing, row.active, row.updatedLabel].join(","));
    const blob = new Blob([[header, ...lines].join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "required-form-rules.csv";
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <FormsShell tab="rules">
      <div className="flex flex-wrap items-center gap-2">
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search critical dates" className={`${fieldClass} max-w-sm`} />
        <span className="ml-auto font-sans text-[12px] uppercase text-[#71717B]">Sort: notice start (nearest)</span>
        <button type="button" onClick={exportCsv} className="rounded-lg border-[0.5px] border-[#27272A] px-3 py-2 text-[12px] uppercase text-[#E4E4E7]">Export</button>
      </div>
      <div className="flex flex-wrap gap-2">
        {WINDOWS.map((window) => (
          <button key={window} type="button" onClick={() => toggle(window)} className={cn("rounded-[8px] border-[0.5px] px-3 py-1 font-sans text-[12px] uppercase", windows.includes(window) ? "border-white bg-white text-black" : "border-[#27272A] text-[#71717B]")}>{window}{windows.includes(window) ? " ×" : ""}</button>
        ))}
        <button type="button" onClick={() => setWindows(WINDOWS)} className="font-sans text-[12px] uppercase text-[#71717B]">× Clear all</button>
      </div>
      <SettingsPanel className="overflow-x-auto">
        <div className="grid min-w-[980px] grid-cols-[1.2fr_1.2fr_1.6fr_90px_80px_80px_80px] gap-2 border-b-[0.5px] border-[#27272A] px-4 py-2 font-sans text-[12px] uppercase text-[#71717B]">
          <span>Rule name</span><span>Applies to</span><span>Required forms</span><span>Payroll bloc</span><span>Billing</span><span>Active</span><span>Updated</span>
        </div>
        {items.map((row) => (
          <div key={row.id} className="grid min-w-[980px] grid-cols-[1.2fr_1.2fr_1.6fr_90px_80px_80px_80px] items-center gap-2 border-b-[0.5px] border-[#27272A] px-4 py-3 font-sans text-[12px] uppercase text-[#E4E4E7]">
            <span className="text-[#E4E4E7]">{row.name}</span>
            <span>{row.appliesTo}</span>
            <span className="flex flex-wrap gap-1">{row.forms.split(",").map((form) => <span key={form} className="rounded-[4px] bg-[#27272A] px-1.5 py-1 text-[12px]">{form.trim()}</span>)}</span>
            <YesNo value={row.payrollBloc} />
            <YesNo value={row.billing} />
            <span className={cn("w-fit rounded-[4px] px-1.5 py-0.5 text-[12px]", row.active === "ACTIVE" ? "bg-[#032E15] text-[#05DF72]" : "bg-[#27272A] text-[#E4E4E7]")}>{row.active}</span>
            <span>{row.updatedLabel}</span>
          </div>
        ))}
      </SettingsPanel>
    </FormsShell>
  );
}

function YesNo({ value }: { value: string }) {
  return <span className={cn("w-fit rounded-[4px] px-1.5 py-0.5 text-[12px]", value === "YES" ? "bg-[#032E15] text-[#05DF72]" : "bg-[#3A2A22] text-[#D6B08A]")}>{value}</span>;
}
