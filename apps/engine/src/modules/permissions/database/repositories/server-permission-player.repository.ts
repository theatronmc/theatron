import { Injectable } from "@nestjs/common";
import { DataSource, type EntityManager } from "typeorm";
import { TenantContextService, TenantScopedRepository } from "engine/modules/tenancy";
import { ServerPermissionPlayer } from "engine/modules/permissions/database/entities/server-permission-player.entity.ts";

@Injectable()
export class ServerPermissionPlayerRepository extends TenantScopedRepository<ServerPermissionPlayer> {
  constructor(
    private readonly dataSource: DataSource,
    private readonly tenantContext: TenantContextService,
  ) {
    super(dataSource.getRepository(ServerPermissionPlayer), tenantContext);
  }
  countWithProviderRole(serverId: string, providerKey: string) {
    return this.scopedQueryBuilder("player")
      .andWhere("player.serverId = :serverId", { serverId })
      .andWhere(`player.snapshot -> 'directRoles' ? :providerKey`, { providerKey })
      .getCount();
  }

  async uuidsWithProviderRole(serverId: string, providerKey: string, limit: number, manager?: EntityManager) {
    const tenantId = this.tenantContext.requireTenantId();
    const rows: Array<{ minecraftUuid: string }> = await (manager ?? this.dataSource.manager)
      .getRepository(ServerPermissionPlayer)
      .createQueryBuilder("player")
      .select("player.minecraftUuid", "minecraftUuid")
      .where("player.tenantId = :tenantId", { tenantId })
      .andWhere("player.serverId = :serverId", { serverId })
      .andWhere(`player.snapshot -> 'directRoles' ? :providerKey`, { providerKey })
      .orderBy("player.minecraftUuid", "ASC")
      .limit(limit)
      .getRawMany<{ minecraftUuid: string }>();
    return rows.map((row) => row.minecraftUuid);
  }
}
