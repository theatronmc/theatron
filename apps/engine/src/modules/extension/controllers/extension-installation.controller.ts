import { Controller, Get, Param, ParseUUIDPipe, UseGuards } from "@nestjs/common";
import { TenantGuard } from "engine/modules/tenancy";
import { ExtensionInstallationService } from "engine/modules/extension/services/extension-installation.service.ts";

@Controller("api/tenants/servers/:serverId/extensions/installation")
@UseGuards(TenantGuard)
export class ExtensionInstallationController {
  constructor(private readonly installations: ExtensionInstallationService) {}
  @Get()
  get(@Param("serverId", ParseUUIDPipe) id: string) {
    return this.installations.get(id);
  }
}
