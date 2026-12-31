import { Suspense } from "react";
import { LocationsPage } from "@/features/crm/locations-page";
import { ListSkeleton, MapBones } from "@/features/loading/skeletons";

export default function Page() {
  return (
    <Suspense fallback={<ListSkeleton what="locations" look="records" tabs={2} tiles={3} filters={8}><MapBones /></ListSkeleton>}>
      <LocationsPage />
    </Suspense>
  );
}
