import { Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";
import { TenantScopedRepository } from "../../../TENANCY_MODULE/database/repositories/tenant-scoped.repository.ts";
import { TenantContextService } from "../../../TENANCY_MODULE/context/tenant-context.service.ts";
import { PermissionBinding } from "../entities/permission-binding.entity.ts";

@Injectable()
export class PermissionBindingRepository extends TenantScopedRepository<PermissionBinding> {
  constructor(dataSource: DataSource, tenants: TenantContextService) {
    super(dataSource.getRepository(PermissionBinding), tenants);
  }
}
