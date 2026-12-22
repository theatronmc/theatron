import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from "@nestjs/common";
import { TenantAdminGuard, TenantGuard } from "engine/modules/tenancy";
import { ResourcePackBuildStatusService } from "engine/modules/resource-pack/services/resource-pack-build-status.service.ts";

@Controller("api/tenants/servers/:serverId/resource-pack-builds")
@UseGuards(TenantGuard)
export class ResourcePackBuildController {
  constructor(private readonly status: ResourcePackBuildStatusService) {}

  @Get()
  list(@Param("serverId", ParseUUIDPipe) serverId: string) {
    return this.status.list(serverId);
  }

  @Post(":buildId/retry")
  @UseGuards(TenantAdminGuard)
  @HttpCode(202)
  retry(@Param("serverId", ParseUUIDPipe) serverId: string, @Param("buildId", ParseUUIDPipe) buildId: string) {
    return this.status.retry(serverId, buildId);
  }
}
