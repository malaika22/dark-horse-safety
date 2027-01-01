"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Alert,
  AuthCard,
  AuthShell,
  Button,
  Divider,
  GoogleGlyph,
  Input,
  PasswordInput,
} from "@dark-horse-safety/ui";
import { ApiError } from "@dark-horse-safety/api-client";
import { api, setAccessToken } from "@/lib/api";
import { requestGoogleAuthCode } from "@/lib/google-auth";
import {
  firstFieldError,
  getApiFieldError,
  validateLoginPassword,
  validateSignInName,
} from "@/lib/auth-validation";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { seedSessionUser } from "@/features/app-shell/session-context";
import { focusFirstInvalid } from "@/lib/focus-first-invalid";
import { keepFirstPasswordTicket } from "@/lib/first-password-ticket";

type FieldErrors = {
  email?: string;
  password?: string;
};

function formatCredentialsError(err: ApiError) {
  const left =
    typeof err.attemptsLeft === "number" && Number.isFinite(err.attemptsLeft)
      ? err.attemptsLeft
      : null;

  if (left === null) {
    return err.message || "Incorrect email or password.";
  }

  // Prefer API message when it already includes the attempts count
  if (/\battempts?\s+left\b/i.test(err.message)) {
    return err.message;
  }

  if (left <= 0) {
    return err.message || "Incorrect email or password.";
  }

  return `Incorrect email or password. ${left} attempt${
    left === 1 ? "" : "s"
  } left.`;
}

export function LoginForm() {
  const router = useRouter();
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [fieldErrors, setFieldErrors] = React.useState<FieldErrors>({});
  const [credError, setCredError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [googleLoading, setGoogleLoading] = React.useState(false);

  const onSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setCredError(null);

    const nextErrors: FieldErrors = {
      email: validateSignInName(email) ?? undefined,
      password: validateLoginPassword(password) ?? undefined,
    };
    setFieldErrors(nextErrors);
    if (firstFieldError(nextErrors)) {
      focusFirstInvalid();
      return;
    }

    setLoading(true);

    try {
      const res = await api.login({
        email: email.trim(),
        password,
      });
      setAccessToken(res.data.tokens.accessToken);
      seedSessionUser(res.data.user);
      toastSuccess("Signed in successfully");
      router.replace("/dashboard");
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === "ACCOUNT_LOCKED" || err.status === 423) {
          toastApiError(err);
          router.push("/account-locked");
          return;
        }
        const ticket = getApiFieldError(err.details, "ticket");
        if (err.code === "PASSWORD_CHANGE_REQUIRED" && ticket) {
          keepFirstPasswordTicket(ticket);
          router.push("/auth/first-password");
          return;
        }
        if (err.code === "VALIDATION_ERROR" && err.details) {
          setFieldErrors({
            email: getApiFieldError(err.details, "email"),
            password: getApiFieldError(err.details, "password"),
          });
          toastApiError(err);
          return;
        }

        const message = formatCredentialsError(err);
        setCredError(message);
      } else {
        toastApiError(err, "Unable to sign in. Try again.");
      }
    } finally {
      setLoading(false);
    }
  };

  const onGoogle = async () => {
    setCredError(null);
    setGoogleLoading(true);
    try {
      const code = await requestGoogleAuthCode();
      const res = await api.loginWithGoogle({ code });
      setAccessToken(res.data.tokens.accessToken);
      seedSessionUser(res.data.user);
      toastSuccess("Signed in successfully");
      router.replace("/dashboard");
    } catch (err) {
      if (err instanceof ApiError) {
        // Stays on the page: unknown Google account, or one waiting for the office.
        setCredError(err.message);
      } else {
        toastApiError(err, "Google sign-in failed. Try again.");
      }
    } finally {
      setGoogleLoading(false);
    }
  };

  return (
    <AuthShell>
      <AuthCard
        title="Login to Dark Horse Force"
        description="Please sign in to your account below."
      >
        {credError ? <Alert>{credError}</Alert> : null}

        <Button
          type="button"
          variant="secondary"
          onClick={onGoogle}
          disabled={loading || googleLoading}
          className="justify-center"
        >
          <span className="auth-google-label inline-flex items-center justify-center gap-2">
            <GoogleGlyph />
            <span>{googleLoading ? "Connecting…" : "Login with Google"}</span>
          </span>
        </Button>

        <Divider label="Or continue with" />

        <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
          <Input
            label="Email or mobile number"
            type="text"
            autoComplete="username"
            placeholder="Enter your email or mobile number"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              if (fieldErrors.email) {
                setFieldErrors((prev) => ({ ...prev, email: undefined }));
              }
            }}
            error={fieldErrors.email}
          />

          <PasswordInput
            label="Password"
            autoComplete="current-password"
            placeholder="Enter your password"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              if (fieldErrors.password) {
                setFieldErrors((prev) => ({ ...prev, password: undefined }));
              }
            }}
            error={fieldErrors.password}
            labelAction={
              <Link
                href="/reset-password"
                className="page-link auth-forgot-link"
              >
                Forgot password
              </Link>
            }
          />

          <Button
            type="submit"
            className="mt-2"
            disabled={loading || googleLoading}
          >
            {loading ? "Signing in…" : "Login"}
          </Button>
        </form>
      </AuthCard>
    </AuthShell>
  );
}
