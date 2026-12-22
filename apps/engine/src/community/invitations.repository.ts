import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { DataSource, type EntityManager } from "typeorm";
import { User } from "../IDENTITY_MODULE/database/entities/user.entity.ts";
import { UserRepository } from "../IDENTITY_MODULE/database/repositories/user.repository.ts";
import { PendingMember } from "../TENANCY_MODULE/ports/pending-member.ts";

export interface Invitation {
  tenantId: string;
  userId: string;
  revision: string;
}

@Injectable()
export class InvitationsRepository implements PendingMember {
  constructor(
    private readonly db: DataSource,
    private readonly users: UserRepository,
  ) {}

  async create(input: { email: string; name: string }, manager: EntityManager) {
    const user = await this.users.createUser(
      {
        ...input,
        passwordHash: null,
        mustSetPassword: true,
        verified: false,
        active: true,
      },
      manager,
    );
    return user.id;
  }

  async pending(tenantId: string, userId: string): Promise<Invitation> {
    const revision = await this.revision(this.db.manager, tenantId, userId);
    if (!revision) throw new NotFoundException();
    return { tenantId, userId, revision };
  }

  async accept(invite: Invitation, passwordHash: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const revision = await this.revision(tx, invite.tenantId, invite.userId);
      if (!revision || revision !== invite.revision) throw new BadRequestException("Invalid invitation");
      await tx.update(
        User,
        { id: invite.userId },
        {
          passwordHash,
          mustSetPassword: false,
          passwordChangedAt: new Date(),
          verified: true,
        },
      );
    });
  }

  private async revision(manager: EntityManager, tenantId: string, userId: string) {
    const rows = await manager.query<{ revision: string }[]>(
      `
      SELECT extract(epoch FROM m.updated_at)::text AS revision
      FROM tenant_memberships m
      JOIN users u ON u.id = m.user_id
      JOIN tenants t ON t.id = m.tenant_id
      WHERE m.tenant_id = $1 AND m.user_id = $2 AND m.active AND t.active
        AND u.active AND NOT u.verified AND u.must_set_password AND u.password_hash IS NULL
      FOR UPDATE OF m, u
    `,
      [tenantId, userId],
    );
    return rows[0]?.revision;
  }
}
