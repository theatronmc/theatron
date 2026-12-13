import { Injectable } from "@nestjs/common";
import { JwtService, type JwtSignOptions } from "@nestjs/jwt";
import { ConfigService } from "@nestjs/config";
import type { JwtPayload } from "../types/auth.types.ts";

// jsonwebtoken types `expiresIn` as a `ms` StringValue; env values are plain strings.
type Ttl = JwtSignOptions["expiresIn"];

/**
 * Signs/verifies the engine's JWTs. Keys, algorithm (RS256) and the `iss`/`aud` claims
 * come from the globally-registered JwtModule (see jwt-key.provider), so every token
 * minted here is bound to THIS engine and rejected by a sibling that happens to share a
 * copied key pair.
 *
 * Refresh tokens are deliberately NOT here: they are opaque, database-backed and
 * revocable (see RefreshTokenService). Only short-lived, purpose-typed JWTs are signed
 * in this class, and every consumer must check `type` — a token minted for one purpose
 * must never authenticate another (see PrincipalMiddleware / JwtStrategy).
 */
@Injectable()
export class TokenService {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  /** TTLs come from config.yml `auth.*`; the literals here are boot-safe fallbacks. */
  private ttl(key: string, fallback: string): Ttl {
    return (this.config.get<string>(`auth.${key}`) || fallback) as Ttl;
  }

  signAccess(payload: JwtPayload): Promise<string> {
    return this.jwt.signAsync(
      { ...payload, type: "access" },
      { expiresIn: this.ttl("accessTtl", "15m") },
    );
  }

  /**
   * `pwdAt` pins the token to the password it was minted against. `resetPassword`
   * re-checks it, so redeeming a token bumps `passwordChangedAt` and every token issued
   * earlier — including the one just spent — stops verifying. That is what makes reset
   * links single-use instead of replayable for the whole `auth.resetTtl` window.
   */
  signPasswordReset(userId: string, passwordChangedAt: Date): Promise<string> {
    return this.jwt.signAsync(
      { sub: userId, type: "password-reset", pwdAt: passwordChangedAt.getTime() },
      { expiresIn: this.ttl("resetTtl", "30m") },
    );
  }

  signEmailVerification(userId: string): Promise<string> {
    return this.jwt.signAsync(
      { sub: userId, type: "email-verify" },
      { expiresIn: this.ttl("verifyTtl", "24h") },
    );
  }

  verify<T extends object = JwtPayload>(token: string): Promise<T> {
    return this.jwt.verifyAsync<T>(token);
  }
}
