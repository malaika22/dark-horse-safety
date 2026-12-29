"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { cn } from "@dark-horse-safety/ui";
import { settingsPageClass } from "./settings-frame";

const TABS = [
  { id: "library", href: "/settings/forms", label: "Form library" },
  { id: "submissions", href: "/settings/forms/submissions", label: "Submissions" },
  { id: "archived", href: "/settings/forms/archived", label: "Archived GoCanvas" },
] as const;

export function FormsShell({ tab, children }: { tab: (typeof TABS)[number]["id"]; children: ReactNode }) {
  const router = useRouter();

  return (
    <div className={settingsPageClass}>
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex items-center gap-0.5 rounded-[8px] border-[0.5px] border-[#27272A] bg-[#18181B] p-1">
          {TABS.map((item) => (
            <Link
              key={item.id}
              href={item.href}
              className={cn(
                "rounded-[6px] px-3 py-1 font-sans text-[12px] uppercase leading-4",
                item.id === tab ? "bg-white text-black" : "text-[#71717B] hover:text-[#E4E4E7]",
              )}
            >
              {item.label}
            </Link>
          ))}
        </div>
        <button type="button" onClick={() => router.push("/settings/forms/builder")} className="btn-glass-surface h-8 rounded-[8px] px-3 font-sans text-[12px] uppercase">Form builder</button>
      </div>
      {children}
    </div>
  );
}
