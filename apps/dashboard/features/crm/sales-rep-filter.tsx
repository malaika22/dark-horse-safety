"use client";

import * as React from "react";
import { DashboardMenuPopover, DashboardToolbarButton, cn, personCase } from "@dark-horse-safety/ui";
import type { CrmChoice } from "@/lib/crm-api";
import type { SelectOption } from "@/lib/use-crm-lookups";
import { repsIn, toggleRep } from "./sales-views";

/** One rep or several, the same for the list and the calendar. `others`: reps to offer without a row on these dates. */
export function RepFilter({ value, choices, others, onChange }: { value: string; choices: CrmChoice[]; others: SelectOption[]; onChange: (next: string) => void }) {
  const [open, setOpen] = React.useState(false);
  const button = React.useRef<HTMLButtonElement>(null);
  const picked = repsIn(value);
  const counted = new Set(choices.map((choice) => choice.value.toUpperCase()));
  const options = [
    ...choices.map((choice) => ({ value: choice.value, name: choice.label === "unassigned" ? "No rep named" : personCase(choice.label), n: choice.n })),
    ...others.filter((rep) => !counted.has(rep.value.toUpperCase())).map((rep) => ({ value: rep.value, name: personCase(rep.label), n: 0 })),
  ];
  if (!options.length && !picked.length) return null;
  const only = picked.length === 1 ? (options.find((option) => option.value.toUpperCase() === picked[0])?.name ?? "1 rep") : null;
  const item = (on: boolean, onClick: () => void, name: string, n?: number, key?: string) => (
    <button
      key={key}
      type="button"
      role="menuitemcheckbox"
      aria-checked={on}
      onClick={onClick}
      className={cn("flex w-full items-center justify-between gap-4 rounded-md px-3 py-2 text-left font-sans text-[13px] hover:bg-[#27272A]", on ? "text-[#E4E4E7]" : "text-[#A1A1AA]")}
    >
      <span>
        {on ? "✓ " : ""}
        {name}
      </span>
      {n === undefined ? null : <span className="tabular-nums">{n.toLocaleString("en-US")}</span>}
    </button>
  );
  return (
    <>
      <DashboardToolbarButton ref={button} showChevron aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((shown) => !shown)}>
        {only ?? (picked.length ? `${picked.length} reps` : "All reps")}
      </DashboardToolbarButton>
      <DashboardMenuPopover open={open} onClose={() => setOpen(false)} anchorRef={button} items={[]} align="left" className="min-w-[220px] px-0 py-2">
        <div className="max-h-72 space-y-1 overflow-y-auto px-2 py-1">
          {item(!picked.length, () => onChange(""), "All reps")}
          {options.map((option) => item(picked.includes(option.value.toUpperCase()), () => onChange(toggleRep(value, option.value)), option.name, option.n, option.value))}
        </div>
      </DashboardMenuPopover>
    </>
  );
}
