import { Suspense } from "react";
import { WorkOrderFormPage } from "@/features/operations/work-order-form-page";
import { FormSkeleton } from "@/features/loading/skeletons";

export default function Page() {
  return (
    <Suspense fallback={<FormSkeleton what="the form" look="records" back={false} sections={[4, 4, 4]} />}>
      <WorkOrderFormPage />
    </Suspense>
  );
}
