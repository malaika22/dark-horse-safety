import { FormRequestPage } from "@/features/operations/form-request-page";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <FormRequestPage id={id} />;
}
