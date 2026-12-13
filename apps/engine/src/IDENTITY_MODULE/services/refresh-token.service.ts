import { Injectable, Logger, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { createHash, randomBytes } from "node:crypto";
import { RefreshTokenRepository } from "../database/repositories/refresh-token.repository.ts";

/** Issued grant: the opaque secret to hand to the client + when it dies. */
export interface IssuedRefreshToken {
  token: string;
  expiresAt: Date;
}

export interface GrantContext {
  ip?: string | null;
  userAgent?: string | null;
}

/**
 * Parse a `<n><unit>` TTL ("30d", "12h", "15m", "90s") or a plain seconds count into ms.
 * Mirrors the subset of the `ms` syntax the config.yml `auth.*Ttl` values use.
 */
export function ttlToMs(ttl: string, fallbackMs: number): number {
  const m = /^(\d+)\s*(ms|s|m|h|d)?$/.exec(ttl.trim());
  if (!m) return fallbackMs;
  const n = Number(m[1]);
  const unit = m[2] ?? "s";
  const factor = { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }[unit];
  return n * (factor ?? 1000);
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/**
 * Stateful refresh tokens with rotation-on-use and replay detection.
 *
 * Why not a JWT: a stateless refresh token cannot be revoked. Before this, a stolen
 * 30-day refresh token kept minting access tokens even after the victim changed their
 * password — nothing the user or an admin could do stopped it. The wire value here is an
 * opaque random secret; the row is the authority, so logout / password reset / admin
 * revocation all take effect immediately.
 */
@Injectable()
export class RefreshTokenService {
  private readonly logger = new Logger(RefreshTokenService.name);

  constructor(
    private readonly tokens: RefreshTokenRepository,
    private readonly config: ConfigService,
  ) {}

  private ttlMs(): number {
    // 30 days by default, as before — but now revocable. config.yml `auth.refreshTtl`.
    return ttlToMs(
      this.config.get<string>("auth.refreshTtl") || "30d",
      30 * 86_400_000,
    );
  }

  async issue(userId: string, ctx: GrantContext = {}): Promise<IssuedRefreshToken> {
    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + this.ttlMs());
    await this.tokens.issue({
      userId,
      tokenHash: sha256(token),
      expiresAt,
      ip: ctx.ip ?? null,
      userAgent: ctx.userAgent ?? null,
    });
    return { token, expiresAt };
  }

  /**
   * Consume `presented` and issue its successor. Throws (401) when the token is unknown,
   * expired, or already consumed — the last case additionally revokes the whole chain,
   * because a consumed token being presented again means the secret leaked.
   */
  async rotate(
    presented: string,
    ctx: GrantContext = {},
  ): Promise<{ userId: string } & IssuedRefreshToken> {
    const row = await this.tokens.findByHash(sha256(presented));
    if (!row) throw new UnauthorizedException("Invalid refresh token");

    if (row.revokedAt) {
      // Replay: this grant was already rotated (or explicitly revoked) and is being
      // presented again. Kill every descendant so neither party keeps a live session.
      await this.tokens.revokeChainFrom(row.id);
      this.logger.warn({
        event: "auth.refresh_token_replay",
        userId: row.userId,
        tokenId: row.id,
      });
      throw new UnauthorizedException("Invalid refresh token");
    }
    if (row.expiresAt.getTime() <= Date.now()) {
      throw new UnauthorizedException("Invalid refresh token");
    }

    const next = await this.issue(row.userId, ctx);
    const successor = await this.tokens.findByHash(sha256(next.token));
    await this.tokens.markRotated(row.id, successor?.id ?? row.id);
    return { userId: row.userId, ...next };
  }

  /** Logout: revoke exactly the presented grant. Silent when it is unknown. */
  async revoke(presented: string): Promise<void> {
    const row = await this.tokens.findByHash(sha256(presented));
    if (row && !row.revokedAt) await this.tokens.revokeById(row.id);
  }

  /** Revoke every live grant for a user (password reset, admin action). */
  revokeAllForUser(userId: string): Promise<number> {
    return this.tokens.revokeAllForUser(userId);
  }
}
