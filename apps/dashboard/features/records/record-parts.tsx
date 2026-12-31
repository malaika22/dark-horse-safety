"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  DashboardBadge,
  DashboardMenuPopover,
  DashboardPanel,
  DashboardPanelTitle,
  DashboardToolbarButton,
  PanelIcon,
  cn,
  type DashboardBadgeVariant,
  type DashboardMenuItem,
  type PanelIconName,
} from "@dark-horse-safety/ui";

// Shared by every record page (work order, customer, employee, asset).

export const money = (n: number) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD" });

/** A related record: a link to its page, or plain text when the page isn't known. */
export function RecordLink({ href, children, className, onClick }: { href?: string | null; children: React.ReactNode; className?: string; onClick?: () => void }) {
  if (!href) return <span className={className}>{children}</span>;
  return (
    <Link
      href={href}
      onClick={onClick}
      className={cn("underline decoration-[#52525B] underline-offset-2 hover:decoration-current focus-visible:decoration-current", className)}
    >
      {children}
    </Link>
  );
}

/** A point on the map, in a new tab. */
export function MapLink({ lat, lng, children }: { lat: number; lng: number; children: React.ReactNode }) {
  return (
    <a href={`https://www.google.com/maps?q=${lat},${lng}`} target="_blank" rel="noreferrer" className="underline decoration-[#52525B] underline-offset-2 hover:decoration-current">
      {children}
    </a>
  );
}

/** The map link of a point kept as text ("31.5, -102.2"); nothing when the text is no point. */
export function PointLink({ point, children }: { point?: string | null; children: React.ReactNode }) {
  const [, lat, lng] = /^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/.exec(point ?? "") ?? [];
  return lat && lng ? <MapLink lat={Number(lat)} lng={Number(lng)}>{children}</MapLink> : null;
}

/** The one honest line for something this record doesn't have ("Not billed", "No forms filed"). */
export function EmptyLine({ children }: { children: React.ReactNode }) {
  return <p className="font-sans text-[12px] uppercase readable:text-[13px] readable:normal-case leading-5 text-[#71717B] readable:text-[#A1A1AA]">{children}</p>;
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
          <dt className="text-[12px] leading-4 text-[#71717B] readable:text-[13px] readable:normal-case readable:text-[#A1A1AA]">{label}</dt>
          <dd className="mt-1 break-words text-[13px] leading-5 text-[#E4E4E7] readable:text-[14px] readable:normal-case">{value}</dd>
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
      <DashboardPanelTitle icon={icon} title={title} trailing={trailing} titleClassName="readable:normal-case" />
      <div className="mt-4">{children}</div>
    </DashboardPanel>
  );
}

export type RecordEmptyProps = {
  icon?: PanelIconName;
  /** What is true, in a few words: "No forms filed for this job". */
  title: string;
  /** Why, only when the page knows it. */
  why?: React.ReactNode;
  /** What will show here. */
  later?: React.ReactNode;
  /** `none`: nothing recorded. `na`: this kind of record never has it. `failed`: it could not be loaded. */
  kind?: "none" | "na" | "failed";
  /** One thing to do about it, for people who may. */
  action?: { label: string; onClick?: () => void; href?: string } | null | false;
  /** Where related records are. */
  link?: { label: string; href: string } | null | false;
};

/** A tab (or a part of one) with nothing in it, said so that it reads as finished. `bare` leaves out the panel around it. */
export function RecordEmpty({ icon = "document", title, why, later, kind = "none", action, link, bare }: RecordEmptyProps & { bare?: boolean }) {
  const router = useRouter();
  const body = (
    <div role={kind === "failed" ? "alert" : undefined} className="flex flex-col items-center px-4 py-8 text-center font-sans normal-case sm:py-10">
      <span
        aria-hidden
        className={cn(
          "flex h-12 w-12 items-center justify-center rounded-full border-[1px] text-[#A1A1AA]",
          kind === "na" ? "border-dashed border-[#3F3F46]" : kind === "failed" ? "border-[#7F1D1D] text-[#FF6467]" : "border-transparent bg-[#27272A]",
        )}
      >
        {kind === "failed" ? <span className="text-[20px] font-[590]">!</span> : <PanelIcon name={icon} />}
      </span>
      <h2 className="mt-3 text-[16px] font-[510] leading-6 text-[#E4E4E7]">{title}</h2>
      {why ? <p className="mt-1 max-w-[52ch] text-[14px] leading-5 text-[#A1A1AA]">{why}</p> : null}
      {later ? <p className="mt-1 max-w-[52ch] text-[14px] leading-5 text-[#A1A1AA]">{later}</p> : null}
      {action || link ? (
        <div className="mt-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-2">
          {action ? (
            <DashboardToolbarButton onClick={() => (action.onClick ? action.onClick() : action.href && router.push(action.href))}>{action.label}</DashboardToolbarButton>
          ) : null}
          {link ? (
            <RecordLink href={link.href} className="text-[14px] text-[#D4D4D8]">
              {link.label}
            </RecordLink>
          ) : null}
        </div>
      ) : null}
    </div>
  );
  return bare ? body : <DashboardPanel>{body}</DashboardPanel>;
}

/** On an Overview: what this record has none of, in one line; each part opens its tab. */
export function RecordMissing({ items, openTab }: { items: Array<{ text: string; tab?: string; onClick?: () => void } | null | false>; openTab: (id: string) => void }) {
  const shown = items.filter((item) => item !== null && item !== false);
  if (!shown.length) return null;
  return (
    <p className="font-sans text-[13px] normal-case leading-6 text-[#A1A1AA]">
      {shown.map(({ text, tab, onClick }, index) => (
        <React.Fragment key={text}>
          {index ? " · " : null}
          {tab || onClick ? (
            <button type="button" onClick={() => (onClick ? onClick() : openTab(tab!))} className="underline decoration-[#52525B] underline-offset-2 hover:text-[#E4E4E7]">
              {text}
            </button>
          ) : (
            text
          )}
        </React.Fragment>
      ))}
    </p>
  );
}

