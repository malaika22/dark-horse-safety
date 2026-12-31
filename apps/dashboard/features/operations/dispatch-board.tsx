"use client";

import * as React from "react";
import { cn, nameCase, personCase, sentenceCase } from "@dark-horse-safety/ui";
import { RecordLink } from "@/features/records/record-parts";
import { cardHours, stateWords } from "@/lib/dispatch-calendar";
import { trucksText } from "@/lib/job-trucks";
import type { DispatchBoard as Week, DispatchCard } from "@/lib/operations-api";
import { addDaysYmd, formatYardDate, yardTodayYmd } from "@/lib/yard-time";
import { jobStepWords } from "./dispatch-list";

/** The words on the card say the same; the colour only helps to find them. */
function cardTone({ state, problems }: DispatchCard) {
  if (problems?.length || state === "DECLINED" || state === "NO_RESPONSE" || state === "CONFLICT") return "border-[#7F1D1D] bg-[#3B2020] text-[#F3C6C6]";
  if (state === "ACCEPTED") return "border-[#203B2C] bg-[#163024] text-[#ACEBCE]";
  if (state === "NO_TECHNICIAN") return "border-dashed border-[#FFB900]/60 bg-[#2A2618] text-[#E9D9A0]";
  if (state === "POSTED") return "border-[#CAC897]/40 bg-[#2A2618] text-[#CAC897]";
  return "border-[#3F3F46] bg-[#161616] text-[#D4D4D8]";
}

function JobCard({ card, onOpen }: { card: DispatchCard; onOpen: (card: DispatchCard) => void }) {
  const about = [sentenceCase(card.jobTypes.join(", ")), cardHours(card), card.trucks?.length && `Truck ${trucksText(card.trucks)}`, jobStepWords(card)].filter(Boolean);
  return (
    <button
      type="button"
      title={`${card.workOrderCode}, ${nameCase(card.customerName)}`}
      onClick={() => onOpen(card)}
      className={cn("w-full break-words rounded-md border-[0.5px] px-2 py-1.5 text-left text-[13px] leading-[18px] hover:brightness-125", cardTone(card))}
    >
      <span className="block font-[510]">{card.locationName === "—" ? nameCase(card.customerName) : nameCase(card.locationName)}</span>
      {about.length ? <span className="block text-[12px] opacity-90">{about.join(", ")}</span> : null}
      <span className="block text-[12px] font-[510]">{stateWords(card.state)}</span>
      {card.highPriority ? <span className="block text-[12px] font-[510]">High priority</span> : null}
      {card.problems?.map((problem) => (
        <span key={problem.text} className="block text-[12px]">Problem: {problem.text}</span>
      ))}
    </button>
  );
}

const cellClass = "min-h-[52px] space-y-1.5 border-b-[0.5px] border-l-[0.5px] border-[#27272A] p-1.5";
const nameClass = "sticky left-0 z-[1] border-b-[0.5px] border-[#27272A] bg-[#18181B] p-2 text-[13px] leading-5";

/** The week as a table: jobs without a technician first, then everybody who does field work, also with nothing to do. */
export function DispatchBoard({ week, rows, onOpen, onAssign }: {
  week: Pick<Week, "from" | "unassigned">;
  rows: Week["rows"];
  onOpen: (card: DispatchCard) => void;
  /** Null for people who may not assign. Without a day the job brings its own. */
  onAssign: ((person: { employeeId: string; employeeName: string; scheduledDate?: string }) => void) | null;
}) {
  const today = yardTodayYmd();
  const days = Array.from({ length: 7 }, (_, index) => addDaysYmd(week.from, index));
  return (
    <div className="overflow-x-auto rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] font-sans normal-case">
      <div role="table" aria-label="Dispatch board" className="grid min-w-[1080px]" style={{ gridTemplateColumns: "170px repeat(7, minmax(130px, 1fr))" }}>
        <div role="row" className="contents">
          <div role="columnheader" className={cn(nameClass, "text-[#A1A1AA]")}>Technician</div>
          {days.map((day) => (
            <div key={day} role="columnheader" className={cn("border-b-[0.5px] border-l-[0.5px] border-[#27272A] p-2 text-center text-[13px]", day === today ? "font-[510] text-[#E4E4E7]" : "text-[#A1A1AA]")}>
              {day === today ? "Today, " : ""}
              {formatYardDate(day, { weekday: "short", month: "short", day: "numeric" })}
            </div>
          ))}
        </div>

        {week.unassigned.length ? (
          <div role="row" className="contents">
            <div role="rowheader" className={cn(nameClass, "text-[#FFB900]")}>No technician ({week.unassigned.length})</div>
            {days.map((day) => (
              <div key={day} role="cell" className={cellClass}>
                {week.unassigned.filter((card) => card.scheduledDate === day).map((card) => <JobCard key={card.id} card={card} onOpen={onOpen} />)}
              </div>
            ))}
          </div>
        ) : null}

        {rows.map((row) => {
          const name = personCase(row.employeeName);
          const assign = (scheduledDate?: string) => onAssign?.({ employeeId: row.employeeId, employeeName: name, scheduledDate });
          return (
            <div key={row.employeeId} role="row" className="contents">
              <div role="rowheader" className={nameClass}>
                <RecordLink href={`/hr/employees/${row.employeeId}`} className="block text-[#E4E4E7] no-underline hover:underline focus-visible:underline">{name}</RecordLink>
                {row.cells.some((cell) => cell.cards.length) ? null : <span className="block text-[12px] text-[#A1A1AA]">No job this week</span>}
                {onAssign ? (
                  <button type="button" aria-label={`Assign a job to ${name}`} onClick={() => assign()} className="text-[12px] text-[#A1A1AA] underline underline-offset-2 hover:text-[#E4E4E7]">
                    Assign a job
                  </button>
                ) : null}
              </div>
              {row.cells.map((cell) => (
                <div key={cell.date} role="cell" className={cn(cellClass, "group", cell.off && "bg-[#27272A]/70")} onDoubleClick={(event) => event.target === event.currentTarget && assign(cell.date)}>
                  {cell.off ? <span className="block px-1 text-[12px] text-[#A1A1AA]">Time off</span> : null}
                  {cell.cards.map((card) => <JobCard key={card.id} card={card} onOpen={onOpen} />)}
                  {onAssign ? (
                    <button
                      type="button"
                      aria-label={`Assign a job to ${name} on ${formatYardDate(cell.date)}`}
                      onClick={() => assign(cell.date)}
                      className="block w-full rounded-md px-1 text-left text-[12px] text-[#A1A1AA] opacity-0 hover:text-[#E4E4E7] focus-visible:opacity-100 group-hover:opacity-100"
                    >
                      + Assign
                    </button>
                  ) : null}
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}
