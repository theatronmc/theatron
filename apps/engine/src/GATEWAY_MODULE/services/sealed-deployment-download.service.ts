import {
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  SEALED_DEPLOYMENT_DELIVERY_STATUS,
  type SealedDeploymentDelivery,
} from "../database/entities/sealed-deployment-delivery.entity.ts";
import type { ServerInstallation } from "../database/entities/server-installation.entity.ts";
import { SealedDeploymentAssetRepository } from "../database/repositories/sealed-deployment-asset.repository.ts";
import { SealedDeploymentDeliveryRepository } from "../database/repositories/sealed-deployment-delivery.repository.ts";
import { TenantContextService } from "../../TENANCY_MODULE/context/tenant-context.service.ts";

const DOWNLOADABLE_STATUSES: ReadonlySet<string> = new Set([
  SEALED_DEPLOYMENT_DELIVERY_STATUS.READY,
  SEALED_DEPLOYMENT_DELIVERY_STATUS.DELIVERING,
  SEALED_DEPLOYMENT_DELIVERY_STATUS.STAGED,
]);

@Injectable()
export class SealedDeploymentDownloadService {
  constructor(
    private readonly ctx: TenantContextService,
    private readonly sealedAssets: SealedDeploymentAssetRepository,
    private readonly sealedDeliveries: SealedDeploymentDeliveryRepository,
  ) {}

  runtimeEnvelopeBytes(
    deliveryId: string,
    installation: ServerInstallation,
  ): Promise<Buffer> {
    return this.ctx.runAs(installation.tenantId, undefined, async () => {
      const delivery = await this.readyDelivery(deliveryId, installation);
      return Buffer.from(JSON.stringify(delivery.sealedEnvelope), "utf8");
    });
  }

  assetEnvelopeBytes(
    deliveryId: string,
    assetHash: string,
    installation: ServerInstallation,
  ): Promise<Buffer> {
    return this.ctx.runAs(installation.tenantId, undefined, async () => {
      const delivery = await this.readyDelivery(deliveryId, installation);
      const asset = await this.sealedAssets.findForDownload({
        serverId: installation.serverId,
        installationId: installation.id,
        acquiredDeploymentId: delivery.acquiredDeploymentId,
        assetHash,
      });
      if (!asset) throw new NotFoundException("Package not found.");
      return Buffer.from(JSON.stringify(asset.sealedEnvelope), "utf8");
    });
  }

  private async readyDelivery(
    deliveryId: string,
    installation: ServerInstallation,
  ): Promise<SealedDeploymentDelivery> {
    const delivery = await this.sealedDeliveries.findForInstallation({
      deploymentDeliveryId: deliveryId,
      serverId: installation.serverId,
      installationId: installation.id,
    });
    if (!delivery) throw new NotFoundException("Package not found.");
    if (
      !DOWNLOADABLE_STATUSES.has(delivery.sealStatus) ||
      !["pending", "delivering", "staged", "delivered"].includes(
        delivery.deploymentDelivery.status,
      ) ||
      !delivery.sealedEnvelope
    ) {
      throw new ConflictException(
        "The publication is not ready for this server yet.",
      );
    }
    return delivery;
  }
}
