import { Suspense } from "react";
import { AssetAddPage } from "@/features/fleet/asset-add-page";

export default function Page() {
  return (
    <Suspense>
      <AssetAddPage />
    </Suspense>
  );
}
