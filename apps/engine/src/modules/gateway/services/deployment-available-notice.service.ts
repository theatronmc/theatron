import { Injectable } from "@nestjs/common";
import { GATEWAY_PROTOCOL_VERSION, type DeploymentAvailableNotice } from "@apeyron-engineering/shared-types";
import type { ServerInstallation } from "engine/modules/gateway/database/entities/server-installation.entity.ts";
import type { SealedDeploymentDelivery } from "engine/modules/gateway/database/entities/sealed-deployment-delivery.entity.ts";
import { SealedDeploymentDeliveryRepository } from "engine/modules/gateway/database/repositories/sealed-deployment-delivery.repository.ts";
import { TenantContextService } from "engine/modules/tenancy";

@Injectable()
export class DeploymentAvailableNoticeService {
  constructor(
    private readonly ctx: TenantContextService,
    private readonly sealedDeliveries: SealedDeploymentDeliveryRepository,
  ) {}

  latestForInstallation(installation: ServerInstallation): Promise<DeploymentAvailableNotice | undefined> {
    return this.latestForInstallationIdentity({
      tenantId: installation.tenantId,
      serverId: installation.serverId,
      installationId: installation.id,
    });
  }

  latestForInstallationIdentity(input: {
    tenantId: string;
    serverId: string;
    installationId: string;
  }): Promise<DeploymentAvailableNotice | undefined> {
    return this.ctx.runAs(input.tenantId, undefined, async () => {
      const delivery = await this.sealedDeliveries.latestReconnectableForInstallation({
        serverId: input.serverId,
        installationId: input.installationId,
      });
      return delivery ? this.fromDelivery(delivery) : undefined;
    });
  }

  fromDelivery(delivery: SealedDeploymentDelivery): DeploymentAvailableNotice {
    const refs = delivery.sealedEnvelope?.assetEnvelopeRefs ?? [];
    return {
      available: true,
      deliveryId: delivery.deploymentDeliveryId,
      acquiredDeploymentId: delivery.acquiredDeploymentId,
      runtimeSnapshotContentHash: delivery.runtimeSnapshotContentHash,
      protocolVersion: GATEWAY_PROTOCOL_VERSION,
      runtimeEnvelopePath: `/api/mc/deployments/${delivery.deploymentDeliveryId}/envelope`,
      runtimeEnvelopeSizeBytes: Buffer.byteLength(JSON.stringify(delivery.sealedEnvelope), "utf8"),
      assetEnvelopeCount: refs.length,
      assetEnvelopeRefs: refs.map((ref) => ({
        ...ref,
        envelopePath: `/api/mc/deployments/${delivery.deploymentDeliveryId}/assets/${ref.hash}`,
      })),
      requestedAt: delivery.requestedAt.toISOString(),
    };
  }
}
