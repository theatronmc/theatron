import { Body, Controller, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from "@nestjs/common";
import { TenantGuard } from "../../TENANCY_MODULE/guards/tenant.guard.ts";
import { ValidateExtensionGraphDto } from "../dtos/validate-extension-graph.dto.ts";
import { ExtensionGraphValidationService } from "../services/extension-graph-validation.service.ts";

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
