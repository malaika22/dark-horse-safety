import { Suspense } from "react";
import { CalibrationFormPage } from "@/features/fleet/calibration-form-page";
import { FormSkeleton } from "@/features/loading/skeletons";

export default function Page() {
  return (
    <Suspense fallback={<FormSkeleton what="the calibration form" columns={3} sections={[6, 6, 3, 2]} />}>
      <CalibrationFormPage />
    </Suspense>
  );
}
