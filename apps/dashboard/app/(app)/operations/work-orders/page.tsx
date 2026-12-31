import { Suspense } from "react";
import { WorkOrdersPage } from "@/features/operations/work-orders-page";
import { ListSkeleton } from "@/features/loading/skeletons";

export default function Page() {
  return (
    <Suspense fallback={<ListSkeleton what="work orders" look="records" heading tiles={6} filters={6} cols={8} />}>
      <WorkOrdersPage />
    </Suspense>
  );
}
