"use client";

import { useRouter } from "next/navigation";
import {
  AuthCard,
  AuthShell,
  Button,
  StatusIcon,
} from "@dark-horse-safety/ui";

export function InviteResentView({
  email = "jwhitfield@dhs.com",
}: {
  email?: string;
}) {
  const router = useRouter();

  return (
    <AuthShell>
      <AuthCard
        title="Request received"
        description={
          <>
            If <span className="auth-description-emphasis">{email}</span> has an
            invite, it was sent again and expires in 7 days. If not, the office
            was asked for one.
          </>
        }
        icon={<StatusIcon variant="success" />}
      >
        <Button type="button" onClick={() => router.push("/")}>
          Done
        </Button>
      </AuthCard>
    </AuthShell>
  );
}
