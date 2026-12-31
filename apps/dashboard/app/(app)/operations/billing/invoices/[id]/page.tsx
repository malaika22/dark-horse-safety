"use client";

import { useParams } from "next/navigation";
import { InvoicePage } from "@/features/operations/invoice-page";

export default function Page() {
  return <InvoicePage id={useParams<{ id: string }>().id} />;
}
