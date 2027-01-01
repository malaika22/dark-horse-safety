import { Suspense } from "react";
import { ContactFormPage } from "@/features/crm/contact-form-page";
import { FormSkeleton } from "@/features/loading/skeletons";

export default function Page() {
  return (
    <Suspense fallback={<FormSkeleton what="the contact" divided sections={[1, 12]} />}>
      <ContactFormPage />
    </Suspense>
  );
}
