import { FormDocumentPage } from "@/features/settings/form-document-page";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <FormDocumentPage id={decodeURIComponent(id)} />;
}
