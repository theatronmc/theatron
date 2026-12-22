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

/**
 * Memberships, on the enforcement seam: `listMembers` / `findMember` / `addMember` /
 * `deactivateMember` are automatically confined to the request's tenant, so the member
 * administration endpoints cannot address another tenant's rows even if a caller supplies
 * its ids.
 *
 * The `…AcrossTenants` methods below are the deliberate exception, named so they are
 * impossible to miss in review: tenant RESOLUTION runs before any frame exists — it is
 * what decides the frame — so it must query by user across every tenant.
 */
@Injectable()
export class TenantMembershipRepository extends TenantScopedRepository<TenantMembership> implements TenantMemberships {
  constructor(dataSource: DataSource, tenantCtx: TenantContextService) {
    super(dataSource.getRepository(TenantMembership), tenantCtx);
  }

  /**
   * Every ACTIVE membership of a user, on an ACTIVE tenant. The per-request read behind
   * principal-first resolution.
   *
   * Deliberately uncached. Identity already re-reads the user from the database on every
   * request, so this is one more indexed probe on the same connection — and a cache that
   * outlived a revocation would mean a removed member keeps their tenant frame until it
   * expired. Deactivating a membership takes effect on the member's very next request.
   */
  findActiveForUserAcrossTenants(userId: string): Promise<TenantMembership[]> {
    return this.unscoped().find({
      where: { userId, active: true, tenant: { active: true } },
      relations: { tenant: true },
      order: { createdAt: "ASC" },
    });
  }

  /**
   * The email of a tenant's OWNER, resolved with no request frame (sprint 21 / ADR-0040). The
   * promo listener runs off a socket event with only a `tenantId` and no frame, so this is
   * `unscoped()` and named `…AcrossTenants` per the seam convention. Ownership lives only in
   * the membership row (`role = OWNER`), and there is no ORM relation to `User`, so the email
   * is a raw join to the `users` table — the same pattern `listMembersWithIdentity` uses.
   * Deterministic pick (earliest active OWNER) since nothing guarantees exactly one over time.
   */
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

  /**
   * Whether `userId` holds a membership row — active or not — on any tenant but `tenantId`. The
   * referral "first tenant" test (Sprint 190.3): run with no frame, from a tenant-creation event.
   */
  async hasMembershipOutsideAcrossTenants(userId: string, tenantId: string): Promise<boolean> {
    return this.unscoped()
      .createQueryBuilder("m")
      .where("m.userId = :userId AND m.tenantId <> :tenantId", { userId, tenantId })
      .getExists();
  }

  /**
   * Whether any user holds a membership row — active or not — in both tenants. The referral
   * refusal (Sprint 190.3, ADR-0144 §6): an ex-member still counts, so adding and then removing a
   * colleague cannot launder a self-referral. Cross-tenant by nature, and answers only a boolean.
   */
  async sharesMemberAcrossTenants(tenantA: string, tenantB: string): Promise<boolean> {
    return this.unscoped()
      .createQueryBuilder("a")
      .innerJoin(TenantMembership, "b", "b.user_id = a.user_id AND b.tenant_id = :tenantB", { tenantB })
      .where("a.tenantId = :tenantA", { tenantA })
      .getExists();
  }

  /** Active memberships of a user, page by page — backs `GET /api/tenants`. */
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

  /** Members of the CURRENT tenant (scoped). */
  listMembers(take: number, skip: number): Promise<TenantMembership[]> {
    return this.find({ order: { createdAt: "ASC" }, take, skip });
  }

  /**
   * Members of the current tenant, WITH the identity behind each one.
   *
   * A membership row carries only a `user_id`, so a member list built from it alone
   * identifies people by uuid — unusable in an admin table, and the reason the first
   * version of that screen asked an administrator to type a uuid to add a colleague.
   *
   * The join goes straight to the `users` table rather than through `UserRepository`:
   * Identity already imports Tenancy, so reaching back the other way would need a
   * `forwardRef` to resolve a circular module graph. Only the two display fields are
   * selected — nothing else about the account crosses this boundary — and the query is
   * still on the seam, so it can only ever see the current tenant's rows.
   */
  async listMembersWithIdentity(
    take: number,
    skip: number,
    search?: string,
  ): Promise<{
    rows: Array<{ membership: TenantMembership; email: string; name: string | null }>;
    total: number;
  }> {
    // `addSelect(alias, name)` and not the array form: the array form expects ENTITY
    // properties, and `users` is joined as a bare table (there is no relation on the
    // entity, only an FK in the schema). `limit`/`offset` and not `take`/`skip` for the
    // same reason — the latter wrap the query in a distinct-id subquery meant for
    // relation joins, which drops the raw columns selected here.
    const page = this.scopedQueryBuilder("m").leftJoin("users", "u", `u.id = m.user_id`);
    // The search runs over the JOINED account, not the membership: a membership row has no
    // human-readable field at all, so filtering it alone would search uuids.
    if (search) {
      page.andWhere("(u.email ILIKE :q OR u.name ILIKE :q)", { q: `%${search}%` });
    }

    // Counted with the same predicates, in its own query: `getRawAndEntities` cannot also
    // report a total, and `limit`/`offset` above mean the row count is the page size.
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

  /** The user's active membership in the CURRENT tenant, `null` when it or the tenant is inactive. */
  findActiveInActiveTenant(userId: string): Promise<TenantMembership | null> {
    return this.findOneBy({ userId, active: true, tenant: { active: true } });
  }

  /** One member of the CURRENT tenant (scoped) — `null` when they are not one. */
  findMember(userId: string): Promise<TenantMembership | null> {
    return this.findOneBy({ userId });
  }

  /**
   * Add a member to the CURRENT tenant (scoped): `tenantId` is stamped by the seam. The
   * count-then-insert runs under the tenant's limits lock so two parallel adds cannot both
   * pass `gate` with the same count (ADR-0116 §5).
   */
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

  /**
   * Reactivation grows the active set, so it is gated exactly like `addMember` — but only on a
   * real inactive→active transition: re-affirming an active member is a no-op, not a seat.
   * Returns the rows matched (0 when the user is not a member).
   */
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

  /** Active non-owner memberships of the current tenant — the seats a plan counts. */
  countActiveCollaborators(): Promise<number> {
    return this.count({ where: { active: true, role: Not(TenantRole.OWNER) } });
  }

  /**
   * One transaction holding the tenant's limits lock. The tenant comes from the frame — the
   * two callers require one (`assertCanAdminister`), so a platform-wide frame is unreachable.
   */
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

  /** Active OWNERs of the current tenant — used to refuse removing the last one. */
  countActiveOwners(role: TenantRole): Promise<number> {
    return this.count({ where: { role, active: true } });
  }

  /**
   * When capacity drops, retain the earliest collaborators. Owners are exempt.
   */
  findActiveNonOwners(): Promise<TenantMembership[]> {
    return this.find({
      where: { active: true, role: Not(TenantRole.OWNER) },
      order: { createdAt: "ASC" },
    });
  }

  /** Deactivate the given members of the current tenant in one statement (downgrade reconcile). */
  deactivateByUserIds(userIds: string[]): Promise<number> {
    if (userIds.length === 0) return Promise.resolve(0);
    return this.update({ userId: In(userIds) }, { active: false });
  }
}
