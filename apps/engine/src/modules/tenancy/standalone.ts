import type { DataSource } from "typeorm";
import { TenantRepository } from "engine/modules/tenancy/database/repositories/tenant.repository.ts";
import type { TenantProvisioner } from "engine/modules/tenancy/ports/tenant-provisioner.ts";

/** @public */
export function tenantProvisionerOn(dataSource: DataSource): TenantProvisioner {
  return new TenantRepository(dataSource);
}
