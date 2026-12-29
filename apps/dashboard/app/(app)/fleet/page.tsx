import { Suspense } from "react";
import { FleetDashboardPage } from "@/features/fleet/fleet-dashboard-page";

// The page reads ?month= with useSearchParams.
export default function Page() {
  return (
    <Suspense>
      <FleetDashboardPage />
    </Suspense>
  );
}
