"use client";

import * as React from "react";
import Link from "next/link";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { ArrowUpRight01Icon } from "@hugeicons/core-free-icons";
import { DashboardPanel } from "@dark-horse-safety/ui";

/** Shared building blocks for the Figma "cockpit" style dashboards (Figma 1765:60229). */
export const GREEN = "#00C950";
export const RED = "#FB2C36";
export const AMBER = "#FE9A00";
export const BLUE = "#2B7FFF";
export const GREY = "#3F3F46";

export const money = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
/** Pay amounts come back null when they are not available. */
export const payLabel = (n: number | null) => (n == null ? "—" : money(n));

/** Figma uses the Hugeicons stroke-rounded set at 14px. */
export function Icon({
  icon,
  size = 14,
  color = "currentColor",
  className,
}: {
  icon: IconSvgElement;
  size?: number;
  color?: string;
  className?: string;
}) {
  return <HugeiconsIcon icon={icon} size={size} color={color} strokeWidth={1.5} className={className} aria-hidden />;
}

export function SectionHead({ title, href, action }: { title: string; href?: string; action?: string }) {
  return (
    <div className="mb-2 flex items-center justify-between">
      <h2 className="font-sans text-[13px] uppercase leading-5 text-[#71717B] readable:text-[#A1A1AA]">{title}</h2>
      {href && action ? (
        <Link href={href} className="flex items-center gap-0.5 font-sans text-[13px] uppercase readable:normal-case leading-5 text-[#E4E4E7] hover:text-white">
          {action}
          <Icon icon={ArrowUpRight01Icon} />
        </Link>
      ) : null}
    </div>
  );
}

export function Dot({ color }: { color: string }) {
  return <span className="inline-block size-1.5 shrink-0 rounded-full" style={{ background: color }} />;
}

export function Legend({ items }: { items: Array<{ color: string; label: string }> }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      {items.map((i) => (
        <span key={i.label} className="flex items-center gap-1.5 font-sans text-[12px] uppercase leading-4 text-[#71717B]">
          <Dot color={i.color} />
          {i.label}
        </span>
      ))}
    </div>
  );
}

export function SegBar({ parts, height = 6 }: { parts: Array<{ value: number; color: string }>; height?: number }) {
  const total = parts.reduce((a, p) => a + p.value, 0);
  return (
    <div className="flex w-full gap-0.5 overflow-hidden rounded-full" style={{ height }}>
      {total === 0 ? (
        <div className="w-full" style={{ background: GREY }} />
      ) : (
        parts
          .filter((p) => p.value > 0)
          .map((p, i) => <div key={i} style={{ width: `${(p.value / total) * 100}%`, background: p.color }} />)
      )}
    </div>
  );
}

/** Figma payroll "Graph": a row of 4×16px ticks, one per work order, coloured by status. */
export function TickBar({ parts, maxTicks = 99 }: { parts: Array<{ value: number; color: string }>; maxTicks?: number }) {
  const total = parts.reduce((a, p) => a + p.value, 0);
  const ticks: string[] = [];
  if (total === 0) {
    for (let i = 0; i < maxTicks; i++) ticks.push(GREY);
  } else {
    // Always fill the bar (Figma shows ~99 ticks); each status gets its share, at least one tick.
    const live = parts.filter((p) => p.value > 0);
    const counts = live.map((p) => Math.max(1, Math.round((p.value / total) * maxTicks)));
    const largest = counts.indexOf(Math.max(...counts));
    counts[largest]! += maxTicks - counts.reduce((a, n) => a + n, 0);
    live.forEach((p, idx) => {
      for (let i = 0; i < counts[idx]!; i++) ticks.push(p.color);
    });
  }
  return (
    <div className="flex h-4 w-full items-center justify-between gap-px overflow-hidden" aria-hidden>
      {ticks.map((c, i) => (
        <span key={i} className="h-full w-1 shrink-0 rounded-[1px]" style={{ background: c }} />
      ))}
    </div>
  );
}

export function Row({
  label,
  value,
  tone,
  icon,
}: {
  label: string;
  value: React.ReactNode;
  tone?: string;
  icon?: IconSvgElement;
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-1">
      <span className="flex min-w-0 items-center gap-2 font-sans text-[13px] uppercase leading-5 text-[#71717B]">
        {icon ? <Icon icon={icon} /> : null}
        <span className="truncate">{label}</span>
      </span>
      <span className="shrink-0 font-sans text-[13px] uppercase leading-5" style={{ color: tone ?? "#E4E4E7" }}>
        {value}
      </span>
    </div>
  );
}

