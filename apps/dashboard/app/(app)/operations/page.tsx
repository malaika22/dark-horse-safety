import { Suspense } from "react";
import { OperationsDashboardPage } from "@/features/operations/operations-dashboard-page";

// The page reads ?cycleId= with useSearchParams.
export default function Page() {
  return (
    <Suspense>
      <OperationsDashboardPage />
    </Suspense>
  );
}
