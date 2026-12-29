"use client";

import * as React from "react";
import Link from "next/link";
import {
  DashboardBadge,
  DashboardMenuPopover,
  DashboardPanel,
  DashboardPanelTitle,
  DashboardToolbarButton,
  cn,
  type DashboardBadgeVariant,
  type DashboardMenuItem,
  type PanelIconName,
} from "@dark-horse-safety/ui";

// Shared by every record page (work order, customer, employee, asset).

export const money = (n: number) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD" });

/** A related record: a link to its page, or plain text when the page isn't known. */
export function RecordLink({ href, children, className }: { href?: string | null; children: React.ReactNode; className?: string }) {
  if (!href) return <span className={className}>{children}</span>;
  return (
    <Link
      href={href}
      className={cn("underline decoration-[#52525B] underline-offset-2 hover:decoration-current focus-visible:decoration-current", className)}
    >
      {children}
    </Link>
  );
}

/** The one honest line for something this record doesn't have ("Not billed", "No forms filed"). */
export function EmptyLine({ children }: { children: React.ReactNode }) {
  return <p className="font-sans text-[12px] uppercase leading-5 text-[#71717B]">{children}</p>;
}

export type Fact = { label: string; value: React.ReactNode };

/** Label / value pairs. A fact with no value is left out, never shown as "—". */
export function Facts({ items, className }: { items: Fact[]; className?: string }) {
  const filled = items.filter(({ value }) => value !== null && value !== undefined && value !== "" && value !== false);
  if (!filled.length) return null;
  return (
    <dl className={cn("grid grid-cols-1 gap-x-6 gap-y-4 font-sans uppercase min-[420px]:grid-cols-2", className)}>
      {filled.map(({ label, value }) => (
        <div key={label} className="min-w-0">
          <dt className="text-[12px] leading-4 text-[#71717B]">{label}</dt>
          <dd className="mt-1 break-words text-[13px] leading-5 text-[#E4E4E7]">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function RecordPanel({
  title,
  icon,
  trailing,
  children,
}: {
  title: string;
  icon?: PanelIconName;
  trailing?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <DashboardPanel className="min-w-0 p-4">
      <DashboardPanelTitle icon={icon} title={title} trailing={trailing} />
      <div className="mt-4">{children}</div>
    </DashboardPanel>
  );
}

/** Name, status in words, "Client record" mark, the key facts and the actions of one record. */
export function RecordHeader({
  title,
  code,
  status,
  clientRecord,
  facts,
  actions,
  media,
  statusNote,
}: {
  title: string;
  /** For records whose title is a name. */
  code?: string;
  status?: { label: string; variant: DashboardBadgeVariant };
  /** Imported from the client: read-only, unless the hint given here says otherwise. */
  clientRecord?: boolean | string;
  facts: Fact[];
  actions?: React.ReactNode;
  /** A photo or an icon, before the name. */
  media?: React.ReactNode;
  /** Short text right after the status ("+1 more"). */
  statusNote?: React.ReactNode;
}) {
  return (
    <DashboardPanel className="p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {media}
          <h1 className="min-w-0 break-words font-sans text-[22px] font-[590] uppercase leading-7 text-[#E4E4E7]">{title}</h1>
          {code ? <span className="break-all font-sans text-[12px] uppercase text-[#71717B]">{code}</span> : null}
          {status ? <DashboardBadge variant={status.variant}>{status.label}</DashboardBadge> : null}
          {statusNote}
          {clientRecord ? (
            <DashboardBadge variant="neutral" title={typeof clientRecord === "string" ? clientRecord : "From the client's records: read-only"}>
              Client record
            </DashboardBadge>
          ) : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      <Facts items={facts} className="mt-4 sm:grid-cols-3 xl:grid-cols-5" />
    </DashboardPanel>
  );
}

/** The actions that are not the main one. */
export function RecordMenu({ items }: { items: DashboardMenuItem[] }) {
  const [open, setOpen] = React.useState(false);
  const anchor = React.useRef<HTMLButtonElement>(null);
  return (
    <>
      <DashboardToolbarButton ref={anchor} showChevron aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        More
      </DashboardToolbarButton>
      <DashboardMenuPopover open={open} onClose={() => setOpen(false)} anchorRef={anchor} items={items} className="min-w-[200px]" />
    </>
  );
}

export function RecordRows<T>({ items, getKey, render }: { items: T[]; getKey: (item: T, index: number) => string; render: (item: T) => React.ReactNode }) {
  return (
    <ul className="divide-y-[0.5px] divide-[#27272A] font-sans text-[13px] uppercase leading-5 text-[#E4E4E7]">
      {items.map((item, index) => (
        <li key={getKey(item, index)} className="py-2.5 first:pt-0 last:pb-0">
          {render(item)}
        </li>
      ))}
    </ul>
  );
}

/** Related records: the first 5, the rest behind "View all". `items` come in the order to show, newest first. */
export function RelatedList<T>({
  title,
  icon,
  items,
  getKey,
  render,
  empty,
  first = 5,
}: {
  title: string;
  icon?: PanelIconName;
  items: T[];
  getKey: (item: T, index: number) => string;
  render: (item: T) => React.ReactNode;
  /** Shown when there are none; without it an empty list is left out. */
  empty?: string;
  first?: number;
}) {
  const [all, setAll] = React.useState(false);
  if (!items.length && !empty) return null;
  return (
    <RecordPanel title={items.length ? `${title} · ${items.length}` : title} icon={icon}>
      {items.length ? (
        <RecordRows items={all ? items : items.slice(0, first)} getKey={getKey} render={render} />
      ) : (
        <EmptyLine>{empty}</EmptyLine>
      )}
      {items.length > first ? (
        <button
          type="button"
          aria-expanded={all}
          onClick={() => setAll((v) => !v)}
          className="mt-3 font-sans text-[12px] uppercase text-[#A1A1AA] underline underline-offset-2 hover:text-[#E4E4E7]"
        >
          {all ? "Show fewer" : `View all ${items.length}`}
        </button>
      ) : null}
    </RecordPanel>
  );
}

/** One related record in a list: its name on the left, a figure or state on the right, details under it. */
export function RelatedRow({ title, meta, trailing }: { title: React.ReactNode; meta?: Array<React.ReactNode>; trailing?: React.ReactNode }) {
  const details = (meta ?? []).filter(Boolean);
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0 break-words">
        <div>{title}</div>
        {details.length ? (
          <div className="text-[12px] text-[#71717B]">
            {details.map((detail, index) => (
              <React.Fragment key={index}>
                {index ? " · " : null}
                {detail}
              </React.Fragment>
            ))}
          </div>
        ) : null}
      </div>
      {trailing ? <div className="shrink-0 text-right">{trailing}</div> : null}
    </div>
  );
}
