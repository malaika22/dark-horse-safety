import { Suspense } from "react";
import { CorrectiveActionDetailPage } from "@/features/safety/corrective-action-detail-page";

export default function Page() {
  return (
    <Suspense fallback={<p className="text-sm text-[#71717B]">Loading corrective action...</p>}>
      <CorrectiveActionDetailPage />
    </Suspense>
  );
}
