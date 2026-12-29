export {
  AUTH_LIMITS,
  EMAIL_REGEX,
  PASSWORD_REGEX,
  TOKEN_REGEX,
  VALIDATION_MESSAGES,
  normalizeEmail,
  validateEmail,
  validateLoginPassword,
  validatePassword,
  validatePasswordConfirm,
  validateToken,
  firstFieldError,
  firstApiValidationError,
  getApiFieldError,
} from "@dark-horse-safety/types/validation";

import { ApiError } from "@dark-horse-safety/api-client";
import {
  VALIDATION_MESSAGES,
  firstApiValidationError,
  validateEmail,
} from "@dark-horse-safety/types/validation";

/** An email or a mobile number, as the API accepts for signing in. */
export function validateSignInName(value: string): string | null {
  if (!value.trim()) return VALIDATION_MESSAGES.required;
  const digits = value.replace(/\D/g, "");
  const isPhone = !value.includes("@") && digits.length >= 10 && digits.length <= 15;
  return isPhone || !validateEmail(value)
    ? null
    : "Enter a valid email address or mobile number.";
}

export function mapApiValidationError(err: unknown): {
  message: string;
  details?: Record<string, string[]>;
} {
  if (err instanceof ApiError) {
    const hasFieldDetails =
      // A refusal (409) says why in its message; its details are not form fields.
      err.status !== 409 && !!err.details && Object.keys(err.details).length > 0;
    const isValidation =
      err.code === "VALIDATION_ERROR" ||
      hasFieldDetails ||
      (err.status === 400 && /validat|required|missing/i.test(err.message));

    if (isValidation) {
      return {
        message: "Some fields are missing. Please check and fill them.",
        details: err.details,
      };
    }

    return {
      message:
        (err.status === 409 ? null : firstApiValidationError(err.details)) ??
        err.message ??
        "Something went wrong. Try again.",
      details: err.details,
    };
  }

  if (err instanceof Error && err.message.trim()) {
    return { message: err.message.trim() };
  }

  return { message: "Something went wrong. Try again." };
}
