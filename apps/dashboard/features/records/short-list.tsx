"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowUpRight01Icon } from "@hugeicons/core-free-icons";
import { DashboardPanel } from "@dark-horse-safety/ui";
import { Icon } from "@/features/dashboard/cockpit-ui";

/** A dashboard panel that names the first few records of a longer list. */
export function ShortList({ title, about, total, all, children }: { title: string; about: React.ReactNode; total?: number; all?: string; children: React.ReactNode }) {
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
