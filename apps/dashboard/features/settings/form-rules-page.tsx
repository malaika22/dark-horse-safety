"use client";

import * as React from "react";
import { cn, DashboardBadge, DashboardDataTable, type DashboardDataTableColumn } from "@dark-horse-safety/ui";
import { toastApiError } from "@/lib/toast";
import { settingsApi, type FormRule } from "@/lib/settings-api";
import { fieldClass, SettingsStatusBadge } from "./settings-frame";
import { FormsShell } from "./forms-shell";
import { useUrlSearch } from "@/lib/use-url-search";

const WINDOWS = ["ACTIVE", "CURRENT", "FUTURE"];

export function FormRulesPage() {
  const [query, setQuery] = useUrlSearch();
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
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search form rules" className={`${fieldClass} max-w-sm`} />
        <span className="ml-auto font-sans text-[12px] uppercase text-[#71717B]">Sort: notice start (nearest)</span>
        <button type="button" onClick={exportCsv} className="rounded-lg border-[0.5px] border-[#27272A] px-3 py-2 text-[12px] uppercase text-[#E4E4E7]">Export</button>
      </div>
      <div className="flex flex-wrap gap-2">
        {WINDOWS.map((window) => (
          <button key={window} type="button" onClick={() => toggle(window)} className={cn("rounded-[8px] border-[0.5px] px-3 py-1 font-sans text-[12px] uppercase", windows.includes(window) ? "border-white bg-white text-black" : "border-[#27272A] text-[#71717B]")}>{window}{windows.includes(window) ? " ×" : ""}</button>
        ))}
        <button type="button" onClick={() => setWindows(WINDOWS)} className="font-sans text-[12px] uppercase text-[#71717B]">× Clear all</button>
      </div>
      <DashboardDataTable fixedLayout
        packed
        columns={columns}
        rows={items}
        getRowId={(row) => row.id}
        emptyMessage="No rules match these filters."
      />
    </FormsShell>
  );
}

const columns: DashboardDataTableColumn<FormRule>[] = [
  { id: "name", header: "Rule name", width: "200px", cell: (row) => row.name },
  { id: "applies", header: "Applies to", width: "180px", cell: (row) => row.appliesTo },
  {
    id: "forms",
    header: "Required forms",
    width: "280px",
    cell: (row) => (
      <div className="flex flex-nowrap gap-1">
        {row.forms.split(",").filter((form) => form.trim()).map((form) => (
          <DashboardBadge key={form} variant="neutral">{form.trim()}</DashboardBadge>
        ))}
      </div>
    ),
  },
  { id: "payroll", header: "Payroll bloc", width: "130px", cell: (row) => <SettingsStatusBadge value={row.payrollBloc} /> },
  { id: "billing", header: "Billing", width: "110px", cell: (row) => <SettingsStatusBadge value={row.billing} /> },
  { id: "active", header: "Active", width: "120px", cell: (row) => <SettingsStatusBadge value={row.active} /> },
  { id: "updated", header: "Updated", width: "140px", cell: (row) => row.updatedLabel },
];
