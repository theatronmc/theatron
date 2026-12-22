import { Inject, Injectable, Logger } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import { GATEWAY_PROTOCOL_VERSION } from "@apeyron-engineering/shared-types";
import { PLUGIN_RELEASE_PUBLISHED, type PluginReleasePublishedEvent, PluginReleaseService } from "engine/modules/core";
import {
  DISPATCH_BUS,
  SESSION_REGISTRY,
  type DispatchBus,
  type SessionRegistry,
} from "engine/modules/gateway/ports/session-registry.port.ts";
import { gatewayFrame } from "engine/modules/gateway/gateway.constants.ts";
import { ServerModulePlanRequirementsService } from "engine/modules/gateway/services/server-module-plan-requirements.service.ts";

@Injectable()
export class PluginUpdatePushListener {
  private readonly logger = new Logger(PluginUpdatePushListener.name);

  constructor(
    private readonly pluginReleases: PluginReleaseService,
    private readonly modulePlanRequirements: ServerModulePlanRequirementsService,
    @Inject(SESSION_REGISTRY) private readonly registry: SessionRegistry,
    @Inject(DISPATCH_BUS) private readonly bus: DispatchBus,
  ) {}

  @OnEvent(PLUGIN_RELEASE_PUBLISHED)
  async onReleasePublished(event: PluginReleasePublishedEvent): Promise<void> {
    const supported = new Set(event.minecraftVersions);
    const sessions = await this.registry.listAll();
    let pushed = 0;

    for (const session of sessions) {
      if (!session.minecraftVersion || !supported.has(session.minecraftVersion)) continue;
      if (session.localDevelopment) continue;

      try {
        const moduleRequirements = await this.modulePlanRequirements.forServer(session.tenantId, session.serverId);
        const notice = await this.pluginReleases.resolveLinkPayload({
          minecraftVersion: session.minecraftVersion,
          installedPluginVersion: session.pluginVersion,
          installedTarget: session.pluginTarget,
          protocol: GATEWAY_PROTOCOL_VERSION,
          ...moduleRequirements,
        });
        if (!notice.pluginUpdate?.available || notice.pluginUpdate.latestVersion !== event.version) {
          continue;
        }
        const frame = gatewayFrame("plugin.update", notice);
        const delivered = await this.bus.publish(session.serverId, frame);
        if (delivered) pushed += 1;
      } catch (err) {
        this.logger.warn(`plugin.update push to server ${session.serverId} failed: ${(err as Error).message}`);
      }
    }

    if (pushed > 0) {
      this.logger.log(`Pushed plugin.update for ${event.version} to ${pushed} eligible connected server(s).`);
    }
  }
}
