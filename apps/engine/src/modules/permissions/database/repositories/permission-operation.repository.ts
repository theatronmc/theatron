import { Injectable } from "@nestjs/common";
import { DataSource, In } from "typeorm";
import { TenantContextService, TenantScopedRepository } from "engine/modules/tenancy";
import { PermissionOperation } from "engine/modules/permissions/database/entities/permission-operation.entity.ts";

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
