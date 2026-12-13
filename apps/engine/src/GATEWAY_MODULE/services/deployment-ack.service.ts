import { Injectable } from "@nestjs/common";
import type { DeploymentAck } from "@apeyron-engineering/shared-types";
import { TenantContextService } from "../../TENANCY_MODULE/context/tenant-context.service.ts";
import type { ServerInstallation } from "../database/entities/server-installation.entity.ts";
import { SealedDeploymentDeliveryRepository } from "../database/repositories/sealed-deployment-delivery.repository.ts";

type InstallationIdentity = Pick<
  ServerInstallation,
  "id" | "tenantId" | "serverId"
>;

@Injectable()
export class DeploymentAckService {
  constructor(
    private readonly ctx: TenantContextService,
    private readonly sealedDeliveries: SealedDeploymentDeliveryRepository,
  ) {}

  acknowledge(
    installation: InstallationIdentity,
    status: "staged" | "applied" | "failed" | "deferred",
    ack: DeploymentAck,
  ): Promise<boolean> {
    return this.ctx.runAs(installation.tenantId, undefined, async () => {
      const sealError =
        status === "failed"
          ? {
              code: ack.reasonCode ?? "deployment-failed",
              message:
                ack.message ??
                "The server could not apply the publication.",
            }
          : null;
      return this.sealedDeliveries.acknowledge({
        deploymentDeliveryId: ack.deliveryId,
        serverId: installation.serverId,
        installationId: installation.id,
        runtimeSnapshotContentHash: ack.runtimeSnapshotContentHash,
        status,
        sealError,
      });
    });
  }
}
