import { Controller, Get, Query } from "@nestjs/common";
import { PluginReleaseService } from "engine/modules/core/services/plugin-release.service.ts";
import { PluginReleaseQueryDto } from "engine/modules/core/dtos/plugin-release.dto.ts";

@Controller("api/tenants/plugin-releases")
export class PluginReleaseTenantController {
  constructor(private readonly releases: PluginReleaseService) {}

  @Get()
  list() {
    return this.releases.listDownloads();
  }

  @Get("versions")
  versions(@Query() query: PluginReleaseQueryDto) {
    return this.releases.listVersions(query);
  }

  @Get("latest")
  latest() {
    return this.releases.latestDownload();
  }

  @Get("minecraft-versions")
  minecraftVersions() {
    return this.releases.listReleaseMinecraftVersions();
  }
}
