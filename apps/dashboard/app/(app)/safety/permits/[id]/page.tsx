import { Suspense } from "react";
import { ClientPermitRedirect } from "@/features/forms/find-form";
import { PermitDetailPage } from "@/features/safety/permit-detail-page";

export default function Page() {
  return (
    <Suspense fallback={<p className="text-sm text-[#71717B]">Loading review...</p>}>
      <ClientPermitRedirect>
        <PermitDetailPage />
      </ClientPermitRedirect>
    </Suspense>
  );
}
