import { Suspense } from "react";
import { AccountabilityPage } from "@/features/crm/accountability-page";

export default function Page() {
  return (
    <Suspense>
      <AccountabilityPage />
    </Suspense>
  );
}
