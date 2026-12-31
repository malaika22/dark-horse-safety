import { Suspense } from "react";
import { AccountabilityPage } from "@/features/crm/accountability-page";
import { TableSkeleton } from "@/features/loading/skeletons";

export default function Page() {
  return (
    <Suspense fallback={<TableSkeleton what="the summary" cols={5} />}>
      <AccountabilityPage />
    </Suspense>
  );
}
