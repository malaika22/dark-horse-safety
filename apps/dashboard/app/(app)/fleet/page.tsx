import { Suspense } from "react";
import { FleetDashboardPage } from "@/features/fleet/fleet-dashboard-page";
import { DashboardSkeleton } from "@/features/loading/skeletons";

// The page reads ?month= with useSearchParams.
export default function Page() {
  return (
    <Suspense fallback={<DashboardSkeleton what="the Fleet dashboard" />}>
      <FleetDashboardPage />
    </Suspense>
  );
}
