import { Suspense } from "react";
import { CrmRepDashboardPage } from "@/features/crm/crm-rep-dashboard-page";

// The page reads ?rep=&from=&to= with useSearchParams.
export default function Page() {
  return (
    <Suspense>
      <CrmRepDashboardPage />
    </Suspense>
  );
}
