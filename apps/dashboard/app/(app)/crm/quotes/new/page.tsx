import { Suspense } from "react";
import { CreateQuotePage } from "@/features/crm/create-quote-page";
import { FormSkeleton } from "@/features/loading/skeletons";

export default function Page() {
  return (
    <Suspense fallback={<FormSkeleton what="the quote" divided sections={[10, 4]} />}>
      <CreateQuotePage />
    </Suspense>
  );
}
