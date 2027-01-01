import { Suspense } from "react";
import { LocationFormPage } from "@/features/fleet/location-form-page";
import { FormSkeleton } from "@/features/loading/skeletons";

export default function Page() {
  return (
    <Suspense fallback={<FormSkeleton what="the location" className="space-y-4 bg-shell p-5" columns={3} sections={[6, 5, 2]} />}>
      <LocationFormPage />
    </Suspense>
  );
}
