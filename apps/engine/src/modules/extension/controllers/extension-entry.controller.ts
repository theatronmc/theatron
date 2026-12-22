import { Body, Controller, Get, Query, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from "@nestjs/common";
import {
  ExtensionNodeCatalogQuery,
  ExtensionEntryDetailQuery,
} from "engine/modules/extension/dtos/extension-node-catalog.dto.ts";
import { TenantGuard } from "engine/modules/tenancy";
import { ValidateExtensionEntryDto } from "engine/modules/extension/dtos/validate-extension-entry.dto.ts";
import { ExtensionEntryService } from "engine/modules/extension/services/extension-entry.service.ts";

@Controller("api/tenants/servers/:serverId/extensions/entries")
@UseGuards(TenantGuard)
export class ExtensionEntryController {
  constructor(private readonly entries: ExtensionEntryService) {}
  @Get()
  catalog(@Param("serverId", ParseUUIDPipe) serverId: string, @Query() query: ExtensionNodeCatalogQuery) {
    return this.entries.catalog(serverId, query.expectedLockDigest, query.cursor);
  }
  @Get(":entryId")
  detail(
    @Param("serverId", ParseUUIDPipe) serverId: string,
    @Param("entryId") entryId: string,
    @Query() query: ExtensionEntryDetailQuery,
  ) {
    return this.entries.detail(serverId, query.expectedLockDigest, entryId);
  }
  @Post("validate")
  @HttpCode(200)
  validate(@Param("serverId", ParseUUIDPipe) serverId: string, @Body() dto: ValidateExtensionEntryDto) {
    return this.entries.validate(serverId, dto);
  }
}
