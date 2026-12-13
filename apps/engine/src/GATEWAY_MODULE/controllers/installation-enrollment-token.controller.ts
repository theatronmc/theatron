import { Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from "@nestjs/common";
import { TenantGuard } from "../../TENANCY_MODULE/guards/tenant.guard.ts";
import { TenantAdminGuard } from "../../TENANCY_MODULE/guards/tenant-admin.guard.ts";
import { InstallationEnrollmentTokenService } from "../services/installation-enrollment-token.service.ts";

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
