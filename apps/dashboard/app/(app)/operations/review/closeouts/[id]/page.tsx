import { CloseoutPage } from "@/features/operations/closeout-page";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CloseoutPage id={id} />;
}
