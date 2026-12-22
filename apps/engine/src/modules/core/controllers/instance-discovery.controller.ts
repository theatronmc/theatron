import { Controller, Get, Header, NotFoundException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Public } from "engine/modules/identity";
import { instanceId, type LauncherInstance } from "engine/shared/launcher-instance.ts";
import { PluginReleaseService } from "engine/modules/core/services/plugin-release.service.ts";

@Controller(".well-known")
export class InstanceDiscoveryController {
  constructor(
    private readonly config: ConfigService,
    private readonly releases: PluginReleaseService,
  ) {}

  @Public()
  @Get("theatron-instance")
  @Header("Cache-Control", "no-store")
  async discover() {
    const instance = this.config.get<LauncherInstance>("launcher");
    if (!instance) throw new NotFoundException();
    const { apiOrigin, panelOrigin, rootFingerprint, relayEndpoint } = instance;
    return {
      schemaVersion: "instance-discovery.v1",
      instanceId: instanceId(rootFingerprint),
      panelOrigin,
      apiOrigin,
      launcherProtocol: { current: 1, minimum: 1 },
      plugin: { targets: await this.releases.launcherTargets() },
      trust: { rootFingerprint },
      capabilities: { onlineSharing: relayEndpoint ? { relayEndpoint } : null },
    };
  }
}
