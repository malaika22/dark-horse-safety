import { Suspense } from "react";
import { CorrectiveActionDetailPage } from "@/features/safety/corrective-action-detail-page";
import { RecordSkeleton } from "@/features/loading/skeletons";

export default function Page() {
  return (
    <Suspense fallback={<RecordSkeleton what="the corrective action" look="page" facts={0} left={[7, 3]} right={[4, 3]} columns="lg:grid-cols-[minmax(0,1fr)_320px]" />}>
      <CorrectiveActionDetailPage />
    </Suspense>
  );
}
