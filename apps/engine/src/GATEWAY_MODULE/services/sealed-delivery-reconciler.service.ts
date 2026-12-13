import { Injectable, Logger } from "@nestjs/common";
import { EventEmitter2 } from "@nestjs/event-emitter";
import { Interval } from "@nestjs/schedule";
import {
  RUNTIME_DEPLOYMENT_DELIVERY_REQUESTED,
  type RuntimeDeploymentDeliveryRequestedEvent,
} from "../../AUTHORING_MODULE/events/runtime-publication.events.ts";
import { TenantContextService } from "../../TENANCY_MODULE/context/tenant-context.service.ts";
import { SealedDeploymentDeliveryRepository } from "../database/repositories/sealed-deployment-delivery.repository.ts";

const RECONCILE_INTERVAL_MS = 15_000;

@Injectable()
export class SealedDeliveryReconcilerService {
  private readonly logger = new Logger(SealedDeliveryReconcilerService.name);
  private reconciling = false;

  constructor(
    private readonly tenantContext: TenantContextService,
    private readonly deliveries: SealedDeploymentDeliveryRepository,
    private readonly events: EventEmitter2,
  ) {}

  @Interval(RECONCILE_INTERVAL_MS)
  async reconcileSafely(): Promise<void> {
    if (this.reconciling) return;
    this.reconciling = true;
    try {
      await this.reconcile();
    } catch (error) {
      this.logger.error({
        event: "sealed_delivery.reconciliation_failed",
        err: error,
      });
    } finally {
      this.reconciling = false;
    }
  }

  async reconcile(): Promise<number> {
    const pending = await this.tenantContext.runAsSystem(() =>
      this.deliveries.listArtifactReadyForReconciliation(),
    );
    for (const delivery of pending) {
      await this.events.emitAsync(
        RUNTIME_DEPLOYMENT_DELIVERY_REQUESTED,
        {
          tenantId: delivery.tenantId,
          serverId: delivery.serverId,
          acquiredDeploymentId: delivery.acquiredDeploymentId,
          runtimeSnapshotContentHash: delivery.runtimeSnapshotContentHash,
          deliveryId: delivery.deploymentDeliveryId,
          status: "pending",
        } satisfies RuntimeDeploymentDeliveryRequestedEvent,
      );
    }
    return pending.length;
  }
}
