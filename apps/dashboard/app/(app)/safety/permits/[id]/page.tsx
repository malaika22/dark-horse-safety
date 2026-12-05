import { Suspense } from "react";
import { PermitDetailPage } from "@/features/safety/permit-detail-page";

export default function Page() {
  return (
    <Suspense fallback={<p className="text-sm text-[#959597]">Loading review...</p>}>
      <PermitDetailPage />
    </Suspense>
  );
}
