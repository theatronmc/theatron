import { Injectable } from "@nestjs/common";
import { DataSource, In } from "typeorm";
import { ServerTool } from "engine/modules/core/database/entities/server-tool.entity.ts";
import { TenantContextService, TenantScopedRepository } from "engine/modules/tenancy";

@Injectable()
export class ServerToolRepository extends TenantScopedRepository<ServerTool> {
  constructor(dataSource: DataSource, tenantCtx: TenantContextService) {
    super(dataSource.getRepository(ServerTool), tenantCtx);
  }

  findById(id: string): Promise<ServerTool | null> {
    return this.findOneBy({ id });
  }

  findByServer(serverId: string): Promise<ServerTool[]> {
    return this.find({ where: { serverId }, relations: { tool: true } });
  }

  findGrant(serverId: string, toolId: string): Promise<ServerTool | null> {
    return this.findOneBy({ serverId, toolId });
  }

  async addGrant(serverId: string, toolId: string): Promise<void> {
    await this.save({ serverId, toolId });
  }

  async revokeGrant(id: string): Promise<void> {
    await this.delete({ id });
  }

  findGrantsOnServer(serverId: string, ids: string[]): Promise<ServerTool[]> {
    if (ids.length === 0) return Promise.resolve([]);
    return this.findBy({ serverId, id: In(ids) });
  }
}
