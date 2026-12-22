import type { DataSource } from "typeorm";
import { TenantRepository } from "engine/modules/tenancy/database/repositories/tenant.repository.ts";
import type { TenantProvisioner } from "engine/modules/tenancy/ports/tenant-provisioner.ts";

// Builders for code that runs outside the Nest container, such as a setup script that opens its
// own data source.

/**
 * A provisioner over `dataSource`.
 *
 * @public
 */
export function tenantProvisionerOn(dataSource: DataSource): TenantProvisioner {
  return new TenantRepository(dataSource);
}
