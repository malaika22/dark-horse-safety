import type {
  ApiClientConfig,
  ActivateAccountPayload,
  AuthApiError,
  GoogleLoginPayload,
  InvitePreview,
  LoginPayload,
  LoginResult,
  LoginWithEmailPayload,
  RequestInvitePayload,
  ResendInvitePayload,
  ResendInviteResult,
  ResetPasswordRequestPayload,
  ResetPasswordRequestResult,
  SessionUser,
  SetNewPasswordPayload,
} from "@dark-horse-safety/types";

export type { ApiClientConfig } from "@dark-horse-safety/types";

export class ApiError extends Error {
  readonly code: string;
  readonly attemptsLeft?: number;
  readonly lockedUntil?: string;
  readonly lockDurationMinutes?: number;
  readonly maxLoginAttempts?: number;
  readonly status: number;
  readonly details?: Record<string, string[]>;

  constructor(status: number, error: AuthApiError) {
    super(error.message);
    this.name = "ApiError";
    this.status = status;
    this.code = error.code;
    this.attemptsLeft = error.attemptsLeft;
    this.lockedUntil = error.lockedUntil;
    this.lockDurationMinutes = error.lockDurationMinutes;
    this.maxLoginAttempts = error.maxLoginAttempts;
    this.details = error.details;
  }
}

/** The server has no such address: an older server than the page. Not the same as a record that does not exist. */
const NO_ROUTE = /^Cannot (?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) \//;
/** What a server or framework says by itself, as opposed to the messages the API writes for people. */
const TECHNICAL = /^(?:an unexpected error occurred|internal server error|bad gateway|service unavailable|gateway timeout|not found|bad request|request failed|unexpected token)\b.{0,40}$/i;

/** Plain words for every failed call, made here once: pages show an error's message as it is. */
function plainError(status: number, message: string | undefined, reading: boolean): { status: number; message: string } {
  const noRoute = Boolean(message && NO_ROUTE.test(message));
  if (message && !noRoute && message !== "Forbidden resource" && !TECHNICAL.test(message)) return { status, message };
  if (status === 403) return { status, message: "You don't have access to this." };
  return {
    // Not a 404, which the pages read as "this record does not exist".
    status: noRoute ? 503 : status,
    message: `This can't be ${reading ? "shown" : "done"} right now. Try again in a few minutes.`,
  };
}

export class ApiClient {
  private readonly baseUrl: string;
  private readonly getToken?: ApiClientConfig["getToken"];

  constructor(config: ApiClientConfig) {
    this.baseUrl = config.baseUrl.replace(/\/$/, "");
    this.getToken = config.getToken;
  }

  async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const token = this.getToken ? await this.getToken() : null;
    const headers = new Headers(init.headers);

    if (!headers.has("Content-Type") && init.body) {
      headers.set("Content-Type", "application/json");
    }
    if (token) {
      headers.set("Authorization", `Bearer ${token}`);
    }

    const reading = (init.method ?? "GET") === "GET";
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${path}`, { ...init, headers });
    } catch (error) {
      // No answer at all: the browser's own words are "Failed to fetch". A call the page itself stopped stays what it is.
      if (!(error instanceof TypeError)) throw error;
      throw new ApiError(0, { code: "INTERNAL_ERROR", message: plainError(0, undefined, reading).message });
    }

    if (!response.ok) {
      let payload: { error?: AuthApiError } | null = null;
      try {
        payload = (await response.json()) as { error?: AuthApiError };
      } catch {
        payload = null;
      }
      const { status, message } = plainError(response.status, payload?.error?.message, reading);
      throw new ApiError(status, {
        code: payload?.error?.code ?? "INTERNAL_ERROR",
        message,
        attemptsLeft: payload?.error?.attemptsLeft,
        lockedUntil: payload?.error?.lockedUntil,
        lockDurationMinutes: payload?.error?.lockDurationMinutes,
        maxLoginAttempts: payload?.error?.maxLoginAttempts,
        details: payload?.error?.details,
      });
    }

    if (response.status === 204) {
      return undefined as T;
    }

    return (await response.json()) as T;
  }

  get<T>(path: string, init?: RequestInit) {
    return this.request<T>(path, { ...init, method: "GET" });
  }

  post<T>(path: string, body?: unknown, init?: RequestInit) {
    return this.request<T>(path, {
      ...init,
      method: "POST",
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  put<T>(path: string, body?: unknown, init?: RequestInit) {
    return this.request<T>(path, {
      ...init,
      method: "PUT",
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  patch<T>(path: string, body?: unknown, init?: RequestInit) {
    return this.request<T>(path, {
      ...init,
      method: "PATCH",
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  delete<T>(path: string, init?: RequestInit) {
    return this.request<T>(path, { ...init, method: "DELETE" });
  }

  /** Build `?a=1&b=2` from a plain object (skips empty values). */
  static query(params?: Record<string, string | number | boolean | undefined | null>) {
    if (!params) return "";
    const sp = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined || value === null || value === "") continue;
      sp.set(key, String(value));
    }
    const q = sp.toString();
    return q ? `?${q}` : "";
  }

  login(payload: LoginWithEmailPayload | LoginPayload) {
    return this.post<{ data: LoginResult }>("/auth/login", payload);
  }

  loginWithGoogle(payload: GoogleLoginPayload) {
    return this.post<{ data: LoginResult }>("/auth/google", payload);
  }

  me() {
    return this.get<{ data: SessionUser }>("/auth/me");
  }

  forgotPassword(payload: ResetPasswordRequestPayload) {
    return this.post<{ data: ResetPasswordRequestResult }>(
      "/auth/forgot-password",
      payload,
    );
  }

  resendReset(payload: ResetPasswordRequestPayload) {
    return this.post<{ data: ResetPasswordRequestResult }>(
      "/auth/resend-reset",
      payload,
    );
  }

  resetPassword(payload: SetNewPasswordPayload) {
    return this.post<{ data: { message: string } }>(
      "/auth/reset-password",
      payload,
    );
  }

  getInvite(token: string) {
    return this.get<{ data: InvitePreview }>(
      `/auth/invite/${encodeURIComponent(token)}`,
    );
  }

  acceptInvite(payload: ActivateAccountPayload) {
    return this.post<{ data: LoginResult }>("/auth/invite/accept", payload);
  }

  requestInvite(payload: RequestInvitePayload) {
    return this.post<{ data: { message: string; email: string } }>(
      "/auth/invite/request",
      payload,
    );
  }

  resendInvite(payload: ResendInvitePayload) {
    return this.post<{ data: ResendInviteResult }>(
      "/auth/invite/resend",
      payload,
    );
  }
}

export function createApiClient(config: ApiClientConfig) {
  return new ApiClient(config);
}
