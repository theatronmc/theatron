import { Injectable, Logger } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import { BedrockRolloutService } from "engine/modules/core";
import {
  GATEWAY_BEDROCK_STATUS_REPORTED,
  type GatewayBedrockStatusReportedEvent,
} from "engine/modules/gateway/events/gateway.events.ts";

@Injectable()
export class BedrockStatusListener {
  private readonly logger = new Logger(BedrockStatusListener.name);

  constructor(private readonly rollout: BedrockRolloutService) {}

  @OnEvent(GATEWAY_BEDROCK_STATUS_REPORTED)
  async onStatus(event: GatewayBedrockStatusReportedEvent): Promise<void> {
    try {
      await this.rollout.recordStatus(event.serverId, event.status);
    } catch (err) {
      this.logger.warn(`Recording Bedrock status for server ${event.serverId} failed: ${(err as Error).message}`);
    }
  }
}
