import { Suspense } from "react";
import { TimeEntryDetailPage } from "@/features/hr/time-entry-detail-page";
import { RecordSkeleton } from "@/features/loading/skeletons";

export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return (
    <Suspense fallback={<RecordSkeleton what="the time entry" left={[5, 4]} right={[5, 3]} />}>
      <TimeEntryDetailPage entryId={id} />
    </Suspense>
  );
}
