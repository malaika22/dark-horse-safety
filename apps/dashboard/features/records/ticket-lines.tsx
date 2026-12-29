"use client";

import * as React from "react";
import { DashboardBadge, DashboardPanel, cn } from "@dark-horse-safety/ui";
import type { BillDocument, BillLine } from "@/lib/crm-api";
import { formatYardDate } from "@/lib/yard-time";
import { EmptyLine, RecordLink, money } from "./record-parts";

const UNITS = { HOUR: ["hour", "hours"], DAY: ["day", "days"], MILE: ["mile", "miles"] } as const;

function quantityLabel({ quantity, unit }: BillLine) {
  if (quantity == null) return "";
  const n = quantity.toLocaleString("en-US");
  return unit ? `${n} ${UNITS[unit][quantity === 1 ? 0 : 1]}` : n;
}

/**
 * One sales ticket (or cash sale, field ticket ...) as it was charged: item, quantity, unit price, line total, then the
 * document's total. There is no hours or rate column: hours are only the unit of an hourly line.
 */
export function TicketLines({ doc, open = true, context }: { doc: BillDocument; open?: boolean; /** Off the job's own page: which job and site it was for. */ context?: React.ReactNode }) {
  const discounted = doc.total != null && doc.ticketTotal != null && doc.total !== doc.ticketTotal;
  const change = discounted ? doc.total! - doc.ticketTotal! : 0;
  const totals: Array<{ label: string; value: string; strong?: boolean }> = [];
  if (doc.linesDiffer) totals.push({ label: "Lines add up to", value: money(doc.linesTotal!) });
  if (discounted) {
    totals.push({ label: "Ticket total", value: money(doc.ticketTotal!) });
    totals.push({ label: change < 0 && !doc.status ? "Discount" : "Adjustment", value: money(change) });
  }
  if (doc.total != null) {
    totals.push({ label: discounted ? (doc.status ? "Adjusted total" : "Invoiced") : doc.kind === "TICKET" ? "Ticket total" : "Total", value: money(doc.total), strong: true });
  }

  return (
    <DashboardPanel className="min-w-0 overflow-hidden">
      <details open={open} className="group">
        <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-x-4 gap-y-1 p-4 font-sans text-[13px] uppercase leading-5 text-[#E4E4E7] [&::-webkit-details-marker]:hidden">
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 break-words">
            <span aria-hidden className="text-[#71717B] transition-transform group-open:rotate-90">
              ›
            </span>
            <span>{doc.name}</span>
            {doc.number ? <RecordLink href={doc.ticketId ? `/operations/sales-tickets/${doc.ticketId}` : null}>{doc.number}</RecordLink> : null}
            {doc.date ? <span className="text-[12px] text-[#71717B]">{formatYardDate(doc.date)}</span> : null}
            {context ? <span className="min-w-0 break-words text-[12px] text-[#A1A1AA]">{context}</span> : null}
            {doc.status ? <DashboardBadge variant={doc.status === "APPROVED" ? "success" : "neutral"}>{doc.status.replace(/_/g, " ")}</DashboardBadge> : null}
          </span>
          <span className={doc.total == null ? "text-[12px] text-[#71717B]" : undefined}>{doc.total == null ? "No total recorded" : money(doc.total)}</span>
        </summary>
        <div className="border-t-[0.5px] border-[#27272A] px-4 pb-4">
          {doc.lines.length ? (
            // On a phone each line stacks: the item, then quantity, price and total under it.
            <table className="w-full font-sans text-[13px] uppercase leading-5 text-[#E4E4E7]">
              <thead className="sr-only sm:not-sr-only">
                <tr className="text-[12px] text-[#71717B]">
                  <th scope="col" className="py-2.5 pr-4 text-left font-normal">Item</th>
                  <th scope="col" className="px-4 py-2.5 text-right font-normal">Quantity</th>
                  <th scope="col" className="px-4 py-2.5 text-right font-normal">Unit price</th>
                  <th scope="col" className="py-2.5 pl-4 text-right font-normal">Line total</th>
                </tr>
              </thead>
              <tbody>
                {doc.lines.map((line, index) => (
                  <tr key={index} className="flex flex-wrap items-baseline gap-x-2 border-t-[0.5px] border-[#27272A] py-2.5 first:border-t-0 sm:table-row sm:first:border-t-[0.5px]">
                    <td className="w-full [overflow-wrap:anywhere] sm:w-auto sm:py-2.5 sm:pr-4">{line.item}</td>
                    <td className="text-[12px] text-[#A1A1AA] sm:whitespace-nowrap sm:px-4 sm:py-2.5 sm:text-right sm:text-[13px] sm:text-[#E4E4E7]">{quantityLabel(line)}</td>
                    <td className="text-[12px] text-[#A1A1AA] sm:whitespace-nowrap sm:px-4 sm:py-2.5 sm:text-right sm:text-[13px] sm:text-[#E4E4E7]">
                      {line.unitPrice == null ? null : (
                        <>
                          <span aria-hidden className="sm:hidden">× </span>
                          {money(line.unitPrice)}
                        </>
                      )}
                    </td>
                    <td className="ml-auto whitespace-nowrap text-right sm:py-2.5 sm:pl-4">{line.total == null ? null : money(line.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="pt-4">
              <EmptyLine>No lines on file for this {doc.kind === "TICKET" ? "ticket" : "document"}</EmptyLine>
            </div>
          )}
          {totals.length ? (
            <dl className="mt-1 space-y-1 border-t-[0.5px] border-[#27272A] pt-3 font-sans text-[13px] uppercase leading-5">
              {totals.map((row) => (
                <div key={row.label} className={cn("flex justify-end gap-6", row.strong ? "text-[#E4E4E7]" : "text-[#A1A1AA]")}>
                  <dt>{row.label}</dt>
                  <dd className="min-w-24 text-right">{row.value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
          {doc.linesDiffer ? (
            <p className="mt-2 font-sans text-[12px] leading-5 text-[#FFB900]">The lines on file don&apos;t add up to the total recorded on the {doc.kind === "TICKET" ? "ticket" : "document"}. The recorded total is used.</p>
          ) : null}
        </div>
      </details>
    </DashboardPanel>
  );
}
