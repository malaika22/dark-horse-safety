import { ManagersOnly } from "@/features/app-shell/managers-only";
import { RequestTimeOffPage } from "@/features/hr/request-time-off-page";

export default function Page() {
  return (
    <ManagersOnly>
      <RequestTimeOffPage />
    </ManagersOnly>
  );
}
