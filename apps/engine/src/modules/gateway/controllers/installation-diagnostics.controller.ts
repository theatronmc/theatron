import { Controller, Get, Param, ParseUUIDPipe, UseGuards } from "@nestjs/common";
import { TenantGuard } from "engine/modules/tenancy";
import { InstallationDiagnosticsService } from "engine/modules/gateway/services/installation-diagnostics.service.ts";

@Controller("api/tenants/servers/:serverId/installations")
@UseGuards(TenantGuard)
export class InstallationDiagnosticsController {
  constructor(private readonly diagnostics: InstallationDiagnosticsService) {}

  @Get()
  get(@Param("serverId", ParseUUIDPipe) serverId: string) {
    return this.diagnostics.forServer(serverId);
  }
}
