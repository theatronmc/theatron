import { Injectable } from "@nestjs/common";
import { DataSource, type EntityManager, IsNull, LessThan, Repository } from "typeorm";
import { RefreshToken } from "engine/modules/identity/database/entities/refresh-token.entity.ts";

interface Grant {
  tokenHash: string;
  expiresAt: Date;
  ip?: string | null;
  userAgent?: string | null;
}

type Rotation =
  | { status: "issued"; userId: string }
  | { status: "replayed"; userId: string; tokenId: string }
  | { status: "invalid" };

@Injectable()
export class RefreshTokenRepository extends Repository<RefreshToken> {
  constructor(dataSource: DataSource) {
    super(RefreshToken, dataSource.createEntityManager());
  }

  private async lockAccount(tx: EntityManager, userId: string) {
    await tx.query("SELECT id FROM users WHERE id = $1 FOR NO KEY UPDATE", [userId]);
  }

  private insertGrant(tx: EntityManager, userId: string, grant: Grant) {
    return tx.save(RefreshToken, {
      userId,
      tokenHash: grant.tokenHash,
      expiresAt: grant.expiresAt,
      ip: grant.ip ?? null,
      userAgent: grant.userAgent?.slice(0, 512) ?? null,
    });
  }

  issue(userId: string, grant: Grant) {
    return this.insertGrant(this.manager, userId, grant);
  }

  /** Every session row for a user — metadata only (the secret is never stored) for export. */
  findAllForUser(userId: string): Promise<RefreshToken[]> {
    return this.find({ where: { userId }, order: { createdAt: "ASC" } });
  }

  issueFromSession(userId: string, parentHash: string, grant: Grant): Promise<boolean> {
    return this.manager.transaction(async (tx) => {
      const row = await this.lockGrant(tx, parentHash);
      if (!row || row.userId !== userId || row.revokedAt || row.expiresAt.getTime() <= Date.now()) return false;
      await this.insertGrant(tx, userId, grant);
      return true;
    });
  }

  async rotate(tokenHash: string, next: Grant): Promise<Rotation> {
    return this.manager.transaction(async (tx) => {
      const row = await this.lockGrant(tx, tokenHash);
      if (!row) return { status: "invalid" };
      if (row.revokedAt) {
        await this.revokeChain(tx, row);
        // Return normally so the revocation commits before the service rejects the request.
        return { status: "replayed", userId: row.userId, tokenId: row.id };
      }
      if (row.expiresAt.getTime() <= Date.now()) return { status: "invalid" };

      const successor = await this.insertGrant(tx, row.userId, next);
      const now = new Date();
      await tx.update(RefreshToken, row.id, {
        revokedAt: now,
        replacedByTokenId: successor.id,
        lastUsedAt: now,
      });
      return { status: "issued", userId: row.userId };
    });
  }

  async revoke(tokenHash: string): Promise<void> {
    await this.manager.transaction(async (tx) => {
      const row = await this.lockGrant(tx, tokenHash);
      if (row) await this.revokeChain(tx, row);
    });
  }

  revokeAllForUser(userId: string): Promise<number> {
    return this.manager.transaction(async (tx) => {
      await this.lockAccount(tx, userId);
      const result = await tx.update(RefreshToken, { userId, revokedAt: IsNull() }, { revokedAt: new Date() });
      return result.affected ?? 0;
    });
  }

  private async lockGrant(tx: EntityManager, tokenHash: string) {
    const owner = await tx.findOne(RefreshToken, { select: { userId: true }, where: { tokenHash } });
    if (!owner) return null;
    // Serialize rotation with logout, chain replay and account-wide revocation.
    await this.lockAccount(tx, owner.userId);
    return tx.findOne(RefreshToken, {
      where: { userId: owner.userId, tokenHash },
      lock: { mode: "pessimistic_write" },
    });
  }

  private async revokeChain(tx: EntityManager, root: RefreshToken) {
    const visited = new Set<string>();
    let row: RefreshToken | null = root;
    while (row && !visited.has(row.id)) {
      visited.add(row.id);
      if (!row.revokedAt) await tx.update(RefreshToken, row.id, { revokedAt: new Date() });
      if (!row.replacedByTokenId) return;
      row = await tx.findOne(RefreshToken, {
        where: { id: row.replacedByTokenId, userId: root.userId },
        lock: { mode: "pessimistic_write" },
      });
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
    const rows = await this.manager.query<{ locked: boolean }[]>("SELECT pg_try_advisory_lock($1) AS locked", [key]);
    return rows[0]?.locked === true;
  }

  async releaseMaintenanceLock(key: number): Promise<void> {
    await this.manager.query("SELECT pg_advisory_unlock($1)", [key]);
  }
}
