import { Injectable, Logger } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import { TenantContextService } from "../../TENANCY_MODULE/context/tenant-context.service.ts";
import { GATEWAY_PROTOCOL_VERSION } from "@apeyron-engineering/shared-types";
import { ServerRepository } from "../../CORE_MODULE/database/repositories/server.repository.ts";
import { PluginReleaseService } from "../../CORE_MODULE/services/plugin-release.service.ts";
import {
  GATEWAY_SERVER_LINK_OPENING,
  type GatewayServerLinkOpeningEvent,
} from "../../GATEWAY_MODULE/events/gateway.events.ts";
import { ExtensionReleaseRepository } from "../database/repositories/extension-release.repository.ts";
import { ServerExtensionDesiredRepository } from "../database/repositories/server-extension-desired.repository.ts";
import { ExtensionInstallationService } from "../services/extension-installation.service.ts";
import { serverExtensionRuntimeAbi, serverExtensionTarget } from "../domain/server-extension-target.ts";
import { PLATFORM_ACTOR_ID, newestCompatiblePerExtension } from "../domain/first-party-releases.ts";

/**
 * Pre-launch policy (ADR-0114): on every connection, a server's desired installation becomes the
 * newest public first-party release of every repository package for its exact target that the
 * server's plugin release can serve (its module contracts are provided). The write goes through the
 * installation seam, so the lock is resolved and fenced, and an unchanged lock is a no-op.
 *
 * Only releases built for the runtime ABI the server's plugin reported are candidates, so a server on
 * an older plugin keeps receiving the jars it can load until it updates (ADR-0160 §9).
 *
 * When no release is selectable for that ABI, a lock still pinning another ABI's jars is cleared: the plugin
 * refuses them, and a later publication would label them with the server's ABI. A lock that is merely
 * unservable for another reason (no certified plugin release) is left as it is.
 *
 * Runs before `link.ready`, so the runtime's first desired-state read already sees the result.
 * Nothing here may throw into the socket path: a failure leaves the previous lock in place.
 */
@Injectable()
export class FirstPartyExtensionReconciler {
  private readonly logger = new Logger(FirstPartyExtensionReconciler.name);

  constructor(
    private readonly ctx: TenantContextService,
    private readonly pluginReleases: PluginReleaseService,
    private readonly servers: ServerRepository,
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
    // The same resolution link.ready uses, without requirements: a ready plan lists every module
    // of the release this server runs next and the public contracts they provide. Selecting only
    // code that release can serve keeps the order of a release's publish steps irrelevant (an
    // admitted extension pinned to a newer contract waits for the release that ships it). Without
    // a certified release for this exact target nothing is selected.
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
