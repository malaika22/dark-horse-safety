import { Suspense } from "react";
import { FiledFormRedirect } from "@/features/forms/find-form";
import { RecordSkeleton } from "@/features/loading/skeletons";

/** The old print preview: opens the filed form in the viewer, which prints. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Suspense fallback={<RecordSkeleton what="the form" left={[8, 5]} right={[]} />}>
      <FiledFormRedirect formId={id} />
    </Suspense>
  );
}
