"use client";

import * as React from "react";
import { DashboardBadge, DashboardPanel, cn, plainText, sentenceCase } from "@dark-horse-safety/ui";
import type { BillDocument, BillLine } from "@/lib/crm-api";
import { formatYardDate, formatYardDateTime } from "@/lib/yard-time";
import { EmptyLine, RecordLink, money } from "./record-parts";

const UNITS = { HOUR: ["hour", "hours"], DAY: ["day", "days"], MILE: ["mile", "miles"] } as const;

export function quantityLabel({ quantity, unit }: BillLine) {
  if (quantity == null) return "";
  const n = quantity.toLocaleString("en-US");
  return unit ? `${n} ${UNITS[unit][quantity === 1 ? 0 : 1]}` : n;
}

/** The client writes the item's code before its name: "300-0002 MILEAGE (ROUND TRIP)", "DHS-1018 AIR TRUCK". */
export function splitItem(item: string) {
  const [, code, name] = /^((?:\d{3}|DHS)-\d{3,5})\s+(.+)$/i.exec(item) ?? [];
  return name ? { code, name } : { code: null, name: item };
}

const LABEL = "text-[13px] font-normal text-[#A1A1AA]";

/**
 * One sales ticket (or cash sale, field ticket ...) as it was charged: item, quantity, rate, amount, then the document's
 * total. Hours are only the unit of an hourly line. No tax row: no ticket carries tax.
 */
