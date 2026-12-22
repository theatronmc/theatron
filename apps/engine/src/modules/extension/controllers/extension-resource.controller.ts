import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from "@nestjs/common";
import { TenantGuard } from "engine/modules/tenancy";
import {
  ExtensionResourceCatalogQuery,
  ExtensionResourceNamesDto,
} from "engine/modules/extension/dtos/extension-resource-catalog.dto.ts";
import { ExtensionResourceCatalogService } from "engine/modules/extension/services/extension-resource-catalog.service.ts";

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
