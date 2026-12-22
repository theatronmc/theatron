import { Controller, HttpCode, Post, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import type { Request } from "express";
import { AssetUploadService } from "engine/modules/core/services/asset-upload.service.ts";
import { TenantGuard } from "engine/modules/tenancy";

@ApiTags("Uploads")
@Controller("api/tenants/uploads")
@UseGuards(TenantGuard)
export class UploadController {
  constructor(private readonly uploads: AssetUploadService) {}

  @Post()
  @HttpCode(201)
  upload(@Req() req: Request) {
    return this.uploads.uploadFromRequest(req);
  }
}
