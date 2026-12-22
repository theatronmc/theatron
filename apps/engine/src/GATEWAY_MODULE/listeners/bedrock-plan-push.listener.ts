import { Inject, Injectable, Logger } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import { GATEWAY_PROTOCOL_VERSION } from "@apeyron-engineering/shared-types";
import {
  BEDROCK_LANE_PIN_CHANGED,
  BEDROCK_PROVIDER_SET_BLOCKED,
  BEDROCK_PROVIDER_SET_CERTIFIED,
  BEDROCK_SUPPORT_CHANGED,
  type BedrockLanePinChangedEvent,
  type BedrockProviderSetBlockedEvent,
  type BedrockProviderSetCertifiedEvent,
  type BedrockSupportChangedEvent,
} from "../../CORE_MODULE/events/bedrock.events.ts";
import { PluginReleaseService } from "../../CORE_MODULE/services/plugin-release.service.ts";
import { laneOf } from "../../CORE_MODULE/services/bedrock-plan.service.ts";
import {
  DISPATCH_BUS,
  SESSION_REGISTRY,
  type DispatchBus,
  type LinkSession,
  type SessionRegistry,
} from "../ports/session-registry.port.ts";
import { gatewayFrame } from "../gateway.constants.ts";
import { ServerModulePlanRequirementsService } from "../services/server-module-plan-requirements.service.ts";

/**
 * Pushes the recomputed plan as `plugin.update` when Bedrock Support changes what a server should
 * run (ADR-0147 §3, Sprint 194.3) — the ADR-0039 mechanism the release push uses, and like it
 * targeted, never a broadcast:
 *
 * - the Set a lane serves changed — a certification (sync, rollback, owner), a block that
 *   certified nothing, a pin or an unpin → the connected servers on that lane with Bedrock
 *   Support on;
 * - one server's setting changed → that server, if connected.
 *
 * The plan comes from `resolveLinkPayload` (`resolveLocalLinkPayload` for a local development
 * session), the same resolution `link.ready` uses, so a push and the next reconnect agree on the hash. A server this replica cannot reach picks the plan up on its
 * next `link.ready`; the push is best-effort, like the release push.
 */
@Injectable()
export class BedrockPlanPushListener {
  private readonly logger = new Logger(BedrockPlanPushListener.name);

  constructor(
    private readonly pluginReleases: PluginReleaseService,
    private readonly modulePlanRequirements: ServerModulePlanRequirementsService,
    @Inject(SESSION_REGISTRY) private readonly registry: SessionRegistry,
    @Inject(DISPATCH_BUS) private readonly bus: DispatchBus,
  ) {}

  @OnEvent(BEDROCK_PROVIDER_SET_CERTIFIED)
  async onSetCertified(event: BedrockProviderSetCertifiedEvent): Promise<void> {
    await this.pushLane(event.lane);
  }

  /** A block that certified another Set is pushed by that certification; this covers the rest. */
  @OnEvent(BEDROCK_PROVIDER_SET_BLOCKED)
  async onSetBlocked(event: BedrockProviderSetBlockedEvent): Promise<void> {
    if (!event.recertifiedSetId) await this.pushLane(event.lane);
  }

  @OnEvent(BEDROCK_LANE_PIN_CHANGED)
  async onPinChanged(event: BedrockLanePinChangedEvent): Promise<void> {
    await this.pushLane(event.lane);
  }

  @OnEvent(BEDROCK_SUPPORT_CHANGED)
  async onSupportChanged(event: BedrockSupportChangedEvent): Promise<void> {
    const session = await this.registry.get(event.serverId);
    if (!session) return;
    await this.push(session, false);
  }

  private async pushLane(lane: string): Promise<void> {
    const sessions = (await this.registry.listAll()).filter(
      (session) => laneOf({ ...session, declaredMinecraftVersion: null }) === lane,
    );
    let pushed = 0;
    for (const session of sessions) {
      if (await this.push(session, true)) pushed += 1;
    }
    if (pushed > 0) this.logger.log(`Pushed the Bedrock plan for ${lane} to ${pushed} connected server(s).`);
  }

  /** One server's plan, pushed; `onlyWithBedrock` skips a server whose setting is off. */
  private async push(session: LinkSession, onlyWithBedrock: boolean): Promise<boolean> {
    try {
      const requirements = await this.modulePlanRequirements.forServer(session.tenantId, session.serverId);
      if (onlyWithBedrock && !requirements.bedrock.bedrockSupport) return false;
      // A local development session runs the checkout's modules: it is pushed its local payload,
      // whose pins retire the Set again when the setting goes off.
      const notice = session.localDevelopment
        ? await this.pluginReleases.resolveLocalLinkPayload({
            minecraftVersion: session.minecraftVersion,
            installedTarget: session.pluginTarget,
            bedrock: requirements.bedrock,
          })
        : await this.pluginReleases.resolveLinkPayload({
            minecraftVersion: session.minecraftVersion,
            installedPluginVersion: session.pluginVersion,
            installedTarget: session.pluginTarget,
            protocol: GATEWAY_PROTOCOL_VERSION,
            ...requirements,
          });
      if (session.localDevelopment ? !notice.dependencies : !notice.modulePlan) return false;
      return await this.bus.publish(session.serverId, gatewayFrame("plugin.update", notice));
    } catch (err) {
      // One server failing must not stop the sweep: it catches up on its next link.ready.
      this.logger.warn(`Bedrock plan push to server ${session.serverId} failed: ${(err as Error).message}`);
      return false;
    }
  }
}
