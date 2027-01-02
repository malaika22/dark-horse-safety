"use client";

import { DashboardToolbarButton } from "@dark-horse-safety/ui";
import { endPreview, getPreview } from "@/lib/api";

const ROLES: Record<string, string> = { ADMIN: "an admin", SUPERVISOR: "a supervisor", OPERATOR: "an operator" };

/** Always there in a preview, so nobody takes it for their own screen. Drawn only once the session is known, so never on the server. */
export function PreviewBanner() {
  const preview = getPreview();
  if (!preview) return null;
  return (
    <div role="status" className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b-[0.5px] border-[#F0B100]/40 bg-[#F0B100]/10 px-5 py-2 font-sans text-[13px] leading-5 text-[#E4E4E7] print:hidden">
      <p className="min-w-0">
        You see the dashboard as <span className="font-[510]">{preview.name}</span>, {ROLES[preview.role] ?? preview.role.toLowerCase()}. You can look around; nothing can be changed.
      </p>
      <DashboardToolbarButton onClick={endPreview}>Exit preview</DashboardToolbarButton>
    </div>
  );
}
