/**
 * Framework-agnostic auth contract for the Identity engine's `/auth/*` endpoints: the user,
 * tenant and sign-in shapes, and the locale-free error taxonomy each frontend maps to copy.
 * React-free on purpose (shared-types has zero runtime deps). The web app calls the engine
 * through its own transport (`apps/web/src/lib/auth-api.ts`).
 */

import type { InterfaceLanguage } from "./interface-language";

/** Mirrors the engine's Role enum (database/enums/role.enum.ts) — keep in sync. */
export enum Role {
  OWNER = "OWNER",
  ADMIN = "ADMIN",
  MEMBER = "MEMBER",
}

/** The authenticated user, derived from the engine's `GET /auth/me` (JwtPayload). */
export interface AuthUser {
  id: string;
  email: string;
  role: Role | string;
}

/**
 * Token pair echoed by login/refresh/verify-email (engine AuthTokens). Browsers should
 * ignore it — the same values arrive as HttpOnly cookies. It is exposed for non-browser
 * consumers such as the launcher.
 */
export interface Session {
  accessToken: string;
  refreshToken: string;
}

export interface RegisterInput {
  email: string;
  password: string;
  name: string;
  /** A referral code the visitor arrived with (Sprint 190.3/190.4); unknown codes attribute nothing. */
  referralCode?: string;
  /** The browser's IANA zone, the new workspace's day boundary (Sprint 190.2); not editable later. */
  timeZone?: string;
  /** The Interface Language the sign-up screen resolved (ADR-0155). */
  locale?: InterfaceLanguage;
}

/**
 * A tenant the signed-in user belongs to. Mirrors the engine's `TenantSummary`
 * (TENANCY_MODULE/tenancy.types.ts) — keep the two in sync.
 */
export interface TenantSummary {
  id: string;
  name: string;
  slug: string;
  /**
   * The USER's role inside this tenant (OWNER | ADMIN | MEMBER), or `null` when they hold
   * no membership — a platform operator listing the directory administers every tenant
   * and belongs to none.
   */
  role: string | null;
  /** The tenant's lifecycle flag — an inactive tenant resolves to no request frame. */
  active: boolean;
  /** ISO-8601 on the wire; the engine serializes a `Date`. */
  createdAt: string;
}

/**
 * Social sign-in providers the frontend can render a button for (ADR-0032). Google ships
 * first; Discord and Microsoft are planned. Which ones are actually ENABLED is answered at
 * runtime by `listOAuthProviders()` — a value here is a button the UI knows how to draw, not
 * a promise the engine has it configured.
 */
export const OAUTH_PROVIDERS = ["google", "discord", "microsoft"] as const;
export type OAuthProvider = (typeof OAUTH_PROVIDERS)[number];

/**
 * The launcher's browser sign-in (Sprint 172): Theatron Launcher opens the web sign-in page with
 * its loopback callback, PKCE challenge and state, and the page asks the engine to authorize it.
 */
export interface DesktopAuthorization {
  redirectUri: string;
  codeChallenge: string;
  state: string;
}

const DESKTOP_REDIRECT = /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})\/oauth\/callback$/;

/**
 * Read a desktop sign-in from `desktop_redirect_uri`, `desktop_code_challenge` and `desktop_state`,
 * with the engine's own shape rules. `null` when absent or malformed — the page is then the
 * ordinary sign-in page. The engine checks again; this only decides the page's mode.
 */
export function desktopAuthorizationFrom(params: {
  get(name: string): string | null;
}): DesktopAuthorization | null {
  const redirectUri = params.get("desktop_redirect_uri");
  const codeChallenge = params.get("desktop_code_challenge");
  const state = params.get("desktop_state");
  const port = redirectUri ? DESKTOP_REDIRECT.exec(redirectUri)?.[1] : undefined;
  if (!redirectUri || !port || Number(port) > 65535) return null;
  if (!codeChallenge || !/^[A-Za-z0-9_-]{43}$/.test(codeChallenge)) return null;
  if (!state || !/^[A-Za-z0-9_-]{32,128}$/.test(state)) return null;
  return { redirectUri, codeChallenge, state };
}

/** The query parameters that carry a desktop sign-in onward, e.g. into a provider's start URL. */
export function desktopAuthorizationQuery(desktop: DesktopAuthorization): Record<string, string> {
  return {
    desktop_redirect_uri: desktop.redirectUri,
    desktop_code_challenge: desktop.codeChallenge,
    desktop_state: desktop.state,
  };
}

/**
 * Locale-free classification of an `/auth/*` failure.
 *
 * The engine ships NO machine error codes — `AllExceptionsFilter` returns only a numeric
 * status and a human message (`{ statusCode, error, timestamp }`). So {@link authErrorFrom}
 * derives a stable code from the response, and each frontend maps the code to copy. shared-types stays
 * framework- AND locale-agnostic: it names WHAT went wrong, never how to phrase it. That is
 * what stops a raw developer string like `auth request failed: 401` reaching a user.
 */
export type AuthErrorCode =
  /** 401 on login — wrong password, unknown address, locked, or inactive (indistinct by design). */
  | "invalid_credentials"
  /** 403 on login — the address is registered but unverified. */
  | "email_not_verified"
  /**
   * 403 on login, register, forgot-password or resend-verification — the reCAPTCHA check refused
   * the request (Sprint 172). Told apart from `email_not_verified` by the engine's message.
   */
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
  /** Anything the classifier could not place. */
  | "unknown";

/**
 * The engine's message on a reCAPTCHA refusal (the Identity module's `CAPTCHA_FAILED_MESSAGE`).
 * The one machine-readable way to tell that 403 from "Email not verified" — keep them in sync.
 */
export const CAPTCHA_FAILED_MESSAGE = "Captcha verification failed";

/**
 * A classified `/auth/*` failure. Carries the machine {@link AuthErrorCode} and the HTTP
 * status (0 when the request never completed). The `message` is the engine's raw string, kept
 * for logging/diagnosis — it is NOT for display; the frontend renders `code` through i18n.
 */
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

/**
 * Place a failed `/auth/*` response on the {@link AuthErrorCode} scale, from its status and its
 * parsed JSON body (`null` when it had none).
 *
 * The engine's `error` field is EITHER the Nest exception object (`{ message, error,
 * statusCode }`) or a bare string (the throttler, and 500s). We read the message where it
 * exists, then key on status — disambiguating the two 401 cases and the two 400 shapes by
 * that message, since the engine gives us nothing more machine-readable.
 */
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
  else if (status === 403)
    code = message === CAPTCHA_FAILED_MESSAGE ? "captcha_failed" : "email_not_verified";
  else if (status === 401)
    code = message === "Invalid refresh token" ? "invalid_refresh" : "invalid_credentials";
  else if (status === 400) code = messageIsArray ? "validation" : "expired_token";
  else code = "unknown";

  return new AuthRequestError(code, status, message);
}
