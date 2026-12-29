import { WorkOrderDetailPage } from "@/features/operations/work-order-detail-page";

export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  // The key gives each work order its own page state (open tab, revealed values).
  return <WorkOrderDetailPage key={id} workOrderId={id} />;
}
