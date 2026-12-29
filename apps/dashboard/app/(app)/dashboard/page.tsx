import { Suspense } from "react";
import { MainDashboardPage } from "@/features/dashboard/main-dashboard-page";

// The page reads ?cycleId= with useSearchParams.
export default function DashboardPage() {
  return (
    <Suspense>
      <MainDashboardPage />
    </Suspense>
  );
}
