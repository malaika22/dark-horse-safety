import { ManagersOnly } from "@/features/app-shell/managers-only";
import { TechMessagesPage } from "@/features/operations/tech-messages-page";

export default function Page() {
  return (
    <ManagersOnly>
      <TechMessagesPage />
    </ManagersOnly>
  );
}
