import { BadRequestException, ConflictException, Injectable } from "@nestjs/common";
import { DataSource, In, Not, type EntityManager } from "typeorm";
import { TenantMembership } from "engine/modules/tenancy/database/entities/tenant-membership.entity.ts";
import { TenantRole } from "engine/modules/tenancy/database/enums/tenant-role.enum.ts";
import { TenantContextService } from "engine/modules/tenancy/context/tenant-context.service.ts";
import { xactLockTenantLimits } from "engine/shared/advisory-lock.ts";
import { TenantScopedRepository } from "engine/modules/tenancy/context/tenant-scoped-repository.ts";
import type { SeatGate, TenantMemberships } from "engine/modules/tenancy/ports/tenant-memberships.ts";

const UNIQUE_VIOLATION = "23505";
const FOREIGN_KEY_VIOLATION = "23503";

function countCollaborators(manager: EntityManager, tenantId: string): Promise<number> {
  return manager.count(TenantMembership, { where: { tenantId, active: true, role: Not(TenantRole.OWNER) } });
}

@Injectable()
export class TenantMembershipRepository extends TenantScopedRepository<TenantMembership> implements TenantMemberships {
  constructor(dataSource: DataSource, tenantCtx: TenantContextService) {
    super(dataSource.getRepository(TenantMembership), tenantCtx);
  }

  findActiveForUserAcrossTenants(userId: string): Promise<TenantMembership[]> {
    return this.unscoped().find({
      where: { userId, active: true, tenant: { active: true } },
      relations: { tenant: true },
      order: { createdAt: "ASC" },
    });
  }

  async findOwnerEmailAcrossTenants(tenantId: string): Promise<string | null> {
    const row = await this.unscoped()
      .createQueryBuilder("m")
      .leftJoin("users", "u", "u.id = m.user_id")
      .where("m.tenantId = :tenantId", { tenantId })
      .andWhere("m.role = :role", { role: TenantRole.OWNER })
      .andWhere("m.active = true")
      .orderBy("m.createdAt", "ASC")
      .select("u.email", "email")
      .limit(1)
      .getRawOne<{ email: string | null }>();
    return row?.email ?? null;
  }

  async hasMembershipOutsideAcrossTenants(userId: string, tenantId: string): Promise<boolean> {
    return this.unscoped()
      .createQueryBuilder("m")
      .where("m.userId = :userId AND m.tenantId <> :tenantId", { userId, tenantId })
      .getExists();
  }

  async sharesMemberAcrossTenants(tenantA: string, tenantB: string): Promise<boolean> {
    return this.unscoped()
      .createQueryBuilder("a")
      .innerJoin(TenantMembership, "b", "b.user_id = a.user_id AND b.tenant_id = :tenantB", { tenantB })
      .where("a.tenantId = :tenantA", { tenantA })
      .getExists();
  }

  findActiveForUserPageAcrossTenants(
    userId: string,
    take: number,
    skip: number,
    search?: string,
  ): Promise<[TenantMembership[], number]> {
    const qb = this.unscoped()
      .createQueryBuilder("m")
      .innerJoinAndSelect("m.tenant", "tenant")
      .where("m.userId = :userId", { userId })
      .andWhere("m.active = true")
      .andWhere("tenant.active = true");
    if (search) {
      qb.andWhere("(tenant.name ILIKE :q OR tenant.slug ILIKE :q)", {
        q: `%${search}%`,
      });
    }
    return qb.orderBy("m.createdAt", "ASC").take(take).skip(skip).getManyAndCount();
  }

  listMembers(take: number, skip: number): Promise<TenantMembership[]> {
    return this.find({ order: { createdAt: "ASC" }, take, skip });
  }

  async listMembersWithIdentity(
    take: number,
    skip: number,
    search?: string,
  ): Promise<{
    rows: Array<{ membership: TenantMembership; email: string; name: string | null }>;
    total: number;
  }> {
    const page = this.scopedQueryBuilder("m").leftJoin("users", "u", `u.id = m.user_id`);
    if (search) {
      page.andWhere("(u.email ILIKE :q OR u.name ILIKE :q)", { q: `%${search}%` });
    }

    const counter = this.scopedQueryBuilder("m").leftJoin("users", "u", `u.id = m.user_id`);
    if (search) {
      counter.andWhere("(u.email ILIKE :q OR u.name ILIKE :q)", { q: `%${search}%` });
    }

    const [result, total] = await Promise.all([
      page
        .addSelect("u.email", "u_email")
        .addSelect("u.name", "u_name")
        .orderBy("m.created_at", "ASC")
        .limit(take)
        .offset(skip)
        .getRawAndEntities(),
      counter.getCount(),
    ]);

    return {
      rows: result.entities.map((membership, i) => ({
        membership,
        email: result.raw[i]?.u_email ?? "",
        name: result.raw[i]?.u_name ?? null,
      })),
      total,
    };
  }

  findActiveInActiveTenant(userId: string): Promise<TenantMembership | null> {
    return this.findOneBy({ userId, active: true, tenant: { active: true } });
  }

  findMember(userId: string): Promise<TenantMembership | null> {
    return this.findOneBy({ userId });
  }

  async addMember(
    account: string | ((manager: EntityManager) => Promise<string>),
    role: TenantRole,
    gate: SeatGate,
  ): Promise<TenantMembership> {
    try {
      return await this.underLimitsLock(async (manager, tenantId) => {
        await gate(await countCollaborators(manager, tenantId), manager);
        const userId = typeof account === "string" ? account : await account(manager);
        const repo = manager.getRepository(TenantMembership);
        return repo.save(repo.create({ tenantId, userId, role, active: true }));
      });
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === UNIQUE_VIOLATION) {
        throw new ConflictException("User is already a member of this tenant");
      }
      if (code === FOREIGN_KEY_VIOLATION) {
        throw new BadRequestException("userId does not reference an existing user");
      }
      throw e;
    }
  }

  setMemberActive(userId: string, active: boolean): Promise<number> {
    return this.update({ userId }, { active });
  }

  reactivateMember(userId: string, gate: SeatGate): Promise<number> {
    return this.underLimitsLock(async (manager, tenantId) => {
      const current = await manager.findOne(TenantMembership, { where: { tenantId, userId } });
      if (!current) return 0;
      if (current.active) return 1;
      await gate(await countCollaborators(manager, tenantId), manager);
      await manager.update(TenantMembership, { tenantId, userId }, { active: true });
      return 1;
    });
  }

  countActiveCollaborators(): Promise<number> {
    return this.count({ where: { active: true, role: Not(TenantRole.OWNER) } });
  }

  private underLimitsLock<T>(work: (manager: EntityManager, tenantId: string) => Promise<T>): Promise<T> {
    const tenantId = this.tenantCtx.requireTenantId();
    return this.unscoped().manager.transaction(async (manager) => {
      await xactLockTenantLimits(manager, tenantId);
      return work(manager, tenantId);
    });
  }

  setMemberRole(userId: string, role: TenantRole): Promise<number> {
    return this.update({ userId }, { role });
  }

  countActiveOwners(role: TenantRole): Promise<number> {
    return this.count({ where: { role, active: true } });
  }

  findActiveNonOwners(): Promise<TenantMembership[]> {
    return this.find({
      where: { active: true, role: Not(TenantRole.OWNER) },
      order: { createdAt: "ASC" },
    });
  }

  deactivateByUserIds(userIds: string[]): Promise<number> {
    if (userIds.length === 0) return Promise.resolve(0);
    return this.update({ userId: In(userIds) }, { active: false });
  }
}
