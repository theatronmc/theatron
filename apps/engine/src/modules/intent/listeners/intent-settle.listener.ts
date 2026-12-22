import { Injectable, Logger } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import { TenantContextService } from "engine/modules/tenancy";
import {
  GATEWAY_DIAGNOSTICS_CHANGE_RESULT,
  GATEWAY_MODERATE_RESULT,
  GATEWAY_SERVER_DISCONNECTED,
  type GatewayDiagnosticsChangeResultEvent,
  type GatewayModerateResultEvent,
  type GatewayServerDisconnectedEvent,
} from "engine/modules/gateway";
import { IntentService } from "engine/modules/intent/services/intent.service.ts";

@Injectable()
export class IntentSettleListener {
  private readonly logger = new Logger(IntentSettleListener.name);

  constructor(
    private readonly ctx: TenantContextService,
    private readonly intents: IntentService,
  ) {}

  @OnEvent(GATEWAY_MODERATE_RESULT)
  async onModerateResult(event: GatewayModerateResultEvent): Promise<void> {
    await this.ctx.runAs(event.tenantId, undefined, () =>
      this.intents.settle(event.serverId, event.intentId, event.ok, event.error, {
        outcome: event.outcome,
        from: event.from,
        to: event.to,
      }),
    );
  }

  @OnEvent(GATEWAY_DIAGNOSTICS_CHANGE_RESULT)
  async onDiagnosticsChangeResult(event: GatewayDiagnosticsChangeResultEvent): Promise<void> {
    await this.ctx.runAs(event.tenantId, undefined, () => this.intents.settleFileChange(event.serverId, event.result));
  }

  @OnEvent(GATEWAY_SERVER_DISCONNECTED)
  async onServerDisconnected(event: GatewayServerDisconnectedEvent): Promise<void> {
    await this.ctx.runAs(event.tenantId, undefined, () => this.intents.failInFlight(event.serverId));
  }
}
