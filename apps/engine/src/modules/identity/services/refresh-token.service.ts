import { Injectable, Logger, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { createHash, randomBytes } from "node:crypto";
import { RefreshTokenRepository } from "engine/modules/identity/database/repositories/refresh-token.repository.ts";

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

@Injectable()
export class RefreshTokenService {
  private readonly logger = new Logger(RefreshTokenService.name);

  constructor(
    private readonly tokens: RefreshTokenRepository,
    private readonly config: ConfigService,
  ) {}

  private prepare(ctx: GrantContext) {
    const ttl = ttlToMs(this.config.get<string>("auth.refreshTtl") || "30d", 30 * 86_400_000);
    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + ttl);
    return {
      grant: { tokenHash: sha256(token), expiresAt, ip: ctx.ip, userAgent: ctx.userAgent },
      issued: { token, expiresAt },
    };
  }

  async issue(userId: string, ctx: GrantContext = {}): Promise<IssuedRefreshToken> {
    const { grant, issued } = this.prepare(ctx);
    await this.tokens.issue(userId, grant);
    return issued;
  }

  async issueFromSession(userId: string, parentHash: string, ctx: GrantContext): Promise<IssuedRefreshToken> {
    const { grant, issued } = this.prepare(ctx);
    if (!(await this.tokens.issueFromSession(userId, parentHash, grant))) {
      throw new UnauthorizedException("Browser session expired");
    }
    return issued;
  }

  async rotate(presented: string, ctx: GrantContext = {}): Promise<{ userId: string } & IssuedRefreshToken> {
    const { grant, issued } = this.prepare(ctx);
    const result = await this.tokens.rotate(sha256(presented), grant);
    if (result.status === "issued") return { userId: result.userId, ...issued };
    if (result.status === "replayed") {
      this.logger.warn({
        event: "auth.refresh_token_replay",
        userId: result.userId,
        tokenId: result.tokenId,
      });
    }
    throw new UnauthorizedException("Invalid refresh token");
  }

  revoke(presented: string): Promise<void> {
    return this.tokens.revoke(sha256(presented));
  }

  /** Revoke every live grant for a user (password reset, admin action). */
  revokeAllForUser(userId: string): Promise<number> {
    return this.tokens.revokeAllForUser(userId);
  }
}
