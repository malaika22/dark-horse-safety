"use client";

import * as React from "react";
import { nameCase } from "@dark-horse-safety/ui";
import type { DashboardJobs } from "@/lib/operations-api";
import { RecordLink, RecordRows, RelatedRow } from "@/features/records/record-parts";
import { ShortList } from "@/features/records/short-list";
import type { FigureTile } from "@/features/records/figures";
import { AMBER, GREEN, RED, money } from "./cockpit-ui";
import { dayText } from "./period-picker";

/** Parts of the Main, Operations and CRM dashboards. */

export const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
export const shortMoney = (n: number) => (n >= 1e6 ? `$${+(n / 1e6).toFixed(1)}M` : n >= 1000 ? `$${Math.round(n / 1000)}K` : `$${Math.round(n)}`);
export const href = (path: string, params: Record<string, string | undefined | null>) => {
  const search = new URLSearchParams(Object.entries(params).filter((p): p is [string, string] => Boolean(p[1])));
  return search.size ? `${path}?${search}` : path;
};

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

/** What customers owe, with the overdue part in it. Opens everybody who owes, the most overdue first. */
export function owedCard(owed: { amount: number; customers: number } | null, overdue: { amount: number; customers: number; oldestDays: number | null } | null, rep?: string): FigureTile | null {
  if (!owed?.amount) return null;
  const late = overdue?.amount ? overdue : null;
  return {
    kind: "money",
    label: "Owed to us now",
    value: money(owed.amount),
    to: href("/crm/accounts", { balance: "owed", rep, sort: "overdue", dir: "desc" }),
    parts: late ? [{ words: `${money(late.amount)} overdue (${Math.round((late.amount / owed.amount) * 100)}%)`, value: late.amount, color: AMBER }, { words: "Not due yet", value: owed.amount - late.amount }] : undefined,
    notes: [late ? `${late.customers} of ${count(owed.customers, "customer")}${late.oldestDays ? `, oldest ${count(late.oldestDays, "day")}` : ""}` : `${count(owed.customers, "customer")}, nothing overdue`],
  };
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
