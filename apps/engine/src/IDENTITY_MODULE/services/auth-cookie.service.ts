import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { CookieOptions, Response } from "express";
import { INTERFACE_LANGUAGE_COOKIE, type InterfaceLanguage } from "@apeyron-engineering/shared-types";
import { ttlToMs } from "./refresh-token.service.ts";

export const ACCESS_COOKIE = "access_token";
export const REFRESH_COOKIE = "refresh_token";

/**
 * The refresh cookie is scoped to `/auth` rather than the whole site, so it is not
 * attached to ordinary API calls — only the two endpoints that legitimately consume it
 * (`POST /auth/refresh` and `POST /auth/logout`, which must read it to revoke the grant)
 * ever see it. A narrower `/auth/refresh` path would leave logout unable to revoke.
 */
const REFRESH_COOKIE_PATH = "/auth";

/** A display preference outlives any session: the device keeps speaking the last account's language. */
const LOCALE_COOKIE_MAX_AGE = 365 * 86_400_000;

/**
 * Sets the session cookies server-side, HttpOnly — the browser stores the tokens
 * somewhere JavaScript cannot read them.
 *
 * This replaces the previous arrangement where the frontend persisted both tokens in
 * `localStorage` and mirrored the access token into a JS-written cookie: a single XSS
 * anywhere on the origin exfiltrated a 30-day refresh token. The tokens are still
 * returned in the JSON body for non-browser clients (mobile, CLI, service-to-service),
 * which keep using `Authorization: Bearer`.
 *
 * DEPLOYMENT: cookies are `SameSite=Lax`, so they flow between the engine and a frontend
 * on the SAME site (localhost:3000 ↔ localhost:3001 in dev, api.example.com ↔
 * app.example.com in production with config.yml `auth.cookieDomain: .example.com`). A frontend on a
 * genuinely different site cannot receive them — deploy behind one domain, or fall back
 * to the Bearer flow.
 */
@Injectable()
export class AuthCookieService {
  constructor(private readonly config: ConfigService) {}

  setSession(
    res: Response,
    tokens: { accessToken: string; refreshToken: string; locale: InterfaceLanguage | null },
  ): void {
    res.cookie(
      ACCESS_COOKIE,
      tokens.accessToken,
      this.options(
        "/",
        ttlToMs(this.config.get<string>("auth.accessTtl") || "15m", 900_000),
      ),
    );
    res.cookie(
      REFRESH_COOKIE,
      tokens.refreshToken,
      this.options(
        REFRESH_COOKIE_PATH,
        ttlToMs(
          this.config.get<string>("auth.refreshTtl") || "30d",
          30 * 86_400_000,
        ),
      ),
    );
    if (tokens.locale) this.setLocale(res, tokens.locale);
  }

  /**
   * The account's Interface Language for the web server to render with (ADR-0155 §4). Readable by
   * scripts on purpose — it is a preference, not a credential — and left in place by
   * `clearSession`.
   */
  setLocale(res: Response, locale: InterfaceLanguage): void {
    res.cookie(INTERFACE_LANGUAGE_COOKIE, locale, {
      ...this.options("/", LOCALE_COOKIE_MAX_AGE),
      httpOnly: false,
    });
  }

  clearSession(res: Response): void {
    res.clearCookie(ACCESS_COOKIE, this.options("/"));
    res.clearCookie(REFRESH_COOKIE, this.options(REFRESH_COOKIE_PATH));
  }

  private options(path: string, maxAge?: number): CookieOptions {
    const opts: CookieOptions = {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path,
    };
    if (maxAge !== undefined) opts.maxAge = maxAge;
    const domain = this.config.get<string>("auth.cookieDomain")?.trim();
    if (domain) opts.domain = domain;
    return opts;
  }
}
