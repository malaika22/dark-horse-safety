import { ManagersOnly } from "@/features/app-shell/managers-only";
import { RouteRuleFormPage } from "@/features/crm/route-rule-form-page";

export default function Page() {
  return (
    <ManagersOnly>
      <RouteRuleFormPage mode="create" />
    </ManagersOnly>
  );
}
