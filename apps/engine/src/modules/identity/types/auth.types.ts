import type { InterfaceLanguage } from "@apeyron-engineering/shared-types";
/**
 * Public auth types. Import `JwtPayload` in any app (web/mobile/another service) that
 * consumes the login tokens — it's the exact shape signed into the access token.
 */

export interface JwtPayload {
  /** User id. */
  sub: string;
  email: string;
  role: string;
}

/**
 * Attached to `req.principal` by PrincipalMiddleware. A User is pure identity — it is
 * NOT bound to a tenant here; the tenant is resolved per-request by the Tenancy
 * middleware (from the X-Tenant-Id header), not carried on the user/token.
 */
export interface Principal {
  userId: string;
  email: string;
  role: string;
}

/**
 * Returned by the credential-exchange endpoints AND set as HttpOnly cookies on the same
 * response. Browsers should ignore this body and rely on the cookies (a token in JS
 * reach is a token an XSS can exfiltrate); it exists for non-browser clients — mobile,
 * CLI, service-to-service — which authenticate with `Authorization: Bearer`.
 *
 * `accessToken` is a short-lived RS256 JWT. `refreshToken` is an OPAQUE secret backed by
 * a `refresh_tokens` row: it rotates on every use and can be revoked.
 */
export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  /**
   * The account's Interface Language (ADR-0155), echoed so the session cookies can carry it — or
   * null while it is only the migration's default: a device must not be told "English" before
   * anything decided it, or the cookie would outrank the system language once Italian is offered.
   */
  locale: InterfaceLanguage | null;
}
