import { Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from "@nestjs/common";
import { TenantAdminGuard, TenantGuard } from "engine/modules/tenancy";
import { InstallationEnrollmentTokenService } from "engine/modules/gateway/services/installation-enrollment-token.service.ts";

@Controller("api/tenants/servers/:serverId/installation-enrollment-token")
@UseGuards(TenantGuard)
export class InstallationEnrollmentTokenController {
  constructor(private readonly tokens: InstallationEnrollmentTokenService) {}

  @Post()
  @UseGuards(TenantAdminGuard)
  issue(@Param("serverId", ParseUUIDPipe) serverId: string) {
    return this.tokens.issueForServer(serverId);
  }

  @Get()
  getLatest(@Param("serverId", ParseUUIDPipe) serverId: string) {
    return this.tokens.latestForServer(serverId);
  }
}
