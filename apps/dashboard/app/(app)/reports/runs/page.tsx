import { Suspense } from "react";
import { ReportRunsPage } from "@/features/reports/report-runs-page";

export default function Page() {
  return (
    <Suspense>
      <ReportRunsPage />
    </Suspense>
  );
}
