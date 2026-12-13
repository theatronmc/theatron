import { Injectable, Logger } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import { BedrockRolloutService } from "../../CORE_MODULE/services/bedrock-rollout.service.ts";
import {
  GATEWAY_BEDROCK_STATUS_REPORTED,
  type GatewayBedrockStatusReportedEvent,
} from "../events/gateway.events.ts";

/**
 * Turns the `bedrock` module's reported status into Set evidence (ADR-0147 §5): CORE records the
 * outcome and decides whether a Set is rolled back. A failure here is logged and dropped — the next
 * heartbeat carries the same status again.
 */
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
