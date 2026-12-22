import type { InterfaceLanguage } from "./interface-language";

export enum Role {
  OWNER = "OWNER",
  ADMIN = "ADMIN",
  MEMBER = "MEMBER",
}

export interface AuthUser {
  id: string;
  email: string;
  role: Role | string;
}

export interface Session {
  accessToken: string;
  refreshToken: string;
}

export interface RegisterInput {
  email: string;
  password: string;
  name: string;
  referralCode?: string;
  timeZone?: string;
  locale?: InterfaceLanguage;
}

/** @public Items of `GET /api/tenants`; external clients read the `role` field, so its name is part of the wire contract. */
export interface TenantSummary {
  id: string;
  name: string;
  slug: string;
  /** The caller's role in this tenant, or `null` when they hold no membership in it, as a platform operator listing every tenant. */
  role: string | null;
  active: boolean;
  /** ISO-8601 on the wire; the engine serializes a `Date`. */
  createdAt: string;
}

export const OAUTH_PROVIDERS = ["google", "discord", "microsoft"] as const;
export type OAuthProvider = (typeof OAUTH_PROVIDERS)[number];

export interface DesktopAuthorization {
  redirectUri: string;
  codeChallenge: string;
  state: string;
}

const DESKTOP_REDIRECT = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/oauth\/callback$/;

export function desktopAuthorizationFrom(params: { get(name: string): string | null }): DesktopAuthorization | null {
  const redirectUri = params.get("desktop_redirect_uri");
  const codeChallenge = params.get("desktop_code_challenge");
  const state = params.get("desktop_state");
  const port = redirectUri ? DESKTOP_REDIRECT.exec(redirectUri)?.[1] : undefined;
  if (!redirectUri || !port || Number(port) > 65535) return null;
  if (!codeChallenge || !/^[A-Za-z0-9_-]{43}$/.test(codeChallenge)) return null;
  if (!state || !/^[A-Za-z0-9_-]{32,128}$/.test(state)) return null;
  return { redirectUri, codeChallenge, state };
}

export function desktopAuthorizationQuery(desktop: DesktopAuthorization): Record<string, string> {
  return {
    desktop_redirect_uri: desktop.redirectUri,
    desktop_code_challenge: desktop.codeChallenge,
    desktop_state: desktop.state,
  };
}

export type AuthErrorCode =
  /** 401 on login — wrong password, unknown address, locked, or inactive (indistinct by design). */
  | "invalid_credentials"
  /** 403 on login — the address is registered but unverified. */
  | "email_not_verified"
  | "captcha_failed"
  /** 401 on refresh — the refresh grant is missing, rotated, or replayed. */
  | "invalid_refresh"
  /** 400 on reset/verify — the emailed link is malformed or expired. */
  | "expired_token"
  /** 400 with a field-error array — DTO validation rejected the body. */
  | "validation"
  /** 429 — the per-route throttler tripped. */
  | "rate_limited"
  /** 5xx — the engine failed unexpectedly. */
  | "server"
  /** The request never completed (offline, DNS, CORS) — `fetch` itself rejected. */
  | "network"
  | "unknown";

export const CAPTCHA_FAILED_MESSAGE = "Captcha verification failed";

export class AuthRequestError extends Error {
  readonly code: AuthErrorCode;
  readonly status: number;
  constructor(code: AuthErrorCode, status: number, message?: string) {
    super(message ?? `auth request failed: ${code}`);
    this.name = "AuthRequestError";
    this.code = code;
    this.status = status;
  }
}

export function authErrorFrom(status: number, body: unknown): AuthRequestError {
  let message: string | undefined;
  let messageIsArray = false;
  const inner = (body as { error?: unknown } | null | undefined)?.error;
  if (typeof inner === "string") {
    message = inner;
  } else if (inner && typeof inner === "object") {
    const m = (inner as { message?: unknown }).message;
    if (Array.isArray(m)) {
      messageIsArray = true;
      message = m.join(", ");
    } else if (typeof m === "string") {
      message = m;
    }
  }

  let code: AuthErrorCode;
  if (status === 429) code = "rate_limited";
  else if (status >= 500) code = "server";
  else if (status === 403) code = message === CAPTCHA_FAILED_MESSAGE ? "captcha_failed" : "email_not_verified";
  else if (status === 401) code = message === "Invalid refresh token" ? "invalid_refresh" : "invalid_credentials";
  else if (status === 400) code = messageIsArray ? "validation" : "expired_token";
  else code = "unknown";

  return new AuthRequestError(code, status, message);
}
