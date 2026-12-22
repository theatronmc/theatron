import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { CookieOptions, Response } from "express";
import { INTERFACE_LANGUAGE_COOKIE, type InterfaceLanguage } from "@apeyron-engineering/shared-types";
import { ttlToMs } from "./refresh-token.service.ts";
import { isProduction } from "engine/shared/environment/runtime.ts";

export const ACCESS_COOKIE = "access_token";
export const REFRESH_COOKIE = "refresh_token";

const REFRESH_COOKIE_PATH = "/auth";

const LOCALE_COOKIE_MAX_AGE = 365 * 86_400_000;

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
      this.options("/", ttlToMs(this.config.get<string>("auth.accessTtl") || "15m", 900_000)),
    );
    res.cookie(
      REFRESH_COOKIE,
      tokens.refreshToken,
      this.options(REFRESH_COOKIE_PATH, ttlToMs(this.config.get<string>("auth.refreshTtl") || "30d", 30 * 86_400_000)),
    );
    if (tokens.locale) this.setLocale(res, tokens.locale);
  }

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
      secure: isProduction(),
      sameSite: "lax",
      path,
    };
    if (maxAge !== undefined) opts.maxAge = maxAge;
    const domain = this.config.get<string>("auth.cookieDomain")?.trim();
    if (domain) opts.domain = domain;
    return opts;
  }
}
