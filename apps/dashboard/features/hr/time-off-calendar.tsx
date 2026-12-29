"use client";

import * as React from "react";
import { cn } from "@dark-horse-safety/ui";
import type { HrTimeOffCalendarEvent } from "@/lib/hr-api";
import { yardTodayYmd } from "@/lib/yard-time";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function typeTone(type = "") {
  const t = type.toUpperCase();
  if (t === "SICK") return "border-[#F59E0B]/60 bg-[#3F2E14] text-[#FBBF24]";
  if (t === "UNPAID") return "border-[#6B6B6B] bg-[#18181B] text-[#C4C4C4]";
  if (t === "BEREAVEMENT")
    return "border-[#22C55E]/50 bg-[#16351F] text-[#34D399]";
  if (t === "HOLIDAY") return "border-[#A855F7]/50 bg-[#26173A] text-[#D8B4FE]";
  return "border-[#3B82F6]/60 bg-[#0F1B2D] text-[#93C5FD]";
}

function typeDot(type: string) {
  const t = type.toUpperCase();
  if (t === "SICK") return "bg-[#F59E0B]";
  if (t === "UNPAID") return "bg-[#71717B]";
  if (t === "BEREAVEMENT") return "bg-[#22C55E]";
  if (t === "HOLIDAY") return "bg-[#A855F7]";
  return "bg-[#3B82F6]";
}

function daysInMonth(year: number, month: number) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function parseIso(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  return { y, m, d };
}

function spansDay(ev: HrTimeOffCalendarEvent, year: number, month: number, day: number) {
  const start = parseIso(ev.startDate);
  const end = parseIso(ev.endDate);
  const cur = Date.UTC(year, month - 1, day);
  const s = Date.UTC(start.y, start.m - 1, start.d);
  const e = Date.UTC(end.y, end.m - 1, end.d);
  return cur >= s && cur <= e;
}

export function TimeOffCalendarView({
  year,
  month,
  monthLabel,
  events,
  showTypes,
  onEventClick,
  onPrev,
  onNext,
}: {
  year: number;
  month: number;
  monthLabel: string;
  events: HrTimeOffCalendarEvent[];
  /** The colour key; the API sends the leave type to admins and supervisors only. */
  showTypes: boolean;
  onEventClick?: (id: string) => void;
  onPrev: () => void;
  onNext: () => void;
}) {
  const firstDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const totalDays = daysInMonth(year, month);
  const cells: Array<{ day: number | null }> = [];
  for (let i = 0; i < firstDow; i += 1) cells.push({ day: null });
  for (let d = 1; d <= totalDays; d += 1) cells.push({ day: d });
  while (cells.length % 7 !== 0) cells.push({ day: null });
  const today = yardTodayYmd();
  const isToday = (day: number) => today === `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

  return (
    <div className="overflow-hidden rounded-lg bg-panel">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b-[0.5px] border-[#27272A] px-4 py-3 sm:px-5">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onPrev}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border-[0.5px] border-[#27272A] text-[#E4E4E7]"
            aria-label="Previous month"
          >
            ‹
          </button>
          <p className="min-w-[140px] text-center font-sans text-[13px] font-normal uppercase text-[#E4E4E7]">
            {monthLabel}
          </p>
          <button
            type="button"
            onClick={onNext}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border-[0.5px] border-[#27272A] text-[#E4E4E7]"
            aria-label="Next month"
          >
            ›
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {showTypes && [
            ["PTO", "PTO"],
            ["SICK", "Sick"],
            ["UNPAID", "Unpaid"],
            ["BEREAVEMENT", "Bereavement"],
            ["HOLIDAY", "Holiday"],
          ].map(([type, label]) => (
            <span
              key={type}
              className="inline-flex items-center gap-1.5 font-sans text-[12px] uppercase text-[#71717B]"
            >
              <span className={cn("h-2 w-2 rounded-full", typeDot(type))} />
              {label}
            </span>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-7 border-b-[0.5px] border-[#27272A]">
        {WEEKDAYS.map((d) => (
          <div
            key={d}
            className="px-2 py-2 text-center font-sans text-[12px] uppercase text-[#6B6B6B]"
          >
            {d}
          </div>
        ))}
      </div>

      <div className="grid grid-cols-7">
        {cells.map((cell, idx) => {
          const dayEvents =
            cell.day == null
              ? []
              : events.filter((ev) => spansDay(ev, year, month, cell.day!));
          return (
            <div
              key={idx}
              className="min-h-[96px] border-b-[0.5px] border-r-[0.5px] border-[#27272A] p-1.5 last:border-r-0"
            >
              {cell.day != null ? (
                <>
                  <p
                    className={cn(
                      "mb-1 font-sans text-[12px] uppercase",
                      isToday(cell.day)
                        ? "inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-[#E4E4E7] px-1 text-[#0B0B0C]"
                        : "text-[#71717B]",
                    )}
                    aria-current={isToday(cell.day) ? "date" : undefined}
                  >
                    {cell.day}
                  </p>
                  <div className="space-y-1">
                    {dayEvents.slice(0, 3).map((ev) => (
                      <button
                        key={`${ev.id}-${cell.day}`}
                        type="button"
                        onClick={() => onEventClick?.(ev.id)}
                        className={cn(
                          "block w-full truncate rounded border-[0.5px] px-1.5 py-0.5 text-left font-sans text-[12px] font-normal uppercase tracking-[-0.01em]",
                          typeTone(ev.type),
                        )}
                        title={ev.type ? `${ev.employeeName} · ${ev.type}` : ev.employeeName}
                      >
                        {ev.employeeName}
                      </button>
                    ))}
                    {dayEvents.length > 3 ? (
                      <p className="px-1 font-sans text-[12px] uppercase text-[#6B6B6B]">
                        +{dayEvents.length - 3} more
                      </p>
                    ) : null}
                  </div>
                </>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
