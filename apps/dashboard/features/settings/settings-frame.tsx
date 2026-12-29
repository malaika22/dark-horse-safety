"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn, DashboardBadge, type DashboardBadgeVariant } from "@dark-horse-safety/ui";
import { useSession } from "@/features/app-shell/session-context";

/** Same full-width body shell the operations screens use. */
export const settingsPageClass = "space-y-5 overflow-x-hidden bg-[#09090B] p-5";

/** Only admins change Settings (the API refuses everyone else). */
export function useIsAdmin() {
  return useSession().user?.role?.toUpperCase() === "ADMIN";
}

/** The one line a Settings page shows to people who can only read it. */
export function AdminOnlyNote() {
  if (useIsAdmin()) return null;
  return <p className="font-sans text-[12px] uppercase text-[#CAC897]">Read only · an admin can change this page</p>;
}

/** Switches off every field and button inside it when `locked`. */
export function LockedFields({ locked, className, children }: { locked: boolean; className?: string; children: ReactNode }) {
  return <fieldset disabled={locked} className={cn("min-w-0", className)}>{children}</fieldset>;
}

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

const SUCCESS_BADGES = new Set([
  "YES", "ACTIVE", "APPROVED", "GOCANVAS", "SAFE", "GOOD", "SUCCESS", "INFO",
  "ON", "ACCEPTED", "PUBLISHED", "LIVE", "ENABLED", "UP TO DATE", "UP_TO_DATE", "SYNCED",
]);
const WARNING_BADGES = new Set([
  "NO", "DRAFT", "PENDING", "PENDING REVIEW", "AT-RISK", "WARN", "USER",
  "INVITED", "EXPIRES", "CUSTOM", "QUEUED", "UPDATED",
]);
const ERROR_BADGES = new Set([
  "REJECTED", "NEEDS CORRECTION", "MISSING LINK", "WO MISMATCH", "FAILED",
  "SUSPENDED", "ITEM FAILED", "ITEM_FAILED",
]);

export function settingsBadgeVariant(value: string): DashboardBadgeVariant {
  const key = value.trim().toUpperCase();
  if (SUCCESS_BADGES.has(key)) return "success";
  if (ERROR_BADGES.has(key)) return "error";
  if (key === "SYNCING") return "info";
  if (key === "INTERNAL" || key === "PERMISSION" || key === "OFFLINE") return "offline";
  if (WARNING_BADGES.has(key)) return "warning";
  return "neutral";
}

export function SettingsStatusBadge({ value, variant }: { value: string; variant?: DashboardBadgeVariant }) {
  return <DashboardBadge variant={variant ?? settingsBadgeVariant(value)}>{value}</DashboardBadge>;
}
