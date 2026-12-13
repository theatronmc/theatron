import { Injectable } from "@nestjs/common";
import { DataSource, In } from "typeorm";
import { ServerTool } from "../entities/server-tool.entity.ts";
import { TenantScopedRepository } from "../../../TENANCY_MODULE/database/repositories/tenant-scoped.repository.ts";
import { TenantContextService } from "../../../TENANCY_MODULE/context/tenant-context.service.ts";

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

  /**
   * Used when wiring an NPC to tools: the ids must all be grants on the NPC's OWN server.
   * Returning the rows rather than a boolean lets the caller report exactly which id was
   * rejected instead of a blanket 400.
   */
  findGrantsOnServer(serverId: string, ids: string[]): Promise<ServerTool[]> {
    if (ids.length === 0) return Promise.resolve([]);
    return this.findBy({ serverId, id: In(ids) });
  }
}
