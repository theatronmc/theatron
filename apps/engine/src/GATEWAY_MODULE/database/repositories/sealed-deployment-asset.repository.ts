import { Injectable } from "@nestjs/common";
import type { SealedDeploymentEnvelope } from "@apeyron-engineering/shared-types";
import { DataSource } from "typeorm";
import { TenantContextService } from "../../../TENANCY_MODULE/context/tenant-context.service.ts";
import { TenantScopedRepository } from "../../../TENANCY_MODULE/database/repositories/tenant-scoped.repository.ts";
import { SealedDeploymentAsset } from "../entities/sealed-deployment-asset.entity.ts";

@Injectable()
export class SealedDeploymentAssetRepository extends TenantScopedRepository<SealedDeploymentAsset> {
  constructor(dataSource: DataSource, tenantCtx: TenantContextService) {
    super(dataSource.getRepository(SealedDeploymentAsset), tenantCtx);
  }

  async findOrCreate(input: {
    serverId: string;
    installationId: string;
    acquiredDeploymentId: string;
    runtimeSnapshotContentHash: string;
    assetHash: string;
    mediaType: string;
    logicalPath: string | null;
    assetSizeBytes: string;
    sealedEnvelope: SealedDeploymentEnvelope;
  }): Promise<SealedDeploymentAsset> {
    const existing = await this.findOneBy({
      serverId: input.serverId,
      installationId: input.installationId,
      acquiredDeploymentId: input.acquiredDeploymentId,
      assetHash: input.assetHash,
    });
    if (existing) return existing;
    return this.save(input);
  }

  findForDownload(input: {
    serverId: string;
    installationId: string;
    acquiredDeploymentId: string;
    assetHash: string;
  }): Promise<SealedDeploymentAsset | null> {
    return this.findOneBy(input);
  }
}
