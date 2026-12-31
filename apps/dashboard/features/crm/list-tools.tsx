"use client";

import * as React from "react";
import { DashboardExportMenu, DashboardSaveNewViewModal, DashboardSaveViewsModal, DashboardToolbarButton } from "@dark-horse-safety/ui";
import { downloadCsv, downloadPdf, downloadXlsx, type ApiData, type CrmListParams } from "@/lib/crm-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { useCrmSavedViews, type CrmSavedViewItem } from "@/lib/use-crm-saved-views";

// What the Contacts and the Locations list share around their rows.

type Format = "csv" | "xlsx" | "pdf";
type ExportFile = { csv?: string; pdf?: string; xlsx?: string; filename: string };

async function runExport(load: (params: CrmListParams) => Promise<ApiData<ExportFile>>, params: CrmListParams, format: Format = "csv") {
  try {
    const { data } = await load({ ...params, format: format === "csv" ? undefined : format });
    const file = data[format];
    if (!file) throw new Error("The file came back empty");
    (format === "pdf" ? downloadPdf : format === "xlsx" ? downloadXlsx : downloadCsv)(file, data.filename);
    toastSuccess("Export downloaded");
  } catch (err) {
    toastApiError(err);
  }
}

/** This list as it is filtered, or every record; with `selected`, only the ticked rows. */
export function ExportMenu({ every, load, list, selected }: { /** "Export every contact" */ every: string; load: (params: CrmListParams) => Promise<ApiData<ExportFile>>; list: CrmListParams; selected?: string[] }) {
  const params: CrmListParams = selected ? { ids: selected.join(",") } : list;
  const what = selected ? "the selected rows" : "this list";
  const item = (format: Format, name: string) => ({ id: format, label: `Export ${what} (${name})`, onSelect: () => void runExport(load, params, format) });
  return (
    <DashboardExportMenu
      triggerLabel={selected ? "Export selected" : undefined}
      items={[item("csv", "CSV"), item("xlsx", "Excel"), item("pdf", "PDF"), ...(selected ? [] : [{ id: "every", label: `${every} (CSV)`, onSelect: () => void runExport(load, {}) }])]}
    />
  );
}

/** The Saved views button and its windows. `current` is what a new view keeps. */
export function SavedViews({ entity, presets = [], current, onApply }: { entity: "CONTACTS" | "LOCATIONS"; presets?: CrmSavedViewItem[]; current: Record<string, unknown>; onApply: (payload: Record<string, unknown>) => void }) {
  const [open, setOpen] = React.useState(false);
  const [naming, setNaming] = React.useState(false);
  const { savedViews, activeViewId, setActiveViewId, createView, deleteView } = useCrmSavedViews(entity);
  const views = [...presets.filter((preset) => !savedViews.some((view) => view.label.trim().toLowerCase() === preset.label.toLowerCase())), ...savedViews];
  return (
    <>
      <DashboardToolbarButton onClick={() => setOpen(true)}>Saved views</DashboardToolbarButton>
      <DashboardSaveViewsModal
        open={open}
        onClose={() => setOpen(false)}
        views={views}
        activeViewId={activeViewId}
        onSelectView={(id) => {
          setActiveViewId(id);
          const payload = views.find((view) => view.id === id)?.payload;
          if (payload && typeof payload === "object") onApply(payload as Record<string, unknown>);
          setOpen(false);
        }}
        onSaveNewView={() => setNaming(true)}
        onViewAction={(id, action) => {
          const view = savedViews.find((one) => one.id === id);
          if (!view) return;
          if (action === "delete") void deleteView(id);
          if (action === "duplicate") void createView(`${view.label} copy`, (view.payload as Record<string, unknown> | undefined) ?? current);
        }}
      />
      <DashboardSaveNewViewModal open={naming} onClose={() => setNaming(false)} onConfirm={({ name }) => void createView(name, current)} />
    </>
  );
}
