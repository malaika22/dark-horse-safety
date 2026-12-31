import { Suspense } from "react";
import { ManagersOnly } from "@/features/app-shell/managers-only";
import { RepairCreatePage } from "@/features/fleet/repair-create-page";

export default function Page() {
  return (
    <Suspense fallback={<p className="p-6 font-sans text-[13px] uppercase text-[#A1A1AA]">Loading…</p>}>
      <ManagersOnly>
        <RepairCreatePage />
      </ManagersOnly>
    </Suspense>
  );
}
