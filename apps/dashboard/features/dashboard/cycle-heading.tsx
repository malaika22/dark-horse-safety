"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowUpRight01Icon } from "@hugeicons/core-free-icons";
import { operationsApi, type DashboardPeriod, type OpsCycleOption } from "@/lib/operations-api";
import { toastApiError } from "@/lib/toast";
import { Icon } from "./cockpit-ui";

/** The dashboards' URL key; empty = the cycle the API picks (the current one, or the latest with data). */
export const CYCLE_URL_DEFAULTS = { cycleId: "" };

const DAYS = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
/** "Sep 6 – 19, 2026" */
const cycleDates = (c: { startDate: string; endDate: string }) => DAYS.formatRange(new Date(c.startDate), new Date(c.endDate));

/** Wording for tiles: which cycle a figure belongs to, and a " · now" mark for figures that ignore the cycle shown. */
export function cycleWords(p?: DashboardPeriod | null) {
  const isCurrent = p?.isCurrent ?? true;
  return {
    isCurrent,
    open: !p || p.state === "OPEN",
    now: isCurrent ? "" : " · now",
    inCycle: isCurrent ? "this cycle" : "in that cycle",
    dates: p ? cycleDates(p) : "",
  };
}

/** Heading of the main, HR and Operations dashboards: which pay cycle is shown, and the control to change it. */
export function CycleHeading({
  period: p,
  cycleId,
  busy,
  onPick,
  suffix = "",
  href,
  action,
}: {
  period?: DashboardPeriod | null;
  cycleId: string;
  busy: boolean;
  onPick: (cycleId: string) => void;
  suffix?: string;
  href?: string;
  action?: string;
}) {
  const [cycles, setCycles] = React.useState<OpsCycleOption[]>([]);
  React.useEffect(() => {
    let cancelled = false;
    operationsApi
      .dashboardCycles()
      .then((res) => !cancelled && setCycles(res.data))
      .catch(toastApiError);
    return () => {
      cancelled = true;
    };
  }, []);

  // The API picks another cycle by itself only while the current one has no jobs and no time entries.
  const currentEmpty = Boolean(p && p.latestId !== p.current.id);
  const name = !p ? "Pay cycle" : p.isCurrent ? "This cycle" : p.id === p.latestId ? "Latest cycle with data" : "Pay cycle";
  const note = !p || !currentEmpty ? "" : p.isCurrent ? "This cycle has no jobs or time yet" : `The current cycle (${cycleDates(p.current)}) has no jobs or time yet`;
  const jump =
    p && !p.isCurrent
      ? { label: "Show current cycle", to: currentEmpty ? p.current.id : "" }
      : currentEmpty || (!p && cycleId)
        ? { label: "Show latest cycle with data", to: "" }
        : null;

  return (
    <div className="mb-2 space-y-1">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-sans text-[13px] uppercase leading-5 text-[#71717B]">
          {name}
          {p ? ` · ${cycleDates(p)}` : ""}
          {suffix}
        </h2>
        <label className="sr-only" htmlFor="dashboard-cycle">
          Pay cycle
        </label>
        <select
          id="dashboard-cycle"
          value={cycleId}
          disabled={busy}
          onChange={(e) => onPick(e.target.value)}
          className="h-8 max-w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-2 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none"
        >
          <option value="">Latest cycle with data</option>
          {cycles.map((c) => (
            <option key={c.id} value={c.id}>
              {`${c.code} · ${cycleDates(c)} · ${c.status}`}
            </option>
          ))}
        </select>
        {href && action ? (
          <Link href={href} className="flex items-center gap-0.5 font-sans text-[13px] uppercase leading-5 text-[#E4E4E7] hover:text-white">
            {action}
            <Icon icon={ArrowUpRight01Icon} />
          </Link>
        ) : null}
      </div>
      {note || jump ? (
        <p className="flex flex-wrap items-center gap-x-2 font-sans text-[12px] uppercase leading-4 text-[#71717B]">
          {note}
          {jump ? (
            <button type="button" disabled={busy} onClick={() => onPick(jump.to)} className="uppercase text-[#E4E4E7] underline disabled:opacity-50">
              {jump.label}
            </button>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}
