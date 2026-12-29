import { CorrectionFormPage } from "@/features/hr/correction-form-page";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CorrectionFormPage key={id} formId={id} />;
}
