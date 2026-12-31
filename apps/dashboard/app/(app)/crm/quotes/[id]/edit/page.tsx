import { Suspense } from "react";
import { CreateQuotePage } from "@/features/crm/create-quote-page";
import { FormSkeleton } from "@/features/loading/skeletons";

export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return (
    <Suspense fallback={<FormSkeleton what="the quote" divided sections={[10, 4]} />}>
      <CreateQuotePage mode="edit" quoteId={id} />
    </Suspense>
  );
}
