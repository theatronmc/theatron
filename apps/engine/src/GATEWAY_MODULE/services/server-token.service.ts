import { Injectable, UnauthorizedException } from "@nestjs/common";
import { JwtService, type JwtSignOptions } from "@nestjs/jwt";

// jsonwebtoken types `expiresIn` as a `ms` StringValue.
type Ttl = JwtSignOptions["expiresIn"];

// Fixed 30-day server-link token. The JWT `expiresIn` string and the seconds value
// advertised to the plugin are the same duration and MUST stay in lockstep — not env-driven,
// so they can never diverge.
export const SERVER_TOKEN_TTL = "30d" as Ttl;
export const SERVER_TOKEN_SECONDS = 30 * 86_400;

/**
 * How long after its `exp` a server token may still be traded for a fresh one through the
 * installation-proof renewal (`POST /api/mc/installations/server-token`). The proof signature is
 * the authentication there; this bound only stops a token lifted from a long-dead backup from
 * staying redeemable forever. A server offline for longer than this re-links from Studio.
 */
export const SERVER_TOKEN_RENEWAL_GRACE_MS = 180 * 86_400 * 1000;

/** The token kind. A verify checks this claim itself rather than trusting the caller. */
export const SERVER_TOKEN_TYPE = "mc-server";

export interface ServerJwtPayload {
  sub: string;
  type: typeof SERVER_TOKEN_TYPE;
  serverId: string;
  tenantId: string;
  installationId?: string;
  proofKeyFingerprint?: string;
}

/**
 * Signs and verifies the SERVER token — the credential issued to an enrolled Installation
 * Identity and then presented on the `/gateway` handshake.
 *
 * Keys, algorithm (RS256) and the `iss`/`aud` claims come from the globally-registered
 * `JwtModule` (Identity's `jwt-key.provider`). Identity's `TokenService` is deliberately
 * not reused: it stamps `type: "access"`, and mixing the mints is exactly the confusion
 * this token kind exists to prevent.
 */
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

  /**
   * Signature/expiry/issuer/audience + the `type` claim. Any failure is one opaque 401:
   * the distinction between "expired", "wrong audience" and "forged" is useful to an
   * attacker and to nobody else.
   */
  verifyServerToken(token: string): Promise<ServerJwtPayload> {
    return this.verify(token, false);
  }

  /**
   * The renewal-only read: signature, issuer, audience and `type` exactly as
   * {@link verifyServerToken}, but an expired token is accepted for
   * {@link SERVER_TOKEN_RENEWAL_GRACE_MS} past its `exp`. NEVER an authentication on its own —
   * the caller must still verify the installation proof signed by the key this token names.
   */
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
      (typeof payload.exp !== "number" ||
        Date.now() - payload.exp * 1000 > SERVER_TOKEN_RENEWAL_GRACE_MS)
    ) {
      throw new UnauthorizedException("Invalid or expired token");
    }
    if (payload.type !== SERVER_TOKEN_TYPE || !payload.serverId || !payload.tenantId) {
      throw new UnauthorizedException("Invalid server token");
    }
    return payload;
  }
}
