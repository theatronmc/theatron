import { Inject, Injectable, Logger } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import { GATEWAY_PROTOCOL_VERSION } from "@apeyron-engineering/shared-types";
import {
  PLUGIN_RELEASE_PUBLISHED,
  type PluginReleasePublishedEvent,
} from "../../CORE_MODULE/events/plugin-release.events.ts";
import { PluginReleaseService } from "../../CORE_MODULE/services/plugin-release.service.ts";
import {
  DISPATCH_BUS,
  SESSION_REGISTRY,
  type DispatchBus,
  type SessionRegistry,
} from "../ports/session-registry.port.ts";
import { gatewayFrame } from "../gateway.constants.ts";
import { ServerModulePlanRequirementsService } from "../services/server-module-plan-requirements.service.ts";

/**
 * Pushes `plugin.update` to the connected servers a freshly-published release is actually for
 * (sprint 20, ADR-0039) — the reason a linked operator does not have to restart just to SEE an
 * update. CORE emits the fact ({@link PLUGIN_RELEASE_PUBLISHED}); this decides who it means, the
 * one-way GATEWAY-imports-CORE shape every other listener here uses.
 *
 * ## Targeted, never a broadcast
 *
 * 1. **Pre-filter** the connected fleet to servers whose reported Minecraft version is in the new
 *    build's `minecraftVersions` — a 1.21.8-only release never touches a 1.21.4 server, and this
 *    skips the DB round-trip for every server it cannot reach.
 * 2. **Confirm per survivor** with `resolveLinkPayload` (the SAME resolution `link.ready` uses):
 *    push only when a build resolved, it is the just-published `version`, AND it is semver-newer
 *    than the server's installed `pluginVersion` (`pluginUpdate.available`). A server already on the
 *    newest build for its version, or one outside the protocol window, gets nothing.
 *
 * ## Single-pod, and honest about it
 *
 * {@link SessionRegistry.listAll} returns this replica's sessions. Cross-pod fan-out rides the
 * Redis pub/sub adapter ADR-0018 defines and `context.md` flags as unwritten; a server this push
 * cannot reach still stages the update on its next `link.ready`, so correctness degrades
 * gracefully rather than breaking. The push is best-effort and never awaited by the publish path.
 */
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
      // Pre-filter (cheap, no DB): a server on a version the build does not list hears nothing.
      if (!session.minecraftVersion || !supported.has(session.minecraftVersion)) continue;
      // A local development session runs its checkout's build and never follows the catalog.
      if (session.localDevelopment) continue;

      try {
        const moduleRequirements = await this.modulePlanRequirements.forServer(
          session.tenantId,
          session.serverId,
        );
        // `GATEWAY_PROTOCOL_VERSION`, not a per-session value: the handshake admits only the current
        // protocol, so every live session speaks it (the registry stores no protocol field). If the
        // handshake ever accepts a range, resolve against the session's reported protocol instead.
        const notice = await this.pluginReleases.resolveLinkPayload({
          minecraftVersion: session.minecraftVersion,
          installedPluginVersion: session.pluginVersion,
          installedTarget: session.pluginTarget,
          protocol: GATEWAY_PROTOCOL_VERSION,
          ...moduleRequirements,
        });
        // resolveLinkPayload follows the installed kernel's channel, so alpha/beta publishes reach
        // only servers already on that prerelease lane and never leak into the stable fleet.
        // Confirm the resolved newest build IS this publish and is genuinely an update for the
        // server. `available` folds in semver-newer-than-installed; matching the version rejects a
        // server whose newest resolved build is some OTHER release or channel.
        if (
          !notice.pluginUpdate?.available ||
          notice.pluginUpdate.latestVersion !== event.version
        ) {
          continue;
        }
        const frame = gatewayFrame("plugin.update", notice);
        const delivered = await this.bus.publish(session.serverId, frame);
        if (delivered) pushed += 1;
      } catch (err) {
        // One server failing must not stop the sweep — the missed server catches it on reconnect.
        this.logger.warn(
          `plugin.update push to server ${session.serverId} failed: ${(err as Error).message}`,
        );
      }
    }

    if (pushed > 0) {
      this.logger.log(
        `Pushed plugin.update for ${event.version} to ${pushed} eligible connected server(s).`,
      );
    }
  }
}
