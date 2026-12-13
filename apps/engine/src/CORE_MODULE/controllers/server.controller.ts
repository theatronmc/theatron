import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ServerService } from "../services/server.service.ts";
import { ToolService } from "../services/tool.service.ts";
import { PluginReleaseService } from "../services/plugin-release.service.ts";
import { CreateServerDto, UpdateServerDto } from "../dtos/server.dto.ts";
import { SetServerToolsDto } from "../dtos/server-tool.dto.ts";
import { ListQueryDto } from "../dtos/list-query.dto.ts";
import { TenantGuard } from "../../TENANCY_MODULE/guards/tenant.guard.ts";
import { TenantAdminGuard } from "../../TENANCY_MODULE/guards/tenant-admin.guard.ts";

/**
 * Servers and everything addressed through one.
 *
 * `TenantGuard` sits on the whole controller: no handler here is reachable without a
 * resolved tenant frame, so the 403 happens at the edge rather than deep in a service.
 * Authentication is already global (`JwtAuthGuard` as an APP_GUARD) — do not add it here.
 *
 * Reads are open to any member of the tenant; every mutation additionally carries
 * `TenantAdminGuard`. There is no `:tenantId` in any path: the tenant comes from the
 * frame, which was authorized once in the middleware, and a path id would be one more
 * client-supplied identifier to re-authorize on every handler.
 */
@Controller("api/tenants/servers")
@UseGuards(TenantGuard)
export class ServerController {
  constructor(
    private readonly servers: ServerService,
    private readonly tools: ToolService,
    private readonly pluginReleases: PluginReleaseService,
  ) {}

  @Get()
  list(@Query() query: ListQueryDto) {
    return this.servers.list(query);
  }

  @Get(":id")
  get(@Param("id", ParseUUIDPipe) id: string) {
    return this.servers.getOrThrow(id);
  }

  @Post()
  @UseGuards(TenantAdminGuard)
  create(@Body() dto: CreateServerDto) {
    return this.servers.create(dto);
  }

  @Patch(":id")
  @UseGuards(TenantAdminGuard)
  update(@Param("id", ParseUUIDPipe) id: string, @Body() dto: UpdateServerDto) {
    return this.servers.update(id, dto);
  }

  @Delete(":id")
  @UseGuards(TenantAdminGuard)
  async remove(@Param("id", ParseUUIDPipe) id: string) {
    await this.servers.delete(id);
    return { deleted: true };
  }

  // ---- things owned by a server ------------------------------------------

  @Get(":id/content/capabilities")
  getContentCapabilities(@Param("id", ParseUUIDPipe) id: string) {
    return this.servers.getContentCapabilities(id);
  }

  @Get(":id/npc/capabilities")
  getNpcCapabilities(@Param("id", ParseUUIDPipe) id: string) {
    return this.servers.getNpcCapabilities(id);
  }

  @Get(":id/tools")
  listTools(@Param("id", ParseUUIDPipe) id: string) {
    return this.tools.listGrants(id);
  }

  /**
   * The per-server plugin state (sprint 19). Tenant-scoped read of the caller's own server —
   * a foreign id 404s (the service resolves through the tenant seam), never 403. The full
   * 'Plugin' screen renders this in sprint 20.
   */
  @Get(":id/plugin")
  getPluginState(@Param("id", ParseUUIDPipe) id: string) {
    return this.pluginReleases.resolveServerPluginState(id);
  }

  /** Whole-set replacement — see `SetServerToolsDto` for why it is not add/remove. */
  @Patch(":id/tools")
  @UseGuards(TenantAdminGuard)
  setTools(@Param("id", ParseUUIDPipe) id: string, @Body() dto: SetServerToolsDto) {
    return this.tools.setGrants(id, dto.toolIds);
  }
}
