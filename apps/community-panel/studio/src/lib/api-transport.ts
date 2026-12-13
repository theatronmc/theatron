/** Provider-independent authenticated transport for the Engine API. */

import { env } from "@/config/env";

export class ApiError extends Error {
  readonly status: number;
  readonly details?: unknown;

  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.details = details;
  }
}

export function engineUrl(path: string): string {
  return `${env.API_URL}${path}`;
}

/**
 * A bare engine call with the session cookies: no refresh, no error mapping. For the calls that
 * must not refresh on a 401 (signing in) or that read a failure themselves (`lib/auth-api.ts`).
 */
export function engineFetch(path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(engineUrl(path), { ...init, credentials: "include" });
}

interface ErrorEnvelope {
  statusCode: number;
  error:
    | string
    | { message?: string | string[]; error?: string; [key: string]: unknown };
  timestamp: string;
}

function messageFromEnvelope(status: number, body: unknown): string {
  const inner = (body as Partial<ErrorEnvelope> | null)?.error;
  if (typeof inner === "string") return inner;
  if (inner && typeof inner === "object") {
    const { message, error } = inner as {
      message?: string | string[];
      error?: string;
    };
    if (Array.isArray(message)) return message.join(", ");
    if (typeof message === "string") return message;
    if (typeof error === "string") return error;
  }
  return `Request failed with status ${status}`;
}

let refreshInFlight: Promise<boolean> | null = null;

/**
 * Rotate the session from the HttpOnly refresh cookie. Single-flight: every request that 401s at
 * once shares ONE refresh call and its result. Refresh tokens rotate on every use, so a second
 * parallel call would look like a replay, which the engine answers by revoking the whole chain.
 */
export function refreshSession(): Promise<boolean> {
  if (!refreshInFlight) {
    refreshInFlight = postRefresh().finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

async function postRefresh(): Promise<boolean> {
  try {
    const res = await engineFetch("/auth/refresh", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    return res.ok;
  } catch {
    return false;
  }
}

function redirectToLogin(): void {
  if (typeof window !== "undefined") window.location.assign("/login");
}

export interface ApiFetchContext {
  tenantId?: string | null;
  supportTenantId?: string | null;
  onSupportUnavailable?: () => void;
  onTerminalAuth?: () => void;
  onUnauthorized?: "redirect" | "throw";
}

export async function apiFetch<T>(
  path: string,
  init: RequestInit = {},
  ctx: ApiFetchContext = {},
  isRetry = false,
): Promise<T> {
  const res = await apiRequest(path, init, ctx, isRetry);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export async function apiRequest(
  path: string,
  init: RequestInit = {},
  ctx: ApiFetchContext = {},
  isRetry = false,
): Promise<Response> {
  const headers = new Headers(init.headers);
  const isFormData =
    typeof FormData !== "undefined" && init.body instanceof FormData;
  if (!headers.has("Content-Type") && init.body !== undefined && !isFormData) {
    headers.set("Content-Type", "application/json");
  }
  if (ctx.tenantId) headers.set("X-Tenant-Id", ctx.tenantId);
  if (ctx.supportTenantId)
    headers.set("X-Tenant-Support-Id", ctx.supportTenantId);

  const res = await engineFetch(path, { ...init, headers });
  const bounce = (ctx.onUnauthorized ?? "redirect") === "redirect";

  if (res.status === 401 && !isRetry) {
    const refreshed = await refreshSession();
    if (refreshed) return apiRequest(path, init, ctx, true);
    ctx.onTerminalAuth?.();
    if (bounce) redirectToLogin();
    throw new ApiError(401, "Session expired.");
  }

  if (!res.ok) {
    if (res.status === 401) {
      ctx.onTerminalAuth?.();
      if (bounce) redirectToLogin();
    }
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      // Upstream errors may not have a JSON body.
    }
    const error = (body as { error?: { code?: string } } | null)?.error;
    if (res.status === 410 && error?.code === "TENANT_SUPPORT_UNAVAILABLE") {
      ctx.onSupportUnavailable?.();
    }
    throw new ApiError(res.status, messageFromEnvelope(res.status, body), body);
  }

  return res;
}
