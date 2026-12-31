import { Suspense } from "react";
import { WorkOrderFormPage } from "@/features/operations/work-order-form-page";
import { FormSkeleton } from "@/features/loading/skeletons";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Suspense fallback={<FormSkeleton what="the form" look="records" back={false} sections={[4, 4, 4]} />}>
      <WorkOrderFormPage workOrderId={id} />
    </Suspense>
  );
}
