import { Suspense } from "react";
import { ManagersOnly } from "@/features/app-shell/managers-only";
import { RepairCreatePage } from "@/features/fleet/repair-create-page";
import { FormSkeleton } from "@/features/loading/skeletons";

export default function Page() {
  return (
    <Suspense fallback={<FormSkeleton what="the repair request form" columns={3} sections={[6, 4, 6]} />}>
      <ManagersOnly>
        <RepairCreatePage />
      </ManagersOnly>
    </Suspense>
  );
}
