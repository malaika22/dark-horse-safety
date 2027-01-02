import { Suspense } from "react";
import { SetNewPasswordForm } from "@/features/auth/components/set-new-password-form";
import { FieldsSkeleton } from "@/features/loading/skeletons";
import { AuthShell } from "@dark-horse-safety/ui";

export default function SetNewPasswordPage() {
  return (
    <Suspense
      fallback={
        <AuthShell>
          <FieldsSkeleton what="the form" fields={2} columns={1} />
        </AuthShell>
      }
    >
      <SetNewPasswordForm />
    </Suspense>
  );
}
