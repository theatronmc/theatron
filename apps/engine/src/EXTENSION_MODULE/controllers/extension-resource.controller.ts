import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from "@nestjs/common";
import { TenantGuard } from "../../TENANCY_MODULE/guards/tenant.guard.ts";
import { ExtensionResourceCatalogQuery, ExtensionResourceNamesDto } from "../dtos/extension-resource-catalog.dto.ts";
import { ExtensionResourceCatalogService } from "../services/extension-resource-catalog.service.ts";

@Controller("api/tenants/servers/:serverId/extensions/resources")
@UseGuards(TenantGuard)
export class ExtensionResourceController {
  constructor(private readonly catalogs: ExtensionResourceCatalogService) {}
  @Get(":kind")
  list(
    @Param("serverId", ParseUUIDPipe) serverId: string,
    @Param("kind") kind: string,
    @Query() query: ExtensionResourceCatalogQuery,
  ) {
    return this.catalogs.list(serverId, kind, query);
  }
  @Post(":kind/names")
  @HttpCode(200)
  names(
    @Param("serverId", ParseUUIDPipe) serverId: string,
    @Param("kind") kind: string,
    @Body() input: ExtensionResourceNamesDto,
  ) {
    return this.catalogs.names(serverId, kind, input.keys);
  }
}
