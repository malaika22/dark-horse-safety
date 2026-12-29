import { Suspense } from "react";
import { FiledFormRedirect } from "@/features/forms/find-form";

/** The old print preview: opens the filed form in the viewer, which prints. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Suspense>
      <FiledFormRedirect formId={id} />
    </Suspense>
  );
}
