"use client";

import * as React from "react";
import Link from "next/link";
import { DashboardPanel } from "@dark-horse-safety/ui";

/** Shared building blocks for the Figma "cockpit" style dashboards. */
export const GREEN = "#05DF72";
export const RED = "#FB2C36";
export const AMBER = "#FF8904";
export const BLUE = "#3B82F6";
export const GREY = "#3F3F46";

export const money = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

export function SectionHead({ title, href, action }: { title: string; href?: string; action?: string }) {
  return (
    <div className="mb-2 flex items-center justify-between">
      <h2 className="font-sans text-[12px] uppercase leading-4 text-[#71717B]">{title}</h2>
      {href && action ? (
        <Link href={href} className="font-sans text-[12px] uppercase leading-4 text-[#E4E4E7] hover:text-white">
          {action} ↗
        </Link>
      ) : null}
    </div>
  );
}

export function Dot({ color }: { color: string }) {
  return <span className="inline-block size-1.5 rounded-full" style={{ background: color }} />;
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

export function Row({ label, value, tone }: { label: string; value: React.ReactNode; tone?: string }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5">
      <span className="font-sans text-[12px] uppercase leading-4 text-[#71717B]">{label}</span>
      <span className="font-sans text-[13px] uppercase leading-5" style={{ color: tone ?? "#E4E4E7" }}>
        {value}
      </span>
    </div>
  );
}

/** Small stat card: title, big number, caption. */
export function StatCard({
  title,
  value,
  meta,
  tone,
  href,
}: {
  title: string;
  value: React.ReactNode;
  meta?: string;
  tone?: string;
  href?: string;
}) {
  const body = (
    <DashboardPanel className="h-full p-4">
      <p className="font-sans text-[12px] uppercase leading-4 text-[#E4E4E7]">{title}</p>
      <p className="mt-1 font-sans text-[20px] leading-7" style={{ color: tone ?? "#E4E4E7" }}>
        {value}
      </p>
      {meta ? <p className="mt-1 font-sans text-[12px] uppercase leading-4 text-[#71717B]">{meta}</p> : null}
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

export function Pill({ children, tone }: { children: React.ReactNode; tone: "green" | "amber" | "red" | "grey" }) {
  const map = {
    green: "bg-[#032E15] text-[#05DF72]",
    amber: "bg-[#352E1B] text-[#CAC897]",
    red: "bg-[#3B0A0D] text-[#FB2C36]",
    grey: "bg-[#27272A] text-[#A1A1AA]",
  } as const;
  return (
    <span className={`inline-block rounded-[4px] px-1.5 py-0.5 font-sans text-[12px] uppercase leading-4 ${map[tone]}`}>
      {children}
    </span>
  );
}
