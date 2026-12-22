import { Injectable, Logger, NotFoundException } from "@nestjs/common";
import { ToolRepository } from "engine/modules/core/database/repositories/tool.repository.ts";
import { ServerToolRepository } from "engine/modules/core/database/repositories/server-tool.repository.ts";
import { ServerRepository } from "engine/modules/core/database/repositories/server.repository.ts";
import type { Tool } from "engine/modules/core/database/entities/tool.entity.ts";
import type { ServerTool } from "engine/modules/core/database/entities/server-tool.entity.ts";

/**
 * Two levels, mirroring the item catalog: the PLATFORM list of capabilities the plugin
 * build implements (`tools`, read-only to tenants, synced from the plugin) and the GRANTS
 * a tenant makes to its own servers (`server_tools`, tenant-scoped).
 */
@Injectable()
export class ToolService {
  private readonly logger = new Logger(ToolService.name);

  constructor(
    private readonly tools: ToolRepository,
    private readonly grants: ServerToolRepository,
    private readonly servers: ServerRepository,
  ) {}

  /** The platform catalog. Same answer for every tenant. */
  listCatalog(): Promise<Tool[]> {
    return this.tools.findAllOrdered();
  }

  async listGrants(serverId: string): Promise<ServerTool[]> {
    await this.assertServer(serverId);
    return this.grants.findByServer(serverId);
  }

  /**
   * Replaces a server's grants with exactly `toolIds`.
   *
   * Sent whole rather than one at a time so the plugin never observes a half-applied set.
   * Revoking a grant detaches it from every NPC that used it, because `npc_server_tools`
   * cascades from `server_tools` — that is the intended behaviour, not a side effect:
   * an NPC must not keep a capability its server no longer has.
   */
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
