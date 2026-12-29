import { Suspense } from "react";
import { CrmDashboardPage } from "@/features/crm/crm-dashboard-page";

// The page reads ?period=&from=&to=&rep= with useSearchParams.
export default function Page() {
  return (
    <Suspense>
      <CrmDashboardPage />
    </Suspense>
  );
}
