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
