"use client";

import * as React from "react";
import { ArrowDown01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { DashboardMenuPopover, DashboardToolbarButton } from "@dark-horse-safety/ui";
import { Icon } from "./cockpit-ui";

export type CycleChoice = {
  id: string;
  /** "Sep 6 – 19, 2026" */
  dates: string;
  /** Payroll year the cycle belongs to; the client numbers cycles by the year they end in. */
  year: string;
  /** Shown beside the dates when it is worth knowing: "Open", "Upcoming". */
  state?: string;
};

/** The year of a cycle code: "2026-19" → "2026". */
export const cycleYear = (code: string) => code.slice(0, 4);
/** Nearly every past cycle is paid or locked, so only the others are worth a word. */
export const cycleState = (status: string) =>
  /^(PAID.*|LOCKED|CLOSED)$/i.test(status) ? undefined : /^ENDED/i.test(status) ? "Not locked" : status;

const itemClass =
  "flex w-full items-center justify-between gap-3 rounded-md px-2 py-2 text-left font-sans text-[13px] uppercase readable:normal-case leading-none text-[#E4E4E7] transition-colors hover:bg-white/5 focus-visible:bg-white/5";

const startHere = (el: HTMLElement | null) => {
  if (el) requestAnimationFrame(() => el.focus());
};

/** Pick a pay cycle: a year, then its dates. `pinned` are choices kept on top, such as "All time". */
export function CyclePicker({
  cycles,
  value,
  onPick,
  label,
  pinned = [],
  disabled,
}: {
  cycles: CycleChoice[];
  /** The cycle or pinned choice shown now. */
  value: string;
  onPick: (id: string) => void;
  /** Text on the button; the shown cycle's dates when left out. */
  label?: string;
  pinned?: Array<{ id: string; label: string }>;
  disabled?: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  const anchorRef = React.useRef<HTMLButtonElement>(null);
  const picked = cycles.find((c) => c.id === value);
  const years = [...new Set(cycles.map((c) => c.year))];
  const [chosenYear, setChosenYear] = React.useState<string | null>(null);
  const year = chosenYear ?? picked?.year ?? years[0];
  const text = label ?? picked?.dates ?? pinned.find((p) => p.id === value)?.label ?? "Pay cycle";
  const pick = (id: string) => {
    setOpen(false);
    if (id !== value) onPick(id);
  };
  const tick = <Icon icon={Tick02Icon} />;

  return (
    <>
      <DashboardToolbarButton
        ref={anchorRef}
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Pay cycle: ${picked?.dates ?? text}. Change`}
        onClick={() => {
          setChosenYear(null);
          setOpen((was) => !was);
        }}
      >
        {text}
        <Icon icon={ArrowDown01Icon} />
      </DashboardToolbarButton>
      <DashboardMenuPopover open={open} onClose={() => setOpen(false)} anchorRef={anchorRef} items={[]} className="w-[270px] max-w-[calc(100vw-32px)] px-2 py-2">
        {pinned.length ? (
          <div className="mb-2 border-b-[0.5px] border-[#27272A] pb-2">
            {pinned.map((p) => (
              <button key={p.id} type="button" role="menuitem" className={itemClass} onClick={() => pick(p.id)}>
                {p.label}
                {p.id === value ? tick : null}
              </button>
            ))}
          </div>
        ) : null}
        <div role="group" aria-label="Year" className="mb-1 flex flex-wrap gap-1 px-1">
          {years.map((y) => (
            <button
              key={y}
              type="button"
              aria-pressed={y === year}
              onClick={() => setChosenYear(y)}
              className={`rounded-md px-2 py-1.5 font-sans text-[12px] leading-none ${y === year ? "bg-white text-[#09090B]" : "text-[#A1A1AA] hover:bg-white/5"}`}
            >
              {y}
            </button>
          ))}
        </div>
        <div className="max-h-[260px] overflow-y-auto">
          {cycles
            .filter((c) => c.year === year)
            .map((c) => (
              <button
                key={c.id}
                type="button"
                role="menuitem"
                // After the menu has put focus on its first item: start on the cycle shown instead.
                ref={c.id === value ? startHere : undefined}
                className={itemClass}
                onClick={() => pick(c.id)}
              >
                <span>
                  {c.dates}
                  {c.state ? <span className="ml-2 text-[#71717B]">{c.state}</span> : null}
                </span>
                {c.id === value ? tick : null}
              </button>
            ))}
        </div>
      </DashboardMenuPopover>
    </>
  );
}
