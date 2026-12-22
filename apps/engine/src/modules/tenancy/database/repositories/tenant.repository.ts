import { BadRequestException, ConflictException, Injectable } from "@nestjs/common";
import { DataSource, type EntityManager, In, Repository } from "typeorm";
import { Tenant } from "engine/modules/tenancy/database/entities/tenant.entity.ts";
import { TenantMembership } from "engine/modules/tenancy/database/entities/tenant-membership.entity.ts";
import { TenantRole } from "engine/modules/tenancy/database/enums/tenant-role.enum.ts";
import type { TenantProvisioner } from "engine/modules/tenancy/ports/tenant-provisioner.ts";

/** Postgres SQLSTATEs we translate into HTTP answers instead of leaking as 500s. */
const UNIQUE_VIOLATION = "23505";
const FOREIGN_KEY_VIOLATION = "23503";

/**
 * The tenant ROOT table is not itself tenant-scoped (it has no `tenant_id`), so this is a
 * plain repository — `TenantScopedRepository` is for the tables a tenant owns.
 *
 * Reads are all narrow and named: services never call `find()` here. The old
 * `TenantService.list()` did `this.tenants.find()` — an unfiltered, unpaginated query
 * living in a service, which is how the full tenant directory ended up behind a role any
 * customer could hold.
 */
@Injectable()
export class TenantRepository extends Repository<Tenant> implements TenantProvisioner {
  constructor(dataSource: DataSource) {
    super(Tenant, dataSource.createEntityManager());
  }

  findBySlug(slug: string): Promise<Tenant | null> {
    return this.findOne({ where: { slug } });
  }

  /** The workspace's display name, or null when there is no such workspace. */
  async nameOf(id: string): Promise<string | null> {
    return (await this.findOne({ where: { id }, select: { id: true, name: true } }))?.name ?? null;
  }

  /**
   * Active tenant ids after `afterId`, in id order — a keyset page for fleet-wide background work
   * (the rewards reconciler, Sprint 190) that walks every tenant without an offset drifting under
   * concurrent creates. Ids only: such a job opens a frame per tenant and reads through it.
   */
  async pageActiveIdsAfter(afterId: string | null, limit: number): Promise<string[]> {
    const qb = this.createQueryBuilder("tenant").select("tenant.id", "id").where("tenant.active = true");
    if (afterId) qb.andWhere("tenant.id > :afterId", { afterId });
    const rows = await qb.orderBy("tenant.id", "ASC").limit(limit).getRawMany<{ id: string }>();
    return rows.map((row) => row.id);
  }

  /**
   * Sets the tenant's time zone only when the last explicit change is `cooldownDays` old or there
   * was none (Sprint 190.2, ADR-0144 §5) — one conditional statement, so two concurrent changes
   * cannot both pass a check made before either wrote. False when nothing was updated (too soon,
   * or no such tenant: the caller tells them apart).
   *
   * Kept for a later owner decision: the time zone is not user-editable (Sprint 190.4 removed
   * `PATCH /api/tenants/current/time-zone`), so nothing calls this today.
   */
  async changeTimeZoneAfterCooldown(id: string, timeZone: string, cooldownDays: number): Promise<boolean> {
    const [, count] = await this.query<[unknown[], number]>(
      `UPDATE "tenants" SET "time_zone" = $2, "time_zone_changed_at" = now(), "updated_at" = now()
       WHERE "id" = $1
         AND ("time_zone_changed_at" IS NULL OR "time_zone_changed_at" < now() - make_interval(days => $3))
       RETURNING "id"`,
      [id, timeZone, cooldownDays],
    );
    return count > 0;
  }

  /**
   * The names of the tenants in `ids`, by id — how an operator's list across tenants (COMMERCE's
   * orders) says whose each row is. Active or not; a tenant that no longer exists is simply absent.
   */
  async namesById(ids: readonly string[]): Promise<Map<string, string>> {
    const unique = [...new Set(ids)];
    if (!unique.length) return new Map();
    const rows = await this.find({ where: { id: In(unique) }, select: { id: true, name: true } });
    return new Map(rows.map((row) => [row.id, row.name]));
  }

  findActiveById(id: string): Promise<Tenant | null> {
    return this.findOne({ where: { id, active: true } });
  }

  /**
   * Create a tenant AND its first membership in one transaction: a tenant with no owner
   * is unreachable (nobody can resolve a frame on it) and would have to be repaired by
   * hand, so the two rows must land together or not at all.
   *
   * The pre-flight slug check in the service is a nicety, not the guarantee — two
   * concurrent creates both pass it and exactly one wins the unique index. Catching
   * 23505 here is what turns the loser into a 409 instead of a raw QueryFailedError 500.
   */
  async createWithOwner(
    data: { name: string; slug: string; timeZone?: string },
    ownerUserId: string,
    manager: EntityManager = this.manager,
  ): Promise<Tenant> {
    try {
      return await manager.transaction(async (tx) => {
        const tenant = await tx.save(tx.create(Tenant, data));
        await tx.save(
          tx.create(TenantMembership, {
            tenantId: tenant.id,
            userId: ownerUserId,
            role: TenantRole.OWNER,
            active: true,
          }),
        );
        return tenant;
      });
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === UNIQUE_VIOLATION) {
        throw new ConflictException("Tenant slug already taken");
      }
      if (code === FOREIGN_KEY_VIOLATION) {
        throw new BadRequestException("ownerUserId does not reference an existing user");
      }
      throw e;
    }
  }

  async setActive(id: string, active: boolean): Promise<void> {
    await this.update({ id }, { active });
  }

  /**
   * Apply a patch and return the row as it now stands, or `null` when no such tenant
   * exists. A unique violation on `slug` becomes a 409 here for the same reason it does in
   * `createWithOwner`: the pre-flight check in the service loses races.
   */
  async patch(id: string, data: Partial<Tenant>): Promise<Tenant | null> {
    try {
      await this.update({ id }, data);
    } catch (e) {
      if ((e as { code?: string }).code === UNIQUE_VIOLATION) {
        throw new ConflictException("Tenant slug already taken");
      }
      throw e;
    }
    return this.findOne({ where: { id } });
  }

  /** Any tenant by id, active or not — an operator has to be able to reach a suspended one. */
  findById(id: string): Promise<Tenant | null> {
    return this.findOne({ where: { id } });
  }
}
