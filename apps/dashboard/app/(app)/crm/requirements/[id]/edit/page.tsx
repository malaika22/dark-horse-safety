import { ManagersOnly } from "@/features/app-shell/managers-only";
import { RequirementFormPage } from "@/features/crm/requirement-form-page";

export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return (
    <ManagersOnly>
      <RequirementFormPage mode="edit" requirementId={id} />
    </ManagersOnly>
  );
}
