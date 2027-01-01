import { Suspense } from "react";
import { ManagersOnly } from "@/features/app-shell/managers-only";
import { InspectionAddPage } from "@/features/fleet/inspection-add-page";
import { FormSkeleton } from "@/features/loading/skeletons";

export default function Page() {
  return (
    <Suspense fallback={<FormSkeleton what="the inspection form" columns={3} sections={[6, 6, 4, 3]} />}>
      <ManagersOnly>
        <InspectionAddPage />
      </ManagersOnly>
    </Suspense>
  );
}
