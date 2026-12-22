import { Injectable, Logger } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import { TenantContextService } from "engine/modules/tenancy";
import { GATEWAY_PROTOCOL_VERSION } from "@apeyron-engineering/shared-types";
import { PluginReleaseService, ServerService } from "engine/modules/core";
import { GATEWAY_SERVER_LINK_OPENING, type GatewayServerLinkOpeningEvent } from "engine/modules/gateway";
import { ExtensionReleaseRepository } from "engine/modules/extension/database/repositories/extension-release.repository.ts";
import { ServerExtensionDesiredRepository } from "engine/modules/extension/database/repositories/server-extension-desired.repository.ts";
import { ExtensionInstallationService } from "engine/modules/extension/services/extension-installation.service.ts";
import {
  serverExtensionRuntimeAbi,
  serverExtensionTarget,
} from "engine/modules/extension/domain/server-extension-target.ts";
import {
  PLATFORM_ACTOR_ID,
  newestCompatiblePerExtension,
} from "engine/modules/extension/domain/first-party-releases.ts";

@Injectable()
export class FirstPartyExtensionReconciler {
  private readonly logger = new Logger(FirstPartyExtensionReconciler.name);

  constructor(
    private readonly ctx: TenantContextService,
    private readonly pluginReleases: PluginReleaseService,
    private readonly servers: ServerService,
    private readonly releases: ExtensionReleaseRepository,
    private readonly desired: ServerExtensionDesiredRepository,
    private readonly installation: ExtensionInstallationService,
  ) {}

  @OnEvent(GATEWAY_SERVER_LINK_OPENING)
  async onLinkOpening(event: GatewayServerLinkOpeningEvent): Promise<void> {
    try {
      await this.ctx.runAs(event.tenantId, undefined, () => this.reconcile(event.serverId));
    } catch (error) {
      this.logger.warn(
        `First-party extensions for server ${event.serverId} were not updated: ${(error as Error).message}`,
      );
    }
  }

  private async reconcile(serverId: string): Promise<void> {
    const server = await this.servers.findById(serverId);
    if (!server) return;
    const target = serverExtensionTarget(server);
    const notice = await this.pluginReleases.resolveLinkPayload({
      minecraftVersion: server.minecraftVersion ?? server.declaredMinecraftVersion,
      installedPluginVersion: server.pluginVersion,
      installedTarget: server.pluginTarget,
      protocol: GATEWAY_PROTOCOL_VERSION,
      bedrock: { serverId: server.id, bedrockSupport: server.bedrockSupport },
    });
    if (notice.modulePlan?.state !== "ready" || notice.pluginUpdate?.target !== target) return;
    const provided = notice.modulePlan.modules.flatMap((module) => module.extensionContracts ?? []);
    const abi = serverExtensionRuntimeAbi(server);
    const latest = newestCompatiblePerExtension(await this.releases.firstPartyForTarget(target, abi), provided);
    const current = await this.desired.forServer(serverId);
    if (!latest.length) {
      const pinned = current?.dependencyLock.releases.map((pin) => pin.releaseId) ?? [];
      if (current && (await this.releases.anyBuiltForOtherAbi(pinned, abi)))
        await this.installation.writeLock(serverId, current.generation, [], PLATFORM_ACTOR_ID);
      return;
    }
    await this.installation.writeLock(
      serverId,
      current?.generation ?? 0,
      latest.map((row) => row.id),
      PLATFORM_ACTOR_ID,
    );
  }
}
