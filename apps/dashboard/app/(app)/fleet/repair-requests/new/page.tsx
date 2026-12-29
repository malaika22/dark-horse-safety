import { Suspense } from "react";
import { ManagersOnly } from "@/features/app-shell/managers-only";
import { RepairCreatePage } from "@/features/fleet/repair-create-page";

export default function Page() {
  return (
    <Suspense fallback={<p className="p-6 font-sans text-[13px] uppercase text-[#71717B]">Loading…</p>}>
      <ManagersOnly>
        <RepairCreatePage />
      </ManagersOnly>
    </Suspense>
  );
}
