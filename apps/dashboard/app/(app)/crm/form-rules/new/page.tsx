import { ManagersOnly } from "@/features/app-shell/managers-only";
import { FormRuleFormPage } from "@/features/crm/form-rule-form-page";

export default function Page() {
  return (
    <ManagersOnly>
      <FormRuleFormPage mode="create" />
    </ManagersOnly>
  );
}
