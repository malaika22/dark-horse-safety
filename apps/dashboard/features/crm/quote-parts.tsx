"use client";

import * as React from "react";
import { DashboardBadge, cn, sentenceCase, type DashboardBadgeVariant } from "@dark-horse-safety/ui";
import type { CrmQuoteOverview } from "@/lib/crm-api";
import { formatYardDate, yardTodayYmd, yardYmd } from "@/lib/yard-time";

export const MUTED = "text-[13px] leading-5 text-[#A1A1AA]";
export const LINK = "underline decoration-[#52525B] underline-offset-2 hover:decoration-current focus-visible:decoration-current";

/** A quote's one line: item names in capitals joined by "and" ("SITE SAFETY and AIR TRUCK") are capitals too. */
export function plainSubject(subject: string) {
  if (/[a-z]/.test(subject.replace(/ and (\d+ more$)?/g, " "))) return subject;
  return subject.split(/(, | and )/).map(sentenceCase).join("");
}

/** "300-0001 SITE SAFETY" → the client's item code and the name. */
export function splitItem(item: string) {
  const found = item.trim().match(/^(DHS-\d+[A-Z]?|\d{3}-\d{4}[A-Z]?)\s+(\S[\s\S]*)$/);
  return { code: found?.[1] ?? null, name: sentenceCase((found?.[2] ?? item).replace(/\s*[·•|–—-]?\s*manual\s*override\s*/gi, " ").replace(/\s+/g, " ").trim()) || item };
}

export function ago(iso?: string | null) {
  const day = yardYmd(iso);
  if (!day) return "";
  const days = Math.round((Date.parse(yardTodayYmd()) - Date.parse(day)) / 86_400_000);
  if (days < 0) return days === -1 ? "tomorrow" : `in ${-days} days`;
  if (days < 2) return days ? "yesterday" : "today";
  if (days < 60) return `${days} days ago`;
  const months = Math.floor(days / 30.44);
  if (months < 24) return `${months} months ago`;
  return `${Math.floor(days / 365.25)} years ago`;
}

export const dayAndAgo = (iso?: string | null) => (iso ? `${formatYardDate(iso)}, ${ago(iso)}` : null);
export const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

const STATUS: Record<string, { label: string; variant: DashboardBadgeVariant }> = {
  DRAFT: { label: "Draft", variant: "neutral" },
  SENT: { label: "Sent", variant: "info" },
  OPEN: { label: "Approved", variant: "success" },
  APPROVED: { label: "Approved", variant: "success" },
  WON: { label: "Won", variant: "success" },
  CONVERTED: { label: "Became a job", variant: "success" },
  LOST: { label: "Lost", variant: "neutral" },
  EXPIRED: { label: "Expired", variant: "warning" },
  ARCHIVED: { label: "Archived", variant: "neutral" },
};

/** A sent quote is not a problem: red is left out here. */
export const quoteStatus = (status: string) =>
  STATUS[status.toUpperCase()] ?? { label: sentenceCase(status.replace(/_/g, " ").toUpperCase()), variant: "neutral" as const };

export function QuoteStatusBadge({ status }: { status: string }) {
  const { label, variant } = quoteStatus(status);
  return <DashboardBadge variant={variant}>{label}</DashboardBadge>;
}

/** Label and value, one under the other; a pair with no value is left out. */
export function Pairs({ items, className }: { items: { label: string; value: React.ReactNode }[]; className?: string }) {
  const filled = items.filter(({ value }) => value !== null && value !== undefined && value !== "" && value !== false);
  if (!filled.length) return null;
  return (
    <dl className={cn("grid grid-cols-1 gap-x-6 gap-y-3.5 font-sans", className)}>
      {filled.map(({ label, value }) => (
        <div key={label} className="min-w-0">
          <dt className="text-[12px] uppercase leading-4 text-[#A1A1AA]">{label}</dt>
          <dd className="mt-1 whitespace-pre-line text-[14px] leading-5 text-[#E4E4E7] [overflow-wrap:anywhere]">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Rows<T>({ items, getKey, render, first }: { items: T[]; getKey: (item: T) => string; render: (item: T) => React.ReactNode; first?: number }) {
  const [all, setAll] = React.useState(false);
  const shown = first && !all ? items.slice(0, first) : items;
  return (
    <>
      <ul className="divide-y-[0.5px] divide-[#27272A] font-sans text-[14px] leading-5 text-[#E4E4E7]">
        {shown.map((item) => (
          <li key={getKey(item)} className="py-3 first:pt-0 last:pb-0">
            {render(item)}
          </li>
        ))}
      </ul>
      {first && items.length > first ? (
        <button type="button" aria-expanded={all} onClick={() => setAll((v) => !v)} className={cn("mt-3 font-sans", MUTED, LINK)}>
          {all ? "Show fewer" : `Show all ${items.length}`}
        </button>
      ) : null}
    </>
  );
}

export function Row({ title, lines, trailing }: { title: React.ReactNode; lines?: React.ReactNode[]; trailing?: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0 [overflow-wrap:anywhere]">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">{title}</div>
        {(lines ?? []).filter(Boolean).map((line, index) => (
          <p key={index} className={cn("mt-0.5", MUTED)}>
            {line}
          </p>
        ))}
      </div>
      {trailing ? <div className="shrink-0 text-right tabular-nums">{trailing}</div> : null}
    </div>
  );
}

type Line = NonNullable<CrmQuoteOverview["lineItems"]>[number];
export type QuoteLine = Line;

/** Tax as a share (0.0825), discount in percent (10). */
export type QuoteRates = { tax: number; discount: number };

/** What the quote form saved in the notes ("Tax: 8.25%", "Discount: 10%"); quotes without them (all imported ones) have none. */
export function quoteRates(notes?: string | null): QuoteRates {
  const tax = Number(notes?.match(/Tax:\s*([\d.]+)%/i)?.[1]);
  const discount = Number(notes?.split(/\[INTERNAL\]/i)[0]?.match(/^Discount:\s*([\d.]+)%/im)?.[1]);
  return { tax: Number.isFinite(tax) ? tax / 100 : 0, discount: Number.isFinite(discount) ? Math.min(100, discount) : 0 };
}

const cents = (n: number) => Math.round(n * 100) / 100;

/**
 * The app has one stored total, after the discount and before tax. Client quotes can hold a total above their lines:
 * the gap is named, never hidden. A quote saved before the total took the discount off holds the plain sum of its
 * lines: it keeps that total, without a discount line, until it is saved again.
 */
export function quoteTotals(amount: string | number, lines: Pick<Line, "amount">[], rates: QuoteRates) {
  const items = cents(lines.reduce((sum, line) => sum + Number(line.amount || 0), 0));
  const stored = Number(amount) || (rates.discount >= 100 ? 0 : items);
  const discount = cents(stored - items) ? cents(items * (rates.discount / 100)) : 0;
  const tax = cents((items - discount) * rates.tax);
  return { items, discount, other: cents(stored - items + discount), tax, total: cents(stored + tax) };
}
