import { Suspense } from "react";
import { AssetDetailPage } from "@/features/fleet/asset-detail-page";
import { RecordSkeleton } from "@/features/loading/skeletons";

export default async function Page({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return (
    <Suspense fallback={<RecordSkeleton what="the asset" media tabs={8} left={[5, 4]} right={[5, 4]} />}>
      <AssetDetailPage code={decodeURIComponent(code)} />
    </Suspense>
  );
}
