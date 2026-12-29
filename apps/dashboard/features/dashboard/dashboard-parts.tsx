"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowUpRight01Icon } from "@hugeicons/core-free-icons";
import { DashboardPanel, nameCase } from "@dark-horse-safety/ui";
import type { DashboardJobs } from "@/lib/operations-api";
import { RecordLink, RecordRows, RelatedRow } from "@/features/records/record-parts";
import { GREEN, Icon, RED } from "./cockpit-ui";
import { dayText } from "./period-picker";

/** Parts of the Main, Operations and CRM dashboards. */

export const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
export const shortMoney = (n: number) => (n >= 1e6 ? `$${+(n / 1e6).toFixed(1)}M` : n >= 1000 ? `$${Math.round(n / 1000)}K` : `$${Math.round(n)}`);
export const href = (path: string, params: Record<string, string | undefined | null>) => {
  const search = new URLSearchParams(Object.entries(params).filter((p): p is [string, string] => Boolean(p[1])));
  return search.size ? `${path}?${search}` : path;
};
export const link = "underline decoration-[#52525B] underline-offset-2 hover:decoration-current focus-visible:decoration-current";

export const Quiet = ({ children }: { children: React.ReactNode }) => <span className="text-[#A1A1AA]">{children}</span>;

/** "8% less than before", coloured by direction; nothing when there is no earlier figure to compare with. */
export function Change({ now, before, short }: { now: number | null; before: number | null; short?: boolean }) {
  if (now === null || !before) return null;
  const pct = Math.round(((now - before) / before) * 100);
  // "84,500% more" says nothing.
  if (pct >= 1000) return <span style={{ color: GREEN }}>Hardly any before</span>;
  const text = pct === 0 ? "Same" : `${Math.abs(pct)}% ${pct > 0 ? "more" : "less"}`;
  return (
    <span style={{ color: pct > 0 ? GREEN : pct < 0 ? RED : undefined }}>
      {text}
      {short ? "" : pct === 0 ? " as before" : " than before"}
    </span>
  );
}

/** Tiles next to each other on a desktop, two in a row on a phone. */
export const TileRow = ({ children }: { children: React.ReactNode }) => (
  <div className="grid grid-cols-1 gap-2 min-[360px]:grid-cols-2 max-lg:[&>*:last-child:nth-child(odd)]:col-span-full lg:auto-cols-fr lg:grid-flow-col lg:grid-cols-none">{children}</div>
);

const valueClass = "w-fit max-w-full truncate text-[20px] font-[450] leading-7 tracking-[-0.01em] text-[#E4E4E7]";

export function Tile({ title, value, to, lines, tone }: { title: string; value: string; to?: string; lines: React.ReactNode[]; tone?: string }) {
  return (
    <DashboardPanel className="flex min-w-0 flex-col gap-1.5 px-4 py-3.5 font-sans">
      <h3 className="text-[13px] leading-5 text-[#E4E4E7]">{title}</h3>
      {to ? (
        <Link href={to} className={`${valueClass} underline-offset-4 hover:underline focus-visible:underline`} style={{ color: tone }}>
          {value}
        </Link>
      ) : (
        <p className={valueClass} style={{ color: tone }}>
          {value}
        </p>
      )}
      <div className="space-y-0.5 text-[13px] leading-5 text-[#A1A1AA]">
        {lines.filter(Boolean).map((line, i) => (
          <p key={i}>{line}</p>
        ))}
      </div>
    </DashboardPanel>
  );
}

export function ShortList({ title, about, total, all, children }: { title: string; about: string; total?: number; all?: string; children: React.ReactNode }) {
  return (
    <DashboardPanel className="flex min-w-0 flex-col p-4 font-sans">
      <div className="flex items-start justify-between gap-3">
        <h3 className="text-[14px] leading-5 text-[#E4E4E7]">{title}</h3>
        {total && all ? (
          <Link href={all} className="flex shrink-0 items-center gap-0.5 text-[13px] leading-5 text-[#E4E4E7] hover:text-white">
            View all {total.toLocaleString("en-US")}
            <Icon icon={ArrowUpRight01Icon} />
          </Link>
        ) : null}
      </div>
      <p className="mb-3 mt-1 text-[13px] leading-5 text-[#A1A1AA]">{about}</p>
      {children}
    </DashboardPanel>
  );
}

/** Short lists side by side, without a hole at the end of the last row. */
export function ShortLists({ children }: { children: React.ReactNode }) {
  const n = React.Children.toArray(children).length;
  if (!n) return null;
  return <div className={`grid grid-cols-1 gap-2 ${n === 3 ? "lg:grid-cols-3" : n > 1 ? "lg:grid-cols-2" : ""} ${n === 4 ? "xl:grid-cols-4" : ""}`}>{children}</div>;
}

/** Jobs that miss something, by customer. Not shown when there are none. */
export function JobsToLookAt({ title, about, jobs, all }: { title: string; about: string; jobs: DashboardJobs; all: string }) {
  if (!jobs.total) return null;
  return (
    <ShortList title={title} about={about} total={jobs.total} all={all}>
      <RecordRows
        items={jobs.rows}
        getKey={(job) => job.id}
        render={(job) => <RelatedRow title={<RecordLink href={`/operations/work-orders/${job.id}`}>{nameCase(job.customer)}</RecordLink>} meta={[`Job ${job.code}`]} trailing={<Quiet>{dayText(job.day)}</Quiet>} />}
      />
    </ShortList>
  );
}
