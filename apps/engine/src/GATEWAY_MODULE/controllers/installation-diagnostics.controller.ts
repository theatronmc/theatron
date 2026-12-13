import { Controller, Get, Param, ParseUUIDPipe, UseGuards } from "@nestjs/common";
import { TenantGuard } from "../../TENANCY_MODULE/guards/tenant.guard.ts";
import { InstallationDiagnosticsService } from "../services/installation-diagnostics.service.ts";

@Controller("api/tenants/servers/:serverId/installations")
@UseGuards(TenantGuard)
export class InstallationDiagnosticsController {
  constructor(private readonly diagnostics: InstallationDiagnosticsService) {}

  @Get()
  get(@Param("serverId", ParseUUIDPipe) serverId: string) {
    return this.diagnostics.forServer(serverId);
  }
}
