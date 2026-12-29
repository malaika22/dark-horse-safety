import { FormPage } from "@/features/forms/form-page";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <FormPage key={id} id={id} />;
}
