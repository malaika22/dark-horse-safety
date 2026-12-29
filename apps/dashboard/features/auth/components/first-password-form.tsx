"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  AuthCard,
  AuthShell,
  Button,
  PasswordInput,
  StatusIcon,
} from "@dark-horse-safety/ui";
import { ApiError } from "@dark-horse-safety/api-client";
import { api } from "@/lib/api";
import {
  firstFieldError,
  getApiFieldError,
  validatePassword,
  validatePasswordConfirm,
} from "@/lib/auth-validation";
import {
  dropFirstPasswordTicket,
  readFirstPasswordTicket,
} from "@/lib/first-password-ticket";
import { focusFirstInvalid } from "@/lib/focus-first-invalid";
import { toastApiError } from "@/lib/toast";

type FieldErrors = { password?: string; confirmPassword?: string };

const never = () => () => undefined;

export function FirstPasswordForm() {
  const router = useRouter();
  // undefined while the page is still loading, null when this tab has no ticket.
  const ticket = React.useSyncExternalStore<string | null | undefined>(
    never,
    readFirstPasswordTicket,
    () => undefined,
  );
  const [password, setPassword] = React.useState("");
  const [confirm, setConfirm] = React.useState("");
  const [fieldErrors, setFieldErrors] = React.useState<FieldErrors>({});
  const [state, setState] = React.useState<"open" | "expired" | "saved">(
    "open",
  );
  const [loading, setLoading] = React.useState(false);

  const onSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const nextErrors: FieldErrors = {
      password: validatePassword(password) ?? undefined,
      confirmPassword: validatePasswordConfirm(password, confirm) ?? undefined,
    };
    setFieldErrors(nextErrors);
    if (firstFieldError(nextErrors)) {
      focusFirstInvalid();
      return;
    }

    setLoading(true);
    try {
      await api.post("/auth/first-password", {
        ticket,
        password,
        confirmPassword: confirm,
      });
      setState("saved");
      dropFirstPasswordTicket();
    } catch (err) {
      if (err instanceof ApiError && err.code === "TICKET_EXPIRED") {
        setState("expired");
        dropFirstPasswordTicket();
        return;
      }
      if (err instanceof ApiError && err.details) {
        setFieldErrors({
          password: getApiFieldError(err.details, "password"),
          confirmPassword: getApiFieldError(err.details, "confirmPassword"),
        });
      }
      toastApiError(err);
    } finally {
      setLoading(false);
    }
  };

  const toSignIn = (
    <Button type="button" onClick={() => router.replace("/")}>
      Continue to sign in
    </Button>
  );

  if (state === "saved") {
    return (
      <AuthShell>
        <AuthCard
          title="Password saved"
          description="Technicians: open the phone app and sign in with your new password. Office staff: sign in here."
          icon={<StatusIcon variant="success" />}
        >
          {toSignIn}
        </AuthCard>
      </AuthShell>
    );
  }

  if (state === "expired" || ticket === null) {
    return (
      <AuthShell>
        <AuthCard
          title="Sign in first"
          description="To choose your own password, sign in with the temporary password the office gave you. This page then stays open for 10 minutes."
        >
          {toSignIn}
        </AuthCard>
      </AuthShell>
    );
  }

  return (
    <AuthShell>
      <AuthCard
        title="Set your password"
        description="You signed in with a temporary password. Choose your own to finish: at least 7 characters, with letters and numbers."
      >
        <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
          <PasswordInput
            label="New password"
            autoComplete="new-password"
            placeholder="Enter new password"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              setFieldErrors((prev) => ({ ...prev, password: undefined }));
            }}
            error={fieldErrors.password}
          />
          <PasswordInput
            label="Confirm new password"
            autoComplete="new-password"
            placeholder="Re-enter new password"
            value={confirm}
            onChange={(e) => {
              setConfirm(e.target.value);
              setFieldErrors((prev) => ({
                ...prev,
                confirmPassword: undefined,
              }));
            }}
            error={fieldErrors.confirmPassword}
          />
          <Button
            type="submit"
            className="mt-1"
            disabled={loading || ticket === undefined}
          >
            {loading ? "Saving…" : "Save password"}
          </Button>
        </form>
      </AuthCard>
    </AuthShell>
  );
}
