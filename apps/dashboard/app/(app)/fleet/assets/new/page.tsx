import { Suspense } from "react";
import { ManagersOnly } from "@/features/app-shell/managers-only";
import { AssetAddPage } from "@/features/fleet/asset-add-page";

export default function Page() {
  return (
    <Suspense>
      <ManagersOnly>
        <AssetAddPage />
      </ManagersOnly>
    </Suspense>
  );
}
