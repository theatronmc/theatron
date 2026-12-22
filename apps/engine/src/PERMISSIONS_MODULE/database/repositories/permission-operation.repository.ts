import { Injectable } from "@nestjs/common";
import { DataSource, In } from "typeorm";
import { TenantScopedRepository } from "../../../TENANCY_MODULE/database/repositories/tenant-scoped.repository.ts";
import { TenantContextService } from "../../../TENANCY_MODULE/context/tenant-context.service.ts";
import { PermissionOperation } from "../entities/permission-operation.entity.ts";

@Injectable()
export class PermissionOperationRepository extends TenantScopedRepository<PermissionOperation> {
  constructor(dataSource: DataSource, tenants: TenantContextService) {
    super(dataSource.getRepository(PermissionOperation), tenants);
  }
  findActive(serverId: string) {
    return this.findOne({ where: { serverId, status: In(["waiting", "players"]) }, order: { createdAt: "DESC" } });
  }
  findLatest(serverId: string) {
    return this.findOne({ where: { serverId }, order: { createdAt: "DESC" } });
  }
}
