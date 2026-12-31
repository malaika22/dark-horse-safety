import { Suspense } from "react";
import { MainDashboardPage } from "@/features/dashboard/main-dashboard-page";
import { DashboardSkeleton } from "@/features/loading/skeletons";

// The page reads ?cycleId= with useSearchParams.
export default function DashboardPage() {
  return (
    <Suspense fallback={<DashboardSkeleton what="the dashboard" tiles={6} />}>
      <MainDashboardPage />
    </Suspense>
  );
}
