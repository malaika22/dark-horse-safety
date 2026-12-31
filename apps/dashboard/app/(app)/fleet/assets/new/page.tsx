import { Suspense } from "react";
import { ManagersOnly } from "@/features/app-shell/managers-only";
import { AssetAddPage } from "@/features/fleet/asset-add-page";
import { FormSkeleton } from "@/features/loading/skeletons";

export default function Page() {
  return (
    <Suspense fallback={<FormSkeleton what="the form" className="space-y-4 bg-shell p-5" columns={3} sections={[5, 3, 6, 1, 1]} />}>
      <ManagersOnly>
        <AssetAddPage />
      </ManagersOnly>
    </Suspense>
  );
}
