"use client";

import * as React from "react";
import { DashboardSelect, Dialog, DialogTitle, SheetContent } from "@dark-horse-safety/ui";

export type AssetFilterState = {
  readinessBelow: string;
  issue: string;
  parent: string;
  location: string;
  type: string;
};

export const EMPTY_ASSET_FILTERS: AssetFilterState = {
  readinessBelow: "",
  issue: "",
  parent: "",
  location: "",
  type: "",
};

/** Out of service, or failed the latest inspection or calibration: what the Fleet dashboard lists as not to be used. */
export const UNUSABLE = ["OUT_OF_SERVICE", "FAILED_INSPECTION", "CALIBRATION_FAILED"];
/** The type filter for assets the client gave no type. */
export const NO_TYPE = "NONE";

const ISSUES = [
  { value: "", label: "All issue types" },
  { value: "UNUSABLE", label: "Out of service or failed" },
  { value: "FAILED_INSPECTION", label: "Failed inspection" },
  { value: "CALIBRATION_EXPIRED", label: "Expired calibration" },
  { value: "CALIBRATION_FAILED", label: "Failed calibration" },
  { value: "OPEN_REPAIR", label: "Open repair" },
  { value: "OUT_OF_SERVICE", label: "Out of service" },
  { value: "UNCONFIRMED", label: "Location not confirmed" },
  { value: "MISSING", label: "Missing" },
  { value: "LOW_STOCK", label: "Low stock" },
];

export function AssetFiltersDrawer({
  open,
  value,
  parents,
  locations,
  types,
  onClose,
  onApply,
}: {
  open: boolean;
  value: AssetFilterState;
  parents: string[];
  locations: string[];
  types: string[];
  onClose: () => void;
  onApply: (next: AssetFilterState) => void;
}) {
  const [draft, setDraft] = React.useState(value);
  React.useEffect(() => {
    if (open) setDraft(value);
  }, [open, value]);

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="max-w-sm bg-[#101010] p-5" overlayClassName="bg-black/50">
        <div className="mb-6 flex items-center justify-between">
          <DialogTitle className="font-sans text-[16px] uppercase text-[#E4E4E7]">Filters</DialogTitle>
          <button type="button" className="text-[#C8C8C8]" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>
        <div className="space-y-4">
          <Field label="Readiness below">
            <input
              inputMode="numeric"
              value={draft.readinessBelow}
              placeholder="80%"
              onChange={(event) => setDraft({ ...draft, readinessBelow: event.target.value.replace(/[^\d]/g, "") })}
              className="w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 font-sans text-[13px] text-[#E4E4E7]"
            />
          </Field>
          <Field label="Issue type">
            <DashboardSelect
              value={draft.issue}
              onChange={(event) => setDraft({ ...draft, issue: event.target.value })}
              className="w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 font-sans text-[13px] uppercase text-[#E4E4E7]"
            >
              {ISSUES.map((option) => (
                <option key={option.value || "all"} value={option.value}>
                  {option.label}
                </option>
              ))}
            </DashboardSelect>
          </Field>
          <Field label="Parent truck">
            <DashboardSelect
              value={draft.parent}
              onChange={(event) => setDraft({ ...draft, parent: event.target.value })}
              className="w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 font-sans text-[13px] uppercase text-[#E4E4E7]"
            >
              <option value="">Any truck</option>
              {parents.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </DashboardSelect>
          </Field>
          <Field label="Location">
            <DashboardSelect
              value={draft.location}
              onChange={(event) => setDraft({ ...draft, location: event.target.value })}
              className="w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 font-sans text-[13px] uppercase text-[#E4E4E7]"
            >
              <option value="">Any location</option>
              {locations.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </DashboardSelect>
          </Field>
          <Field label="Asset type">
            <DashboardSelect
              value={draft.type}
              onChange={(event) => setDraft({ ...draft, type: event.target.value })}
              className="w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 font-sans text-[13px] uppercase text-[#E4E4E7]"
            >
              <option value="">All asset types</option>
              <option value={NO_TYPE}>No type</option>
              {types.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </DashboardSelect>
          </Field>
        </div>
        <div className="mt-auto flex gap-2 pt-6">
          <button type="button" onClick={onClose} className="flex-1 rounded-lg border-[0.5px] border-[#27272A] py-2 font-sans text-[12px] uppercase text-[#E4E4E7]">
            Close
          </button>
          <button
            type="button"
            onClick={() => setDraft(EMPTY_ASSET_FILTERS)}
            className="flex-1 rounded-lg border-[0.5px] border-[#27272A] py-2 font-sans text-[12px] uppercase text-[#E4E4E7]"
          >
            Clear all
          </button>
          <button
            type="button"
            onClick={() => onApply(draft)}
            className="flex-1 rounded-lg bg-[#E4E4E7] py-2 font-sans text-[12px] uppercase text-[#09090B]"
          >
            Apply
          </button>
        </div>
      </SheetContent>
    </Dialog>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block font-sans text-[12px] uppercase tracking-[0.08em] text-[#71717B]">{label}</span>
      {children}
    </label>
  );
}
