"use client";

import { useParams } from "next/navigation";
import { CustomerOwnedDetailPage } from "@/features/fleet/customer-owned-detail-page";

export default function Page() {
  const params = useParams<{ id: string }>();
  return <CustomerOwnedDetailPage key={params.id} id={params.id} />;
}
