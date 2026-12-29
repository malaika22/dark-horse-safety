import { ManagersOnly } from "@/features/app-shell/managers-only";
import { RequirementFormPage } from "@/features/crm/requirement-form-page";

export default function Page() {
  return (
    <ManagersOnly>
      <RequirementFormPage mode="create" />
    </ManagersOnly>
  );
}