/** Figma bar row: 126px label column, solid 8px bar sized to the value, count on the right. */
export function BarRow({
  label,
  value,
  max,
  icon,
  danger,
}: {
  label: string;
  value: number | string;
  max: number;
  icon?: IconSvgElement;
  danger?: boolean;
}) {
  const color = danger ? RED : "#71717B";
  // Capped at the track: billed can exceed worked, and a string value ("—") draws no bar.
  const pct = typeof value === "number" && max ? Math.min(100, Math.max(value ? 3 : 0, (value / max) * 100)) : 0;
  return (
    <div className="flex items-center gap-6" style={{ color: danger ? RED : undefined }}>
      <span
        className="flex w-[126px] shrink-0 items-center gap-2 font-sans text-[13px] uppercase leading-5"
        style={{ color: danger ? RED : "#71717B" }}
      >
        {icon ? <Icon icon={icon} /> : null}
        <span className="truncate">{label}</span>
      </span>
      <div className="flex min-w-0 flex-1 items-center gap-6">
        <div className="h-2 min-w-0 flex-1 overflow-hidden">
          <div className="h-full rounded-[2px]" style={{ width: `${pct}%`, background: color }} />
        </div>
        <span className="w-14 shrink-0 text-right font-sans text-[13px] leading-5" style={{ color: danger ? RED : "#E4E4E7" }}>
          {value}
        </span>
      </div>
    </div>
  );
}

/** Small stat card: title + icon, big number, caption. */
export function StatCard({
  title,
  value,
  meta,
  tone,
  href,
  icon,
}: {
  title: string;
  value: React.ReactNode;
  meta?: React.ReactNode;
  tone?: string;
  href?: string;
  icon?: IconSvgElement;
}) {
  const body = (
    <DashboardPanel className="flex h-full flex-col gap-1.5 px-4 py-3.5">
      <div className="flex items-center justify-between gap-2">
        <p className="font-sans text-[13px] uppercase leading-5 text-[#E4E4E7]">{title}</p>
        {icon ? <Icon icon={icon} color="#E4E4E7" /> : null}
      </div>
      <div className="flex flex-col gap-1">
        <p className="font-sans text-[20px] font-[450] uppercase leading-7 tracking-[-0.01em]" style={{ color: tone ?? "#E4E4E7" }}>
          {value}
        </p>
        {meta ? <p className="font-sans text-[12px] uppercase leading-4 text-[#71717B]">{meta}</p> : null}
      </div>
    </DashboardPanel>
  );
  return href ? (
    <Link href={href} className="block">
      {body}
    </Link>
  ) : (
    body
  );
}

/** Figma "Chip": rounded-full, 12px uppercase. */
export function Pill({ children, tone }: { children: React.ReactNode; tone: "green" | "amber" | "red" | "grey" }) {
  const map = {
    green: "bg-[#032E15] text-[#05DF72]",
    amber: "bg-[#461901] text-[#FFB900]",
    red: "bg-[#460809] text-[#FF6467]",
    grey: "bg-[#27272A] text-[#71717B]",
  } as const;
  return (
    <span className={`inline-flex shrink-0 items-center rounded-full px-1.5 py-0.5 font-sans text-[12px] uppercase leading-4 ${map[tone]}`}>
      {children}
    </span>
  );
}

/** Figma status badge: 40px zinc-950 circle, 0.5px coloured ring, 14px icon. */
export function RingBadge({
  icon,
  color,
  title,
  caption,
}: {
  icon: IconSvgElement;
  color: string;
  title: React.ReactNode;
  caption: string;
}) {
  return (
    <div className="flex w-[73px] shrink-0 flex-col items-center gap-2">
      <span
        className="flex size-10 items-center justify-center rounded-full bg-[#09090B]"
        style={{ boxShadow: `inset 0 0 0 0.5px ${color}` }}
      >
        <Icon icon={icon} color={color} />
      </span>
      <span className="flex flex-col items-center gap-1 text-center font-sans uppercase">
        <span className="text-[13px] leading-5 text-[#E4E4E7]">{title}</span>
        <span className="text-[12px] leading-4 text-[#71717B]">{caption}</span>
      </span>
    </div>
  );
}
