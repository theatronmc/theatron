import { Injectable, UnauthorizedException } from "@nestjs/common";
import { JwtService, type JwtSignOptions } from "@nestjs/jwt";

// jsonwebtoken types `expiresIn` as a `ms` StringValue.
type Ttl = JwtSignOptions["expiresIn"];

export const SERVER_TOKEN_TTL = "30d" as Ttl;
export const SERVER_TOKEN_SECONDS = 30 * 86_400;

export const SERVER_TOKEN_RENEWAL_GRACE_MS = 180 * 86_400 * 1000;

export const SERVER_TOKEN_TYPE = "mc-server";

export interface ServerJwtPayload {
  sub: string;
  type: typeof SERVER_TOKEN_TYPE;
  serverId: string;
  tenantId: string;
  installationId?: string;
  proofKeyFingerprint?: string;
}

@Injectable()
export class ServerTokenService {
  constructor(private readonly jwt: JwtService) {}

  signServerToken(input: {
    serverId: string;
    tenantId: string;
    installationId?: string;
    proofKeyFingerprint?: string;
  }): Promise<string> {
    const payload: ServerJwtPayload = {
      sub: input.serverId,
      type: SERVER_TOKEN_TYPE,
      serverId: input.serverId,
      tenantId: input.tenantId,
      installationId: input.installationId,
      proofKeyFingerprint: input.proofKeyFingerprint,
    };
    return this.jwt.signAsync(payload, { expiresIn: SERVER_TOKEN_TTL });
  }

  verifyServerToken(token: string): Promise<ServerJwtPayload> {
    return this.verify(token, false);
  }

  verifyServerTokenForRenewal(token: string): Promise<ServerJwtPayload> {
    return this.verify(token, true);
  }

  private async verify(token: string, renewalGrace: boolean): Promise<ServerJwtPayload> {
    let payload: ServerJwtPayload & { exp?: number };
    try {
      payload = await this.jwt.verifyAsync<ServerJwtPayload & { exp?: number }>(token, {
        ignoreExpiration: renewalGrace,
      });
    } catch {
      throw new UnauthorizedException("Invalid or expired token");
    }
    if (
      renewalGrace &&
      (typeof payload.exp !== "number" || Date.now() - payload.exp * 1000 > SERVER_TOKEN_RENEWAL_GRACE_MS)
    ) {
      throw new UnauthorizedException("Invalid or expired token");
    }
    if (payload.type !== SERVER_TOKEN_TYPE || !payload.serverId || !payload.tenantId) {
      throw new UnauthorizedException("Invalid server token");
    }
    return payload;
  }
}
