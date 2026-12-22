import { BadRequestException, ConflictException, Injectable } from "@nestjs/common";
import { DataSource, type EntityManager, In, Repository } from "typeorm";
import { Tenant } from "engine/modules/tenancy/database/entities/tenant.entity.ts";
import { TenantMembership } from "engine/modules/tenancy/database/entities/tenant-membership.entity.ts";
import { TenantRole } from "engine/modules/tenancy/database/enums/tenant-role.enum.ts";
import type { TenantProvisioner } from "engine/modules/tenancy/ports/tenant-provisioner.ts";

const UNIQUE_VIOLATION = "23505";
const FOREIGN_KEY_VIOLATION = "23503";

@Injectable()
export class TenantRepository extends Repository<Tenant> implements TenantProvisioner {
  constructor(dataSource: DataSource) {
    super(Tenant, dataSource.createEntityManager());
  }

  findBySlug(slug: string): Promise<Tenant | null> {
    return this.findOne({ where: { slug } });
  }

  async nameOf(id: string): Promise<string | null> {
    return (await this.findOne({ where: { id }, select: { id: true, name: true } }))?.name ?? null;
  }

  async pageActiveIdsAfter(afterId: string | null, limit: number): Promise<string[]> {
    const qb = this.createQueryBuilder("tenant").select("tenant.id", "id").where("tenant.active = true");
    if (afterId) qb.andWhere("tenant.id > :afterId", { afterId });
    const rows = await qb.orderBy("tenant.id", "ASC").limit(limit).getRawMany<{ id: string }>();
    return rows.map((row) => row.id);
  }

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

  async namesById(ids: readonly string[]): Promise<Map<string, string>> {
    const unique = [...new Set(ids)];
    if (!unique.length) return new Map();
    const rows = await this.find({ where: { id: In(unique) }, select: { id: true, name: true } });
    return new Map(rows.map((row) => [row.id, row.name]));
  }

  findActiveById(id: string): Promise<Tenant | null> {
    return this.findOne({ where: { id, active: true } });
  }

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

  findById(id: string): Promise<Tenant | null> {
    return this.findOne({ where: { id } });
  }
}
