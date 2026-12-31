import { Suspense } from "react";
import { EmployeeDetailPage } from "@/features/hr/employee-detail-page";
import { RecordSkeleton } from "@/features/loading/skeletons";

export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return (
    <Suspense fallback={<RecordSkeleton what="the employee" media tabs={9} left={[5, 4]} right={[5, 4]} />}>
      {/* A new person starts afresh: nothing of the last one stays on screen while they load. */}
      <EmployeeDetailPage key={id} employeeId={id} />
    </Suspense>
  );
}
