import { Body, Controller, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from "@nestjs/common";
import { TenantGuard } from "engine/modules/tenancy";
import { ValidateExtensionGraphDto } from "engine/modules/extension/dtos/validate-extension-graph.dto.ts";
import { ExtensionGraphValidationService } from "engine/modules/extension/services/extension-graph-validation.service.ts";

@Controller("api/tenants/servers/:serverId/extensions/graphs")
@UseGuards(TenantGuard)
export class ExtensionGraphController {
  constructor(private readonly validation: ExtensionGraphValidationService) {}
  @Post("validate")
  @HttpCode(200)
  validate(@Param("serverId", ParseUUIDPipe) serverId: string, @Body() dto: ValidateExtensionGraphDto) {
    return this.validation.validate(serverId, dto);
  }
}
