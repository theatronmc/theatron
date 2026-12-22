import { Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";
import { TenantContextService, TenantScopedRepository } from "engine/modules/tenancy";
import { PermissionBinding } from "engine/modules/permissions/database/entities/permission-binding.entity.ts";

@Injectable()
export class PermissionBindingRepository extends TenantScopedRepository<PermissionBinding> {
  constructor(dataSource: DataSource, tenants: TenantContextService) {
    super(dataSource.getRepository(PermissionBinding), tenants);
  }
}
