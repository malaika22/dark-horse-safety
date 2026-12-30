import { PriceItemPage } from "@/features/crm/price-item-page";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <PriceItemPage key={id} itemId={id} />;
}
