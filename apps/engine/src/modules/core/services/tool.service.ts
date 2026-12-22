import { Injectable, Logger, NotFoundException } from "@nestjs/common";
import { ToolRepository } from "engine/modules/core/database/repositories/tool.repository.ts";
import { ServerToolRepository } from "engine/modules/core/database/repositories/server-tool.repository.ts";
import { ServerRepository } from "engine/modules/core/database/repositories/server.repository.ts";
import type { Tool } from "engine/modules/core/database/entities/tool.entity.ts";
import type { ServerTool } from "engine/modules/core/database/entities/server-tool.entity.ts";

@Injectable()
export class ToolService {
  private readonly logger = new Logger(ToolService.name);

  constructor(
    private readonly tools: ToolRepository,
    private readonly grants: ServerToolRepository,
    private readonly servers: ServerRepository,
  ) {}

  listCatalog(): Promise<Tool[]> {
    return this.tools.findAllOrdered();
  }

  async listGrants(serverId: string): Promise<ServerTool[]> {
    await this.assertServer(serverId);
    return this.grants.findByServer(serverId);
  }

  async setGrants(serverId: string, toolIds: string[]): Promise<ServerTool[]> {
    await this.assertServer(serverId);

    const known = await this.tools.findByIds(toolIds);
    const unknown = toolIds.filter((id) => !known.some((t) => t.id === id));
    if (unknown.length > 0) {
      throw new NotFoundException(`Unknown tool id(s): ${unknown.join(", ")}`);
    }

    const current = await this.grants.findByServer(serverId);
    const toRevoke = current.filter((g) => !toolIds.includes(g.toolId));
    const toGrant = toolIds.filter((id) => !current.some((g) => g.toolId === id));

    for (const grant of toRevoke) {
      await this.grants.revokeGrant(grant.id);
    }
    for (const toolId of toGrant) {
      await this.grants.addGrant(serverId, toolId);
    }
    if (toRevoke.length || toGrant.length) {
      this.logger.log(`Server ${serverId} tools: +${toGrant.length} / -${toRevoke.length}`);
    }
    return this.grants.findByServer(serverId);
  }

  private async assertServer(serverId: string): Promise<void> {
    const server = await this.servers.findById(serverId);
    if (!server) throw new NotFoundException("Server not found");
  }
}
