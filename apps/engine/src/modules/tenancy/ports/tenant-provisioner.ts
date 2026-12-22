import type { EntityManager } from "typeorm";
import type { Tenant } from "engine/modules/tenancy/database/entities/tenant.entity.ts";

/**
 * Creates a workspace together with its first owner, in one transaction. Pass `manager` to run
 * inside a transaction the caller already holds, so the account and the workspace land together.
 */
export abstract class TenantProvisioner {
  abstract createWithOwner(
    data: { name: string; slug: string; timeZone?: string },
    ownerUserId: string,
    manager?: EntityManager,
  ): Promise<Tenant>;
}
