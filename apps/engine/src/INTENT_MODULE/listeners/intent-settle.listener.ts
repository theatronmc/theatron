import { Injectable, Logger } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import { TenantContextService } from "../../TENANCY_MODULE/context/tenant-context.service.ts";
import {
  GATEWAY_DIAGNOSTICS_CHANGE_RESULT,
  GATEWAY_MODERATE_RESULT,
  GATEWAY_SERVER_DISCONNECTED,
  type GatewayDiagnosticsChangeResultEvent,
  type GatewayModerateResultEvent,
  type GatewayServerDisconnectedEvent,
} from "../../GATEWAY_MODULE/events/gateway.events.ts";
import { IntentService } from "../services/intent.service.ts";

/**
 * Settles the ledger from the two facts GATEWAY announces — WITHOUT a GATEWAY→INTENT import
 * cycle. GATEWAY emits (it may not import INTENT); INTENT listens (it may import GATEWAY, which
 * is where `DISPATCH_BUS` already comes from). This is the same producer-defines-the-event shape
 * as `NpcDispatchListener`, in the opposite module.
 *
 * ## Why every handler opens its own tenant frame
 *
 * These events originate in a SOCKET callback — no request, so no ambient tenant frame. A
 * scoped repository read from here would throw "no frame". Each handler wraps its work in
 * `runAs(tenantId, …)` (the tenant is on the event, put there by the gateway that authenticated
 * the socket), which both satisfies the frame requirement AND scopes the settle to the right
 * tenant: a compromised plugin cannot settle another tenant's intent, because the update filters
 * by tenant and the intentId simply will not match.
 */
@Injectable()
export class IntentSettleListener {
  private readonly logger = new Logger(IntentSettleListener.name);

  constructor(
    private readonly ctx: TenantContextService,
    private readonly intents: IntentService,
  ) {}

  /** The `player.moderate.result` ack — flip the row to `acked`/`failed`. */
  @OnEvent(GATEWAY_MODERATE_RESULT)
  async onModerateResult(event: GatewayModerateResultEvent): Promise<void> {
    await this.ctx.runAs(event.tenantId, undefined, () =>
      this.intents.settle(event.serverId, event.intentId, event.ok, event.error, {
        outcome: event.outcome, from: event.from, to: event.to,
      }),
    );
  }

  /** The `diagnostics.change.result` of an approved Server File Change (ADR-0130). */
  @OnEvent(GATEWAY_DIAGNOSTICS_CHANGE_RESULT)
  async onDiagnosticsChangeResult(event: GatewayDiagnosticsChangeResultEvent): Promise<void> {
    await this.ctx.runAs(event.tenantId, undefined, () =>
      this.intents.settleFileChange(event.serverId, event.result),
    );
  }

  /** The link closed — fail any intent still in flight down it (sprint 13 DoD). */
  @OnEvent(GATEWAY_SERVER_DISCONNECTED)
  async onServerDisconnected(event: GatewayServerDisconnectedEvent): Promise<void> {
    await this.ctx.runAs(event.tenantId, undefined, () =>
      this.intents.failInFlight(event.serverId),
    );
  }
}
