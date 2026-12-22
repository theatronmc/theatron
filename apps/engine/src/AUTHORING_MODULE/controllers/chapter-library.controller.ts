import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
  UseGuards,
} from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import type {
  ChapterInstallResult,
  LibraryChapterDetail,
  LibraryChapterSummary,
} from "@apeyron-engineering/shared-types";
import { TenantGuard } from "../../TENANCY_MODULE/guards/tenant.guard.ts";
import { TenantAdminGuard } from "../../TENANCY_MODULE/guards/tenant-admin.guard.ts";
import { ExportLibraryChapterDto, InstallLibraryChapterDto } from "../dtos/library-chapter.dto.ts";
import { ChapterInstallService } from "../services/chapter-install.service.ts";
import { ChapterLibraryService } from "../services/chapter-library.service.ts";

/**
 * The tenant's chapter library (Sprint 153). Any member reads it; adding, removing and installing
 * are tenant `ADMIN` or better. The server an export reads travels in the body, so a foreign id is
 * the service's 404, like every other ownership check.
 */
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

  /** 201 with a new entry; 200 when the library already holds the same chapter. */
  @Post()
  @UseGuards(TenantAdminGuard)
  @ApiOperation({ summary: "Export one of a server's Flow chapters into the library" })
  async exportChapter(
    @Body() dto: ExportLibraryChapterDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<LibraryChapterSummary> {
    const { entry, created } = await this.library.exportChapter(dto.serverId, dto.chapterId);
    res.status(created ? HttpStatus.CREATED : HttpStatus.OK);
    return entry;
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
