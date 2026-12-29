"use client";

import * as React from "react";
import { Tick02Icon } from "@hugeicons/core-free-icons";
import { DashboardTextField, DashboardToolbarButton, Popover, PopoverContent, PopoverTrigger, cn } from "@dark-horse-safety/ui";
import { Icon } from "./cockpit-ui";

/** Matches periodInfo() in the API (common/utils/period.util.ts), which works out every date. */
export type PeriodInfo = {
  id: string;
  label: string;
  from: string;
  to: string;
  /** The equal period before; null when the records do not reach back that far. */
  previous: { from: string; to: string } | null;
  quick: Array<{ id: string; label: string; from: string; to: string }>;
  /** Months that hold anything, oldest first. */
  months: Array<{ id: string; n: number }>;
  today: string;
  /** Set when the data stops before today: quick choices count back from this day. */
  dataEnds: string | null;
};

/** What goes in the web address: ?period=, or ?from=&to= for custom dates. */
export type PeriodPick = { period: string; from: string; to: string };

const DAYS = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const at = (ymd: string) => new Date(`${ymd}T00:00:00Z`);

/** "Aug 30 – Sep 28, 2026" */
export const rangeText = (range: { from: string; to: string }) => DAYS.formatRange(at(range.from), at(range.to));
export const dayText = (ymd: string) => DAYS.format(at(ymd));

const choice = "rounded-md px-2 py-1.5 text-left font-sans uppercase readable:normal-case transition-colors disabled:cursor-not-allowed";
const tone = (on: boolean) => (on ? "bg-white text-[#09090B]" : "text-[#E4E4E7] hover:bg-white/5 focus-visible:bg-white/5 disabled:text-[#52525B] disabled:hover:bg-transparent");
const heading = "px-2 pb-1 pt-3 font-sans text-[12px] uppercase leading-4 text-[#71717B] readable:text-[#A1A1AA]";

/**
 * Pick the dates a page covers. Every choice shows its dates, quick choices never point at an empty stretch, and a
 * month or quarter with nothing in it says so and cannot be picked.
 */