export function TicketLines({ doc, open = true, context, onTakeOff, forCustomer }: {
  doc: BillDocument;
  open?: boolean;
  /** Off the job's own page: which job and site it was for. */
  context?: React.ReactNode;
  /** Only where a line of the office can be taken off again. */
  onTakeOff?: (line: BillLine & { office: NonNullable<BillLine["office"]> }) => void;
  /** As on the invoice: a line of the office without its reason, which is for the office only. */
  forCustomer?: boolean;
}) {
  const discounted = doc.total != null && doc.ticketTotal != null && doc.total !== doc.ticketTotal;
  const change = discounted ? doc.total! - doc.ticketTotal! : 0;
  const totals: Array<{ label: string; value: string; strong?: boolean }> = [];
  if (doc.linesTotal != null) totals.push({ label: doc.linesDiffer ? "Lines add up to" : "Subtotal", value: money(doc.linesTotal) });
  if (discounted) {
    if (doc.linesDiffer) totals.push({ label: "Total on the ticket", value: money(doc.ticketTotal!) });
    totals.push({ label: change < 0 && !doc.status ? "Discount" : "Adjustment", value: money(change) });
  }
  if (doc.total != null) {
    totals.push({ label: discounted ? (doc.status ? "Adjusted total" : "Invoiced") : "Total", value: money(doc.total), strong: true });
  }

  return (
    <DashboardPanel className="min-w-0 overflow-hidden">
      <details open={open} className="group">
        <summary className="flex cursor-pointer list-none items-start justify-between gap-4 p-4 font-sans text-[15px] leading-6 text-[#E4E4E7] [&::-webkit-details-marker]:hidden">
          <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span aria-hidden className="text-[#A1A1AA] transition-transform group-open:rotate-90">
              ›
            </span>
            <span className="font-[590]">
              {sentenceCase(doc.name)}
              {doc.number ? <> <RecordLink href={doc.ticketId ? `/operations/sales-tickets/${doc.ticketId}` : null}>{doc.number}</RecordLink></> : null}
            </span>
            {doc.date ? <span className="text-[13px] text-[#A1A1AA]">{formatYardDate(doc.date)}</span> : null}
            {context ? <span className="min-w-0 break-words text-[13px] text-[#A1A1AA]">{context}</span> : null}
            {doc.status ? <DashboardBadge variant={doc.status === "APPROVED" ? "success" : "neutral"}>{sentenceCase(doc.status.replace(/_/g, " "))}</DashboardBadge> : null}
          </span>
          <span className={cn("shrink-0 tabular-nums", doc.total == null ? "text-[13px] text-[#A1A1AA]" : "font-[590]")}>
            {doc.total == null ? "No total recorded" : money(doc.total)}
          </span>
        </summary>
        <div className="border-t-[0.5px] border-[#27272A] px-4 pb-4">
          {doc.lines.length ? (
            // On a phone each line is a small card: the item, then "116 miles × $2.00" and its amount.
            <table className="relative w-full font-sans text-[14px] leading-5 text-[#E4E4E7]">
              <thead className="sr-only sm:not-sr-only">
                <tr className="border-b-[0.5px] border-[#3F3F46]">
                  <th scope="col" className={cn(LABEL, "py-2.5 pr-4 text-left")}>Item</th>
                  <th scope="col" className={cn(LABEL, "w-[16%] px-4 py-2.5 text-right")}>Quantity</th>
                  <th scope="col" className={cn(LABEL, "w-[14%] px-4 py-2.5 text-right")}>Rate</th>
                  <th scope="col" className={cn(LABEL, "w-[16%] py-2.5 pl-4 text-right")}>Amount</th>
                </tr>
              </thead>
              <tbody>
                {doc.lines.map((line, index) => {
                  const { code, name } = splitItem(line.item);
                  const { office } = line;
                  return (
                    <tr key={index} className="flex flex-wrap items-baseline gap-x-1.5 border-t-[0.5px] border-[#27272A] py-3 first:border-t-0 sm:table-row">
                      <td className="w-full [overflow-wrap:anywhere] sm:w-auto sm:py-3 sm:pr-4">
                        {forCustomer ? (
                          plainText(name)
                        ) : office ? (
                          <>
                            {name} <DashboardBadge variant="operations">Office</DashboardBadge>
                            <span className="mt-1 block text-[13px] leading-5 text-[#A1A1AA]">
                              {office.reason}
                              <span className="block">
                                {office.by}, {formatYardDateTime(office.at)}
                                {onTakeOff ? (
                                  <button type="button" data-print-hide className="ml-3 text-[#E4E4E7] underline underline-offset-2" onClick={() => onTakeOff({ ...line, office })}>
                                    Take off
                                  </button>
                                ) : null}
                              </span>
                            </span>
                          </>
                        ) : (
                          <RecordLink href={`/crm/price-list?q=${encodeURIComponent(line.item)}`}>{plainText(name)}</RecordLink>
                        )}
                        {code ? <span className="block text-[12px] leading-4 text-[#A1A1AA]">{code}</span> : null}
                      </td>
                      <td className="mt-1 text-[13px] tabular-nums text-[#D4D4D8] sm:whitespace-nowrap sm:px-4 sm:py-3 sm:text-right sm:align-top sm:text-[14px]">{quantityLabel(line)}</td>
                      <td className="text-[13px] tabular-nums text-[#D4D4D8] sm:whitespace-nowrap sm:px-4 sm:py-3 sm:text-right sm:align-top sm:text-[14px]">
                        {line.unitPrice == null ? null : (
                          <>
                            {line.quantity == null ? null : <span aria-hidden className="sm:hidden">× </span>}
                            {money(line.unitPrice)}
                          </>
                        )}
                      </td>
                      <td className="ml-auto whitespace-nowrap text-right tabular-nums sm:py-3 sm:pl-4 sm:align-top">{line.total == null ? null : money(line.total)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <div className="pt-4">
              <EmptyLine>No lines on file for this {doc.kind === "TICKET" ? "ticket" : "document"}</EmptyLine>
            </div>
          )}
          {totals.length ? (
            <dl className="ml-auto space-y-1.5 border-t-[0.5px] border-[#3F3F46] pt-3 font-sans text-[14px] leading-5 sm:w-80">
              {totals.map((row) => (
                <div key={row.label} className={cn("flex items-baseline justify-between gap-6", row.strong ? "text-[16px] font-[590] leading-6 text-white" : "text-[#A1A1AA]")}>
                  <dt>{row.label}</dt>
                  <dd className={cn("text-right tabular-nums", !row.strong && "text-[#D4D4D8]")}>{row.value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
          {doc.linesDiffer ? (
            <p className="mt-3 font-sans text-[13px] leading-5 text-[#FFB900] sm:text-right">
              The lines on file don&apos;t add up to the total recorded on the {doc.kind === "TICKET" ? "ticket" : "document"}. The recorded total is used.
            </p>
          ) : null}
        </div>
      </details>
    </DashboardPanel>
  );
}
