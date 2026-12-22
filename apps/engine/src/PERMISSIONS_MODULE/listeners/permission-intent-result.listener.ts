import { Injectable } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import {
  GATEWAY_MODERATE_RESULT,
  type GatewayModerateResultEvent,
} from "../../GATEWAY_MODULE/events/gateway.events.ts";
import { IntentService } from "../../INTENT_MODULE/services/intent.service.ts";
import { TenantContextService } from "../../TENANCY_MODULE/context/tenant-context.service.ts";
import { PermissionReconciliationRepository } from "../database/repositories/permission-reconciliation.repository.ts";

const PERMISSION_TYPES = new Set([
  "player.permission.assign",
  "player.permission.remove",
  "player.permission.promote",
  "player.permission.demote",
]);

/** Keeps imported player assignments current after Theatron-originated, acknowledged mutations. */
@Injectable()
export class PermissionIntentResultListener {
  constructor(
    private readonly tenants: TenantContextService,
    private readonly intents: IntentService,
    private readonly reconciliation: PermissionReconciliationRepository,
  ) {}

  @OnEvent(GATEWAY_MODERATE_RESULT)
  async acknowledged(event: GatewayModerateResultEvent): Promise<void> {
    if (!event.ok) return;
    await this.tenants.runAs(event.tenantId, undefined, async () => {
      const intent = await this.intents.findDispatchContext(event.intentId);
      if (!intent || intent.serverId !== event.serverId || !intent.targetUuid || !PERMISSION_TYPES.has(intent.type))
        return;
      await this.reconciliation.applyAcknowledgedMembershipChange(
        event.serverId,
        intent.targetUuid,
        event.from ?? null,
        event.to ?? null,
      );
    });
  }
}
