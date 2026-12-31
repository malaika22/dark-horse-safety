import { Suspense } from "react";
import { OperationsDashboardPage } from "@/features/operations/operations-dashboard-page";
import { DashboardSkeleton } from "@/features/loading/skeletons";

// The page reads ?cycleId= with useSearchParams.
export default function Page() {
  return (
    <Suspense fallback={<DashboardSkeleton what="the Operations dashboard" tiles={3} />}>
      <OperationsDashboardPage />
    </Suspense>
  );
}