export function PeriodPicker({
  period,
  onPick,
  onAll,
  disabled,
  what = "jobs",
}: {
  period: PeriodInfo;
  onPick: (pick: PeriodPick) => void;
  /** For a list that may show every date (period "all"): adds that choice, and the button says what is picked. */
  onAll?: () => void;
  disabled?: boolean;
  /** What the counts under the months are. */
  what?: string;
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <DashboardToolbarButton showChevron {...(onAll ? { variant: "muted" as const, className: period.id === "all" ? "text-[#A1A1AA]" : "text-[#E4E4E7] hover:text-[#E4E4E7]" } : null)} disabled={disabled} aria-label={`Dates: ${period.label}, ${rangeText(period)}. Change`}>
          {onAll ? (period.id === "custom" ? rangeText(period) : period.label) : "Change dates"}
        </DashboardToolbarButton>
      </PopoverTrigger>
      <PopoverContent align="end" aria-label="Choose dates" className="w-[320px] max-w-[calc(100vw-16px)] p-2">
        {onAll ? (
          <button
            type="button"
            aria-pressed={period.id === "all"}
            onClick={() => {
              setOpen(false);
              onAll();
            }}
            className={cn(choice, "flex w-full items-center justify-between gap-3 text-[13px] leading-5 text-[#E4E4E7] hover:bg-white/5 focus-visible:bg-white/5")}
          >
            All dates
            {period.id === "all" ? <Icon icon={Tick02Icon} /> : null}
          </button>
        ) : null}
        <Choices
          period={period}
          what={what}
          onPick={(pick) => {
            setOpen(false);
            onPick(pick);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

function Choices({ period, what, onPick }: { period: PeriodInfo; what: string; onPick: (pick: PeriodPick) => void }) {
  const counts = new Map(period.months.map((m) => [m.id, m.n]));
  const years = [...new Set(period.months.map((m) => m.id.slice(0, 4)))].reverse();
  const shown = period.to.slice(0, 4);
  const [year, setYear] = React.useState(years.includes(shown) ? shown : (years[0] ?? shown));
  const [from, setFrom] = React.useState(period.from);
  const [to, setTo] = React.useState(period.to);
  const pick = (id: string) => onPick({ period: id, from: "", to: "" });
  const months = MONTHS.map((name, i) => {
    const id = `${year}-${String(i + 1).padStart(2, "0")}`;
    return { id, name, n: counts.get(id) ?? 0 };
  });
  const quarters = [0, 1, 2, 3].map((q) => {
    const own = months.slice(q * 3, q * 3 + 3);
    return { id: `${year}-Q${q + 1}`, name: `${own[0]!.name} – ${own[2]!.name}`, n: own.reduce((sum, m) => sum + m.n, 0) };
  });
  const yearCount = months.reduce((sum, m) => sum + m.n, 0);
  const how = (n: number) => (n ? n.toLocaleString("en-US") : "None");

  return (
    <>
      {period.dataEnds ? (
        <p className="px-2 pb-1 pt-1 font-sans text-[12px] leading-4 text-[#A1A1AA]">
          The records stop at {dayText(period.dataEnds)}, so these count back from that day.
        </p>
      ) : null}
      {period.quick.map((q) => (
        <button key={q.id} type="button" aria-pressed={q.id === period.id} onClick={() => pick(q.id)} className={cn(choice, "flex w-full items-center justify-between gap-3 text-[#E4E4E7] hover:bg-white/5 focus-visible:bg-white/5")}>
          <span>
            <span className="block text-[13px] leading-5">{q.label}</span>
            <span className="block text-[12px] leading-4 text-[#71717B] readable:text-[#A1A1AA]">{rangeText(q)}</span>
          </span>
          {q.id === period.id ? <Icon icon={Tick02Icon} /> : null}
        </button>
      ))}

      {years.length ? (
        <div className="mt-2 border-t-[0.5px] border-[#27272A]">
          <p className={heading}>Year, quarter or month · number of {what}</p>
          <div role="group" aria-label="Year" className="flex flex-wrap gap-1 px-1 pb-1">
            {years.map((y) => (
              <button key={y} type="button" aria-pressed={y === year} onClick={() => setYear(y)} className={cn("rounded-md px-2 py-1.5 font-sans text-[12px] leading-none", y === year ? "bg-white text-[#09090B]" : "text-[#A1A1AA] hover:bg-white/5")}>
                {y}
              </button>
            ))}
          </div>
          <button type="button" aria-pressed={period.id === year} onClick={() => pick(year)} className={cn(choice, "flex w-full justify-between text-[13px] leading-5", tone(period.id === year))}>
            <span>Jan – Dec {year}</span>
            <span className={period.id === year ? undefined : "text-[#71717B] readable:text-[#A1A1AA]"}>{how(yearCount)}</span>
          </button>
          <div className="grid grid-cols-4 gap-1">
            {[...quarters, ...months].map((c) => (
              <button key={c.id} type="button" disabled={!c.n} aria-pressed={c.id === period.id} aria-label={`${c.name} ${year}, ${c.n ? `${how(c.n)} ${what}` : `no ${what}`}`} onClick={() => pick(c.id)} className={cn(choice, "whitespace-nowrap px-1.5 text-center", tone(c.id === period.id))}>
                <span className="block text-[12px] leading-4">{c.name}</span>
                <span className={cn("block text-[11px] leading-4", c.id !== period.id && "text-[#71717B] readable:text-[#A1A1AA]")}>{how(c.n)}</span>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <form
        className="mt-2 border-t-[0.5px] border-[#27272A] px-2 pb-1"
        onSubmit={(event) => {
          event.preventDefault();
          if (from && to) onPick({ period: "", from, to });
        }}
      >
        <p className={cn(heading, "px-0")}>Your own dates</p>
        <div className="grid grid-cols-2 gap-2">
          <DashboardTextField label="From" type="date" value={from} max={to || undefined} onChange={(event) => setFrom(event.target.value)} />
          <DashboardTextField label="To" type="date" value={to} min={from || undefined} onChange={(event) => setTo(event.target.value)} />
        </div>
        <DashboardToolbarButton type="submit" variant="primary" disabled={!from || !to} className="mt-2 w-full">
          Show these dates
        </DashboardToolbarButton>
      </form>
    </>
  );
}
