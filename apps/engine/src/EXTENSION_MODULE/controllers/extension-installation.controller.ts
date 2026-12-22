import { Controller, Get, Param, ParseUUIDPipe, UseGuards } from "@nestjs/common";
import { TenantGuard } from "../../TENANCY_MODULE/guards/tenant.guard.ts";
import { ExtensionInstallationService } from "../services/extension-installation.service.ts";

@Controller("api/tenants/servers/:serverId/extensions/installation")
@UseGuards(TenantGuard)
export class ExtensionInstallationController {
  constructor(private readonly installations: ExtensionInstallationService) {}
  @Get()
  get(@Param("serverId", ParseUUIDPipe) id: string) {
    return this.installations.get(id);
  }
}
