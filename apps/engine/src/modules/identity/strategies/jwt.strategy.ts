import { Injectable, UnauthorizedException } from "@nestjs/common";
import { PassportStrategy } from "@nestjs/passport";
import { ExtractJwt, Strategy, type StrategyOptionsWithoutRequest } from "passport-jwt";
import type { Request } from "express";
import type { JwtPayload } from "engine/modules/identity/types/auth.types.ts";
import { ConfigService } from "@nestjs/config";
import { DEV_FALLBACK_SECRET, jwtClaims, readJwtPublicKey } from "engine/modules/identity/services/jwt-key.provider.ts";
import { UserService } from "engine/modules/identity/services/user.service.ts";

/** Reads the access token from the `access_token` cookie or an Authorization Bearer. */
function fromCookieOrBearer(req: Request): string | null {
  const cookie = (req.cookies as Record<string, string> | undefined)?.access_token;
  if (cookie) return cookie;
  return ExtractJwt.fromAuthHeaderAsBearerToken()(req);
}

function options(config: ConfigService): StrategyOptionsWithoutRequest {
  // Shares jwt-key.provider's single resolution, so a partial key pair is already fatal
  // by the time we get here (it used to read the public key on its own and disagree
  // silently with the signing side).
  const publicKey = readJwtPublicKey();
  const base = {
    jwtFromRequest: fromCookieOrBearer,
    ignoreExpiration: false,
    ...jwtClaims(config),
  };
  // RS256 with the public key when provisioned; otherwise mirror the module's insecure
  // HS256 dev fallback so local auth still works before keys are generated. `algorithms`
  // is pinned in BOTH branches — an unpinned verifier accepts whatever the token says.
  return publicKey
    ? { ...base, secretOrKey: publicKey, algorithms: ["RS256"] }
    : { ...base, secretOrKey: DEV_FALLBACK_SECRET, algorithms: ["HS256"] };
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    private readonly users: UserService,
    config: ConfigService,
  ) {
    super(options(config));
  }

  /**
   * Return value becomes req.user. Rejects non-access tokens (refresh/reset/verify) and
   * re-checks the account against the database.
   *
   * The DB read is deliberate and per-request, as in the reference engine: a signature
   * check alone says nothing about whether the account still exists or is still enabled,
   * so deactivating a compromised user left their access tokens working until expiry. If
   * this read ever shows up in a profile, cache it — but keep the TTL well under
   * JWT_ACCESS_TTL, or you have simply moved the staleness somewhere less visible.
   */
  async validate(payload: JwtPayload & { type?: string; iat?: number }): Promise<JwtPayload> {
    if (payload.type !== "access" || !payload.sub) {
      throw new UnauthorizedException("Invalid access token");
    }
    const user = await this.users.findById(payload.sub);
    if (!user || !user.active) throw new UnauthorizedException("Invalid access token");
    // A password change (or reset) cuts EVERY session minted before it, at once — not just the
    // refresh tokens. `changePassword`/`resetPassword` bump `passwordChangedAt` and revoke the
    // refresh grants, but a stolen ACCESS token would otherwise keep working until its 15-minute
    // expiry. Reject any access token issued before that moment. `iat` is second-granular, so
    // compare at that resolution: the session issued immediately AFTER the change (iat ≥ that
    // second) survives, while anything from an earlier second is refused now, not up to 15
    // minutes later.
    if (payload.iat !== undefined && payload.iat < Math.floor(user.passwordChangedAt.getTime() / 1000)) {
      throw new UnauthorizedException("Invalid access token");
    }
    // Role changes take effect at the next request, not at the next login.
    return { sub: user.id, email: user.email, role: user.role };
  }
}
