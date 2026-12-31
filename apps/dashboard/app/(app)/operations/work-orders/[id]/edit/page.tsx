import { Suspense } from "react";
import { WorkOrderFormPage } from "@/features/operations/work-order-form-page";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Suspense fallback={null}>
      <WorkOrderFormPage workOrderId={id} />
    </Suspense>
  );
}
