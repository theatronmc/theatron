import { Injectable } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import { TenantContextService } from "../../TENANCY_MODULE/context/tenant-context.service.ts";
import { DeploymentDeliveryRepository } from "../../AUTHORING_MODULE/database/repositories/deployment-delivery.repository.ts";
import {
  GATEWAY_DEPLOYMENT_APPLIED,
  type GatewayDeploymentAppliedEvent,
  GATEWAY_DEPLOYMENT_FAILED,
  type GatewayDeploymentFailedEvent,
} from "../../GATEWAY_MODULE/events/gateway.events.ts";
import { ServerPermissionStateRepository } from "../database/repositories/server-permission-state.repository.ts";
import { PermissionDeploymentFinalizer } from "../services/permission-deployment-finalizer.ts";
import { DISPATCH_BUS, type DispatchBus } from "../../GATEWAY_MODULE/ports/session-registry.port.ts";
import { Inject } from "@nestjs/common";
import { gatewayFrame } from "../../GATEWAY_MODULE/gateway.constants.ts";

@Injectable()
export class PermissionDeploymentAppliedListener {
  constructor(
    private readonly tenants: TenantContextService,
    private readonly deliveries: DeploymentDeliveryRepository,
    private readonly states: ServerPermissionStateRepository,
    private readonly finalizer: PermissionDeploymentFinalizer,
    @Inject(DISPATCH_BUS) private readonly bus: DispatchBus,
  ) {}

  @OnEvent(GATEWAY_DEPLOYMENT_APPLIED)
  async applied(event: GatewayDeploymentAppliedEvent): Promise<void> {
    await this.tenants.runAs(event.tenantId, undefined, async () => {
      const delivery = await this.deliveries.findOneBy({ id: event.deliveryId, serverId: event.serverId });
      if (delivery) {
        const finalized = await this.finalizer.finalize(event.serverId, delivery.acquiredDeploymentId);
        if (!finalized) await this.bus.publish(event.serverId, gatewayFrame("permission.provider.status.request", {}));
      }
    });
  }

  @OnEvent(GATEWAY_DEPLOYMENT_FAILED)
  async failed(event: GatewayDeploymentFailedEvent): Promise<void> {
    if (event.reasonCode !== "runtime-compensation-failure") return;
    await this.tenants.runAs(event.tenantId, undefined, () =>
      this.states.update(
        { serverId: event.serverId },
        {
          repairRequired: true,
          activeDeploymentId: null,
        },
      ),
    );
  }
}
