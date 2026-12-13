import { Injectable } from "@nestjs/common";
import { DataSource, IsNull, LessThan, Repository } from "typeorm";
import { RefreshToken } from "../entities/refresh-token.entity.ts";

/** Query logic lives here (services never touch Repository/DataSource directly). */
@Injectable()
export class RefreshTokenRepository extends Repository<RefreshToken> {
  constructor(dataSource: DataSource) {
    super(RefreshToken, dataSource.createEntityManager());
  }

  issue(data: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
    ip?: string | null;
    userAgent?: string | null;
  }): Promise<RefreshToken> {
    return this.save(
      this.create({
        ...data,
        ip: data.ip ?? null,
        userAgent: data.userAgent?.slice(0, 512) ?? null,
      }),
    );
  }

  findByHash(tokenHash: string): Promise<RefreshToken | null> {
    return this.findOne({ where: { tokenHash } });
  }

  /** Every session row for a user — metadata only (the secret is never stored) for export. */
  findAllForUser(userId: string): Promise<RefreshToken[]> {
    return this.find({ where: { userId }, order: { createdAt: "ASC" } });
  }

  async markRotated(id: string, replacedByTokenId: string): Promise<void> {
    await this.update(
      { id },
      { revokedAt: new Date(), replacedByTokenId, lastUsedAt: new Date() },
    );
  }

  async revokeById(id: string): Promise<void> {
    await this.update({ id }, { revokedAt: new Date() });
  }

  /** Revoke every live grant for a user (password reset, admin "revoke sessions"). */
  async revokeAllForUser(userId: string): Promise<number> {
    const res = await this.update(
      { userId, revokedAt: IsNull() },
      { revokedAt: new Date() },
    );
    return res.affected ?? 0;
  }

  /**
   * Replay response: walk `replacedByTokenId` forward from a consumed row and revoke
   * every descendant that is still live. Presenting a consumed token means the secret
   * leaked, so the safe move is to kill the whole chain rather than guess which side is
   * the legitimate client.
   */
  async revokeChainFrom(id: string): Promise<void> {
    const now = new Date();
    let cursor: string | null = id;
    const visited = new Set<string>();
    while (cursor && !visited.has(cursor)) {
      visited.add(cursor);
      const row: RefreshToken | null = await this.findOne({ where: { id: cursor } });
      if (!row) break;
      if (!row.revokedAt) await this.update({ id: row.id }, { revokedAt: now });
      cursor = row.replacedByTokenId;
    }
  }

  /** Housekeeping: drop rows that expired before `cutoff`. */
  async deleteExpiredBefore(cutoff: Date): Promise<number> {
    const res = await this.delete({ expiresAt: LessThan(cutoff) });
    return res.affected ?? 0;
  }

  /**
   * Fleet-wide advisory lock, so the retention sweep runs on ONE replica per tick (every
   * replica registers the same `@Cron`). A Postgres advisory lock needs no new dependency;
   * losing the race is a no-op.
   */
  async tryMaintenanceLock(key: number): Promise<boolean> {
    const rows = (await this.manager.query(
      "SELECT pg_try_advisory_lock($1) AS locked",
      [key],
    )) as { locked: boolean }[];
    return rows[0]?.locked === true;
  }

  async releaseMaintenanceLock(key: number): Promise<void> {
    await this.manager.query("SELECT pg_advisory_unlock($1)", [key]);
  }
}
