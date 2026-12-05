import { FormTemplatePage } from "@/features/settings/form-template-page";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <FormTemplatePage id={id} />;
}
