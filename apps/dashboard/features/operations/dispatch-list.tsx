"use client";

import { DashboardBadge, DashboardRowActionMenu, cn, nameCase, personCase, sentenceCase, type DashboardBadgeVariant } from "@dark-horse-safety/ui";
import { RecordLink } from "@/features/records/record-parts";
import { RecordTable, type RecordColumn } from "@/features/records/record-table";
import { answerLine, cardHours, stateWords } from "@/lib/dispatch-calendar";
import { jobStatusBadge } from "@/lib/job-label";
import { NOT_LISTED, truckHref } from "@/lib/job-trucks";
import type { DispatchCard } from "@/lib/operations-api";
import { formatYardDate, formatYardDateTime } from "@/lib/yard-time";

const quiet = "text-[#A1A1AA]";
/** Somebody in the office has to act. */
const act = "text-[#FFB900]";
const plainLink = "no-underline hover:underline focus-visible:underline";

const TONES: Record<string, DashboardBadgeVariant> = { NO_TECHNICIAN: "warning", POSTED: "info", ACCEPTED: "success", DECLINED: "error", NO_RESPONSE: "error", CONFLICT: "error" };
export const stateTone = (state: string) => TONES[state] ?? "neutral";

/** The job has moved on since the technician answered, or stands still: what its own page says. */
export const jobStepWords = (card: Pick<DispatchCard, "jobStep">) => (["IN_PROGRESS", "WAITING_REVIEW", "ON_HOLD"].includes(card.jobStep ?? "") ? `Job: ${jobStatusBadge({ shownStatus: card.jobStep }).label.toLowerCase()}` : null);

export function StateBadge({ card }: { card: Pick<DispatchCard, "state"> }) {
  return <DashboardBadge variant={stateTone(card.state)}>{stateWords(card.state)}</DashboardBadge>;
}

/** The jobs of the week, one row per technician on a job. */
export function DispatchList({ cards, menu }: { cards: DispatchCard[]; menu: (card: DispatchCard) => Array<{ id: string; label: string; onSelect: () => void }> }) {
  const columns: RecordColumn<DispatchCard>[] = [
    {
      id: "job",
      header: "Job",
      className: "w-[150px]",
      cell: (card) => (
        <>
          <RecordLink href={`/operations/work-orders/${card.workOrderId}`} className="font-[510]">{card.workOrderCode}</RecordLink>
          <span className={cn("block", quiet)}>{card.jobTypes.length ? sentenceCase(card.jobTypes.join(", ")) : "No job type"}</span>
          {card.highPriority ? <span className={cn("block", act)}>High priority</span> : null}
        </>
      ),
    },
    {
      id: "day",
      header: "Day",
      className: "w-[125px]",
      cell: (card) => (
        <>
          {formatYardDate(card.scheduledDate, { weekday: "short", month: "short", day: "numeric" })}
          {cardHours(card) ? <span className={cn("block", quiet)}>{cardHours(card)}</span> : null}
        </>
      ),
    },
    {
      id: "customer",
      header: "Customer and site",
      cell: (card) => (
        <>
          <RecordLink href={`/crm/accounts/${card.customerId}`} className={plainLink}>{nameCase(card.customerName)}</RecordLink>
          {card.locationName === "—" ? null : (
            <span className={cn("block", quiet)}>
              <RecordLink href={card.locationId ? `/crm/locations/${card.locationId}` : null} className={card.locationId ? plainLink : undefined}>{nameCase(card.locationName)}</RecordLink>
              {card.locationMeta ? `, ${nameCase(card.locationMeta)}` : ""}
            </span>
          )}
        </>
      ),
    },
    {
      id: "technician",
      header: "Technician",
      className: "w-[140px]",
      cell: (card) =>
        card.employeeId ? <RecordLink href={`/hr/employees/${card.employeeId}`} className={plainLink}>{personCase(card.employeeName)}</RecordLink> : <span className={card.state === "NO_TECHNICIAN" ? act : quiet}>Nobody yet</span>,
    },
    {
      id: "answer",
      header: "Answer",
      className: "w-[230px]",
      cell: (card) => {
        const [answer, step] = [answerLine(card), jobStepWords(card)];
        return (
          <>
            <StateBadge card={card} />
            {answer ? <span className={cn("mt-1 block", quiet)}>{answer}</span> : null}
            {step ? <span className={cn("block", quiet)}>{step}</span> : null}
            {card.problems?.map((problem) => (
              <span key={problem.text} className="mt-1 block text-[#FF6467]">
                Problem: <RecordLink href={problem.href}>{problem.text}</RecordLink>
              </span>
            ))}
            {card.overrideReason ? <span className={cn("block", quiet)}>Allowed by {card.overrideByName ?? "a manager"}: {card.overrideReason}</span> : null}
          </>
        );
      },
    },
    // The columns below are there when a row has something to say in them.
    ...(cards.some((card) => card.trucks?.length)
      ? [
          {
            id: "truck",
            header: "Truck",
            className: "w-[120px]",
            cell: (card: DispatchCard) =>
              card.trucks?.length ? (
                card.trucks.map((truck) => (
                  <span key={truck.name} className="block">
                    <RecordLink href={truckHref(truck)} className={plainLink}>{truck.name}</RecordLink>
                    {truck.old ? <span className={cn("block", quiet)}>{NOT_LISTED}</span> : null}
                  </span>
                ))
              ) : (
                <span className={quiet}>None named</span>
              ),
          },
        ]
      : []),
    ...(cards.some((card) => card.postedAt)
      ? [{ id: "posted", header: "Posted", className: "w-[130px]", cell: (card: DispatchCard) => (card.postedAt ? formatYardDateTime(card.postedAt, { month: "short", day: "numeric" }) : <span className={quiet}>Not posted</span>) }]
      : []),
  ];
  return (
    <div className="overflow-x-auto rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-4 pt-3 sm:px-2 sm:pt-2">
      <RecordTable
        label="Jobs of the week"
        className="sm:min-w-[1000px]"
        columns={columns}
        rows={cards}
        getKey={(card) => card.id}
        rowHref={(card) => `/operations/work-orders/${card.workOrderId}`}
        menu={(card) => <DashboardRowActionMenu items={menu(card)} />}
      />
    </div>
  );
}
