"use client";

import { createApiClient, ApiClient, ApiError } from "@dark-horse-safety/api-client";
import { trackApiPromise } from "@/lib/api-loading";

const TOKEN_KEY = "dhs_access_token";

export function getAccessToken(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(TOKEN_KEY);
}

export function setAccessToken(token: string) {
  window.localStorage.setItem(TOKEN_KEY, token);
}

export function clearAccessToken() {
  window.localStorage.removeItem(TOKEN_KEY);
}

const rawApi = createApiClient({
  baseUrl: process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3002",
  getToken: () => getAccessToken(),
});

function wrapMethod<TArgs extends unknown[], TResult>(
  fn: (...args: TArgs) => Promise<TResult>,
) {
  return (...args: TArgs) => trackApiPromise(fn(...args));
}

/** A 401 on a data call means the session ended (expired, or the account was disabled): go to the sign-in page. */
function wrapDataMethod<TArgs extends unknown[], TResult>(
  fn: (...args: TArgs) => Promise<TResult>,
) {
  return wrapMethod(async (...args: TArgs) => {
    const token = getAccessToken();
    try {
      return await fn(...args);
    } catch (err) {
      // Same token still stored: only the first 401 redirects, and never after a new sign-in.
      if (
        err instanceof ApiError &&
        err.status === 401 &&
        token &&
        token === getAccessToken()
      ) {
        clearAccessToken();
        window.location.replace("/");
      }
      throw err;
    }
  });
}

/** API client with global loader tracking on every request. */
export const api = {
  request: wrapDataMethod(rawApi.request.bind(rawApi)),
  get: wrapDataMethod(rawApi.get.bind(rawApi)),
  post: wrapDataMethod(rawApi.post.bind(rawApi)),
  put: wrapDataMethod(rawApi.put.bind(rawApi)),
  patch: wrapDataMethod(rawApi.patch.bind(rawApi)),
  delete: wrapDataMethod(rawApi.delete.bind(rawApi)),
  login: wrapMethod(rawApi.login.bind(rawApi)),
  loginWithGoogle: wrapMethod(rawApi.loginWithGoogle.bind(rawApi)),
  me: wrapMethod(rawApi.me.bind(rawApi)),
  forgotPassword: wrapMethod(rawApi.forgotPassword.bind(rawApi)),
  resendReset: wrapMethod(rawApi.resendReset.bind(rawApi)),
  resetPassword: wrapMethod(rawApi.resetPassword.bind(rawApi)),
  getInvite: wrapMethod(rawApi.getInvite.bind(rawApi)),
  acceptInvite: wrapMethod(rawApi.acceptInvite.bind(rawApi)),
  requestInvite: wrapMethod(rawApi.requestInvite.bind(rawApi)),
  resendInvite: wrapMethod(rawApi.resendInvite.bind(rawApi)),
} as Pick<
  ApiClient,
  | "request"
  | "get"
  | "post"
  | "put"
  | "patch"
  | "delete"
  | "login"
  | "loginWithGoogle"
  | "me"
  | "forgotPassword"
  | "resendReset"
  | "resetPassword"
  | "getInvite"
  | "acceptInvite"
  | "requestInvite"
  | "resendInvite"
>;

export function googleOAuthStartUrl() {
  const base = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3002";
  return `${base.replace(/\/$/, "")}/auth/google`;
}

/** Resolve API-hosted file paths (`/uploads/...`) to absolute URLs for <img src>. */
export function assetUrl(path?: string | null) {
  if (!path) return "";
  if (
    path.startsWith("data:") ||
    path.startsWith("blob:") ||
    /^https?:\/\//i.test(path)
  ) {
    return path;
  }
  const base = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3002";
  return `${base.replace(/\/$/, "")}${path.startsWith("/") ? path : `/${path}`}`;
}
