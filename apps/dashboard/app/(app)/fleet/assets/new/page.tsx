import { Suspense } from "react";
import { ManagersOnly } from "@/features/app-shell/managers-only";
import { AssetAddPage } from "@/features/fleet/asset-add-page";
import { FormSkeleton } from "@/features/loading/skeletons";

export default function Page() {
  return (
    <Suspense fallback={<FormSkeleton what="the form" back={false} className="space-y-4 bg-shell p-3 sm:p-5" columns={3} sections={[6, 1, 1, 2]} />}>
      <ManagersOnly>
        <AssetAddPage />
      </ManagersOnly>
    </Suspense>
  );
}
