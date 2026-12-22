import type { DataSource } from "typeorm";
import { UserRepository } from "engine/modules/identity/database/repositories/user.repository.ts";
import { UserProvisioningService } from "engine/modules/identity/services/user-provisioning.service.ts";

// Builders for code that runs outside the Nest container, such as a setup script that opens its
// own data source.

/** A provisioning service over `dataSource`. */
export function userProvisioningOn(dataSource: DataSource): UserProvisioningService {
  return new UserProvisioningService(new UserRepository(dataSource));
}
