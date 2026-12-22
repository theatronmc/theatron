import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { ServerService } from "engine/modules/core/services/server.service.ts";
import { ToolService } from "engine/modules/core/services/tool.service.ts";
import { PluginReleaseService } from "engine/modules/core/services/plugin-release.service.ts";
import { CreateServerDto, UpdateServerDto } from "engine/modules/core/dtos/server.dto.ts";
import { SetServerToolsDto } from "engine/modules/core/dtos/server-tool.dto.ts";
import { ListQueryDto } from "engine/modules/core/dtos/list-query.dto.ts";
import { TenantAdminGuard, TenantGuard } from "engine/modules/tenancy";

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

  @Get(":id/plugin")
  getPluginState(@Param("id", ParseUUIDPipe) id: string) {
    return this.pluginReleases.resolveServerPluginState(id);
  }

  @Patch(":id/tools")
  @UseGuards(TenantAdminGuard)
  setTools(@Param("id", ParseUUIDPipe) id: string, @Body() dto: SetServerToolsDto) {
    return this.tools.setGrants(id, dto.toolIds);
  }
}
