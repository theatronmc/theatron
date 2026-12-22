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
  laneOf,
  PluginReleaseService,
} from "engine/modules/core";
import {
  DISPATCH_BUS,
  SESSION_REGISTRY,
  type DispatchBus,
  type LinkSession,
  type SessionRegistry,
} from "engine/modules/gateway/ports/session-registry.port.ts";
import { gatewayFrame } from "engine/modules/gateway/gateway.constants.ts";
import { ServerModulePlanRequirementsService } from "engine/modules/gateway/services/server-module-plan-requirements.service.ts";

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

  private async push(session: LinkSession, onlyWithBedrock: boolean): Promise<boolean> {
    try {
      const requirements = await this.modulePlanRequirements.forServer(session.tenantId, session.serverId);
      if (onlyWithBedrock && !requirements.bedrock.bedrockSupport) return false;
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
      this.logger.warn(`Bedrock plan push to server ${session.serverId} failed: ${(err as Error).message}`);
      return false;
    }
  }
}
