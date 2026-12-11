"use client";

import * as React from "react";
import { cn, DashboardDataTable, type DashboardDataTableColumn } from "@dark-horse-safety/ui";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { settingsApi, type ArchivedForm } from "@/lib/settings-api";
import { fieldClass } from "./settings-frame";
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
      <DashboardDataTable
        fixedLayout
        columns={archivedColumns(restore)}
        rows={items}
        getRowId={(row) => row.id}
        emptyMessage="No archived forms match these filters."
      />
    </FormsShell>
  );
}

function archivedColumns(restore: (id: string) => Promise<void>): DashboardDataTableColumn<ArchivedForm>[] {
  return [
    { id: "name", header: "Form name", className: "w-[22%]", cell: (row) => row.name },
    { id: "category", header: "Category", className: "w-[12%]", cell: (row) => row.category },
    { id: "version", header: "GC version", className: "w-[12%]", cell: (row) => row.version },
    { id: "subs", header: "Subs", className: "w-[8%]", cell: (row) => String(row.subs) },
    { id: "last", header: "Last", className: "w-[10%]", cell: (row) => row.lastLabel },
    { id: "reason", header: "Archived reason", className: "w-[24%]", cell: (row) => row.reason },
    {
      id: "action",
      header: "Action",
      className: "w-[12%]",
      cell: (row) => (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            void restore(row.id);
          }}
          className="rounded-md border-[0.5px] border-[#27272A] px-2.5 py-1 font-sans text-[12px] uppercase text-[#E4E4E7] hover:bg-[#27272A]"
        >
          Restore
        </button>
      ),
    },
  ];
}
