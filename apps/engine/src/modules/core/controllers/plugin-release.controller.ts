import { Controller, Get, Query } from "@nestjs/common";
import { PluginReleaseService } from "engine/modules/core/services/plugin-release.service.ts";
import { PluginReleaseQueryDto } from "engine/modules/core/dtos/plugin-release.dto.ts";

/**
 * The one tenant-facing read: the MC versions the create-server select offers. It lives under
 * `/api/tenants` because it is authenticated-tenant-user data, but it returns PLATFORM-GLOBAL
 * catalog data — the SAME list for everyone, with no `X-Tenant-Id` join and nothing to isolate.
 * That is why it is in the isolation fence's `COLLECTION_ROUTES` allow-list rather than probed:
 * an id-less route over shared data is not a cross-tenant existence oracle.
 */
@Controller("api/tenants/plugin-releases")
export class PluginReleaseTenantController {
  constructor(private readonly releases: PluginReleaseService) {}

  /**
   * Every live build, flat and newest-first — the desktop launcher's catalog, so its shape is a
   * contract with installed launchers. Platform-global (the same list for everyone) — no
   * `X-Tenant-Id` join, nothing to isolate, so it sits in the isolation fence's `COLLECTION_ROUTES`
   * allow-list like `minecraft-versions` beside it.
   */
  @Get()
  list() {
    return this.releases.listDownloads();
  }

  /** The download page's version table: search, channel and paging are the engine's. */
  @Get("versions")
  versions(@Query() query: PluginReleaseQueryDto) {
    return this.releases.listVersions(query);
  }

  /** The download page's hero: the newest stable version and its builds. */
  @Get("latest")
  latest() {
    return this.releases.latestDownload();
  }

  @Get("minecraft-versions")
  minecraftVersions() {
    return this.releases.listReleaseMinecraftVersions();
  }
}
