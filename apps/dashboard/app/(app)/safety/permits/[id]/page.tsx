import { Suspense } from "react";
import { ClientPermitRedirect } from "@/features/forms/find-form";
import { PermitDetailPage } from "@/features/safety/permit-detail-page";
import { RecordSkeleton } from "@/features/loading/skeletons";

export default function Page() {
  return (
    <Suspense fallback={<RecordSkeleton what="the form" look="page" facts={0} left={[9]} right={[4, 3]} columns="lg:grid-cols-[minmax(0,1fr)_320px]" />}>
      <ClientPermitRedirect>
        <PermitDetailPage />
      </ClientPermitRedirect>
    </Suspense>
  );
}