/** The block before a record's name: its picture, a large icon for its kind, or a person's initials. */
export function RecordMedia({ children }: { children: React.ReactNode }) {
  return (
    <span className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-[12px] bg-[#27272A] font-sans text-[22px] font-[510] text-[#D4D4D8] sm:h-24 sm:w-24 sm:text-[32px]">
      {children}
    </span>
  );
}

const ARROW = "inline-flex h-7 w-7 items-center justify-center rounded-md text-[16px] leading-none text-[#A1A1AA] hover:bg-white/5 hover:text-[#E4E4E7] disabled:cursor-not-allowed disabled:opacity-40";

/** The records before and after this one in its list: "‹ 803 of 867 ›". */
export function RecordNeighbors({ what, position, total, onPrevious, onNext }: { /** "asset": for screen readers. */ what: string; position?: number; total?: number; onPrevious?: (() => void) | null | false; onNext?: (() => void) | null | false }) {
  return (
    <nav aria-label={`Other ${what}s in the list`} className="flex shrink-0 items-center gap-1 whitespace-nowrap font-sans text-[13px] tabular-nums text-[#A1A1AA]" data-print-hide>
      <button type="button" aria-label={`Previous ${what}`} title={`Previous ${what}`} disabled={!onPrevious} onClick={() => onPrevious && onPrevious()} className={ARROW}>
        ‹
      </button>
      {position && total ? (
        <span>
          {position.toLocaleString("en-US")} of {total.toLocaleString("en-US")}
        </span>
      ) : null}
      <button type="button" aria-label={`Next ${what}`} title={`Next ${what}`} disabled={!onNext} onClick={() => onNext && onNext()} className={ARROW}>
        ›
      </button>
    </nav>
  );
}

/** Name, status in words, the one problem to know first, the key facts and the actions of one record. */
export function RecordHeader({
  title,
  code,
  status,
  clientRecord,
  facts,
  actions,
  media,
  statusNote,
  problem,
  neighbors,
}: {
  title: string;
  /** The small line above the title: its number, its kind. For records whose title is a name. */
  code?: React.ReactNode;
  status?: { label: string; variant: DashboardBadgeVariant };
  /** Imported from the client: read-only, unless the hint given here says otherwise. */
  clientRecord?: boolean | string;
  facts: Fact[];
  actions?: React.ReactNode;
  /** Before the name: a RecordMedia with a photo, an icon or initials. */
  media?: React.ReactNode;
  /** What is wrong, with the reason and what to do, on its own line. */
  problem?: { tone: "error" | "warning"; text: React.ReactNode } | null;
  /** A RecordNeighbors. */
  neighbors?: React.ReactNode;
  /** Short text right after the status ("+1 more"). */
  statusNote?: React.ReactNode;
}) {
  return (
    <DashboardPanel className="p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
        <div className="flex min-w-0 items-start gap-3 sm:gap-4">
          {media}
          <div className="min-w-0 font-sans">
            {code ? <p className="break-words text-[13px] leading-5 text-[#A1A1AA]">{code}</p> : null}
            <h1 className="break-words text-[20px] font-[590] leading-7 text-[#E4E4E7] sm:text-[22px]">{title}</h1>
            {status || statusNote || clientRecord ? (
              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] leading-5 text-[#A1A1AA]">
                {status ? <DashboardBadge variant={status.variant}>{status.label}</DashboardBadge> : null}
                {statusNote}
                {clientRecord ? <span title={typeof clientRecord === "string" ? clientRecord : "From the client's records: read-only"}>Client record</span> : null}
              </div>
            ) : null}
          </div>
        </div>
        {actions || neighbors ? (
          <div className="flex shrink-0 flex-row-reverse flex-wrap items-center justify-between gap-2 sm:max-w-[55%] sm:flex-col sm:items-end">
            {neighbors ?? <span />}
            {actions ? <div className="flex flex-wrap items-center gap-2 sm:justify-end">{actions}</div> : null}
          </div>
        ) : null}
      </div>
      {problem ? (
        <div
          className={cn(
            "mt-3 break-words rounded-lg border-l-[3px] px-3 py-2 font-sans text-[14px] leading-5 text-[#E4E4E7]",
            problem.tone === "error" ? "border-[#FF6467] bg-[#FF6467]/10" : "border-[#FFB900] bg-[#FFB900]/10",
          )}
        >
          {problem.text}
        </div>
      ) : null}
      {/* One even row; two columns on a phone. */}
      <Facts items={facts} className="mt-3 grid-cols-2 gap-y-3 border-t-[0.5px] border-[#27272A] pt-3 sm:grid-cols-3 lg:auto-cols-fr lg:grid-flow-col lg:grid-cols-none" />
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
    <ul className="divide-y-[0.5px] divide-[#27272A] font-sans text-[13px] readable:text-[14px] uppercase readable:normal-case leading-5 text-[#E4E4E7]">
      {items.map((item, index) => (
        <li key={getKey(item, index)} className="py-2.5 readable:py-3 first:pt-0 last:pb-0">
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
          className="mt-3 font-sans text-[12px] uppercase readable:normal-case text-[#A1A1AA] underline underline-offset-2 hover:text-[#E4E4E7]"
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
          <div className="text-[12px] text-[#71717B] readable:text-[13px] readable:text-[#A1A1AA]">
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
