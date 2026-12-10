"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@dark-horse-safety/ui";

/** Same full-width body shell the operations screens use. */
export const settingsPageClass = "space-y-5 overflow-x-hidden bg-[#09090B] p-5";

const TABS = [
  { href: "/settings/business-rules", label: "Business Rules" },
  { href: "/settings/override-log", label: "Override Log" },
  { href: "/settings/data-retention", label: "Data Retention" },
  { href: "/settings/global-defaults", label: "Global Defaults" },
  { href: "/settings/notification-recipients", label: "Recipients" },
];

export function SettingsFrame({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  return (
    <div className={settingsPageClass}>
      <div className="flex gap-6 overflow-x-auto border-b-[0.5px] border-[#27272A]">
        {TABS.map((tab) => {
          const active = pathname === tab.href;
          return (
            <Link
              key={tab.href}
              href={tab.href}
              className={cn(
                "shrink-0 border-b-2 pb-3 font-sans text-[12px] font-normal uppercase tracking-[0.08em]",
                active ? "border-white text-[#E4E4E7]" : "border-transparent text-[#71717B] hover:text-[#E4E4E7]",
              )}
            >
              {tab.label}
            </Link>
          );
        })}
      </div>
      {children}
    </div>
  );
}

const ACCESS_LINKS = [
  { id: "users", href: "/settings/access-control/users", label: "Users" },
  { id: "roles", href: "/settings/access-control/roles", label: "Roles" },
  { id: "audit", href: "/settings/access-control/audit", label: "Audit log" },
  { id: "teams", href: "/settings/access-control/teams", label: "Team access" },
] as const;

export function AccessSectionLinks({ current }: { current: (typeof ACCESS_LINKS)[number]["id"] }) {
  return (
    <div className="flex flex-wrap gap-3">
      {ACCESS_LINKS.map((link) => (
        <Link
          key={link.id}
          href={link.href}
          className={cn("font-sans text-[12px] uppercase", link.id === current ? "text-white" : "text-[#71717B] hover:text-white")}
        >
          {link.label}
        </Link>
      ))}
    </div>
  );
}

export function SettingsPanel({ children, className }: { children: ReactNode; className?: string }) {
  return <section className={cn("rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B]", className)}>{children}</section>;
}

export const fieldClass =
  "h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[13px] uppercase tracking-[-0.01em] text-[#E4E4E7] outline-none focus:border-white/30";

export const labelClass = "mb-1.5 block font-sans text-[12px] font-normal uppercase tracking-[0.08em] text-[#71717B]";
