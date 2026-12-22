import { Injectable } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import { TenantContextService } from "engine/modules/tenancy";
import { DeploymentDeliveries } from "engine/modules/authoring";
import {
  DISPATCH_BUS,
  type DispatchBus,
  GATEWAY_DEPLOYMENT_APPLIED,
  GATEWAY_DEPLOYMENT_FAILED,
  type GatewayDeploymentAppliedEvent,
  type GatewayDeploymentFailedEvent,
  gatewayFrame,
} from "engine/modules/gateway";
import { ServerPermissionStateRepository } from "engine/modules/permissions/database/repositories/server-permission-state.repository.ts";
import { PermissionDeploymentFinalizer } from "engine/modules/permissions/services/permission-deployment-finalizer.ts";
import { Inject } from "@nestjs/common";

@Injectable()
export class PermissionDeploymentAppliedListener {
  constructor(
    private readonly tenants: TenantContextService,
    private readonly deliveries: DeploymentDeliveries,
    private readonly states: ServerPermissionStateRepository,
    private readonly finalizer: PermissionDeploymentFinalizer,
    @Inject(DISPATCH_BUS) private readonly bus: DispatchBus,
  ) {}

  @OnEvent(GATEWAY_DEPLOYMENT_APPLIED)
  async applied(event: GatewayDeploymentAppliedEvent): Promise<void> {
    await this.tenants.runAs(event.tenantId, undefined, async () => {
      const delivery = await this.deliveries.findOnServer(event.deliveryId, event.serverId);
      if (delivery) {
        const finalized = await this.finalizer.finalize(event.serverId, delivery.acquiredDeploymentId);
        if (!finalized) await this.bus.publish(event.serverId, gatewayFrame("permission.provider.status.request", {}));
      }
    });
  }

  @OnEvent(GATEWAY_DEPLOYMENT_FAILED)
  async failed(event: GatewayDeploymentFailedEvent): Promise<void> {
    if (event.reasonCode !== "runtime-compensation-failure") return;
    await this.tenants.runAs(event.tenantId, undefined, () => this.states.markRepairRequired(event.serverId));
  }
}
