import { Injectable, UnauthorizedException } from "@nestjs/common";
import { PassportStrategy } from "@nestjs/passport";
import { ExtractJwt, Strategy, type StrategyOptionsWithoutRequest } from "passport-jwt";
import type { Request } from "express";
import type { JwtPayload } from "engine/modules/identity/types/auth.types.ts";
import { ConfigService } from "@nestjs/config";
import { DEV_FALLBACK_SECRET, jwtClaims, readJwtPublicKey } from "engine/modules/identity/services/jwt-key.provider.ts";
import { UserService } from "engine/modules/identity/services/user.service.ts";

function fromCookieOrBearer(req: Request): string | null {
  const cookie = (req.cookies as Record<string, string> | undefined)?.access_token;
  if (cookie) return cookie;
  return ExtractJwt.fromAuthHeaderAsBearerToken()(req);
}

function options(config: ConfigService): StrategyOptionsWithoutRequest {
  const publicKey = readJwtPublicKey();
  const base = {
    jwtFromRequest: fromCookieOrBearer,
    ignoreExpiration: false,
    ...jwtClaims(config),
  };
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

  async validate(payload: JwtPayload & { type?: string; iat?: number }): Promise<JwtPayload> {
    if (payload.type !== "access" || !payload.sub) {
      throw new UnauthorizedException("Invalid access token");
    }
    const user = await this.users.findById(payload.sub);
    if (!user || !user.active) throw new UnauthorizedException("Invalid access token");
    if (payload.iat !== undefined && payload.iat < Math.floor(user.passwordChangedAt.getTime() / 1000)) {
      throw new UnauthorizedException("Invalid access token");
    }
    return { sub: user.id, email: user.email, role: user.role };
  }
}
