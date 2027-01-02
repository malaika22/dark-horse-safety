import { Suspense } from "react";
import { FiledFormRedirect } from "@/features/forms/find-form";
import { RecordSkeleton } from "@/features/loading/skeletons";
import { BlankFormPage } from "@/features/safety/blank-form";

/** The blank form, to read or print. An old address with ?submissionId= opens that filed form in the viewer, which prints. */
export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ submissionId?: string }> }) {
  const [{ id }, { submissionId }] = await Promise.all([params, searchParams]);
  return (
    <Suspense fallback={<RecordSkeleton what="the form" left={[8, 5]} right={[]} />}>
      {submissionId ? <FiledFormRedirect formId={id} /> : <BlankFormPage formId={id} />}
    </Suspense>
  );
}
