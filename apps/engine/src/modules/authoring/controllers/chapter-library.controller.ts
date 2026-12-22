import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import type {
  ChapterInstallResult,
  LibraryChapterDetail,
  LibraryChapterSummary,
} from "@apeyron-engineering/shared-types";
import { TenantAdminGuard, TenantGuard } from "engine/modules/tenancy";
import { InstallLibraryChapterDto } from "engine/modules/authoring/dtos/library-chapter.dto.ts";
import { ChapterInstallService } from "engine/modules/authoring/services/chapter-install.service.ts";
import { ChapterLibraryService } from "engine/modules/authoring/services/chapter-library.service.ts";

@ApiTags("Library")
@Controller("api/tenants/library/chapters")
@UseGuards(TenantGuard)
export class ChapterLibraryController {
  constructor(private readonly library: ChapterLibraryService) {}

  @Get()
  @ApiOperation({ summary: "List the chapters in the tenant's library" })
  list(): Promise<LibraryChapterSummary[]> {
    return this.library.list();
  }

  @Get(":id")
  @ApiOperation({ summary: "Read a library chapter and its portable document" })
  get(@Param("id", new ParseUUIDPipe()) id: string): Promise<LibraryChapterDetail> {
    return this.library.get(id);
  }

  @Delete(":id")
  @UseGuards(TenantAdminGuard)
  @HttpCode(204)
  @ApiOperation({ summary: "Remove a chapter from the library" })
  remove(@Param("id", new ParseUUIDPipe()) id: string): Promise<void> {
    return this.library.remove(id);
  }
}

@ApiTags("Library")
@Controller("api/tenants/servers/:serverId/chapters")
@UseGuards(TenantGuard)
export class ServerChapterController {
  constructor(private readonly installs: ChapterInstallService) {}

  @Post("install")
  @UseGuards(TenantAdminGuard)
  @ApiOperation({ summary: "Install a library chapter into the server's Flow Book" })
  install(
    @Param("serverId", new ParseUUIDPipe()) serverId: string,
    @Body() dto: InstallLibraryChapterDto,
  ): Promise<ChapterInstallResult> {
    return this.installs.install(serverId, dto.libraryChapterId);
  }
}
