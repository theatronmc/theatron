import { Controller, HttpCode, Post, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import type { Request } from "express";
import { AssetUploadService } from "../services/asset-upload.service.ts";
import { TenantGuard } from "../../TENANCY_MODULE/guards/tenant.guard.ts";

/**
 * `POST /api/tenants/uploads` — the dashboard's half of the upload surface (ADR-0024).
 *
 * ## Why this exists now and did not before
 *
 * Until the authoring screens appeared under `/admin`, the only uploader was the world UI,
 * so `api/world/uploads` was the whole story and its controller said so in a comment: a
 * tenant mirror "would have no callers". It has callers now. The alternative was to let the
 * dashboard post to the player surface, which would mean a browser session carrying a
 * `minecraft_session` — exactly the dual-credential shape ADR-0021 rejected.
 *
 * The asymmetry it removes is worth stating plainly: before this, a player who ran
 * `/theatron connect` could upload an item texture and the tenant ADMIN who owns the server
 * could not.
 *
 * ## Guards: the same pair as every write in this module
 *
 * No `@Public()`. The global `JwtAuthGuard` authenticates the Identity `access_token` and
 * `TenantMiddleware` opens the frame the key is namespaced from; `TenantGuard` then refuses a
 * caller with no tenant. Any member may upload — an upload feeds an item, a coin or an NPC
 * skin, and creating those content objects is operational work open to a tenant USER
 * Shared upload compatibility surface. New content authoring uses AUTHORING_MODULE assets.
 *
 * There is no `@Body()`/DTO because the body is multipart — the global `ValidationPipe` has
 * nothing to validate; the service does it.
 *
 * ## For the isolation fence
 *
 * The route takes no resource id, so it goes in `COLLECTION_ROUTES` like the other
 * id-less writes. The property that would actually leak here is not an id but a KEY
 * PREFIX, and it is asserted in `core/tenant-upload.e2e.test.ts`: two tenants uploading
 * identical bytes land in different namespaces.
 */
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
