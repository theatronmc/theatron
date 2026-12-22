import type { DataSource } from "typeorm";
import { UserRepository } from "engine/modules/identity/database/repositories/user.repository.ts";
import { UserProvisioningService } from "engine/modules/identity/services/user-provisioning.service.ts";

export function userProvisioningOn(dataSource: DataSource): UserProvisioningService {
  return new UserProvisioningService(new UserRepository(dataSource));
}
