"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { cn } from "@dark-horse-safety/ui";
import { settingsPageClass } from "./settings-frame";
import { settingsApi, type FormRule } from "@/lib/settings-api";
import { toastApiError } from "@/lib/toast";

const TABS = [
  { id: "library", href: "/settings/forms", label: "Form library" },
  { id: "submissions", href: "/settings/forms/submissions", label: "Submissions" },
  { id: "rules", href: "/settings/forms/rules", label: "Required form rules" },
  { id: "archived", href: "/settings/forms/archived", label: "Archived GoCanvas" },
] as const;

export function FormsShell({ tab, children }: { tab: (typeof TABS)[number]["id"]; children: ReactNode }) {
  const router = useRouter();
  async function payrollReport() {
    try {
      const res = await settingsApi.formRules({ windows: "ACTIVE,CURRENT,FUTURE" });
      const blocking = res.data.items.filter((rule: FormRule) => rule.payrollBloc === "YES");
      const header = "Rule,Applies to,Required forms,Payroll block,Billing";
      const lines = blocking.map((rule) => [rule.name, rule.appliesTo, rule.forms, rule.payrollBloc, rule.billing].join(","));
      const blob = new Blob([[header, ...lines].join("\n")], { type: "text/csv" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "payroll-form-report.csv";
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      toastApiError(error);
    }
  }

  return (
    <div className={settingsPageClass}>
      <div className="flex flex-wrap items-center justify-end gap-3">
        <button type="button" onClick={() => void payrollReport()} className="btn-primary-surface h-8 rounded-[8px] px-4 font-sans text-[12px] uppercase">Generate payroll report</button>
      </div>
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
