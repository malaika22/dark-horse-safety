import { Suspense } from "react";
import { EmployeeDetailPage } from "@/features/hr/employee-detail-page";

export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return (
    <Suspense fallback={null}>
      {/* A new person starts afresh: nothing of the last one stays on screen while they load. */}
      <EmployeeDetailPage key={id} employeeId={id} />
    </Suspense>
  );
}
