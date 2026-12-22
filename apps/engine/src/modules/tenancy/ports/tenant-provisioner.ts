import type { EntityManager } from "typeorm";
import type { Tenant } from "engine/modules/tenancy/database/entities/tenant.entity.ts";

export abstract class TenantProvisioner {
  abstract createWithOwner(
    data: { name: string; slug: string; timeZone?: string },
    ownerUserId: string,
    manager?: EntityManager,
  ): Promise<Tenant>;
}
