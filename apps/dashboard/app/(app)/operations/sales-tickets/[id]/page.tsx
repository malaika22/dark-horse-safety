import { SalesTicketDetailPage } from "@/features/operations/sales-ticket-detail-page";

export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  // The key: what was typed for one ticket never shows on the next.
  return <SalesTicketDetailPage key={id} ticketId={id} />;
}
