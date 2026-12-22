import type { DataSource } from "typeorm";
import { type EntityManager, IsNull } from "typeorm";
import { Tenant } from "engine/modules/tenancy";
import { RefreshToken, User } from "engine/modules/identity";

export class InstallationRepository {
  constructor(private readonly db: DataSource) {}

  async recoverOwner(email: string, passwordHash: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const owners = await tx.query<{ id: string }[]>(
        `
        SELECT u.id FROM users u
        JOIN tenant_memberships m ON m.user_id = u.id
        JOIN tenants t ON t.id = m.tenant_id
        WHERE u.email = $1 AND u.active AND u.verified AND u.role = 'MEMBER'
          AND m.active AND m.role = 'OWNER' AND t.active AND t.slug = 'workspace'
        FOR UPDATE OF u, m, t
      `,
        [email],
      );
      const [owner] = owners;
      if (owners.length !== 1 || !owner) throw new Error("Expected an active workspace owner");
      const userId = owner.id;
      const now = new Date();
      await tx.update(
        User,
        { id: userId },
        {
          passwordHash,
          passwordChangedAt: now,
          mustSetPassword: false,
          failedLoginAttempts: 0,
          lockedUntil: null,
        },
      );
      await tx.update(RefreshToken, { userId, revokedAt: IsNull() }, { revokedAt: now });
    });
  }

  initialize(create: (tx: EntityManager) => Promise<void>): Promise<boolean> {
    return this.db.transaction("READ COMMITTED", async (tx) => {
      await tx.query("SELECT pg_advisory_xact_lock(hashtext('theatron:community:setup'))");
      if ((await tx.exists(User)) || (await tx.exists(Tenant))) return false;
      await create(tx);
      return true;
    });
  }
}
