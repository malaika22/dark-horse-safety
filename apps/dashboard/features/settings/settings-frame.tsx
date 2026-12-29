"use client";

import type { ReactNode } from "react";
import Link from "next/link";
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

const ACCESS_LINKS = [
  { id: "users", href: "/settings/access-control/users", label: "Users" },
  { id: "audit", href: "/settings/access-control/audit", label: "Audit log" },
] as const;

export function AccessSectionLinks({ current }: { current: (typeof ACCESS_LINKS)[number]["id"] }) {
  const isAdmin = useIsAdmin();
  return (
    <div className="flex flex-wrap gap-3">
      {ACCESS_LINKS.filter((link) => isAdmin || link.id !== "users").map((link) => (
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
