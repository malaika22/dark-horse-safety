import { Suspense } from "react";
import { AcceptInviteForm } from "@/features/auth/components/accept-invite-form";
import { FieldsSkeleton } from "@/features/loading/skeletons";
import { AuthShell } from "@dark-horse-safety/ui";

type PageProps = {
  searchParams: Promise<{
    email?: string;
    inviter?: string;
    role?: string;
    token?: string;
  }>;
};

export default async function AcceptInvitePage({ searchParams }: PageProps) {
  const params = await searchParams;
  return (
    <Suspense
      fallback={
        <AuthShell>
          <FieldsSkeleton what="the invite" fields={3} columns={1} />
        </AuthShell>
      }
    >
      <AcceptInviteForm
        email={params.email}
        inviter={params.inviter}
        role={params.role}
      />
    </Suspense>
  );
}
