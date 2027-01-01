import { Suspense } from "react";
import { CrmDashboardPage } from "@/features/crm/crm-dashboard-page";
import { DashboardSkeleton } from "@/features/loading/skeletons";

// The page reads ?period=&from=&to=&rep= with useSearchParams.
export default function Page() {
  return (
    <Suspense fallback={<DashboardSkeleton what="the CRM dashboard" tiles={5} />}>
      <CrmDashboardPage />
    </Suspense>
  );
}
